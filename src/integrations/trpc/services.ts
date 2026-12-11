import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import * as Sentry from '@sentry/tanstackstart-react'

import { localToday, orgTimezone } from './client-history'
import { dbError } from './errors'
import { MAX_CENTS } from './limits'
import { organizationProcedure, requireOrgPermission } from './init'
import { can } from '#/integrations/organization/permissions'

import type { TRPCRouterRecord } from '@trpc/server'

const SERVICE_COLUMNS =
  'id, organization_id, name, description, unit, default_price_cents, default_duration_minutes, color, equipment, frequency, season_start_month, season_end_month, precipitation_type, precipitation_action, archived_at, created_at, updated_at'

const manageServices = requireOrgPermission('manageServices')
// Office staff (everyone but workers) see the Services page.
const viewUsage = requireOrgPermission('manageJobs')

/** How many days back the usage figures on the Services page reach. */
export const USAGE_DAYS = 30

/** `date` ("2026-11-30") moved by `days`. */
function shiftDate(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Splits ids so each `.in()` filter keeps the request URL short. */
function chunks<T>(items: Array<T>, size = 150) {
  const out: Array<Array<T>> = []
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size))
  return out
}

const month = z.number().int().min(1).max(12)

const fields = {
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable(),
  unit: z.enum([
    'monthly',
    'hour',
    'visit',
    'sqft',
    'linear_ft',
    'yard',
    'bag',
  ]),
  default_price_cents: z.number().int().min(0).max(MAX_CENTS),
  default_duration_minutes: z.number().int().min(1).max(1440).nullable(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  equipment: z.array(z.string().trim().min(1).max(100)).max(50),
  frequency: z.enum(['one_time', 'weekly', 'biweekly', 'monthly']),
  // Both months or neither; start after end wraps over new year.
  season_start_month: month.nullable(),
  season_end_month: month.nullable(),
  precipitation_type: z.enum(['none', 'rain', 'snow', 'any']).optional(),
  precipitation_action: z.enum(['none', 'schedule', 'reschedule']).optional(),
}

const seasonIsPaired = (v: {
  season_start_month?: number | null
  season_end_month?: number | null
}) =>
  (v.season_start_month === undefined) === (v.season_end_month === undefined) &&
  (v.season_start_month === null) === (v.season_end_month === null)

const seasonMessage = {
  message: 'Set both season months or neither',
  path: ['season_start_month'],
}

const precipitationIsPaired = (v: {
  precipitation_type?: string
  precipitation_action?: string
}) =>
  (v.precipitation_type === undefined) ===
    (v.precipitation_action === undefined) &&
  (v.precipitation_type === 'none') === (v.precipitation_action === 'none')

const precipitationMessage = {
  message: 'Set both precipitation and suggested action, or disable both',
  path: ['precipitation_type'],
}

export const servicesRouter = {
  /**
   * Work done per service lately: completed visits dated in the last
   * USAGE_DAYS days (org timezone) whose job has a line for the service, and
   * what those lines were worth before tax. A visit counts once per service.
   * Revenue is null for roles that can't see revenue.
   */
  usage: viewUsage.query(({ ctx }) =>
    Sentry.startSpan({ name: 'services.usage' }, async () => {
      const org = ctx.organizationId
      const today = localToday(await orgTimezone(ctx.supabase, org))
      const since = shiftDate(today, -USAGE_DAYS)

      const visits = await ctx.supabase
        .from('visits')
        .select('job_id')
        .eq('organization_id', org)
        .eq('status', 'completed')
        .gte('scheduled_date', since)
        .lte('scheduled_date', today)
      if (visits.error) throw dbError(visits.error)

      // Completed visits per job: each one repeats the job's lines.
      const visitsPerJob = new Map<string, number>()
      for (const v of visits.data) {
        visitsPerJob.set(v.job_id, (visitsPerJob.get(v.job_id) ?? 0) + 1)
      }

      const lines = await Promise.all(
        chunks([...visitsPerJob.keys()]).map((ids) =>
          ctx.supabase
            .from('job_line_items')
            .select('job_id, service_id, amount_cents')
            .eq('organization_id', org)
            .in('job_id', ids),
        ),
      )

      const byService = new Map<
        string,
        { jobs: Set<string>; visits: number; revenueCents: number }
      >()
      for (const result of lines) {
        if (result.error) throw dbError(result.error)
        for (const line of result.data) {
          if (!line.service_id) continue
          const times = visitsPerJob.get(line.job_id) ?? 0
          let entry = byService.get(line.service_id)
          if (!entry) {
            entry = { jobs: new Set(), visits: 0, revenueCents: 0 }
            byService.set(line.service_id, entry)
          }
          if (!entry.jobs.has(line.job_id)) {
            entry.jobs.add(line.job_id)
            entry.visits += times
          }
          entry.revenueCents += (line.amount_cents ?? 0) * times
        }
      }

      const showRevenue = can.viewRevenue(ctx.role)
      return {
        since,
        days: USAGE_DAYS,
        services: [...byService].map(([serviceId, u]) => ({
          serviceId,
          visits: u.visits,
          revenueCents: showRevenue ? u.revenueCents : null,
        })),
      }
    }),
  ),

  list: organizationProcedure.query(async ({ ctx }) => {
    const { data, error } = await ctx.supabase
      .from('services')
      .select(SERVICE_COLUMNS)
      .eq('organization_id', ctx.organizationId)
      .order('name', { ascending: true })
    if (error) throw dbError(error)
    return data
  }),

  create: manageServices
    .input(
      z
        .object(fields)
        .refine(seasonIsPaired, seasonMessage)
        .refine(precipitationIsPaired, precipitationMessage),
    )
    .mutation(async ({ ctx, input }) => {
      const { organizationId: _org, ...values } = input
      const { data, error } = await ctx.supabase
        .from('services')
        .insert({
          ...values,
          precipitation_type: values.precipitation_type ?? 'none',
          precipitation_action: values.precipitation_action ?? 'none',
          organization_id: ctx.organizationId,
        })
        .select(SERVICE_COLUMNS)
        .single()
      if (error) throw dbError(error)
      return data
    }),

  update: manageServices
    .input(
      z
        .object(fields)
        .partial()
        .extend({ id: z.uuid() })
        .refine(seasonIsPaired, seasonMessage)
        .refine(precipitationIsPaired, precipitationMessage),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, organizationId: _org, ...patch } = input
      if (Object.keys(patch).length === 0) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Nothing to update',
        })
      }
      const { data, error } = await ctx.supabase
        .from('services')
        .update(patch)
        .eq('organization_id', ctx.organizationId)
        .eq('id', id)
        .select(SERVICE_COLUMNS)
      if (error) throw dbError(error)
      if (data.length === 0) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Service not found',
        })
      }
      return data[0]
    }),

  setArchived: manageServices
    .input(z.object({ id: z.uuid(), archived: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('services')
        .update({
          archived_at: input.archived ? new Date().toISOString() : null,
        })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.id)
        .select(SERVICE_COLUMNS)
      if (error) throw dbError(error)
      if (data.length === 0) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Service not found',
        })
      }
      return data[0]
    }),
} satisfies TRPCRouterRecord
