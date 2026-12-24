import { useState } from 'react'
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Trash2, Truck } from 'lucide-react'

import DeleteListModal from '#/components/bulk-routes/DeleteListModal'
import StopsTable from '#/components/bulk-routes/StopsTable'
import PageShell from '#/components/crm/PageShell'
import { Alert, Btn, Card, EmptyState, btnClass } from '#/components/crm/ui'
import { fmtDate } from '#/components/crm/format'
import { useOrganization } from '#/integrations/organization/context'
import { useRole } from '#/integrations/organization/use-role'
import { useTRPC } from '#/integrations/trpc/react'

export const Route = createFileRoute('/_authed/bulk-routes/$planId')({
  component: BulkRoutePage,
})

function BulkRoutePage() {
  const { planId } = Route.useParams()
  const { organization } = useOrganization()
  // Another company or list starts afresh, with no dialog or filter.
  return <List key={`${organization?.id}:${planId}`} planId={planId} />
}

function List({ planId }: { planId: string }) {
  const trpc = useTRPC()
  const navigate = useNavigate()
  const { organization } = useOrganization()
  const allowed = useRole().canSee('route-builder')
  const [deleting, setDeleting] = useState(false)
  const organizationId = organization?.id ?? ''
  const list = useQuery({
    ...trpc.bulkRoutes.get.queryOptions({ organizationId, planId }),
    enabled: allowed && organization !== null,
    retry: false,
  })
  const data = list.data
  // Also a link whose id is not one.
  const notFound =
    list.error?.data?.code === 'NOT_FOUND' ||
    list.error?.data?.code === 'BAD_REQUEST'

  return (
    <PageShell
      kicker="Operations"
      title={data && !notFound ? data.name : 'Bulk routes'}
      subtitle={
        data && !notFound
          ? fmtDate(data.plan_date, {
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })
          : undefined
      }
      allowed={allowed}
      section="Bulk routes"
      actions={
        data && !notFound ? (
          <Btn variant="danger" icon={Trash2} onClick={() => setDeleting(true)}>
            Delete
          </Btn>
        ) : undefined
      }
    >
      {notFound ? (
        <Card>
          <EmptyState
            icon={Truck}
            title="List not found"
            action={
              <Link to="/bulk-routes" className={btnClass()}>
                Go to bulk routes
              </Link>
            }
          />
        </Card>
      ) : data ? (
        <>
          {data.stored < data.row_total && (
            <Alert
              className="mb-5"
              title={`${data.stored.toLocaleString('en-CA')} of ${data.row_total.toLocaleString('en-CA')} rows saved. Delete this list and upload the file again.`}
            />
          )}
          <StopsTable
            organizationId={organizationId}
            planId={planId}
            counts={{
              all: data.stored,
              problems: data.problems,
              duplicates: data.duplicates,
            }}
          />
          {deleting && (
            <DeleteListModal
              organizationId={organizationId}
              list={data}
              onClose={() => setDeleting(false)}
              onDeleted={() => void navigate({ to: '/bulk-routes' })}
            />
          )}
        </>
      ) : list.isError ? (
        <Alert
          tone="danger"
          title="Couldn’t load this list"
          action={
            <Btn
              variant="outline"
              size="sm"
              onClick={() => void list.refetch()}
            >
              Retry
            </Btn>
          }
        />
      ) : (
        <p role="status" className="py-20 text-center text-sm text-(--ink-3)">
          Loading…
        </p>
      )}
    </PageShell>
  )
}
