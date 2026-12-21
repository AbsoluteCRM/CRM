import {
  addWeeks,
  endOfWeek,
  format,
  isToday,
  parseISO,
  startOfWeek,
} from 'date-fns'
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from 'lucide-react'
import { useMemo, useState } from 'react'

import { endTime, fmtDuration, fmtTime } from '#/components/crm/format'
import { Btn, Card, IconBtn, Segmented } from '#/components/crm/ui'
import { toast } from '#/lib/toast'
import { cn } from '#/lib/utils'
import RouteMap from '#/components/crm/RouteMap'
import { toVisitStops } from '#/components/crm/route'
import type { JobCrew, JobRow } from '#/integrations/jobs/model'
import type { LonLat } from '#/lib/map/geo'
import { RouteStopsGrid } from './RouteStopsGrid'
import { STATUS_LABEL, StopUpdateModal } from './StopUpdateModal'
import type { CalendarDay, StopUpdate } from './types'
import { describeVisit, stopStatus } from './visit'

type Crew = Pick<JobCrew, 'id' | 'name' | 'color'>

const UNASSIGNED = { id: 'unassigned', name: 'Unassigned', color: '#a3ab9c' }
const DEFAULT_CREW_COLOR = '#2f7350'

/** The crew a visit is shown under, "Unassigned" when it has none. */
function crewOf(job: JobRow, crews: Array<Crew>) {
  const crew = crews.find((c) => c.id === job.crewId)
  return crew
    ? {
        id: crew.id,
        name: crew.name,
        color: crew.color ?? DEFAULT_CREW_COLOR,
      }
    : UNASSIGNED
}

/** The crews with visits, in the order they first appear. */
function crewsOf(visits: Array<JobRow>, crews: Array<Crew>) {
  return [
    ...new Map(
      visits.map((v) => crewOf(v, crews)).map((c) => [c.id, c]),
    ).values(),
  ]
}

