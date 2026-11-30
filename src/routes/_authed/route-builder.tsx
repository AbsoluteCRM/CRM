import { createFileRoute } from '@tanstack/react-router'

import { useRole } from '#/integrations/organization/use-role'
import PageShell from '#/components/crm/PageShell'
import { RouteBuilderLive } from '#/components/route-builder/RouteBuilderLive'
import { ServiceAreasSection } from '#/components/service-areas/ServiceAreasSection'

export const Route = createFileRoute('/_authed/route-builder')({
  component: RouteBuilderPage,
})

function RouteBuilderPage() {
  const access = useRole()
  return (
    <PageShell
      kicker="Operations"
      title="Route Builder"
      subtitle="Bring the day together. Build a route, arrange the stops, and choose your crew."
      allowed={access.canSee('route-builder')}
      section="Route Builder"
    >
      <div className="grid gap-5">
        <RouteBuilderLive />
        <ServiceAreasSection />
      </div>
    </PageShell>
  )
}
