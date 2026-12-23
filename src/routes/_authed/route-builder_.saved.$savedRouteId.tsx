import { useRef, useState } from 'react'
import { createFileRoute, useBlocker } from '@tanstack/react-router'
import { z } from 'zod'
import { useAuth } from '#/integrations/auth/context'
import { RouteValueTab } from '#/components/route-builder/RouteValueTab'
import PageShell from '#/components/crm/PageShell'
import { Alert, Btn } from '#/components/crm/ui'
import { startOfMonth } from '#/components/crm/format'
import { SavedRouteEditor } from '#/components/route-builder/SavedRouteEditor'
import { RouteDeploymentDialog } from '#/components/route-builder/RouteDeploymentDialog'
import { RouteDeploymentMonth } from '#/components/route-builder/RouteDeploymentMonth'
import { useCompanySettings } from '#/integrations/settings/settings'
import { useCrewsFor } from '#/integrations/crews/crews'
import { useRole } from '#/integrations/organization/use-role'
import { useOrgScope } from '#/integrations/organization/org-query'
import { localDateTime } from '#/integrations/jobs/model'
import { useInvalidateSavedRoutes } from '#/integrations/routes/saved-routes'

const monthSchema = z.iso
  .date()
  .refine((d) => d.endsWith('-01'))
  .optional()
  .catch(undefined)
const day = z.iso.date().optional().catch(undefined)
export const Route = createFileRoute(
  '/_authed/route-builder_/saved/$savedRouteId',
)({
  validateSearch: z.object({
    tab: z
      .enum(['calendar', 'value', 'stops', 'settings'])
      .optional()
      .catch(undefined),
    month: monthSchema,
    origin: z.literal('saved').optional().catch(undefined),
    date: day,
    returnMonth: monthSchema,
    deploy: day,
    occurrenceDate: day,
    crewId: z.uuid().optional().catch(undefined),
    action: z
      .enum(['move', 'skip', 'remove', 'restore', 'retry'])
      .optional()
      .catch(undefined),
    run: z.string().max(100).optional().catch(undefined),
  }),
  component: Management,
})
function Management() {
  const access = useRole()
  const scope = useOrgScope()
  const { savedRouteId } = Route.useParams()
  const allowed = access.can('manageJobs')
  return (
    <PageShell
      section="Route Builder"
      kicker="Route Builder"
      title={savedRouteId === 'new' ? 'New saved route' : 'Manage saved route'}
      allowed={allowed}
    >
      {allowed &&
        scope.enabled &&
        (savedRouteId === 'new' || z.uuid().safeParse(savedRouteId).success ? (
          <Workspace
            key={scope.organizationId + savedRouteId}
            id={savedRouteId === 'new' ? undefined : savedRouteId}
          />
        ) : (
          <Alert title="Invalid saved route" tone="danger" />
        ))}
    </PageShell>
  )
}

