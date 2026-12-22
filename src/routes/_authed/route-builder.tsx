import { useState } from 'react'
import { createFileRoute, useLocation } from '@tanstack/react-router'
import { z } from 'zod'

import { useOrgScope } from '#/integrations/organization/org-query'
import { useRole } from '#/integrations/organization/use-role'
import PageShell from '#/components/crm/PageShell'
import { Alert, Tabs } from '#/components/crm/ui'
import { RouteBuilderLive } from '#/components/route-builder/RouteBuilderLive'
import { RoutePlanningViews } from '#/components/route-builder/RoutePlanningViews'
import { ServiceAreasSection } from '#/components/service-areas/ServiceAreasSection'

const views = [
  { value: 'day', label: 'Day' },
  { value: 'saved', label: 'Saved routes' },
  { value: 'month', label: 'Month' },
] as const

type View = (typeof views)[number]['value']

export const Route = createFileRoute('/_authed/route-builder')({
  validateSearch: z.object({
    date: z.iso.date().optional().catch(undefined),
    visit: z.uuid().optional().catch(undefined),
    routeId: z.uuid().optional().catch(undefined),
    view: z.enum(['day', 'saved', 'month']).optional().catch(undefined),
    month: z.iso
      .date()
      .refine((date) => date.endsWith('-01'))
      .optional()
      .catch(undefined),
  }),
  component: RouteBuilderPage,
})

function RouteBuilderPage() {
  const access = useRole()
  const scope = useOrgScope()
  const { date, visit, routeId, view = 'day', month } = Route.useSearch()
  const navigate = Route.useNavigate()
  const [message, setMessage] = useState<{
    date: string
    routeId: string
    organizationId?: string
    text: string
  }>()
  const canPlan = access.can('manageJobs')
  const activeView = canPlan ? view : 'day'
  const historyMessage = useLocation({
    select: (location) =>
      (location.state as { routeFeedback?: typeof message }).routeFeedback,
  })
  const currentMessage = message ?? historyMessage
  const feedback =
    currentMessage?.date === date &&
    currentMessage?.routeId === routeId &&
    currentMessage?.organizationId === scope.organizationId
      ? currentMessage?.text
      : undefined

  function openDay(next: string, selectedRoute?: string, text?: string) {
    setMessage(
      text && selectedRoute
        ? {
            date: next,
            routeId: selectedRoute,
            organizationId: scope.organizationId,
            text,
          }
        : undefined,
    )
    void navigate({
      search: (previous) => ({
        date: next,
        month: previous.month,
        routeId: selectedRoute,
        view: undefined,
      }),
    })
  }

  function switchView(next: View) {
    setMessage(undefined)
    void navigate({
      search: (previous) => ({
        ...previous,
        view: next === 'day' ? undefined : next,
      }),
    })
  }

  return (
    <PageShell
      kicker="Operations"
      title="Route Builder"
      allowed={access.canSee('route-builder')}
      section="Route Builder"
    >
      {canPlan && (
        <Tabs<View>
          tabs={[...views]}
          value={activeView}
          onChange={switchView}
          className="mb-5"
        />
      )}
      {activeView === 'day' ? (
        <>
          {feedback && <Alert tone="info" title={feedback} className="mb-4" />}
          <RouteBuilderLive
            date={date}
            visitId={date ? visit : undefined}
            focusRouteId={date ? routeId : undefined}
            onDateChange={openDay}
            areas={({ route, others, onSelectRoute }) => (
              <ServiceAreasSection
                route={route}
                otherRoutes={others}
                onSelectRoute={onSelectRoute}
              />
            )}
          />
        </>
      ) : (
        <RoutePlanningViews
          key={`${scope.organizationId}-${activeView}`}
          scope={scope}
          view={activeView}
          month={month}
          onMonthChange={(next) =>
            void navigate({
              search: (previous) => ({
                ...previous,
                view: 'month',
                month: next,
              }),
            })
          }
          onDay={openDay}
        />
      )}
    </PageShell>
  )
}
