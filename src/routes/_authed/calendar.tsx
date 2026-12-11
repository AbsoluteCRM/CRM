import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { CalendarPlus } from 'lucide-react'
import { useCallback, useState } from 'react'

import type {
  DayRoute,
  RouteStop,
  StopStatus,
  StopUpdate,
} from '#/components/calendar/mock-routes'
import { useRole } from '#/integrations/organization/use-role'
import {
  serviceNames,
  useJobBoard,
  useJobMutations,
} from '#/integrations/jobs/jobs'
import type { JobBoard, JobRow } from '#/integrations/jobs/jobs'
import { WeekCalendar } from '#/components/calendar/WeekCalendar'
import {
  addDays,
  startOfWeek,
  toISODate,
  todayISO,
} from '#/components/crm/format'
import JobFormModal from '#/components/crm/JobFormModal'
import PageShell from '#/components/crm/PageShell'
import { Alert, Btn } from '#/components/crm/ui'
import { toast } from '#/lib/toast'

export const Route = createFileRoute('/_authed/calendar')({
  validateSearch: (search: Record<string, unknown>): { new?: boolean } => ({
    new: search.new === true || search.new === 'true' ? true : undefined,
  }),
  component: RouteComponent,
})

const UNASSIGNED = { id: 'unassigned', name: 'Unassigned', color: '#a3ab9c' }
const DEFAULT_CREW_COLOR = '#2f7350'

function toStopStatus(status: JobRow['status']): StopStatus {
  if (status === 'completed') return 'completed'
  if (status === 'in_progress') return 'in-progress'
  return 'scheduled'
}

/** Visits that belong on a day's routes: not cancelled, skipped or missed. */
const onRoute = (r: JobRow) =>
  r.status !== 'cancelled' && r.status !== 'skipped' && r.status !== 'no_show'

/** Shapes a week of visits into the calendar's days of routes. */
function weekRoutes(
  board: JobBoard | undefined,
  loadedWeek: string,
  anchor: Date,
): Array<DayRoute> {
  const monday = startOfWeek(toISODate(anchor))
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i)
    if (!board || monday !== loadedWeek) return { date, stops: [] }
    const stops = board.rows
      .filter((r) => r.date === date && onRoute(r))
      .map((r): RouteStop => {
        const crew = board.crews.find((c) => c.id === r.crewId)
        return {
          id: r.id,
          time: r.start,
          customer: r.clientName,
          address: [r.address, r.city, r.region, 'Canada']
            .filter(Boolean)
            .join(', '),
          jobType: serviceNames(r),
          status: toStopStatus(r.status),
          durationMinutes: r.durationMinutes,
          notes: r.notes || undefined,
          location: r.location,
          crew: crew
            ? {
                id: crew.id,
                name: crew.name,
                color: crew.color ?? DEFAULT_CREW_COLOR,
              }
            : UNASSIGNED,
        }
      })
    return { date, stops }
  })
}

function RouteComponent() {
  const access = useRole()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const manage = access.can('manageJobs')
  const [creating, setCreating] = useState(!!search.new && manage)
  const [week, setWeek] = useState(() => startOfWeek(todayISO()))
  const board = useJobBoard({ from: week, to: addDays(week, 6) })
  const jobs = useJobMutations()
  const data = board.data

  const getWeekRoutes = useCallback(
    (anchor: Date) => weekRoutes(data, week, anchor),
    [data, week],
  )

  /** Saves an "Update" from a stop card to the visit. */
  const updateStop = async (stop: RouteStop, u: StopUpdate) => {
    const row = data?.rows.find((r) => r.id === stop.id)
    if (!row) return false
    if (manage) {
      const change: {
        date?: string
        start?: string
        durationMinutes?: number
      } = {}
      if (u.date !== row.date) change.date = u.date
      if (u.time !== row.start) change.start = u.time
      if (u.durationMinutes !== row.durationMinutes) {
        change.durationMinutes = u.durationMinutes
      }
      if (Object.keys(change).length) {
        if (!(await jobs.reschedule(row.id, change))) return false
      }
      if (u.notes !== row.notes) {
        if (!(await jobs.updateNotes(row.jobId, u.notes))) return false
      }
    }
    if (u.status !== toStopStatus(row.status)) {
      // Completing from the calendar never writes or blanks completion notes.
      if (u.status === 'completed') return jobs.complete(row.id)
      if (u.status === 'in-progress') return jobs.start(row.id)
      toast('A job that has started can’t go back to scheduled.', 'warning')
      return false
    }
    return true
  }

  const closeCreate = () => {
    setCreating(false)
    if (search.new) navigate({ to: '/calendar', search: {} })
  }

  return (
    <PageShell
      kicker="Scheduling & dispatch"
      title="Calendar"
      subtitle={
        manage
          ? 'Pick a day to see each crew’s route in driving order. Update any stop to change its status, time, or notes.'
          : 'Your crew’s published routes for each day. Update stops as you work through them.'
      }
      actions={
        manage && (
          <Btn icon={CalendarPlus} onClick={() => setCreating(true)}>
            New job
          </Btn>
        )
      }
    >
      {board.error && (
        <Alert tone="danger" title="Couldn’t load this week" className="mb-4">
          {board.error.message}
        </Alert>
      )}
      {board.isLoading && (
        <p className="mb-3 text-xs text-(--ink-3)">Loading this week…</p>
      )}
      <WeekCalendar
        depot={data?.crews.find((c) => c.yard)?.yard ?? null}
        getWeekRoutes={getWeekRoutes}
        onWeekChange={(anchor) => setWeek(startOfWeek(toISODate(anchor)))}
        onUpdateStop={updateStop}
        canReschedule={manage}
        canEditNotes={manage}
        completeHint="Marking a job complete records it as done. Invoicing is separate."
      />
      {creating && manage && <JobFormModal open onClose={closeCreate} />}
    </PageShell>
  )
}
