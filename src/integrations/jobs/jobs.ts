import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { toast } from '#/lib/toast'
import { useOrgScope } from '#/integrations/organization/org-query'
import { useTRPC } from '#/integrations/trpc/react'

export * from './model'

/**
 * Visits between `from` and `to` (company dates, inclusive; leave one out
 * for an open range), with crews, members and routes. Workers get only their
 * own published routes.
 */
export function useJobBoard(
  range: { from?: string; to?: string },
  enabled = true,
) {
  const trpc = useTRPC()
  const scope = useOrgScope()
  return useQuery({
    ...trpc.jobs.board.queryOptions({ ...scope.input, ...range }),
    enabled: scope.enabled && enabled,
    retry: false,
  })
}

/** One visit, for office staff (workers read it from their board). */
export function useJobVisit(visitId: string | null, enabled = true) {
  const trpc = useTRPC()
  const scope = useOrgScope()
  return useQuery({
    ...trpc.jobs.visit.queryOptions({
      ...scope.input,
      visitId: visitId ?? '',
    }),
    enabled: scope.enabled && enabled && !!visitId,
    retry: false,
  })
}

/**
 * Job edits. Each saves straight away; on success every loaded board and
 * visit refetches, and a failure shows the server's message.
 */
export function useJobMutations() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { input } = useOrgScope()

  const common = {
    onError: (e: { message: string }) =>
      toast(`Couldn't save: ${e.message}`, 'warning'),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries(trpc.routes.savedValue.pathFilter()),
        queryClient.invalidateQueries(trpc.jobs.board.pathFilter()),
        queryClient.invalidateQueries(trpc.jobs.visit.pathFilter()),
        // Completed visits feed the Teams performance numbers.
        queryClient.invalidateQueries(trpc.teams.performance.pathFilter()),
      ]),
  }

  const start = useMutation(trpc.jobs.start.mutationOptions(common))
  const complete = useMutation(trpc.jobs.complete.mutationOptions(common))
  const cancel = useMutation(trpc.jobs.cancel.mutationOptions(common))
  const reschedule = useMutation(trpc.jobs.reschedule.mutationOptions(common))
  const assignCrew = useMutation(trpc.jobs.assignCrew.mutationOptions(common))
  const updateNotes = useMutation(trpc.jobs.updateNotes.mutationOptions(common))
  const reorderRoute = useMutation(
    trpc.jobs.reorderRoute.mutationOptions(common),
  )

  // Resolves true when saved; a failure has already been toasted.
  const ok = (p: Promise<unknown>) =>
    p.then(
      () => true,
      () => false,
    )

  return {
    pending:
      start.isPending ||
      complete.isPending ||
      cancel.isPending ||
      reschedule.isPending ||
      assignCrew.isPending ||
      updateNotes.isPending ||
      reorderRoute.isPending,
    start: (visitId: string) => ok(start.mutateAsync({ ...input, visitId })),
    complete: (visitId: string, notes?: string) =>
      ok(complete.mutateAsync({ ...input, visitId, notes })),
    cancel: (visitId: string) => ok(cancel.mutateAsync({ ...input, visitId })),
    reschedule: (
      visitId: string,
      change: { date?: string; start?: string; durationMinutes?: number },
    ) => ok(reschedule.mutateAsync({ ...input, visitId, ...change })),
    assignCrew: (visitId: string, crewId: string | null) =>
      ok(assignCrew.mutateAsync({ ...input, visitId, crewId })),
    updateNotes: (jobId: string, notes: string) =>
      ok(updateNotes.mutateAsync({ ...input, jobId, notes })),
    reorderRoute: (
      routeId: string,
      date: string,
      stops: Array<{ visitId: string; eta: string }>,
    ) => ok(reorderRoute.mutateAsync({ ...input, routeId, date, stops })),
  }
}
