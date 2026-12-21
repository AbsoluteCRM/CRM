import { useMemo, useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  AlertTriangle,
  CalendarPlus,
  Clock,
  HardHat,
  Navigation,
  Sparkles,
  Timer,
} from 'lucide-react'

import { JobBacklog } from '#/components/crm/JobBacklog'
import { useOrgScope } from '#/integrations/organization/org-query'
import { useRole } from '#/integrations/organization/use-role'
import {
  detectConflicts,
  rowEnd,
  serviceNames,
  useJobBoard,
  useJobMutations,
} from '#/integrations/jobs/jobs'
import type { JobBoard, JobStatus } from '#/integrations/jobs/jobs'
import PageShell from '#/components/crm/PageShell'
import JobDrawer from '#/components/crm/JobDrawer'
import RouteMap from '#/components/crm/RouteMap'
import type { MapRouteSummary } from '#/components/map/MapView'
import {
  buildRoute,
  driveMinutes,
  optimizeOrder,
  totalDrive,
} from '#/components/crm/route'
import {
  Alert,
  Btn,
  Card,
  CardHeader,
  ColorDot,
  EmptyState,
  Field,
  SearchInput,
  Segmented,
  SelectInput,
  StatusBadge,
  Tabs,
  TextInput,
} from '#/components/crm/ui'
import { toast } from '#/lib/toast'
import {
  addDays,
  fmtDate,
  fmtDuration,
  fmtTime,
  money,
  startOfWeek,
  todayISO,
} from '#/components/crm/format'

type JobView = 'list' | 'routes' | 'backlog'
export const Route = createFileRoute('/_authed/jobs')({
  validateSearch: (
    search: Record<string, unknown>,
  ): { id?: string; view?: JobView } => ({
    view:
      search.view === 'routes' || search.view === 'backlog'
        ? search.view
        : undefined,
    id: typeof search.id === 'string' ? search.id : undefined,
  }),
  component: JobsPage,
})

type StatusFilter = 'all' | 'missed' | JobStatus
type RangeFilter = 'today' | 'week' | 'upcoming' | 'past30' | 'all'

const DEFAULT_CREW_COLOR = '#2f7350'

/** Company dates for a range filter; a missing end is open. */
function rangeDates(range: RangeFilter, today: string) {
  if (range === 'today') return { from: today, to: today }
  if (range === 'week') {
    const s = startOfWeek(today)
    return { from: s, to: addDays(s, 6) }
  }
  if (range === 'upcoming') return { from: today }
  if (range === 'past30') return { from: addDays(today, -30), to: today }
  return {}
}

function JobsPage() {
  const access = useRole()
  const { id } = Route.useSearch()
  const navigate = useNavigate()
  const scope = useOrgScope()
  const requested = Route.useSearch().view
  const view =
    requested === 'backlog' && !access.can('manageJobs')
      ? 'list'
      : (requested ?? 'list')
  const [creating, setCreating] = useState(false)
  const [range, setRange] = useState<RangeFilter>('week')
  const today = todayISO()
  const board = useJobBoard(rangeDates(range, today))
  const boardData = board.data
  const myCrew = boardData?.crews.find((c) => c.id === boardData.myCrewId)

  return (
    <PageShell
      kicker="Operations"
      title="Jobs"
      subtitle={
        access.can('manageJobs')
          ? 'Track every job from assignment through completion, and plan each crew’s route.'
          : `Jobs on ${myCrew?.name ?? 'your crew'}’s published routes.`
      }
      actions={
        access.can('manageJobs') &&
        view !== 'backlog' && (
          <Btn
            icon={CalendarPlus}
            onClick={() => {
              setCreating(true)
              void navigate({ to: '/jobs', search: { view: 'backlog' } })
            }}
          >
            New job
          </Btn>
        )
      }
    >
      <Tabs<JobView>
        className="mb-5"
        value={view}
        onChange={(next) => {
          setCreating(false)
          void navigate({ to: '/jobs', search: { view: next } })
        }}
        tabs={[
          { value: 'list', label: 'All jobs' },
          { value: 'routes', label: 'Routes & dispatch' },
          ...(access.can('manageJobs')
            ? [{ value: 'backlog' as const, label: 'Backlog' }]
            : []),
        ]}
      />
      {view === 'backlog' ? (
        <JobBacklog
          startCreating={creating}
          key={scope.organizationId}
          scope={scope}
          onDay={(date, visit) =>
            void navigate({ to: '/route-builder', search: { date, visit } })
          }
        />
      ) : view === 'list' ? (
        <JobsList
          board={board.data}
          loading={board.isLoading}
          error={board.error?.message ?? null}
          range={range}
          onRange={setRange}
          onOpen={(jid) => navigate({ to: '/jobs', search: { id: jid } })}
        />
      ) : (
        <Routes
          onOpen={(jid) => navigate({ to: '/jobs', search: { id: jid } })}
        />
      )}
      {id && (
        <JobDrawer
          jobId={id}
          onClose={() => navigate({ to: '/jobs', search: {} })}
        />
      )}
    </PageShell>
  )
}

