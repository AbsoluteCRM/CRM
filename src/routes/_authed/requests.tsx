import { useEffect } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Building2 } from 'lucide-react'

import PageShell from '#/components/crm/PageShell'
import { Alert, Btn, Card, EmptyState } from '#/components/crm/ui'
import EmailAlertsSwitch from '#/components/requests/EmailAlertsSwitch'
import RequestWorkspace from '#/components/requests/RequestWorkspace'
import RequestsPanel from '#/components/requests/RequestsPanel'
import { useOrganization } from '#/integrations/organization/context'
import { useRequests } from '#/integrations/requests/requests'

export const Route = createFileRoute('/_authed/requests')({
  // `org` comes from an alert email's link, to open its company.
  validateSearch: (
    search: Record<string, unknown>,
  ): { id?: string; org?: string } => ({
    id: typeof search.id === 'string' ? search.id : undefined,
    org: typeof search.org === 'string' ? search.org : undefined,
  }),
  component: RequestsPage,
})

function RequestsPage() {
  const { id: selectedId, org: linkedOrg } = Route.useSearch()
  const navigate = useNavigate()
  const {
    organization,
    organizations,
    permissions,
    isLoading,
    error,
    setActiveOrganization,
  } = useOrganization()
  const canView = permissions.includes('manageRequests')

  const linked = !isLoading && !error && linkedOrg !== undefined
  const isMember = organizations.some((org) => org.id === linkedOrg)
  const notMember = linked && !isMember
  // Never show another company's list while the linked one opens.
  const switching = linked && isMember && organization?.id !== linkedOrg

  // Open the linked company, then drop `org` so the header's switcher works.
  useEffect(() => {
    if (!linked || !isMember) return
    if (organization?.id !== linkedOrg) {
      setActiveOrganization(linkedOrg)
    } else {
      void navigate({
        to: '/requests',
        search: { id: selectedId },
        replace: true,
      })
    }
  }, [
    linked,
    isMember,
    linkedOrg,
    organization?.id,
    selectedId,
    setActiveOrganization,
    navigate,
  ])

  const { requests } = useRequests(
    organization?.id,
    canView && !isLoading && !error && !switching && !notMember,
  )

  return (
    <PageShell
      kicker="Leads & service requests"
      title="Requests"
      subtitle="Review incoming requests for your organization."
      allowed={
        isLoading ||
        !!error ||
        !organization ||
        canView ||
        switching ||
        notMember
      }
      section="Requests"
      actions={
        organization && canView && !switching && !notMember ? (
          <EmailAlertsSwitch
            key={organization.id}
            organizationId={organization.id}
          />
        ) : undefined
      }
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
      ) : notMember ? (
        <Card className="mx-auto mt-10 max-w-lg">
          <EmptyState
            icon={Building2}
            title="You’re not a member of this company"
            action={
              <Btn
                onClick={() =>
                  void navigate({ to: '/requests', search: {}, replace: true })
                }
              >
                Go to your requests
              </Btn>
            }
          />
        </Card>
      ) : switching ? (
        <p className="py-20 text-center text-sm text-(--ink-3)" role="status">
          Loading requests…
        </p>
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
