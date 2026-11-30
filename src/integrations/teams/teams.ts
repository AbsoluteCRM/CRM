import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { inferRouterOutputs } from '@trpc/server'

import { useAuth } from '#/integrations/auth/context'
import { useTRPC } from '#/integrations/trpc/react'
import { useActiveOrgId } from '#/integrations/organization/use-role'
import type { OrgRole } from '#/integrations/organization/permissions'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import { toast } from '#/lib/toast'
import type { TRPCRouter } from '#/integrations/trpc/router'

import type { Database } from '#/types/database'

export type TeamMember = Pick<
  Database['public']['Tables']['organization_members']['Row'],
  | 'id'
  | 'user_id'
  | 'display_name'
  | 'email'
  | 'phone'
  | 'role'
  | 'status'
  | 'color'
  | 'work_days'
  | 'work_start'
  | 'work_end'
>

export const teamMembersKey = (organizationId: string | undefined) =>
  ['team-members', organizationId] as const

// RLS limits rows to orgs the caller belongs to; the explicit org filter picks the active one.
export function useTeamMembers() {
  const organizationId = useActiveOrgId()

  return useQuery({
    queryKey: teamMembersKey(organizationId),
    enabled: organizationId !== undefined,
    queryFn: async (): Promise<Array<TeamMember>> => {
      const { data, error } = await createSupabaseBrowserClient()
        .from('organization_members')
        .select(
          'id, user_id, display_name, email, phone, role, status, color, work_days, work_start, work_end',
        )
        .eq('organization_id', organizationId!)
        .order('display_name', { ascending: true })
      if (error) throw error
      return data
    },
  })
}

/** The signed-in user's own member row in the active company. */
export function useMyMember() {
  const { user } = useAuth()
  const members = useTeamMembers()
  const me = user
    ? (members.data?.find((m) => m.user_id === user.id) ?? null)
    : null
  return { me, isLoading: members.isLoading }
}

export type InviteRole = Exclude<OrgRole, 'owner'>

export function useInviteTeamMember() {
  const organizationId = useActiveOrgId()
  const trpc = useTRPC()
  const invite = useMutation(trpc.teams.invite.mutationOptions())
  return {
    ...invite,
    mutateAsync: (input: { email: string; role: InviteRole }) => {
      if (!organizationId)
        return Promise.reject(new Error('No active organization.'))
      return invite.mutateAsync({ ...input, organizationId })
    },
  }
}

export type MemberPerformance =
  inferRouterOutputs<TRPCRouter>['teams']['performance']['members'][number]

/**
 * Jobs and hours over the last 90 days, customer rating, certifications and
 * join date per member, from the database. Office staff only.
 */
export function useTeamPerformance(enabled = true) {
  const organizationId = useActiveOrgId()
  const trpc = useTRPC()
  return useQuery({
    ...trpc.teams.performance.queryOptions({
      organizationId: organizationId ?? '',
    }),
    enabled: enabled && organizationId !== undefined,
    select: (data) => ({
      days: data.days,
      byId: new Map(data.members.map((m) => [m.memberId, m])),
    }),
  })
}

/** Owners and admins: change role, access or certifications, or remove. */
export function useMemberMutations() {
  const organizationId = useActiveOrgId()
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: teamMembersKey(organizationId),
      }),
      queryClient.invalidateQueries(trpc.teams.performance.pathFilter()),
      queryClient.invalidateQueries(trpc.crews.list.pathFilter()),
    ])
  const opts = (failure: string) => ({
    scope: { id: 'team-members' },
    onSettled: refresh,
    onError: (e: { message: string }) =>
      toast(`${failure}: ${e.message}`, 'warning'),
  })
  const update = useMutation(
    trpc.teams.updateMember.mutationOptions(opts('Couldn’t save')),
  )
  const remove = useMutation(
    trpc.teams.removeMember.mutationOptions(opts('Couldn’t remove')),
  )
  const base = { organizationId: organizationId ?? '' }
  const ok = () => true
  const failed = () => false
  return {
    update: (
      memberId: string,
      patch: {
        role?: InviteRole
        status?: 'active' | 'disabled'
        certifications?: Array<string>
      },
    ) => update.mutateAsync({ ...base, memberId, ...patch }).then(ok, failed),
    remove: (memberId: string) =>
      remove.mutateAsync({ ...base, memberId }).then(ok, failed),
    busy: update.isPending || remove.isPending,
  }
}
