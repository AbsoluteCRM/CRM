import { useNavigate } from '@tanstack/react-router'

import { startOfMonth } from '#/components/crm/format'
import { Alert, Btn } from '#/components/crm/ui'
import { useCrewsFor } from '#/integrations/crews/crews'
import { localDateTime } from '#/integrations/jobs/model'
import type { OrgScope } from '#/integrations/routes/routes'
import { useCompanySettings } from '#/integrations/settings/settings'
import { RouteDeploymentMonth } from './RouteDeploymentMonth'
import { SavedRoutesList } from './SavedRoutesList'

export function RoutePlanningViews({
  scope,
  view,
  month,
  onMonthChange,
  onDay,
}: {
  scope: OrgScope
  view: 'saved' | 'month'
  month?: string
  onMonthChange: (month: string) => void
  onDay: (date: string, routeId?: string, feedback?: string) => void
}) {
  const navigate = useNavigate()
  const to = '/route-builder/saved/$savedRouteId'
  const company = useCompanySettings()
  const crews = useCrewsFor(scope)
  const error = company.error ?? crews.error
  if (error) {
    return (
      <Alert
        title="Couldn’t load route planning"
        tone="danger"
        action={
          <Btn
            size="sm"
            variant="outline"
            onClick={() => {
              if (company.isError) void company.refetch()
              if (crews.isError) void crews.refetch()
            }}
          >
            Retry
          </Btn>
        }
      >
        {error.message}
      </Alert>
    )
  }
  if (!company.data || !crews.data) {
    return (
      <p role="status" className="py-8 text-sm text-(--ink-3)">
        Loading route planning…
      </p>
    )
  }

  const timezone = company.data.timezone
  const today = localDateTime(new Date().toISOString(), timezone).date
  return (
    <>
      {view === 'saved' ? (
        <SavedRoutesList
          scope={scope}
          crews={crews.data}
          onEdit={(id) =>
            void navigate({
              to,
              params: { savedRouteId: id ?? 'new' },
              search: {},
            })
          }
          onDeploy={(id) =>
            void navigate({
              to,
              params: { savedRouteId: id },
              search: { deploy: today, origin: 'saved' },
            })
          }
        />
      ) : (
        <RouteDeploymentMonth
          scope={scope}
          month={month ?? startOfMonth(today)}
          today={today}
          onMonthChange={onMonthChange}
          onDay={onDay}
          onDeploy={({ id, date, crewId, occurrenceDate }) =>
            void navigate({
              to,
              params: { savedRouteId: id },
              search: {
                deploy: date,
                crewId,
                occurrenceDate,
                returnMonth: month ?? startOfMonth(today),
              },
            })
          }
          onAction={({ action, key }, id, date) =>
            void navigate({
              to,
              params: { savedRouteId: id },
              search: {
                action,
                run: key,
                date,
                tab: 'calendar',
                month: startOfMonth(date),
                returnMonth: month ?? startOfMonth(today),
              },
            })
          }
        />
      )}
    </>
  )
}
