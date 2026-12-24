import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { CircleCheck } from 'lucide-react'

import {
  Alert,
  Btn,
  Card,
  EmptyState,
  Segmented,
  ShowMore,
} from '#/components/crm/ui'
import { useTRPC } from '#/integrations/trpc/react'
import { cn } from '#/lib/utils'
import RowStatus from './RowStatus'

type Filter = 'all' | 'problems' | 'duplicates'

const HEADINGS = [
  ['Row', 'px-5'],
  ['Status', 'px-3'],
  ['Address', 'px-3'],
  ['City', 'px-3'],
  ['Province', 'px-3'],
  ['Postal code', 'px-3'],
  ['Packages', 'px-3 text-right'],
  ['Minutes', 'px-3 text-right'],
  ['Notes', 'px-5'],
] as const

/** A list's rows, 100 at a time. */
export default function StopsTable({
  organizationId,
  planId,
  counts,
}: {
  organizationId: string
  planId: string
  counts: Record<Filter, number>
}) {
  const trpc = useTRPC()
  const [filter, setFilter] = useState<Filter>('all')
  const stops = useInfiniteQuery(
    trpc.bulkRoutes.stops.infiniteQueryOptions(
      { organizationId, planId, filter },
      { getNextPageParam: (page) => page.nextCursor, retry: false },
    ),
  )
  const rows = stops.data?.pages.flatMap((page) => page.rows) ?? []

  return (
    <Card>
      <div className="border-b border-(--line) p-4">
        <div className="crm-scroll max-w-full overflow-x-auto">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All', count: counts.all },
              {
                value: 'problems',
                label: 'Problems',
                count: counts.problems,
              },
              {
                value: 'duplicates',
                label: 'Duplicates',
                count: counts.duplicates,
              },
            ]}
          />
        </div>
      </div>
      {stops.isPending ? (
        <p role="status" className="py-20 text-center text-sm text-(--ink-3)">
          Loading…
        </p>
      ) : stops.isError && !stops.data ? (
        <div className="p-4">
          <Alert
            tone="danger"
            title="Couldn’t load this list"
            action={
              <Btn
                variant="outline"
                size="sm"
                onClick={() => void stops.refetch()}
              >
                Retry
              </Btn>
            }
          />
        </div>
      ) : rows.length === 0 && filter !== 'all' ? (
        <EmptyState
          icon={CircleCheck}
          title={filter === 'problems' ? 'No problems' : 'No duplicates'}
        />
      ) : (
        <div className="crm-scroll overflow-x-auto">
          <table className="w-full min-w-[1080px] text-left text-sm">
            <thead>
              <tr className="text-xs font-semibold tracking-wide text-(--ink-3) uppercase">
                {HEADINGS.map(([label, className]) => (
                  <th key={label} scope="col" className={cn('py-3', className)}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.row_number} className="border-t border-(--line)">
                  <td className="px-5 py-3 text-(--ink-3) tabular-nums">
                    {row.source_row}
                  </td>
                  <td className="px-3 py-3">
                    <RowStatus
                      reason={row.invalid_reason}
                      duplicateOf={row.duplicate_of_row}
                    />
                  </td>
                  {row.invalid_reason === null ? (
                    <>
                      <td className="px-3 py-3 font-semibold">
                        {row.address_line2
                          ? `${row.address_line1}, unit ${row.address_line2}`
                          : row.address_line1}
                      </td>
                      <td className="px-3 py-3">{row.city}</td>
                      <td className="px-3 py-3">{row.region}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {row.postal_code}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {row.quantity}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {row.service_minutes ?? '—'}
                      </td>
                      <td className="max-w-[220px] truncate px-3 py-3 text-(--ink-2)">
                        {row.notes}
                      </td>
                    </>
                  ) : (
                    <td colSpan={7} className="px-3 py-3 text-(--ink-3)">
                      {row.raw_values.filter(Boolean).join(' · ')}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {stops.hasNextPage && (
        <div className="border-t border-(--line) px-5 pb-4">
          <ShowMore
            shown={rows.length}
            total={counts[filter]}
            onMore={() => void stops.fetchNextPage()}
          />
        </div>
      )}
    </Card>
  )
}
