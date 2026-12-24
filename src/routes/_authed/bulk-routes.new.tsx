import { createFileRoute } from '@tanstack/react-router'

import ImportFile from '#/components/bulk-routes/ImportFile'
import PageShell from '#/components/crm/PageShell'
import { useOrganization } from '#/integrations/organization/context'
import { useRole } from '#/integrations/organization/use-role'

export const Route = createFileRoute('/_authed/bulk-routes/new')({
  component: NewBulkRoutePage,
})

function NewBulkRoutePage() {
  const { organization } = useOrganization()
  const allowed = useRole().canSee('route-builder')

  return (
    <PageShell
      kicker="Operations"
      title="New from a file"
      allowed={allowed}
      section="Bulk routes"
    >
      {organization && (
        // Another company starts with no file.
        <ImportFile key={organization.id} organizationId={organization.id} />
      )}
    </PageShell>
  )
}
