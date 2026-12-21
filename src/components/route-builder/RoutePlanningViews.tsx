import { useState } from 'react'

import { startOfMonth } from '#/components/crm/format'
import { Alert, Btn } from '#/components/crm/ui'
import { useCrewsFor } from '#/integrations/crews/crews'
import { localDateTime } from '#/integrations/jobs/model'
import type { OrgScope } from '#/integrations/routes/routes'
import { useInvalidateSavedRoutes } from '#/integrations/routes/saved-routes'
import { useCompanySettings } from '#/integrations/settings/settings'
import { RouteDeploymentDialog } from './RouteDeploymentDialog'
import { RouteDeploymentMonth } from './RouteDeploymentMonth'
import type { DeploymentSelection } from './RouteDeploymentMonth'
import { SavedRouteEditor } from './SavedRouteEditor'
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
  const company = useCompanySettings()
  const crews = useCrewsFor(scope)
  const [editor, setEditor] = useState<{ id?: string }>()
  const [deploy, setDeploy] = useState<DeploymentSelection>()
  const invalidate = useInvalidateSavedRoutes(scope.input.organizationId)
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
          onEdit={(id) => setEditor({ id })}
          onDeploy={(id, name) => setDeploy({ id, name, date: today })}
        />
      ) : (
        <RouteDeploymentMonth
          scope={scope}
          month={month ?? startOfMonth(today)}
          today={today}
          onMonthChange={onMonthChange}
          onDay={onDay}
          onDeploy={setDeploy}
        />
      )}
      {editor && (
        <SavedRouteEditor
          id={editor.id}
          scope={scope}
          crews={crews.data}
          today={today}
          onClose={() => setEditor(undefined)}
          onSaved={async () => {
            await invalidate({ date: today, jobOptions: true })
            setEditor(undefined)
          }}
        />
      )}
      {deploy && (
        <RouteDeploymentDialog
          selection={deploy}
          scope={scope}
          crews={crews.data}
          timezone={timezone}
          onClose={() => setDeploy(undefined)}
          onDay={(date, routeId, feedback) => {
            setDeploy(undefined)
            onDay(date, routeId, feedback)
          }}
        />
      )}
    </>
  )
}
