import { RoutePanel } from './RoutePanel'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useId, useState, useRef, useEffect } from 'react'

import { fmtDate, fmtLongDate, startOfMonth } from '#/components/crm/format'
import {
  Alert,
  Badge,
  Btn,
  Field,
  IconBtn,
  TextInput,
} from '#/components/crm/ui'
import type { Tone } from '#/components/crm/ui'
import type { OrgScope } from '#/integrations/routes/routes'
import { useInvalidateSavedRoutes } from '#/integrations/routes/saved-routes'
import type { DeploymentMonth } from '#/integrations/routes/saved-routes'
import { useTRPC } from '#/integrations/trpc/react'
import { cn } from '#/lib/utils'

type Projection = DeploymentMonth['entries'][number] & {
  outcome?: { state: string; reason: string | null; attempts: number }
}
export type ActionRequest = { action: RunAction; key: string }
type CalendarControls = {
  selectedDate?: string
  onSelectDate?: (date: string) => void
  onAction?: (request: ActionRequest, id: string, date: string) => void
  request?: ActionRequest
  onDismiss?: () => void
  readOnly?: boolean
}
export type RunAction = 'move' | 'skip' | 'restore' | 'remove' | 'retry'
const runLabels: Record<string, string> = {
  pending: 'Queued',
  held: 'Held',
  failed: 'Failed',
  empty: 'No eligible stops',
  published: 'Auto-published',
}
function runLabel(entry: Projection) {
  const moved =
    entry.occurrenceDate && entry.occurrenceDate !== entry.date
      ? 'Moved · '
      : ''
  return (
    moved +
    (entry.outcome && entry.status === 'projected'
      ? runLabels[entry.outcome.state]
      : labels[entry.status][0])
  )
}
type CalendarStatus =
  Projection['status'] | DeploymentMonth['routes'][number]['status']

const labels: Record<CalendarStatus, [string, Tone]> = {
  projected: ['Projected', 'violet'],
  skipped: ['Skipped', 'gray'],
  draft: ['Draft', 'gray'],
  optimized: ['Optimized', 'sky'],
  published: ['Published', 'green'],
  in_progress: ['In progress', 'sun'],
  completed: ['Completed', 'success'],
  covered: ['Already covered', 'green'],
  changed: ['Changed', 'warning'],
}

const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function shiftMonth(month: string, amount: number) {
  const current = new Date(`${month}T00:00:00Z`)
  current.setUTCMonth(current.getUTCMonth() + amount)
  return current.getUTCFullYear() >= 1 && current.getUTCFullYear() <= 9999
    ? current.toISOString().slice(0, 10)
    : month
}

export type DeploymentSelection = {
  id: string
  name: string
  date: string
  occurrenceDate?: string
  crewId?: string
}

