import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'

import { fmtDate, fmtLongDate, startOfMonth } from '#/components/crm/format'
import {
  Alert,
  Badge,
  Btn,
  Field,
  IconBtn,
  Modal,
  TextInput,
} from '#/components/crm/ui'
import type { Tone } from '#/components/crm/ui'
import type { OrgScope } from '#/integrations/routes/routes'
import { useInvalidateSavedRoutes } from '#/integrations/routes/saved-routes'
import type { DeploymentMonth } from '#/integrations/routes/saved-routes'
import { useTRPC } from '#/integrations/trpc/react'
import { cn } from '#/lib/utils'

type Projection = DeploymentMonth['entries'][number]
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
  scope,
  month,
  today,
  onMonthChange,
  onDay,
  onDeploy,
}: {
  scope: OrgScope
  month: string
  today: string
  onMonthChange: (month: string) => void
  onDay: (date: string, routeId?: string) => void
  onDeploy: (selection: DeploymentSelection) => void
}) {
  const trpc = useTRPC()
  const [todayJump, setTodayJump] = useState(0)
  const data = useQuery({
    ...trpc.routes.deploymentMonth.queryOptions({ ...scope.input, month }),
    enabled: scope.enabled,
  })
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
      {data.data && (
        <MonthGrid
          key={`${month}:${todayJump}`}
          month={month}
          today={today}
          data={data.data}
          scope={scope}
          onDay={onDay}
          onDeploy={onDeploy}
        />
      )}
    </section>
  )
}

function MonthGrid({
  month,
  today,
  data,
  scope,
  onDay,
  onDeploy,
}: {
  month: string
  today: string
  data: DeploymentMonth
  scope: OrgScope
  onDay: (date: string, routeId?: string) => void
  onDeploy: (selection: DeploymentSelection) => void
}) {
  const [selected, setSelected] = useState(
    month === startOfMonth(today) ? today : month,
  )
  const [override, setOverride] = useState<{
    entry: Projection
    action: 'move' | 'skip' | 'restore'
  }>()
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
  const linked = new Set(selectedEntries.map((entry) => entry.routeId))
  const selectedRoutes = (routesByDay.get(selected) ?? []).filter(
    (route) => !linked.has(route.routeId),
  )
  const dailyRoutes = new Map(
    data.routes.map((route) => [route.routeId, route]),
  )

  return (
    <>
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
            const cards = [
              ...entries.map((entry) => ({
                key: projectionKey(entry),
                name: entry.name,
                status: entry.status,
              })),
              ...routes.map((route) => ({
                key: route.routeId,
                name: route.crewName,
                status: route.status,
              })),
            ]
            return (
              <button
                key={day}
                type="button"
                aria-label={`${fmtLongDate(day)}${count ? `, ${count} ${count === 1 ? 'route' : 'routes'}` : ''}`}
                aria-current={day === today ? 'date' : undefined}
                aria-pressed={day === selected}
                onClick={() => setSelected(day)}
                className={cn(
                  'min-h-12 min-w-0 cursor-pointer px-1 py-1.5 text-center outline-none hover:bg-(--sage) focus-visible:relative focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-(--leaf-600) sm:min-h-24 sm:px-2 sm:text-left',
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
                {count > 0 && (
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
                  {cards.slice(0, 2).map((card) => (
                    <span
                      key={card.key}
                      className="block truncate rounded-md border border-(--line) px-1 py-0.5 text-[10px] leading-tight"
                    >
                      <span className="font-semibold">{card.name}</span> ·{' '}
                      {labels[card.status][0]}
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
              const dailyRoute = entry.routeId
                ? dailyRoutes.get(entry.routeId)
                : undefined
              const routeStatus = dailyRoute?.status
              const canReview =
                !entry.archived &&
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
                  <div className="flex flex-wrap gap-2">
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
                      <Btn
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setOverride({ entry, action: 'restore' })
                        }
                      >
                        Restore run
                      </Btn>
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
                  </div>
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
      {override && (
        <OccurrenceDialog
          {...override}
          scope={scope}
          onClose={() => setOverride(undefined)}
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
  action: 'move' | 'skip' | 'restore'
  scope: OrgScope
  onClose: () => void
}) {
  const id = useId()
  const trpc = useTRPC()
  const [date, setDate] = useState(entry.date)
  const invalidate = useInvalidateSavedRoutes(scope.input.organizationId)
  const override = useMutation(
    trpc.routes.setOccurrenceOverride.mutationOptions({
      onSuccess: async () => {
        await invalidate()
        onClose()
      },
    }),
  )
  const title = {
    move: 'Move projected run',
    skip: 'Skip projected run',
    restore: 'Restore projected run',
  }[action]
  const original = entry.occurrenceDate ?? entry.date
  return (
    <Modal
      open
      title={title}
      onClose={() => {
        if (!override.isPending) onClose()
      }}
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
              (action === 'move' &&
                (!date || date === original || date === entry.date))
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
          override.mutate({
            ...scope.input,
            savedRouteId: entry.savedRouteId,
            occurrenceDate: original,
            revision: entry.revision,
            action,
            date: action === 'move' ? date : undefined,
          })
        }}
        className="space-y-4"
      >
        <p className="text-sm text-(--ink-2)">
          {entry.name} · {fmtLongDate(original)}. This applies to this run only.
        </p>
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
    </Modal>
  )
}
