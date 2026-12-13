import { useQueryClient } from '@tanstack/react-query'
import type { inferRouterOutputs } from '@trpc/server'

import { useTRPC } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'

type Outputs = inferRouterOutputs<TRPCRouter>['routes']

export type SavedRouteSummary = Outputs['savedList']['items'][number]
export type SavedRoute = Outputs['savedDetail']
export type SavedJob = SavedRoute['jobs'][number]
export type Schedule = NonNullable<SavedRoute['schedule']>
export type DeploymentMonth = Outputs['deploymentMonth']
export type DeploymentPreview = Outputs['previewDeployment']
export type DeploymentOutcome = Outputs['deployDefinition']

export function useInvalidateSavedRoutes(organizationId: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()

  return async function invalidate({
    date,
    previousDate,
    jobOptions,
  }: { date?: string; previousDate?: string; jobOptions?: boolean } = {}) {
    const org = { organizationId }
    const work = [
      queryClient.invalidateQueries(
        trpc.routes.savedList.infiniteQueryFilter(org),
      ),
      queryClient.invalidateQueries(trpc.routes.savedDetail.queryFilter(org)),
      queryClient.invalidateQueries(
        trpc.routes.deploymentMonth.queryFilter(org),
      ),
      queryClient.invalidateQueries(
        trpc.routes.previewDeployment.queryFilter(org),
      ),
    ]
    if (jobOptions) {
      work.push(
        queryClient.invalidateQueries(
          trpc.routes.savedJobOptions.infiniteQueryFilter(org),
        ),
      )
    }
    if (date) {
      work.push(
        queryClient.invalidateQueries(trpc.jobs.board.queryFilter(org)),
        queryClient.invalidateQueries(trpc.jobs.visit.queryFilter(org)),
      )
      const dates = new Set([date, previousDate ?? date])
      for (const day of dates) {
        const input = { ...org, date: day }
        work.push(
          queryClient.invalidateQueries(trpc.routes.list.queryFilter(input)),
          queryClient.invalidateQueries(
            trpc.routes.availableVisits.queryFilter(input),
          ),
        )
      }
    }
    await Promise.all(work)
  }
}