function JobsList({
  board,
  loading,
  error,
  range,
  onRange,
  onOpen,
}: {
  board: JobBoard | undefined
  loading: boolean
  error: string | null
  range: RangeFilter
  onRange: (r: RangeFilter) => void
  onOpen: (id: string) => void
}) {
  const access = useRole()
  const today = todayISO()
  const [status, setStatus] = useState<StatusFilter>('all')
  const [crew, setCrew] = useState('all')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(60)
  const rowsAll = board?.rows ?? []
  const crews = board?.crews ?? []
  const conflicts = useMemo(
    () => detectConflicts(board?.rows ?? [], board?.crews ?? []),
    [board],
  )
  const crewOf = (crewId: string | null) => crews.find((c) => c.id === crewId)

  const base = rowsAll.filter((j) => {
    if (crew !== 'all' && (crew === 'none' ? j.crewId : j.crewId !== crew))
      return false
    const needle = q.trim().toLowerCase()
    if (!needle) return true
    return `${j.number} ${j.clientName} ${j.address}`
      .toLowerCase()
      .includes(needle)
  })
  const counts: Partial<Record<string, number>> = { all: base.length }
  base.forEach((j) => {
    const key =
      j.status === 'skipped' || j.status === 'no_show' ? 'missed' : j.status
    counts[key] = (counts[key] ?? 0) + 1
  })
  const rows = base
    .filter(
      (j) =>
        status === 'all' ||
        j.status === status ||
        (status === 'missed' &&
          (j.status === 'skipped' || j.status === 'no_show')),
    )
    .sort((a, b) =>
      range === 'past30' || range === 'all'
        ? (b.date + b.start).localeCompare(a.date + a.start)
        : (a.date + a.start).localeCompare(b.date + b.start),
    )

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-(--line) p-4">
        <SearchInput
          value={q}
          onChange={setQ}
          placeholder="Search job ID, customer, address"
          className="w-full sm:w-72"
        />
        <SelectInput
          value={range}
          onChange={(e) => onRange(e.target.value as RangeFilter)}
          className="w-40"
          aria-label="Date range"
        >
          <option value="today">Today</option>
          <option value="week">This week</option>
          <option value="upcoming">Upcoming</option>
          <option value="past30">Last 30 days</option>
          <option value="all">All dates</option>
        </SelectInput>
        {access.can('manageJobs') && (
          <SelectInput
            value={crew}
            onChange={(e) => setCrew(e.target.value)}
            className="w-48"
            aria-label="Crew"
          >
            <option value="all">All crews</option>
            {crews
              .filter((c) => c.memberIds.length)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            <option value="none">Unassigned</option>
          </SelectInput>
        )}
      </div>
      <Tabs
        className="px-4 pt-2"
        value={status}
        onChange={setStatus}
        tabs={[
          { value: 'all', label: 'All', count: counts.all ?? 0 },
          {
            value: 'scheduled',
            label: 'Unassigned',
            count: counts.scheduled ?? 0,
          },
          { value: 'assigned', label: 'Assigned', count: counts.assigned ?? 0 },
          {
            value: 'in_progress',
            label: 'In progress',
            count: counts.in_progress ?? 0,
          },
          {
            value: 'completed',
            label: 'Completed',
            count: counts.completed ?? 0,
          },
          {
            value: 'cancelled',
            label: 'Cancelled',
            count: counts.cancelled ?? 0,
          },
          {
            value: 'missed',
            label: 'Skipped / no-show',
            count: counts.missed ?? 0,
          },
        ]}
      />
      {error && (
        <div className="p-4">
          <Alert tone="danger" title="Couldn’t load jobs">
            {error}
          </Alert>
        </div>
      )}
      <div className="crm-scroll overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr className="text-xs font-semibold tracking-wide text-(--ink-3) uppercase">
              <th className="px-5 py-3">Job ID</th>
              <th className="px-3 py-3">Customer</th>
              <th className="px-3 py-3">Team</th>
              <th className="px-3 py-3">Date</th>
              <th className="px-3 py-3">Service</th>
              <th className="px-3 py-3">Status</th>
              {access.can('viewRevenue') && (
                <th className="px-5 py-3 text-right">Price</th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((j) => {
              const c = crewOf(j.crewId)
              const conflict = conflicts.get(j.id)
              return (
                <tr
                  key={j.id}
                  onClick={() => onOpen(j.id)}
                  className="cursor-pointer border-t border-(--line) hover:bg-(--cream)"
                >
                  <td className="px-5 py-3 font-bold">
                    <span className="flex items-center gap-1.5">
                      {j.number}
                      {conflict && (
                        <AlertTriangle
                          className="size-3.5 text-(--clay)"
                          aria-label={conflict[0].message}
                        />
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <p className="font-semibold">{j.clientName}</p>
                    <p className="max-w-[220px] truncate text-xs text-(--ink-3)">
                      {j.address}
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    {c ? (
                      <span className="flex items-center gap-2">
                        <ColorDot color={c.color ?? DEFAULT_CREW_COLOR} />{' '}
                        {c.name}
                      </span>
                    ) : (
                      <span className="text-(--ink-3)">Unassigned</span>
                    )}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {j.date === today
                      ? 'Today'
                      : fmtDate(j.date, {
                          weekday: 'short',
                          month: 'short',
                          day: 'numeric',
                        })}
                    <span className="block text-xs text-(--ink-3)">
                      {fmtTime(j.start)}–{fmtTime(rowEnd(j))}
                    </span>
                  </td>
                  <td className="max-w-[220px] truncate px-3 py-3">
                    {serviceNames(j)}
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge status={j.status} />
                  </td>
                  {access.can('viewRevenue') && (
                    <td className="px-5 py-3 text-right font-semibold">
                      {j.priceCents === null ? '—' : money(j.priceCents)}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
        {loading && (
          <p className="p-6 text-center text-sm text-(--ink-3)">
            Loading jobs…
          </p>
        )}
        {!loading && !error && rows.length === 0 && (
          <EmptyState
            icon={HardHat}
            title="No jobs match"
            body="Try another date range or status."
          />
        )}
        {rows.length > limit && (
          <div className="border-t border-(--line) p-4 text-center">
            <Btn
              variant="outline"
              size="sm"
              onClick={() => setLimit((l) => l + 60)}
            >
              Show more ({rows.length - limit} remaining)
            </Btn>
          </div>
        )}
      </div>
    </Card>
  )
}

function Routes({ onOpen }: { onOpen: (id: string) => void }) {
  const access = useRole()
  const jobs = useJobMutations()
  const [date, setDate] = useState(todayISO())
  const board = useJobBoard({ from: date, to: date })
  const data = board.data
  const crews = (data?.crews ?? []).filter(
    (c) =>
      c.memberIds.length > 0 &&
      (access.can('manageJobs') || c.id === data?.myCrewId),
  )
  const [picked, setPicked] = useState<string | null>(null)
  const crew = crews.find((c) => c.id === picked) ?? crews.at(0)
  const color = crew?.color ?? DEFAULT_CREW_COLOR
  const yard = crew?.yard ?? null
  const dayRows = (data?.rows ?? []).filter(
    (j) =>
      j.date === date &&
      j.crewId === crew?.id &&
      j.status !== 'cancelled' &&
      j.status !== 'skipped',
  )
  const stops = buildRoute(dayRows, yard)
  // The other visible crews' days, drawn faded on the map; a click picks one.
  const otherRoutes: Array<MapRouteSummary> = crews
    .filter((c) => c.id !== crew?.id)
    .flatMap((c) => {
      const placed = buildRoute(
        (data?.rows ?? []).filter(
          (j) =>
            j.date === date &&
            j.crewId === c.id &&
            j.status !== 'cancelled' &&
            j.status !== 'skipped',
        ),
        c.yard,
      ).flatMap((s) => (s.job.location ? [s.job.location] : []))
      if (!placed.length) return []
      const ends = c.yard ? [c.yard] : []
      return [
        {
          id: c.id,
          name: c.name,
          color: c.color ?? DEFAULT_CREW_COLOR,
          path: [...ends, ...placed, ...ends],
          points: [...ends, ...placed],
        },
      ]
    })
  // Frame every visible crew's yard and placed stops, so picking another
  // crew (even one with no stops) never re-frames the map.
  const framePoints = [
    ...crews.flatMap((c) => (c.yard ? [c.yard] : [])),
    ...stops.flatMap((s) => (s.job.location ? [s.job.location] : [])),
    ...otherRoutes.flatMap((r) => r.points),
  ]
  const frameBounds: [number, number, number, number] | undefined =
    framePoints.length > 1
      ? [
          Math.min(...framePoints.map((p) => p.lon)),
          Math.min(...framePoints.map((p) => p.lat)),
          Math.max(...framePoints.map((p) => p.lon)),
          Math.max(...framePoints.map((p) => p.lat)),
        ]
      : undefined
  const drive = totalDrive(stops, yard)
  const work = dayRows.reduce((s, j) => s + j.durationMinutes, 0)
  const lastStop = stops.at(-1)
  const finish = lastStop
    ? rowEnd({
        start: lastStop.eta,
        durationMinutes: lastStop.job.durationMinutes,
      })
    : null
  const routeId = dayRows.find((r) => r.routeId)?.routeId ?? null
  const canOptimize =
    access.can('manageJobs') &&
    !!routeId &&
    dayRows.length > 1 &&
    dayRows.every((j) => j.status === 'assigned')
  const lastPlaced = [...stops].reverse().find((s) => s.job.location)
  const backToYard = driveMinutes(lastPlaced?.job.location ?? null, yard)

  if (board.isLoading) {
    return <p className="text-sm text-(--ink-3)">Loading routes…</p>
  }
  if (!crews.length)
    return (
      <EmptyState
        title="No crews yet"
        body="Create a crew on the Team page to plan routes."
      />
    )

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Card className="p-4">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          {crews.length > 1 && (
            <Segmented
              value={crew?.id ?? ''}
              onChange={setPicked}
              size="sm"
              options={crews.map((c) => ({
                value: c.id,
                label: (
                  <span className="flex items-center gap-1.5">
                    <ColorDot color={c.color ?? DEFAULT_CREW_COLOR} />
                    {c.name.split('·').pop()?.trim()}
                  </span>
                ),
              }))}
            />
          )}
          <Field label="Date" className="ml-auto w-44">
            <TextInput
              type="date"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
          </Field>
        </div>
        {stops.length || otherRoutes.length ? (
          <RouteMap
            stops={stops}
            color={color}
            depot={yard}
            onSelect={onOpen}
            otherRoutes={otherRoutes}
            onSelectRoute={setPicked}
            frameBounds={frameBounds}
            notice={
              stops.length
                ? undefined
                : `No stops for ${crew?.name ?? 'this crew'} on this day`
            }
          />
        ) : (
          <EmptyState
            icon={Navigation}
            title="No stops on this day"
            body="Pick another day, or assign jobs to this crew from a job’s details."
          />
        )}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { icon: Navigation, label: 'Stops', value: String(stops.length) },
            {
              icon: Timer,
              label: 'Drive time (est.)',
              value: fmtDuration(drive),
            },
            { icon: Clock, label: 'On-site work', value: fmtDuration(work) },
            {
              icon: HardHat,
              label: 'Est. finish',
              value: finish ? fmtTime(finish) : '—',
            },
          ].map((k) => (
            <div key={k.label} className="rounded-2xl bg-(--cream) px-4 py-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-(--ink-3)">
                <k.icon className="size-3.5" /> {k.label}
              </p>
              <p className="crm-display mt-1 text-xl font-semibold">
                {k.value}
              </p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="flex flex-col">
        <CardHeader
          title={crew?.name ?? 'Route'}
          subtitle={fmtDate(date, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
          action={
            canOptimize && (
              <Btn
                variant="accent"
                size="sm"
                icon={Sparkles}
                disabled={jobs.pending}
                onClick={async () => {
                  if (!routeId) return
                  const order = optimizeOrder(dayRows, yard)
                  const saved = await jobs.reorderRoute(
                    routeId,
                    date,
                    order.map((o) => ({ visitId: o.id, eta: o.eta })),
                  )
                  if (saved) toast('Route re-ordered by shortest drive')
                }}
              >
                Optimize
              </Btn>
            )
          }
        />
        <ol className="flex-1 space-y-0 p-4">
          <li className="flex items-center gap-3 pb-3 text-[13px] text-(--ink-3)">
            <span className="flex size-7 items-center justify-center rounded-lg bg-(--leaf-900) text-[10px] font-bold text-(--lime)">
              {yard ? 'YARD' : 'GO'}
            </span>
            {yard
              ? 'Depart from the yard'
              : 'No yard set for this crew; the route starts at the first stop'}
          </li>
          {stops.map((s, i) => (
            <li key={s.job.id} className="relative pl-10">
              <span
                className="absolute top-0 bottom-0 left-[13px] w-0.5 bg-(--line)"
                aria-hidden
              />
              <p className="py-1.5 text-[11px] font-semibold text-(--ink-3)">
                {s.driveFromPrev === null
                  ? '↓'
                  : `↓ ${s.driveFromPrev} min drive`}
              </p>
              <button
                type="button"
                onClick={() => onOpen(s.job.id)}
                className="relative -ml-10 flex w-[calc(100%+2.5rem)] cursor-pointer items-center gap-3 rounded-2xl border border-(--line) bg-(--paper) p-3 text-left hover:border-(--leaf-500)"
              >
                <span
                  className="flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                  style={{ background: color }}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">
                    {s.job.clientName}
                  </span>
                  <span className="block truncate text-xs text-(--ink-3)">
                    {s.job.address}
                  </span>
                  <span className="block truncate text-xs text-(--ink-2)">
                    {serviceNames(s.job)}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block text-xs font-bold">
                    ETA {fmtTime(s.eta)}
                  </span>
                  <StatusBadge status={s.job.status} className="mt-1" />
                </span>
              </button>
            </li>
          ))}
          {lastStop && backToYard !== null && (
            <li className="pl-10">
              <p className="py-1.5 text-[11px] font-semibold text-(--ink-3)">
                ↓ {backToYard} min back to the yard
              </p>
            </li>
          )}
        </ol>
      </Card>
    </div>
  )
}