export function RouteDeploymentMonth({
  savedRouteId,
  scope,
  month,
  today,
  onMonthChange,
  onDay,
  onDeploy,
  ...controls
}: CalendarControls & {
  savedRouteId?: string
  scope: OrgScope
  month: string
  today: string
  onMonthChange: (month: string) => void
  onDay: (date: string, routeId?: string) => void
  onDeploy: (selection: DeploymentSelection) => void
}) {
  const trpc = useTRPC()
  const [todayJump, setTodayJump] = useState(0)
  const outcomes = useQuery({
    ...trpc.routes.runOutcomes.queryOptions({ ...scope.input, month }),
    enabled: scope.enabled,
    refetchInterval: (query) =>
      query.state.data?.some((r) => r.state === 'pending') ? 10000 : 60000,
  })
  const byRun = new Map(
    outcomes.data?.map((run) => [
      run.saved_route_id + run.occurrence_date,
      run,
    ]),
  )
  const data = useQuery({
    refetchInterval: outcomes.data?.some((r) => r.state === 'pending')
      ? 10000
      : 60000,
    ...trpc.routes.deploymentMonth.queryOptions({ ...scope.input, month }),
    enabled: scope.enabled,
  })
  const entries =
    data.data?.entries.filter(
      (entry) => !savedRouteId || entry.savedRouteId === savedRouteId,
    ) ?? []
  const ids = new Set(entries.map((e) => e.routeId))
  return (
    <section aria-label="Route deployment calendar" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="crm-display text-2xl font-semibold">
          {fmtDate(month, { month: 'long', year: 'numeric' })}
        </h2>
        <div className="flex items-center gap-2">
          <IconBtn
            icon={ChevronLeft}
            tone="outline"
            label="Previous month"
            onClick={() => onMonthChange(shiftMonth(month, -1))}
            disabled={month === '0001-01-01'}
          />
          <Btn
            variant="outline"
            size="sm"
            onClick={() => {
              onMonthChange(startOfMonth(today))
              setTodayJump((current) => current + 1)
            }}
          >
            Today
          </Btn>
          <IconBtn
            icon={ChevronRight}
            tone="outline"
            label="Next month"
            onClick={() => onMonthChange(shiftMonth(month, 1))}
            disabled={month === '9999-12-01'}
          />
        </div>
      </div>
      {data.isPending && (
        <p role="status" className="py-4 text-sm text-(--ink-3)">
          Loading calendar…
        </p>
      )}
      {data.isError && (
        <Alert
          tone="danger"
          title="Couldn’t load the calendar"
          action={
            <Btn
              variant="outline"
              size="sm"
              onClick={() => void data.refetch()}
            >
              Retry
            </Btn>
          }
        >
          {data.error.message}
        </Alert>
      )}
      {outcomes.isError && (
        <Alert
          title="Couldn’t load publication progress"
          tone="danger"
          action={<Btn onClick={() => void outcomes.refetch()}>Retry</Btn>}
        >
          {outcomes.error.message}
        </Alert>
      )}
      {data.data && (
        <MonthGrid
          singleRoute={!!savedRouteId}
          {...controls}
          key={`${month}:${todayJump}`}
          month={month}
          today={today}
          data={{
            routes: data.data.routes.filter(
              (r) => !savedRouteId || ids.has(r.routeId),
            ),
            entries: entries.map((entry) => ({
              ...entry,
              outcome: entry.occurrenceDate
                ? byRun.get(entry.savedRouteId + entry.occurrenceDate)
                : undefined,
            })),
          }}
          scope={scope}
          onDay={onDay}
          onDeploy={onDeploy}
        />
      )}
    </section>
  )
}

