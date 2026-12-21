import { useState } from 'react'

import { RouteBuilder } from '#/components/route-builder/RouteBuilder'
import type { RouteBuilderProps } from '#/components/route-builder/RouteBuilder'
import { todayISO } from '#/components/crm/format'
import { useCrewsFor } from '#/integrations/crews/crews'
import { useOrgScope } from '#/integrations/organization/org-query'
import { useRole } from '#/integrations/organization/use-role'
import {
  useAvailableVisits,
  useDayRoutes,
  useOptimization,
  useRouteMutations,
} from '#/integrations/routes/routes'
import type { OrgScope } from '#/integrations/routes/routes'

/** Route Builder wired to the database for the active organization. */
export function RouteBuilderLive({
  date,
  visitId,
  focusRouteId,
  onDateChange,
  areas,
}: {
  date?: string
  visitId?: string
  focusRouteId?: string
  onDateChange: (date: string) => void
  /** Shown beside the routes (the service area map). */
  areas?: RouteBuilderProps['areas']
}) {
  const access = useRole()
  return (
    <RouteBoard
      scope={useOrgScope()}
      canBuild={access.can('manageJobs')}
      selectedDate={date}
      visitId={visitId}
      focusRouteId={focusRouteId}
      onDateChange={onDateChange}
      areas={areas}
    />
  )
}

/** The board for one organization; stories pass a fixed scope. */
export function RouteBoard({
  scope,
  initialDate,
  selectedDate,
  visitId,
  focusRouteId,
  onDateChange,
  canBuild = true,
  areas,
}: {
  scope: OrgScope
  initialDate?: string
  selectedDate?: string
  visitId?: string
  focusRouteId?: string
  onDateChange?: (date: string) => void
  canBuild?: boolean
  areas?: RouteBuilderProps['areas']
}) {
  const [localDate, setDate] = useState(initialDate ?? todayISO())
  const date = selectedDate ?? localDate
  const routes = useDayRoutes(scope, date)
  const pool = useAvailableVisits(scope, date)
  const crews = useCrewsFor(scope)
  const actions = useRouteMutations(scope, date)
  const optimization = useOptimization(scope, date)

  const failed = routes.isError || pool.isError || crews.isError
  const ready = routes.data && pool.data && crews.data
  const error = routes.error ?? pool.error ?? crews.error

  return (
    <RouteBuilder
      // Remount per day so a draft from another day can't show its results.
      key={`${date}:${focusRouteId ?? ''}`}
      date={date}
      onDateChange={onDateChange ?? setDate}
      focusVisitId={selectedDate === date ? visitId : undefined}
      focusRouteId={selectedDate === date ? focusRouteId : undefined}
      routes={routes.data ?? []}
      available={pool.data ?? []}
      crews={crews.data ?? []}
      status={ready ? 'ready' : failed ? 'error' : 'loading'}
      errorMessage={error?.message}
      onRetry={() => {
        void routes.refetch()
        void pool.refetch()
        void crews.refetch()
      }}
      canBuild={canBuild}
      optimization={optimization}
      actions={actions}
      areas={areas}
    />
  )
}
