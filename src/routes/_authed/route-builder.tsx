import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { useRole } from '#/integrations/organization/use-role'
import PageShell from '#/components/crm/PageShell'
import { RouteBuilderLive } from '#/components/route-builder/RouteBuilderLive'
import { ServiceAreasSection } from '#/components/service-areas/ServiceAreasSection'

export const Route = createFileRoute('/_authed/route-builder')({
  validateSearch: z.object({
    date: z.iso.date().optional().catch(undefined),
    visit: z.uuid().optional().catch(undefined),
  }),
  component: RouteBuilderPage,
})

function RouteBuilderPage() {
  const access = useRole()
  const { date, visit } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <PageShell
      kicker="Operations"
      title="Route Builder"
      allowed={access.canSee('route-builder')}
      section="Route Builder"
    >
      <RouteBuilderLive
        date={date}
        visitId={date ? visit : undefined}
        onDateChange={(next) => void navigate({ search: { date: next } })}
        areas={({ route, others, onSelectRoute }) => (
          <ServiceAreasSection
            route={route}
            otherRoutes={others}
            onSelectRoute={onSelectRoute}
          />
        )}
      />
    </PageShell>
  )
}
