import { createFileRoute, useNavigate } from '@tanstack/react-router'

import PageShell from '#/components/crm/PageShell'
import { Alert, Btn, EmptyState } from '#/components/crm/ui'
import RequestWorkspace from '#/components/requests/RequestWorkspace'
import RequestsPanel from '#/components/requests/RequestsPanel'
import { useOrganization } from '#/integrations/organization/context'
import { useRequests } from '#/integrations/requests/requests'

export const Route = createFileRoute('/_authed/requests')({
  validateSearch: (search: Record<string, unknown>): { id?: string } => ({
    id: typeof search.id === 'string' ? search.id : undefined,
  }),
  component: RequestsPage,
})

function RequestsPage() {
  const { id: selectedId } = Route.useSearch()
  const navigate = useNavigate()
  const { organization, permissions, isLoading, error } = useOrganization()
  const canView = permissions.includes('manageRequests')
  const { requests } = useRequests(
    organization?.id,
    canView && !isLoading && !error,
  )

  return (
    <PageShell
      kicker="Leads & service requests"
      title="Requests"
      subtitle="Review incoming requests for your organization."
      allowed={isLoading || !!error || !organization || canView}
      section="Requests"
    >
      {isLoading ? (
        <p className="py-20 text-center text-sm text-(--ink-3)" role="status">
          Loading organization…
        </p>
      ) : error ? (
        <Alert
          title="Couldn't load your organization"
          action={
            <Btn variant="outline" onClick={() => window.location.reload()}>
              Reload page
            </Btn>
          }
        >
          {error}
        </Alert>
      ) : !organization ? (
        <EmptyState
          title="No active organization"
          body="Select an organization to view its requests."
        />
      ) : !canView ? null : requests.isError ? (
        <Alert
          tone="danger"
          title="Couldn't load requests"
          action={
            <Btn
              variant="outline"
              onClick={() => {
                void requests.refetch()
              }}
            >
              Try again
            </Btn>
          }
        >
          Please try again.
        </Alert>
      ) : requests.isPending ? (
        <p className="py-20 text-center text-sm text-(--ink-3)" role="status">
          Loading requests…
        </p>
      ) : (
        <RequestsPanel
          key={organization.id}
          requests={requests.data}
          initialSelectedId={selectedId}
          onSelectedChange={(id) =>
            void navigate({
              to: '/requests',
              search: { id: id ?? undefined },
              replace: true,
            })
          }
          renderWorkspace={(request) => (
            <RequestWorkspace
              key={`${organization.id}:${request.id}`}
              request={request}
              organizationId={organization.id}
              canRecordPhoneApproval={permissions.includes(
                'recordPhoneApproval',
              )}
            />
          )}
        />
      )}
    </PageShell>
  )
}
