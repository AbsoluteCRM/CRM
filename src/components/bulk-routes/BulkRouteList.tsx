import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Trash2, Truck, Upload } from 'lucide-react'
import type { inferRouterOutputs } from '@trpc/server'

import { Badge, Card, EmptyState, IconBtn, btnClass } from '#/components/crm/ui'
import { fmtDate } from '#/components/crm/format'
import { cn } from '#/lib/utils'
import DeleteListModal from './DeleteListModal'
import type { TRPCRouter } from '#/integrations/trpc/router'

type List = inferRouterOutputs<TRPCRouter>['bulkRoutes']['list'][number]

export function NewFromFileLink() {
  return (
    <Link to="/bulk-routes/new" className={btnClass()}>
      <Upload className="size-4" />
      New from a file
    </Link>
  )
}

const COUNT = 'px-3 py-3 text-right tabular-nums'
const count = (n: number) => n.toLocaleString('en-CA')

/** The company's lists, newest first. */
export default function BulkRouteList({
  organizationId,
  lists,
}: {
  organizationId: string
  lists: Array<List>
}) {
  const [deleting, setDeleting] = useState<List | null>(null)

  return (
    <>
      <Card>
        {lists.length === 0 ? (
          <EmptyState
            icon={Truck}
            title="No bulk routes yet"
            action={<NewFromFileLink />}
          />
        ) : (
          <div className="crm-scroll relative overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead>
                <tr className="text-xs font-semibold tracking-wide text-(--ink-3) uppercase">
                  <th scope="col" className="px-5 py-3">
                    Name
                  </th>
                  <th scope="col" className="px-3 py-3">
                    Date
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    Stops
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    Problems
                  </th>
                  <th scope="col" className="px-3 py-3 text-right">
                    Duplicates
                  </th>
                  <th scope="col" className="w-14 px-3 py-3">
                    <span className="sr-only">Delete</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lists.map((list) => (
                  <tr
                    key={list.id}
                    className="border-t border-(--line) hover:bg-(--cream)"
                  >
                    <td className="px-5 py-3">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Link
                          to="/bulk-routes/$planId"
                          params={{ planId: list.id }}
                          className="font-bold text-(--ink) no-underline hover:underline"
                        >
                          {list.name}
                        </Link>
                        {list.stored < list.row_total && (
                          <Badge tone="sun">Incomplete</Badge>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-(--ink-2)">
                      {fmtDate(list.plan_date, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </td>
                    <td className={COUNT}>
                      {list.stored < list.row_total
                        ? `${count(list.stored)} of ${count(list.row_total)}`
                        : count(list.stored)}
                    </td>
                    <td
                      className={cn(
                        COUNT,
                        list.problems
                          ? 'font-semibold text-(--clay)'
                          : 'text-(--ink-3)',
                      )}
                    >
                      {count(list.problems)}
                    </td>
                    <td
                      className={cn(
                        COUNT,
                        list.duplicates
                          ? 'font-semibold text-(--sun)'
                          : 'text-(--ink-3)',
                      )}
                    >
                      {count(list.duplicates)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <IconBtn
                        icon={Trash2}
                        label={`Delete ${list.name}`}
                        onClick={() => setDeleting(list)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {deleting && (
        <DeleteListModal
          organizationId={organizationId}
          list={deleting}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  )
}