function Workspace({ id }: { id?: string }) {
  const scope = useOrgScope()
  const crews = useCrewsFor(scope)
  const { user } = useAuth()
  const canValue = useRole().can('viewRevenue') && !!id && !!user
  const company = useCompanySettings()
  const s = Route.useSearch()
  const navigate = Route.useNavigate()
  const invalidate = useInvalidateSavedRoutes(scope.input.organizationId)
  const [dirty, setDirty] = useState(false)
  const changed = useRef(false)
  const [version, setVersion] = useState(0)
  function markDirty(value: boolean) {
    changed.current = value
    setDirty(value)
  }
  useBlocker({
    enableBeforeUnload: () => changed.current,
    shouldBlockFn: ({ current, next }) =>
      changed.current &&
      (current.pathname !== next.pathname ||
        !!('deploy' in next.search && next.search.deploy)) &&
      !window.confirm('Discard unsaved changes to this route?'),
  })
  const close = () =>
    void navigate({
      to: '/route-builder',
      search: s.returnMonth
        ? { view: 'month', month: s.returnMonth }
        : { view: 'saved' },
    })
  const fail = crews.error ?? company.error
  if (fail)
    return (
      <Alert
        title="Couldn’t load route planning"
        tone="danger"
        action={
          <Btn
            onClick={() => {
              void crews.refetch()
              void company.refetch()
            }}
          >
            Retry
          </Btn>
        }
      >
        {fail.message}
      </Alert>
    )
  if (!company.data || !crews.data)
    return <p role="status">Loading route planning…</p>
  const timezone = company.data.timezone
  const today = localDateTime(new Date().toISOString(), timezone).date
  const activeMonth = s.month ?? startOfMonth(today)
  function openDay(date: string, routeId?: string, feedback?: string) {
    void navigate({
      to: '/route-builder',
      search: { date, routeId },
      state: (prev) => ({
        ...prev,
        routeFeedback: feedback
          ? {
              text: feedback,
              date,
              routeId,
              organizationId: scope.organizationId,
            }
          : undefined,
      }),
    })
  }
  const dismiss = () =>
    s.returnMonth || s.origin === 'saved'
      ? close()
      : void navigate({
          search: { tab: s.tab, month: s.month, date: s.date },
          replace: true,
        })
  if (id && s.deploy)
    return (
      <RouteDeploymentDialog
        key={s.deploy + (s.occurrenceDate ?? '')}
        selection={{
          id,
          name: 'saved route',
          date: s.deploy,
          occurrenceDate: s.occurrenceDate,
          crewId: s.crewId,
        }}
        scope={scope}
        crews={crews.data}
        timezone={timezone}
        onClose={dismiss}
        onDay={openDay}
      />
    )
  return (
    <SavedRouteEditor
      id={id}
      scope={scope}
      key={version}
      crews={crews.data}
      today={today}
      onClose={close}
      onSaved={async (saved) => {
        markDirty(false)
        await invalidate({ date: today, jobOptions: true })
        if (!saved) return close()
        if (!id)
          void navigate({
            to: '/route-builder/saved/$savedRouteId',
            params: { savedRouteId: saved },
            search: {},
            replace: true,
          })
        else setVersion((v) => v + 1)
      }}
      dirty={dirty}
      onDirty={markDirty}
      tab={s.tab === 'value' && !canValue ? 'stops' : (s.tab ?? 'stops')}
      valuePanel={
        canValue && id
          ? (jobs) => (
              <RouteValueTab
                key={user.id}
                jobs={jobs}
                organizationId={scope.input.organizationId}
                savedRouteId={id}
                initialMonth={startOfMonth(today)}
              />
            )
          : null
      }
      onTab={(tab) =>
        void navigate({
          search: { tab, month: s.month, date: s.date },
          replace: true,
        })
      }
      onDeploy={() => void navigate({ search: { ...s, deploy: today } })}
      calendar={
        id && (
          <>
            {dirty && (
              <Alert
                title="Showing the saved schedule. Save changes before updating runs."
                tone="info"
              />
            )}
            <RouteDeploymentMonth
              savedRouteId={id}
              scope={scope}
              month={activeMonth}
              today={today}
              selectedDate={
                s.date && startOfMonth(s.date) === activeMonth
                  ? s.date
                  : undefined
              }
              readOnly={dirty}
              request={
                s.action && s.run ? { action: s.action, key: s.run } : undefined
              }
              onAction={({ action, key }, _id, date) =>
                void navigate({
                  search: {
                    tab: 'calendar',
                    month: activeMonth,
                    date,
                    action,
                    run: key,
                  },
                  replace: true,
                })
              }
              onDismiss={dismiss}
              onSelectDate={(date) =>
                void navigate({
                  search: { tab: 'calendar', month: activeMonth, date },
                  replace: true,
                })
              }
              onMonthChange={(month) =>
                void navigate({
                  search: { tab: 'calendar', month },
                  replace: true,
                })
              }
              onDeploy={({ date, occurrenceDate, crewId }) =>
                void navigate({
                  search: {
                    tab: 'calendar',
                    month: activeMonth,
                    date,
                    deploy: date,
                    occurrenceDate,
                    crewId,
                  },
                })
              }
              onDay={openDay}
            />
          </>
        )
      }
    />
  )
}