const indicators = {
  Actual: ['●', 'bg-emerald-100 text-emerald-900'],
  Projected: ['○', 'bg-violet-100 text-violet-900'],
  Moved: ['→', 'bg-sky-100 text-sky-900'],
  Skipped: ['−', 'bg-zinc-200 text-zinc-800'],
  Problem: ['!', 'bg-amber-100 text-amber-950'],
} as const
type Indicator = keyof typeof indicators
function indicator(entry: Projection): Indicator {
  if (entry.status === 'skipped') return 'Skipped'
  if (
    entry.status === 'changed' ||
    (entry.status === 'projected' &&
      entry.outcome &&
      ['held', 'failed', 'empty'].includes(entry.outcome.state))
  )
    return 'Problem'
  if (entry.occurrenceDate && entry.occurrenceDate !== entry.date)
    return 'Moved'
  return entry.status === 'projected' && entry.outcome?.state !== 'published'
    ? 'Projected'
    : 'Actual'
}
function Marker({ kind }: { kind: Indicator }) {
  const [symbol, tone] = indicators[kind]
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-4 items-center justify-center rounded-full text-xs font-bold',
        tone,
      )}
    >
      {symbol}
    </span>
  )
}
function MonthGrid({
  singleRoute,
  month,
  today,
  data,
  scope,
  onDay,
  onDeploy,
  ...controls
}: CalendarControls & {
  singleRoute: boolean
  month: string
  today: string
  data: Omit<DeploymentMonth, 'entries'> & { entries: Array<Projection> }
  scope: OrgScope
  onDay: (date: string, routeId?: string) => void
  onDeploy: (selection: DeploymentSelection) => void
}) {
  const [localDate, setSelected] = useState(
    month === startOfMonth(today) ? today : month,
  )
  const selected = controls.selectedDate ?? localDate
  const [localOverride, setLocalOverride] = useState<{
    entry: Projection
    action: RunAction
  }>()
  function setOverride(next: { entry: Projection; action: RunAction }) {
    if (controls.onAction)
      controls.onAction(
        { action: next.action, key: projectionKey(next.entry) },
        next.entry.savedRouteId,
        next.entry.date,
      )
    else setLocalOverride(next)
  }
  const first = new Date(`${month}T00:00:00Z`)
  const last = new Date(first)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  const firstWeekday = (first.getUTCDay() + 6) % 7
  const daysInMonth = last.getUTCDate()
  const cells = Array.from(
    { length: Math.ceil((firstWeekday + daysInMonth) / 7) * 7 },
    (_, index) => index - firstWeekday + 1,
  )
  const entriesByDay = new Map<string, Array<Projection>>()
  const routesByDay = new Map<string, DeploymentMonth['routes']>()
  for (const entry of data.entries) {
    const entries = entriesByDay.get(entry.date) ?? []
    entries.push(entry)
    entriesByDay.set(entry.date, entries)
  }
  for (const route of data.routes) {
    const routes = routesByDay.get(route.date) ?? []
    routes.push(route)
    routesByDay.set(route.date, routes)
  }
  const selectedEntries = entriesByDay.get(selected) ?? []
  const request = controls.request
  const requested =
    request &&
    selectedEntries.find((e) => {
      if (projectionKey(e) !== request.key) return false
      if (request.action === 'retry')
        return (
          e.date >= today &&
          e.status === 'projected' &&
          !!e.outcome &&
          ['failed', 'empty', 'held'].includes(e.outcome.state)
        )
      if (request.action === 'restore')
        return (
          !e.deploymentId &&
          (e.status === 'skipped' ||
            (e.status === 'projected' &&
              !!e.occurrenceDate &&
              e.occurrenceDate !== e.date))
        )
      if (!e.occurrenceDate) return false
      if (e.status === 'projected') return request.action !== 'remove'
      return (
        !!e.deploymentId &&
        e.date > today &&
        (e.status === 'published' || e.status === 'covered') &&
        data.routes.some(
          (r) => r.routeId === e.routeId && r.status === 'published',
        )
      )
    })
  const override = requested
    ? { entry: requested, action: request.action }
    : localOverride
  const linked = new Set(selectedEntries.map((entry) => entry.routeId))
  const selectedRoutes = (routesByDay.get(selected) ?? []).filter(
    (route) => !linked.has(route.routeId),
  )
  const dailyRoutes = new Map(
    data.routes.map((route) => [route.routeId, route]),
  )

  return (
    <>
      {singleRoute && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs sm:hidden">
          {(Object.keys(indicators) as Array<Indicator>).map((kind) => (
            <span key={kind} className="flex items-center gap-1">
              <Marker kind={kind} />
              {kind}
            </span>
          ))}
        </div>
      )}
      <div className="overflow-hidden rounded-2xl border border-(--line) bg-(--paper)">
        <div
          className="grid grid-cols-7 border-b border-(--line) bg-(--sage)/45"
          aria-hidden="true"
        >
          {dayNames.map((day) => (
            <span
              key={day}
              className="py-2 text-center text-xs font-semibold text-(--ink-3)"
            >
              {day}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px bg-(--line)">
          {cells.map((dayNumber) => {
            if (dayNumber < 1 || dayNumber > daysInMonth)
              return (
                <div
                  className="min-h-12 bg-(--cream)/75 sm:min-h-24"
                  key={dayNumber}
                />
              )
            const day = `${month.slice(0, 8)}${String(dayNumber).padStart(2, '0')}`
            const entries = entriesByDay.get(day) ?? []
            const linkedRoutes = new Set(entries.map((entry) => entry.routeId))
            const routes = (routesByDay.get(day) ?? []).filter(
              (route) => !linkedRoutes.has(route.routeId),
            )
            const count = entries.length + routes.length
            const needsReview = entries.some(
              (entry) =>
                entry.status === 'projected' &&
                entry.outcome &&
                ['held', 'failed'].includes(entry.outcome.state),
            )
            const cards = [
              ...entries.map((entry) => ({
                key: projectionKey(entry),
                name: entry.name,
                label: runLabel(entry),
              })),
              ...routes.map((route) => ({
                key: route.routeId,
                name: route.crewName,
                label: labels[route.status][0],
              })),
            ]
            return (
              <button
                key={day}
                type="button"
                aria-label={`${fmtLongDate(day)}${count ? ', ' + cards.map((c) => c.label).join(', ') : ''}${count ? `, ${count} ${count === 1 ? 'route' : 'routes'}` : ''}`}
                aria-current={day === today ? 'date' : undefined}
                aria-pressed={day === selected}
                onClick={() =>
                  controls.onSelectDate
                    ? controls.onSelectDate(day)
                    : setSelected(day)
                }
                className={cn(
                  'min-h-12 min-w-0 cursor-pointer px-1 py-1.5 text-center outline-none hover:bg-(--sage) focus-visible:relative focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--leaf-600) sm:min-h-24 sm:px-2 sm:text-left',
                  needsReview && 'border-b-2 border-amber-600',
                  day === selected ? 'bg-(--sage)' : 'bg-(--paper)',
                )}
              >
                <span
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold',
                    day === today && 'bg-(--leaf-900) text-(--cream)',
                  )}
                >
                  {dayNumber}
                </span>
                {singleRoute && count > 0 && (
                  <span className="mt-1 flex flex-wrap justify-center gap-0.5 sm:hidden">
                    {[...new Set(entries.map(indicator))].map((kind) => (
                      <Marker key={kind} kind={kind} />
                    ))}
                  </span>
                )}
                {!singleRoute && count > 0 && (
                  <span
                    aria-hidden="true"
                    className="block text-[10px] font-semibold text-(--leaf-700) sm:hidden"
                  >
                    {count}
                  </span>
                )}
                <div
                  aria-hidden="true"
                  className="mt-1 hidden space-y-0.5 sm:block"
                >
                  {singleRoute
                    ? entries.slice(0, 2).map((entry) => (
                        <span
                          key={projectionKey(entry)}
                          className={cn(
                            'block rounded-md px-1 py-1 text-[11px] font-semibold leading-tight wrap-anywhere',
                            indicators[indicator(entry)][1],
                          )}
                        >
                          {runLabel(entry)}
                        </span>
                      ))
                    : cards.slice(0, 2).map((card) => (
                        <span
                          key={card.key}
                          className="block truncate rounded-md border border-(--line) px-1 py-0.5 text-[10px] leading-tight"
                        >
                          <span className="font-semibold">{card.name}</span> ·{' '}
                          {card.label}
                        </span>
                      ))}
                  {count > 2 && (
                    <span className="block px-1 text-[10px] text-(--ink-3)">
                      +{count - 2} more
                    </span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </div>
      <section
        aria-label="Selected day agenda"
        className="rounded-2xl border border-(--line) bg-(--paper) p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="crm-display text-lg font-semibold">
            {fmtLongDate(selected)}
          </h3>
          <Btn size="sm" variant="outline" onClick={() => onDay(selected)}>
            Open daily board
          </Btn>
        </div>
        {selectedEntries.length === 0 && selectedRoutes.length === 0 ? (
          <p className="pt-3 text-sm text-(--ink-3)">
            No projected or daily routes for this date.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-(--line)">
            {selectedEntries.map((entry) => {
              const run =
                entry.status === 'projected' ? entry.outcome : undefined
              const dailyRoute = entry.routeId
                ? dailyRoutes.get(entry.routeId)
                : undefined
              const routeStatus = dailyRoute?.status
              const canReview =
                entry.canReview &&
                routeStatus !== 'in_progress' &&
                routeStatus !== 'completed' &&
                (entry.status === 'changed' ||
                  (entry.occurrenceDate &&
                    (entry.status === 'draft' ||
                      entry.status === 'published' ||
                      entry.status === 'covered')))
              return (
                <li
                  key={projectionKey(entry)}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-sm">{entry.name}</strong>
                      <Badge tone={labels[entry.status][1]}>
                        {labels[entry.status][0]}
                      </Badge>
                      {routeStatus && routeStatus !== entry.status && (
                        <Badge tone={labels[routeStatus][1]}>
                          {labels[routeStatus][0]}
                        </Badge>
                      )}
                    </div>
                    {run && (
                      <p className="mt-1 text-sm text-(--ink-2)">
                        {runLabels[run.state]} · Attempts {run.attempts}
                        {run.reason && ' · ' + run.reason.replaceAll('_', ' ')}
                        {run.state === 'held' &&
                          '. Review the daily board or deploy manually.'}
                      </p>
                    )}
                    {entry.occurrenceDate &&
                      entry.occurrenceDate !== entry.date && (
                        <p className="mt-1 text-xs text-(--ink-3)">
                          Moved from {fmtDate(entry.occurrenceDate)}
                        </p>
                      )}
                    {dailyRoute && (
                      <p className="mt-1 text-xs text-(--ink-3)">
                        {dailyRoute.crewName}
                      </p>
                    )}
                  </div>
                  <fieldset
                    disabled={controls.readOnly || !!override}
                    className="flex flex-wrap gap-2"
                  >
                    {run &&
                      ['failed', 'empty', 'held'].includes(run.state) &&
                      entry.date >= today && (
                        <Btn
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setOverride({ entry, action: 'retry' })
                          }
                        >
                          Retry publication
                        </Btn>
                      )}
                    {entry.occurrenceDate &&
                      entry.deploymentId &&
                      (entry.status === 'published' ||
                        entry.status === 'covered') &&
                      entry.date > today &&
                      routeStatus === 'published' && (
                        <>
                          <Btn
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setOverride({ entry, action: 'move' })
                            }
                          >
                            Move run
                          </Btn>
                          <Btn
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setOverride({ entry, action: 'skip' })
                            }
                          >
                            Skip run
                          </Btn>
                          <Btn
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setOverride({ entry, action: 'remove' })
                            }
                          >
                            Remove stops
                          </Btn>
                        </>
                      )}
                    {entry.status === 'projected' ? (
                      <>
                        {entry.occurrenceDate && (
                          <>
                            <Btn
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setOverride({ entry, action: 'skip' })
                              }
                            >
                              Skip
                            </Btn>
                            <Btn
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setOverride({ entry, action: 'move' })
                              }
                            >
                              Move
                            </Btn>
                            {entry.occurrenceDate !== entry.date && (
                              <Btn
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setOverride({ entry, action: 'restore' })
                                }
                              >
                                Restore original date
                              </Btn>
                            )}
                          </>
                        )}
                        <Btn
                          size="sm"
                          onClick={() =>
                            onDeploy({
                              id: entry.savedRouteId,
                              name: entry.name,
                              date: entry.date,
                              occurrenceDate: entry.occurrenceDate ?? undefined,
                            })
                          }
                        >
                          Deploy
                        </Btn>
                      </>
                    ) : entry.status === 'skipped' ? (
                      entry.deploymentId ? null : (
                        <Btn
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setOverride({ entry, action: 'restore' })
                          }
                        >
                          Restore run
                        </Btn>
                      )
                    ) : (
                      <>
                        {canReview && (
                          <Btn
                            size="sm"
                            onClick={() =>
                              onDeploy({
                                id: entry.savedRouteId,
                                name: entry.name,
                                date: entry.date,
                                occurrenceDate:
                                  entry.occurrenceDate ?? undefined,
                                crewId: entry.crewId ?? undefined,
                              })
                            }
                          >
                            Review deployment
                          </Btn>
                        )}
                        <Btn
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            onDay(entry.date, entry.routeId ?? undefined)
                          }
                        >
                          Open daily route
                        </Btn>
                      </>
                    )}
                  </fieldset>
                </li>
              )
            })}
            {selectedRoutes.map((route) => (
              <li
                key={route.routeId}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm">{route.crewName}</strong>
                  <Badge tone={labels[route.status][1]}>
                    {labels[route.status][0]}
                  </Badge>
                </div>
                <Btn
                  size="sm"
                  variant="outline"
                  onClick={() => onDay(route.date, route.routeId)}
                >
                  Open daily route
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </section>
      {request && !override && (
        <p>Run no longer available. Refresh the calendar.</p>
      )}
      {override && !controls.readOnly && (
        <OccurrenceDialog
          {...override}
          scope={scope}
          key={projectionKey(override.entry) + override.action}
          onClose={controls.onDismiss ?? (() => setLocalOverride(undefined))}
        />
      )}
    </>
  )
}

function projectionKey(entry: Projection) {
  return (
    entry.deploymentId ??
    `${entry.savedRouteId}-${entry.occurrenceDate ?? entry.date}`
  )
}

function OccurrenceDialog({
  entry,
  action,
  scope,
  onClose,
}: {
  entry: Projection
  action: RunAction
  scope: OrgScope
  onClose: () => void
}) {
  const id = useId()
  const headingRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    headingRef.current?.scrollIntoView({ block: 'center' })
  }, [])

  const trpc = useTRPC()
  const [date, setDate] = useState(entry.date)
  const invalidate = useInvalidateSavedRoutes(scope.input.organizationId)
  const [approvedDate, setApprovedDate] = useState('')
  const [remove, setRemove] = useState<Array<string>>([])
  const stops = useQuery({
    ...trpc.routes.publishedStops.queryOptions({
      ...scope.input,
      deploymentId: entry.deploymentId ?? '',
    }),
    enabled: scope.enabled && action === 'remove' && !!entry.deploymentId,
  })
  const published = !!entry.deploymentId
  const onSuccess = async () => {
    await invalidate({ date })
    onClose()
  }
  const change = useMutation(
    trpc.routes.setOccurrenceOverride.mutationOptions({ onSuccess }),
  )
  const edit = useMutation(
    trpc.routes.editPublishedRun.mutationOptions({ onSuccess }),
  )
  const retry = useMutation(trpc.routes.retryRun.mutationOptions({ onSuccess }))
  const override = action === 'retry' ? retry : published ? edit : change
  const title = {
    move: published ? 'Move published run' : 'Move projected run',
    skip: published ? 'Skip published run' : 'Skip projected run',
    restore: 'Restore projected run',
    remove: 'Remove selected stops',
    retry: 'Retry publication',
  }[action]
  const original = entry.occurrenceDate ?? entry.date
  return (
    <div ref={headingRef}>
      <RoutePanel
        title={title}
        footer={
          <>
            <Btn
              variant="outline"
              disabled={override.isPending}
              onClick={onClose}
            >
              Cancel
            </Btn>
            <Btn
              form={id}
              type="submit"
              disabled={
                override.isPending ||
                (action === 'remove' && (!remove.length || stops.isError)) ||
                (action === 'move' &&
                  (!date ||
                    (!published && date === original) ||
                    date === entry.date))
              }
            >
              {override.isPending ? 'Saving…' : title}
            </Btn>
          </>
        }
      >
        <form
          id={id}
          onSubmit={(event) => {
            event.preventDefault()
            if (override.isPending) return
            const run = {
              ...scope.input,
              savedRouteId: entry.savedRouteId,
              occurrenceDate: original,
              revision: entry.revision,
            }
            if (action === 'retry') retry.mutate(run)
            else if (published && action !== 'restore')
              edit.mutate({
                ...run,
                action:
                  action === 'move' && approvedDate === date
                    ? 'move_confirmed'
                    : action,
                date: action === 'move' ? date : undefined,
                remove: action === 'remove' ? remove : undefined,
              })
            else if (action !== 'remove')
              change.mutate({
                ...run,
                action,
                date: action === 'move' ? date : undefined,
              })
          }}
          className="space-y-4"
        >
          <p className="text-sm text-(--ink-2)">
            {entry.name} · {fmtLongDate(entry.date)}
            {entry.date !== original
              ? ' (originally ' + fmtLongDate(original) + ')'
              : ''}
            . This applies to this run only.
          </p>
          {(published || action === 'retry') && (
            <Alert tone="info" title="Crew visibility">
              {published
                ? 'The crew will see this change immediately. Removed stops are marked skipped.'
                : 'The crew will see eligible stops as soon as this run publishes.'}
            </Alert>
          )}
          {action === 'remove' && (
            <fieldset className="space-y-2">
              <legend>Select stops to skip</legend>
              {stops.isPending && <p role="status">Loading stops…</p>}
              {stops.error && (
                <Alert tone="danger" title="Couldn’t load stops">
                  {stops.error.message}
                </Alert>
              )}
              {stops.data?.length === 0 && <p>No linked stops.</p>}
              {stops.data?.map((stop) => (
                <label key={stop.id} className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={remove.includes(stop.id)}
                    onChange={(e) =>
                      setRemove(
                        e.target.checked
                          ? [...remove, stop.id]
                          : remove.filter((visitId) => visitId !== stop.id),
                      )
                    }
                  />
                  {stop.label}
                </label>
              ))}
            </fieldset>
          )}
          {action === 'move' && (
            <Field label="New date" htmlFor={`${id}-date`}>
              <TextInput
                id={`${id}-date`}
                type="date"
                required
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </Field>
          )}
          {published && action === 'move' && (
            <label>
              <input
                type="checkbox"
                checked={!!date && approvedDate === date}
                onChange={(e) => setApprovedDate(e.target.checked ? date : '')}
              />{' '}
              Allow services outside agreement dates for this run on {date} only
            </label>
          )}
          {override.isError && (
            <Alert
              tone="danger"
              title="Couldn’t change this run"
              action={
                override.error.data?.code === 'CONFLICT' ? (
                  <Btn
                    size="sm"
                    variant="outline"
                    onClick={() => void invalidate().then(onClose)}
                  >
                    Refresh calendar
                  </Btn>
                ) : undefined
              }
            >
              {override.error.message}
            </Alert>
          )}
        </form>
      </RoutePanel>
    </div>
  )
}
