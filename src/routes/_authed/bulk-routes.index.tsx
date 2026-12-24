import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'

import BulkRouteList, {
  NewFromFileLink,
} from '#/components/bulk-routes/BulkRouteList'
import PageShell from '#/components/crm/PageShell'
import { Alert, Btn } from '#/components/crm/ui'
import { useOrganization } from '#/integrations/organization/context'
import { useRole } from '#/integrations/organization/use-role'
import { useTRPC } from '#/integrations/trpc/react'

export const Route = createFileRoute('/_authed/bulk-routes/')({
  component: BulkRoutesPage,
})

function BulkRoutesPage() {
  const trpc = useTRPC()
  const { organization } = useOrganization()
  const allowed = useRole().canSee('route-builder')
  const lists = useQuery({
    ...trpc.bulkRoutes.list.queryOptions({
      organizationId: organization?.id ?? '',
    }),
    enabled: allowed && organization !== null,
    retry: false,
  })

  return (
    <PageShell
      kicker="Operations"
      title="Bulk routes"
      allowed={allowed}
      section="Bulk routes"
      // The empty page has the button itself.
      actions={lists.data?.length ? <NewFromFileLink /> : undefined}
    >
      {lists.data && organization ? (
        <BulkRouteList
          key={organization.id}
          organizationId={organization.id}
          lists={lists.data}
        />
      ) : lists.isError ? (
        <Alert
          tone="danger"
          title="Couldn’t load bulk routes"
          action={
            <Btn
              variant="outline"
              size="sm"
              onClick={() => void lists.refetch()}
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
