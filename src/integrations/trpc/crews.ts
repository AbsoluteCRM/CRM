import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { dbError } from './errors'
import { organizationProcedure, requireOrgPermission } from './init'

import type { TRPCRouterRecord } from '@trpc/server'

const CREW_COLUMNS =
  'id, organization_id, name, color, vehicle, default_start_time, max_work_minutes, disabled_at, archived_at, created_at, updated_at'

const manageCrews = requireOrgPermission('manageCrews')
// Permanent deletes are for owners and managers; delete_crew checks the same.
const deleteCrews = requireOrgPermission('manageTeam')
const crewInput = z.object({ crewId: z.uuid() })
const notFound = () =>
  new TRPCError({ code: 'NOT_FOUND', message: 'Crew not found' })

export const crewsRouter = {
  // Membership is verified; RLS also limits rows to the caller's orgs.
  list: organizationProcedure.query(async ({ ctx }) => {
    const { data, error } = await ctx.supabase
      .from('crews')
      .select(`${CREW_COLUMNS}, crew_members(member_id, is_lead)`)
      .eq('organization_id', ctx.organizationId)
      .is('archived_at', null)
      .order('name', { ascending: true })
    if (error) throw dbError(error)
    return data
  }),

  create: manageCrews
    .input(
      z.object({
        name: z.string().trim().min(1).max(100),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('crews')
        .insert({
          organization_id: ctx.organizationId,
          name: input.name,
          color: input.color ?? null,
        })
        .select(`${CREW_COLUMNS}, crew_members(member_id, is_lead)`)
        .single()
      if (error) throw dbError(error)
      return data
    }),

  update: manageCrews
    .input(
      z
        .object({
          crewId: z.uuid(),
          name: z.string().trim().min(1).max(100).optional(),
          vehicle: z.string().trim().max(200).nullable().optional(),
        })
        .refine((v) => v.name !== undefined || v.vehicle !== undefined, {
          message: 'Nothing to update',
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('crews')
        .update({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.vehicle !== undefined && {
            vehicle: input.vehicle || null,
          }),
        })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.crewId)
        .select('id')
      if (error) throw dbError(error)
      if (data.length === 0) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Crew not found' })
      }
      return { id: input.crewId }
    }),

  /**
   * Inactive crews stay on the board with their roster but take no new
   * routes (a trigger on routes enforces it).
   */
  setActive: manageCrews
    .input(crewInput.extend({ active: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('crews')
        .update({ disabled_at: input.active ? null : new Date().toISOString() })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.crewId)
        .is('archived_at', null)
        .select('id')
      if (error) throw dbError(error)
      if (data.length === 0) throw notFound()
      return { id: input.crewId }
    }),

  /**
   * Hides a crew from the board but keeps it and its routes. Its members go
   * back to Unassigned, and its name can be reused while it's archived.
   */
  archive: manageCrews.input(crewInput).mutation(async ({ ctx, input }) => {
    const members = await ctx.supabase
      .from('crew_members')
      .delete()
      .eq('organization_id', ctx.organizationId)
      .eq('crew_id', input.crewId)
    if (members.error) throw dbError(members.error)
    const { data, error } = await ctx.supabase
      .from('crews')
      .update({ archived_at: new Date().toISOString() })
      .eq('organization_id', ctx.organizationId)
      .eq('id', input.crewId)
      .is('archived_at', null)
      .select('id')
    if (error) throw dbError(error)
    if (data.length === 0) throw notFound()
    return { id: input.crewId }
  }),

  archived: manageCrews.query(async ({ ctx }) => {
    const { data, error } = await ctx.supabase
      .from('crews')
      .select(CREW_COLUMNS)
      .eq('organization_id', ctx.organizationId)
      .not('archived_at', 'is', null)
      .order('archived_at', { ascending: false })
    if (error) throw dbError(error)
    return data
  }),

  /** Brings an archived crew back, active and empty. */
  restore: manageCrews.input(crewInput).mutation(async ({ ctx, input }) => {
    const { data, error } = await ctx.supabase
      .from('crews')
      .update({ archived_at: null, disabled_at: null })
      .eq('organization_id', ctx.organizationId)
      .eq('id', input.crewId)
      .not('archived_at', 'is', null)
      .select('id')
    if (error) {
      throw dbError(error, {
        CONFLICT: 'Another crew already has this name. Rename it first.',
      })
    }
    if (data.length === 0) throw notFound()
    return { id: input.crewId }
  }),

  /** What a crew has done, so the UI can suggest archiving over deleting. */
  history: manageCrews.input(crewInput).query(async ({ ctx, input }) => {
    const crew = await ctx.supabase
      .from('crews')
      .select('id')
      .eq('organization_id', ctx.organizationId)
      .eq('id', input.crewId)
      .maybeSingle()
    if (crew.error) throw dbError(crew.error)
    if (!crew.data) throw notFound()
    const { data, error } = await ctx.supabase.rpc('crew_history', {
      p_crew_id: input.crewId,
    })
    if (error) throw dbError(error)
    const h = (data as typeof data | null)?.[0]
    return {
      pastRoutes: h?.past_routes ?? 0,
      upcomingRoutes: h?.upcoming_routes ?? 0,
      completedVisits: h?.completed_visits ?? 0,
      lastRouteDate: h?.last_route_date ?? null,
    }
  }),

  /**
   * Removes a crew and its routes for good (owners and managers). Each
   * worker's time entries, shifts and completed visits are kept.
   */
  delete: deleteCrews.input(crewInput).mutation(async ({ ctx, input }) => {
    // Scope the id to the verified org before the security-definer RPC.
    const crew = await ctx.supabase
      .from('crews')
      .select('id')
      .eq('organization_id', ctx.organizationId)
      .eq('id', input.crewId)
      .maybeSingle()
    if (crew.error) throw dbError(crew.error)
    if (!crew.data) throw notFound()
    const { data, error } = await ctx.supabase.rpc('delete_crew', {
      p_crew_id: input.crewId,
    })
    if (error) throw dbError(error, { NOT_FOUND: 'Crew not found' })
    return { routesRemoved: data }
  }),

  moveMember: manageCrews
    .input(z.object({ memberId: z.uuid(), crewId: z.uuid().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const { error } = await ctx.supabase.rpc('move_crew_member', {
        p_organization_id: ctx.organizationId,
        p_member_id: input.memberId,
        p_crew_id: input.crewId,
      })
      if (error) throw dbError(error)
    }),

  setLead: manageCrews
    .input(z.object({ crewId: z.uuid(), memberId: z.uuid().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const { error } = await ctx.supabase.rpc('set_crew_lead', {
        p_organization_id: ctx.organizationId,
        p_crew_id: input.crewId,
        p_member_id: input.memberId,
      })
      if (error) throw dbError(error)
    }),
} satisfies TRPCRouterRecord
