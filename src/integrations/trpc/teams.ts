import * as Sentry from '@sentry/tanstackstart-react'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { localToday, orgTimezone } from './client-history'
import { dbError } from './errors'
import { protectedProcedure, requireOrgPermission } from './init'
import {
  generateInviteToken,
  invitationConfig,
  INVITE_TTL_MS,
  sendInvitation,
} from '#/server/invitations'
import type { TRPCRouterRecord } from '@trpc/server'

const manageTeam = requireOrgPermission('manageTeam')

/** How many days back the Performance tab reaches. */
export const PERFORMANCE_DAYS = 90

/** `date` ("2026-11-30") moved by `days`. */
function shiftDate(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const memberMessages = {
  FORBIDDEN:
    'You can’t change your own access, and only an owner can change an owner.',
  BAD_REQUEST: 'The company has to keep at least one active owner.',
}

export const teamsRouter = {
  /**
   * Per member for the Performance tab and profile: completed visits and
   * hours in the last PERFORMANCE_DAYS days on jobs assigned to their crew,
   * plus the stored customer rating, certifications and join date.
   */
  performance: requireOrgPermission('viewTeam').query(({ ctx }) =>
    Sentry.startSpan({ name: 'teams.performance' }, async () => {
      const org = ctx.organizationId
      const today = localToday(await orgTimezone(ctx.supabase, org))
      const since = shiftDate(today, -PERFORMANCE_DAYS)
      const [members, crews, visits] = await Promise.all([
        ctx.supabase
          .from('organization_members')
          .select('id, rating, certifications, created_at')
          .eq('organization_id', org),
        ctx.supabase
          .from('crews')
          .select('id, name, crew_members(member_id)')
          .eq('organization_id', org),
        ctx.supabase
          .from('visits')
          .select(
            'actual_start, actual_end, duration_minutes, jobs(preferred_crew_id)',
          )
          .eq('organization_id', org)
          .eq('status', 'completed')
          .gte('scheduled_date', since)
          .lte('scheduled_date', today),
      ])
      for (const r of [members, crews, visits]) {
        if (r.error) throw dbError(r.error)
      }

      // Visits and minutes per crew; actual times when recorded.
      const byCrew = new Map<string, { jobs: number; minutes: number }>()
      for (const v of visits.data ?? []) {
        const crewId = v.jobs.preferred_crew_id
        if (!crewId) continue
        const minutes =
          v.actual_start && v.actual_end
            ? (Date.parse(v.actual_end) - Date.parse(v.actual_start)) / 60000
            : v.duration_minutes
        const entry = byCrew.get(crewId) ?? { jobs: 0, minutes: 0 }
        entry.jobs += 1
        entry.minutes += minutes
        byCrew.set(crewId, entry)
      }
      // A member is in at most one crew.
      const crewOf = new Map<string, { id: string; name: string }>()
      for (const c of crews.data ?? []) {
        for (const cm of c.crew_members) {
          crewOf.set(cm.member_id, { id: c.id, name: c.name })
        }
      }

      return {
        since,
        days: PERFORMANCE_DAYS,
        members: (members.data ?? []).map((m) => {
          const crew = crewOf.get(m.id) ?? null
          const work = (crew && byCrew.get(crew.id)) ?? { jobs: 0, minutes: 0 }
          return {
            memberId: m.id,
            crewName: crew?.name ?? null,
            jobs: work.jobs,
            hours: Math.round(work.minutes / 60),
            rating: m.rating === null ? null : Number(m.rating),
            certifications: m.certifications,
            joinedAt: m.created_at,
          }
        }),
      }
    }),
  ),

  /**
   * Owners and admins change a member's role, access (disable for a
   * suspension or firing, re-enable later) or certifications. Nobody changes
   * their own role or access.
   */
  updateMember: manageTeam
    .input(
      z
        .object({
          memberId: z.uuid(),
          role: z.enum(['admin', 'dispatcher', 'worker']).optional(),
          status: z.enum(['active', 'disabled']).optional(),
          certifications: z
            .array(z.string().trim().min(1).max(80))
            .max(30)
            .optional(),
        })
        .refine(
          (v) =>
            v.role !== undefined ||
            v.status !== undefined ||
            v.certifications !== undefined,
          { message: 'Nothing to update' },
        ),
    )
    .mutation(({ ctx, input }) =>
      Sentry.startSpan({ name: 'teams.updateMember' }, async () => {
        const { memberId, role, status, certifications } = input
        if (
          memberId === ctx.memberId &&
          (role !== undefined || status !== undefined)
        ) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'You can’t change your own role or access.',
          })
        }
        const patch = {
          ...(role !== undefined && { role }),
          ...(status !== undefined && { status }),
          ...(certifications !== undefined && {
            certifications: [...new Set(certifications)],
          }),
        }
        const { data, error } = await ctx.supabase
          .from('organization_members')
          .update(patch)
          .eq('organization_id', ctx.organizationId)
          .eq('id', memberId)
          .select('id, role, status, certifications')
        if (error) throw dbError(error, memberMessages)
        if (data.length === 0) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Team member not found',
          })
        }
        return data[0]
      }),
    ),

  /**
   * Owners and admins remove a member for good. Only works while they have
   * no clock-in or visit time records; otherwise disable them instead.
   */
  removeMember: manageTeam
    .input(z.object({ memberId: z.uuid() }))
    .mutation(({ ctx, input }) =>
      Sentry.startSpan({ name: 'teams.removeMember' }, async () => {
        if (input.memberId === ctx.memberId) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'You can’t remove yourself.',
          })
        }
        const { data, error } = await ctx.supabase
          .from('organization_members')
          .delete()
          .eq('organization_id', ctx.organizationId)
          .eq('id', input.memberId)
          .select('id')
        if (error) {
          throw dbError(error, {
            ...memberMessages,
            BAD_REQUEST:
              error.code === '23503'
                ? 'They have work history (clock-ins or visit times), so they can’t be removed. Disable them instead.'
                : memberMessages.BAD_REQUEST,
          })
        }
        if (data.length === 0) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Team member not found',
          })
        }
        return { id: input.memberId }
      }),
    ),

  invite: requireOrgPermission('manageTeam')
    .input(
      z.object({
        email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
        role: z.enum(['admin', 'dispatcher', 'worker']),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const config = invitationConfig()
      const { data: organization, error: orgError } = await ctx.supabase
        .from('organizations')
        .select('name, timezone')
        .eq('id', ctx.organizationId)
        .single()
      if (orgError)
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Could not load the team. Try again.',
          cause: orgError,
        })
      const { token, tokenHash } = generateInviteToken()
      const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString()
      const { error } = await ctx.supabase
        .from('organization_invitations')
        .insert({
          organization_id: ctx.organizationId,
          email: input.email,
          role: input.role,
          token_hash: tokenHash,
          expires_at: expiresAt,
        })
      let resent = false
      if (error) {
        if (
          error.code !== '23505' ||
          !error.message.includes('organization_invitations_pending_email_idx')
        ) {
          throw new TRPCError({
            code:
              error.code === '42501' ? 'FORBIDDEN' : 'INTERNAL_SERVER_ERROR',
            message:
              'Could not create the invitation. Check your permissions and try again.',
            cause: error,
          })
        }
        const { data, error: updateError } = await ctx.supabase
          .from('organization_invitations')
          .update({
            role: input.role,
            token_hash: tokenHash,
            expires_at: expiresAt,
          })
          .eq('organization_id', ctx.organizationId)
          .eq('email', input.email)
          .is('accepted_at', null)
          .select('id')
        if (updateError || data.length !== 1)
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Could not replace the pending invitation. Try again.',
            cause: updateError ?? undefined,
          })
        resent = true
      }
      const inviteLink = `${config.origin}/accept-invite?token=${token}`
      const delivery = await sendInvitation(config, {
        organization: organization.name,
        role: input.role,
        inviteLink,
        expiresAt,
        timezone: organization.timezone,
        email: input.email,
        tokenHash,
      })
      return { inviteLink, resent, delivery }
    }),
  acceptInvite: protectedProcedure
    .input(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }))
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc('accept_invitation', {
        p_token: input.token,
      })
      if (error)
        throw dbError(error, {
          BAD_REQUEST:
            'This invitation is invalid, expired, already used, or intended for another email. Use the invited account or ask for a new invitation.',
          CONFLICT:
            'You are already a member of this team. Open your dashboard to select it.',
          FORBIDDEN:
            'This account cannot accept this invitation. Sign in with the invited email or request a new invitation.',
          INTERNAL_SERVER_ERROR:
            'Unable to confirm acceptance. Try again; if you have already joined, open your dashboard.',
        })
      return { organizationId: data.organization_id }
    }),
} satisfies TRPCRouterRecord
