import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { inferRouterInputs } from '@trpc/server'

import { useOrganization } from '#/integrations/organization/context'
import { can } from '#/integrations/organization/permissions'
import { useTRPC } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'

export function useRequests(
  organizationId: string | undefined,
  canView: boolean,
) {
  const trpc = useTRPC()
  const enabled = canView && organizationId !== undefined
  const input = { organizationId: organizationId ?? '' }

  const requests = useQuery({
    ...trpc.requests.list.queryOptions(input),
    enabled,
    retry: false,
  })
  const services = useQuery({
    ...trpc.services.list.queryOptions(input),
    enabled,
    retry: false,
  })

  return { requests, services }
}

/**
 * New (submitted) requests for the active company, for the header and sidebar
 * badges. Shares the Requests page's query, so status changes there update it.
 * Zero for roles that can't see requests.
 */
export function useNewRequests() {
  const trpc = useTRPC()
  const { organization } = useOrganization()
  const enabled = organization !== null && can.manageRequests(organization.role)
  const requests = useQuery({
    ...trpc.requests.list.queryOptions({
      organizationId: organization?.id ?? '',
    }),
    enabled,
    retry: false,
    refetchInterval: 60_000,
  })
  const fresh = enabled
    ? (requests.data ?? []).filter((r) => r.status === 'submitted')
    : []
  return { count: fresh.length, latest: fresh.slice(0, 5) }
}

export type ScheduleVisitInput = Omit<
  inferRouterInputs<TRPCRouter>['requests']['scheduleVisit'],
  'organizationId' | 'requestId' | 'quoteId'
>

export function useScheduleVisit(
  organizationId: string,
  requestId: string,
  quoteId: string,
) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const mutation = useMutation(
    trpc.requests.scheduleVisit.mutationOptions({
      onSuccess: () =>
        Promise.all([
          queryClient.invalidateQueries(trpc.requests.pathFilter()),
          queryClient.invalidateQueries(trpc.quotes.pathFilter()),
          queryClient.invalidateQueries(trpc.jobs.pathFilter()),
          queryClient.invalidateQueries(trpc.routes.pathFilter()),
          queryClient.invalidateQueries(
            trpc.properties.list.queryFilter({ organizationId }),
          ),
        ]),
    }),
  )
  return {
    busy: mutation.isPending,
    error: mutation.error?.message ?? null,
    result: mutation.data,
    schedule: (input: ScheduleVisitInput) =>
      mutation.mutateAsync({ organizationId, requestId, quoteId, ...input }),
  }
}