export function WeekCalendar({
  initialDate,
  depot,
  crews,
  getWeekRoutes,
  onUpdateStop,
  onWeekChange,
  canReschedule = true,
  canEditNotes = true,
  completeHint,
}: {
  initialDate?: Date
  /** The yard, drawn on the route map as the start and end of each route. */
  depot?: LonLat | null
  /** Every crew, to name and colour each visit's route. */
  crews: Array<Crew>
  getWeekRoutes: (weekAnchor: Date) => Array<CalendarDay>
  /**
   * Persists an "Update" from a stop card. Resolves false when the save
   * failed: the modal then stays open and no success toast shows.
   */
  onUpdateStop: (job: JobRow, update: StopUpdate) => Promise<boolean>
  /** Called with the new anchor date when the week changes, to load it. */
  onWeekChange?: (weekAnchor: Date) => void
  canReschedule?: boolean
  canEditNotes?: boolean
  completeHint?: string
}) {
  const [anchor, setAnchor] = useState(() => initialDate ?? new Date())
  const [selected, setSelected] = useState<string | null>(null)
  const [crewId, setCrewId] = useState<string | null>(null)
  const [editing, setEditing] = useState<{
    job: JobRow
    date: string
  } | null>(null)

  const days = useMemo(
    () =>
      getWeekRoutes(anchor).map((d) => ({
        ...d,
        visits: [...d.visits].sort((a, b) => a.start.localeCompare(b.start)),
      })),
    [anchor, getWeekRoutes],
  )

  const weekStart = startOfWeek(anchor, { weekStartsOn: 1 })
  const weekEnd = endOfWeek(anchor, { weekStartsOn: 1 })
  const selectedDay = days.find((d) => d.date === selected)

  // One route per crew.
  const selectedCrews = crewsOf(selectedDay?.visits ?? [], crews)
  const activeCrew =
    selectedCrews.find((c) => c.id === crewId) ?? selectedCrews.at(0)
  const routeStops =
    selectedDay && activeCrew
      ? selectedDay.visits.filter((v) => crewOf(v, crews).id === activeCrew.id)
      : []
  const lastStop = routeStops.at(-1)
  const workMinutes = routeStops.reduce((s, x) => s + x.durationMinutes, 0)
  const done = routeStops.filter((s) => s.status === 'completed').length

  const moveTo = (next: Date) => {
    setAnchor(next)
    setSelected(null)
    onWeekChange?.(next)
  }
  const shiftWeek = (n: number) => moveTo(addWeeks(anchor, n))

  const save = async (job: JobRow, fromDate: string, update: StopUpdate) => {
    if (!(await onUpdateStop(job, update))) return
    setEditing(null)
    if (update.date !== fromDate) {
      toast(
        `${job.clientName} moved to ${format(parseISO(update.date), 'EEE, MMM d')} at ${fmtTime(update.time)}`,
      )
    } else if (update.status !== stopStatus(job.status)) {
      toast(
        `${job.clientName} marked ${STATUS_LABEL[update.status].toLowerCase()}`,
      )
    } else {
      toast(`${job.clientName} updated`)
    }
  }

  return (
    <div className="flex w-full flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="crm-display text-xl font-semibold text-(--ink)">
          {format(weekStart, 'MMM d')} – {format(weekEnd, 'MMM d, yyyy')}
        </h2>
        <div className="flex items-center gap-1">
          <IconBtn
            icon={ChevronLeft}
            label="Previous week"
            tone="outline"
            onClick={() => shiftWeek(-1)}
          />
          <Btn
            variant="outline"
            size="sm"
            onClick={() => moveTo(new Date())}
            className="rounded-xl border-(--line-2) bg-(--paper) text-(--ink-2) shadow-sm hover:border-(--leaf-500) hover:bg-(--sage) hover:text-(--ink)"
          >
            Today
          </Btn>
          <IconBtn
            icon={ChevronRight}
            label="Next week"
            tone="outline"
            onClick={() => shiftWeek(1)}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {days.map((day) => {
          const date = parseISO(day.date)
          const count = day.visits.length
          const active = selected === day.date
          const dayCrews = crewsOf(day.visits, crews)
          return (
            <button
              key={day.date}
              type="button"
              aria-pressed={active}
              disabled={count === 0}
              onClick={() => {
                setSelected(day.date)
                setCrewId(null)
              }}
              className={cn(
                'cursor-pointer rounded-[20px] border p-4 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50',
                active
                  ? 'border-(--leaf-900) bg-(--leaf-900) text-(--cream) shadow-[0_12px_28px_-14px_rgba(17,48,31,0.7)]'
                  : 'border-(--line) bg-(--paper) text-(--ink) hover:-translate-y-0.5 hover:border-(--leaf-500) disabled:hover:translate-y-0 disabled:hover:border-(--line)',
                isToday(date) && !active && 'ring-2 ring-(--lime)',
              )}
            >
              <div
                className={cn(
                  'flex items-center justify-between text-[11px] font-bold tracking-wider uppercase',
                  active ? 'text-(--lime)' : 'text-(--ink-3)',
                )}
              >
                {format(date, 'EEE')}
                {isToday(date) && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-px text-[10px] tracking-normal normal-case',
                      active
                        ? 'bg-(--lime) text-(--leaf-950)'
                        : 'bg-(--lime-200) text-(--leaf-900)',
                    )}
                  >
                    Today
                  </span>
                )}
              </div>
              <div className="crm-display mt-1 text-3xl leading-none font-semibold">
                {format(date, 'd')}
              </div>
              <div
                className={cn(
                  'mt-3 text-[13px] font-semibold',
                  active ? 'text-(--cream)/80' : 'text-(--ink-2)',
                )}
              >
                {count === 0
                  ? 'No jobs'
                  : `${count} ${count === 1 ? 'job' : 'jobs'}`}
              </div>
              {dayCrews.length > 0 && (
                <div className="mt-2 flex gap-1" aria-hidden="true">
                  {dayCrews.map((c) => (
                    <span
                      key={c.id}
                      className="size-2 rounded-full"
                      style={{ background: c.color }}
                    />
                  ))}
                </div>
              )}
            </button>
          )
        })}
      </div>

      {selectedDay ? (
        <section aria-label="Route stops" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[15px] font-bold text-(--ink)">
                {format(parseISO(selectedDay.date), 'EEEE, MMMM d')}
                {activeCrew && ` · ${activeCrew.name}`}
              </h3>
              <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-(--ink-3)">
                <Clock className="size-3.5" />
                {routeStops.length} stops · {fmtDuration(workMinutes)} on site
                {lastStop &&
                  ` · done by ~${fmtTime(endTime(lastStop.start, lastStop.durationMinutes))}`}
                {` · ${done}/${routeStops.length} complete`}
              </p>
            </div>
            {selectedCrews.length > 1 && activeCrew && (
              <div className="crm-scroll max-w-full overflow-x-auto">
                <Segmented
                  size="sm"
                  value={activeCrew.id}
                  onChange={setCrewId}
                  options={selectedCrews.map((c) => ({
                    value: c.id,
                    label: (
                      <span className="flex items-center gap-1.5">
                        <span
                          className="size-2 rounded-full"
                          style={{ background: c.color }}
                        />
                        {c.name}
                      </span>
                    ),
                    count: selectedDay.visits.filter(
                      (v) => crewOf(v, crews).id === c.id,
                    ).length,
                  }))}
                />
              </div>
            )}
          </div>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="xl:sticky xl:top-4 xl:h-[560px] xl:self-start">
              {activeCrew && (
                <RouteMap
                  fill
                  showLegs={false}
                  describe={describeVisit}
                  stops={toVisitStops(routeStops, depot ?? null)}
                  color={activeCrew.color}
                  depot={depot}
                />
              )}
            </div>
            <RouteStopsGrid
              stops={routeStops}
              color={activeCrew?.color ?? DEFAULT_CREW_COLOR}
              onUpdate={(job) => setEditing({ job, date: selectedDay.date })}
            />
          </div>
        </section>
      ) : (
        <Card className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-(--lime-100) text-(--leaf-700)">
            <CalendarDays className="size-6" />
          </span>
          <p className="text-base font-bold text-(--ink)">
            Select a day to see its route.
          </p>
          <p className="mt-1 max-w-sm text-sm text-(--ink-3)">
            Each crew’s stops are shown in driving order, with the map and an
            Update button on every stop.
          </p>
        </Card>
      )}

      {editing && (
        <StopUpdateModal
          job={editing.job}
          date={editing.date}
          canReschedule={canReschedule}
          canEditNotes={canEditNotes}
          completeHint={completeHint}
          onClose={() => setEditing(null)}
          onSave={(update) => save(editing.job, editing.date, update)}
        />
      )}
    </div>
  )
}
