import { useInfiniteQuery } from '@tanstack/react-query'
import { ClipboardList, Plus } from 'lucide-react'
import { useState } from 'react'

import { fmtDate } from '#/components/crm/format'
import { Alert, Badge, Btn, SearchInput, Segmented } from '#/components/crm/ui'
import type { Crew } from '#/integrations/crews/crews'
import type { OrgScope } from '#/integrations/routes/routes'
import type { Schedule } from '#/integrations/routes/saved-routes'
import { useTRPC } from '#/integrations/trpc/react'

const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function scheduleLabel(schedule: Schedule) {
  if (schedule.cadence === 'monthly') return `Monthly, day ${schedule.monthDay}`
  const days = schedule.weekdays.map((day) => dayNames[day - 1]).join(', ')
  const interval = schedule.cadence === 'weekly' ? 'Weekly' : 'Every other week'
  return days ? `${interval} on ${days}` : interval
}

export function SavedRoutesList({
  scope,
  crews,
  onEdit,
  onDeploy,
}: {
  scope: OrgScope
  crews: Array<Crew>
  onEdit: (id?: string) => void
  onDeploy: (id: string, name: string) => void
}) {
  const trpc = useTRPC()
  const [type, setType] = useState<'all' | 'as_needed' | 'recurring'>('all')
  const [search, setSearch] = useState('')
  const definitions = useInfiniteQuery({
    ...trpc.routes.savedList.infiniteQueryOptions(
      { ...scope.input, search: search.trim().slice(0, 120), type },
      { getNextPageParam: (last) => last.nextCursor ?? undefined },
    ),
    enabled: scope.enabled,
  })
  const items = definitions.data?.pages.flatMap((page) => page.items) ?? []
  const filtered = type !== 'all' || !!search.trim()

  return (
    <section aria-label="Saved routes" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Segmented
            className="max-w-full overflow-x-auto"
            options={[
              { value: 'all', label: 'All' },
              { value: 'as_needed', label: 'As needed' },
              { value: 'recurring', label: 'Recurring' },
            ]}
            value={type}
            onChange={setType}
          />
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search saved routes"
          />
        </div>
        <Btn icon={Plus} onClick={() => onEdit()}>
          Create saved route
        </Btn>
      </div>
      {definitions.isPending && (
        <p role="status" className="py-6 text-sm text-(--ink-3)">
          Loading saved routes…
        </p>
      )}
      {definitions.isError && (
        <Alert
          tone="danger"
          title="Couldn’t load saved routes"
          action={
            <Btn
              size="sm"
              variant="outline"
              onClick={() => void definitions.refetch()}
            >
              Retry
            </Btn>
          }
        >
          {definitions.error.message}
        </Alert>
      )}
      {definitions.isSuccess && items.length === 0 && (
        <div className="flex flex-col items-center rounded-2xl border border-(--line) bg-(--paper) px-4 py-12 text-center">
          <ClipboardList
            aria-hidden
            className="mb-3 size-7 text-(--leaf-700)"
          />
          <h2 className="font-semibold">
            {filtered ? 'No matching saved routes' : 'No saved routes yet'}
          </h2>
          <p className="mt-1 text-sm text-(--ink-3)">
            {filtered
              ? 'Try another search or choose a different filter.'
              : 'Create a saved route to reuse an ordered list of service jobs.'}
          </p>
        </div>
      )}
      {items.length > 0 && (
        <ul className="grid gap-3 lg:grid-cols-2">
          {items.map((definition) => {
            const crew = crews.find(
              (item) =>
                item.id === definition.defaultCrewId && !item.disabled_at,
            )
            const schedule = definition.schedule
            return (
              <li
                className="rounded-2xl border border-(--line) bg-(--paper) p-4 sm:p-5"
                key={definition.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="crm-display text-lg font-semibold break-words">
                      {definition.name}
                    </h2>
                    <p className="mt-1 text-sm text-(--ink-3)">
                      {definition.stopCount}{' '}
                      {definition.stopCount === 1 ? 'stop' : 'stops'}
                      {crew ? ` · Default crew: ${crew.name}` : ''}
                    </p>
                  </div>
                  <Badge tone={schedule ? 'violet' : 'gray'}>
                    {schedule ? 'Recurring' : 'As needed'}
                  </Badge>
                </div>
                {schedule && (
                  <p className="mt-3 text-sm text-(--ink-2)">
                    {scheduleLabel(schedule)} ·{' '}
                    {fmtDate(schedule.startDate, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                    })}
                    {schedule.endDate
                      ? ` to ${fmtDate(schedule.endDate, { year: 'numeric', month: 'short', day: 'numeric' })}`
                      : ' onward'}{' '}
                    ·{' '}
                    {schedule.publishMode === 'full'
                      ? 'Auto-publish full range'
                      : schedule.publishMode === 'rolling'
                        ? 'Auto-publish ' + schedule.leadDays + ' days ahead'
                        : 'Manual publication'}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Btn
                    variant="outline"
                    size="sm"
                    aria-label={`Manage ${definition.name}`}
                    onClick={() => onEdit(definition.id)}
                  >
                    Manage
                  </Btn>
                  <Btn
                    size="sm"
                    aria-label={`Deploy ${definition.name}`}
                    onClick={() => onDeploy(definition.id, definition.name)}
                  >
                    Deploy
                  </Btn>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {definitions.hasNextPage && (
        <Btn
          variant="outline"
          disabled={definitions.isFetchingNextPage}
          onClick={() => void definitions.fetchNextPage()}
        >
          {definitions.isFetchingNextPage ? 'Loading…' : 'Show more routes'}
        </Btn>
      )}
    </section>
  )
}
