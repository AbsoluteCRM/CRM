import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { dbError, notFound } from './errors'
import { requireOrgPermission } from './init'
import { ROLES } from '#/lib/bulk-routes/columns'
import {
  APPEND_BATCH,
  FIELD_LIMITS,
  MAX_CELL_CHARS,
  MAX_COLUMNS,
  MAX_HEADER_CHARS,
  MAX_NAME_CHARS,
  MAX_PLANS,
  MAX_ROWS,
  MAX_ROW_CHARS,
  charLength,
  cleanText,
} from '#/lib/bulk-routes/limits'
import { mapRow } from '#/lib/bulk-routes/rows'

import type { TRPCRouterRecord } from '@trpc/server'

const STOPS_PAGE = 100

const manageJobs = requireOrgPermission('manageJobs')

/** Cleaned of what Postgres can't store, and limited in code points. */
const text = (max: number) =>
  z
    .string()
    .transform(cleanText)
    .refine((v) => charLength(v) <= max, `Use at most ${max} characters`)

const mappingSchema = z.object({
  roles: z
    .array(z.enum(ROLES))
    .min(1)
    .max(MAX_COLUMNS)
    .refine((roles) => roles.includes('address'), 'Pick the Address column')
    .refine((roles) => {
      const used = roles.filter((role) => role !== 'ignore')
      return new Set(used).size === used.length
    }, 'Use each column role once'),
  defaultCity: text(FIELD_LIMITS.city),
  defaultRegion: text(FIELD_LIMITS.region),
})

// Cells are cleaned but never trimmed: `mapRow` measures them as received.
const rowSchema = z.object({
  sourceRow: z.number().int().min(1).max(2_000_000),
  cells: z
    .array(text(MAX_CELL_CHARS))
    .max(MAX_COLUMNS)
    .refine(
      (cells) =>
        cells.reduce((sum, cell) => sum + charLength(cell), 0) <= MAX_ROW_CHARS,
      'A row is too long',
    ),
})

// Generated view columns are all nullable, so rows are checked as they arrive.
const planRow = z.object({
  id: z.string(),
  name: z.string(),
  plan_date: z.string(),
  country: z.string(),
  row_total: z.number(),
  stored: z.number(),
  problems: z.number(),
  duplicates: z.number(),
})
const PLAN_COLUMNS = Object.keys(planRow.shape).join(', ')

const stopRow = z.object({
  row_number: z.number(),
  source_row: z.number(),
  raw_values: z.array(z.string()),
  invalid_reason: z.string().nullable(),
  address_line1: z.string().nullable(),
  address_line2: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  postal_code: z.string().nullable(),
  quantity: z.number(),
  service_minutes: z.number().nullable(),
  notes: z.string().nullable(),
  duplicate_of_row: z.number().nullable(),
})
const STOP_COLUMNS = Object.keys(stopRow.shape).join(', ')

const planInput = z.object({ planId: z.uuid() })

export const bulkRoutesRouter = {
  list: manageJobs.query(async ({ ctx }) => {
    const { data, error } = await ctx.supabase
      .from('bulk_route_plan_overview')
      .select(PLAN_COLUMNS)
      .eq('organization_id', ctx.organizationId)
      .order('created_at', { ascending: false })
      .limit(MAX_PLANS)
    if (error) throw dbError(error)
    return z.array(planRow).parse(data)
  }),

  get: manageJobs.input(planInput).query(async ({ ctx, input }) => {
    const { data, error } = await ctx.supabase
      .from('bulk_route_plan_overview')
      .select(PLAN_COLUMNS)
      .eq('organization_id', ctx.organizationId)
      .eq('id', input.planId)
      .maybeSingle()
    if (error) throw dbError(error)
    if (!data) throw notFound('List')
    return planRow.parse(data)
  }),

  create: manageJobs
    .input(
      z
        .object({
          name: z
            .string()
            .transform((v) => cleanText(v).trim())
            .refine((v) => v !== '', 'Enter a name')
            .refine(
              (v) => charLength(v) <= MAX_NAME_CHARS,
              `Use at most ${MAX_NAME_CHARS} characters`,
            ),
          planDate: z.iso.date(),
          country: z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country'),
          headers: z.array(text(MAX_HEADER_CHARS)).min(1).max(MAX_COLUMNS),
          mapping: mappingSchema,
          rowTotal: z.number().int().min(1).max(MAX_ROWS),
        })
        .refine(
          (v) => v.mapping.roles.length === v.headers.length,
          'The columns and their roles do not match',
        ),
    )
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.supabase
        .from('bulk_route_plans')
        .select('id')
        .eq('organization_id', ctx.organizationId)
        .limit(MAX_PLANS)
      if (existing.error) throw dbError(existing.error)
      if (existing.data.length >= MAX_PLANS)
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `You have ${MAX_PLANS} lists. Delete an old one first.`,
        })

      const { data, error } = await ctx.supabase
        .from('bulk_route_plans')
        .insert({
          organization_id: ctx.organizationId,
          name: input.name,
          plan_date: input.planDate,
          country: input.country,
          source_headers: input.headers,
          mapping: input.mapping,
          row_total: input.rowTotal,
        })
        .select('id')
        .single()
      if (error) throw dbError(error)
      return { id: data.id }
    }),

  appendRows: manageJobs
    .input(
      planInput.extend({
        firstRow: z.number().int().min(1).max(MAX_ROWS),
        rows: z.array(rowSchema).min(1).max(APPEND_BATCH),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const plan = await ctx.supabase
        .from('bulk_route_plans')
        .select('source_headers, mapping, country, row_total')
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.planId)
        .maybeSingle()
      if (plan.error) throw dbError(plan.error)
      if (!plan.data) throw notFound('List')
      const { source_headers, country, row_total } = plan.data
      const mapping = mappingSchema.parse(plan.data.mapping)

      const throughRow = input.firstRow + input.rows.length - 1
      if (throughRow > row_total)
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'More rows than this list holds',
        })

      // PostgREST inserts the union of the keys, so every row has them all.
      const rows = input.rows.map(({ sourceRow, cells }, i) => {
        const result = mapRow(cells, source_headers, mapping, country)
        const stop = result.ok ? result.stop : null
        return {
          organization_id: ctx.organizationId,
          plan_id: input.planId,
          row_number: input.firstRow + i,
          source_row: sourceRow,
          raw_values: cells,
          invalid_reason: result.ok ? null : result.reason,
          address_line1: stop?.address_line1 ?? null,
          address_line2: stop?.address_line2 ?? null,
          city: stop?.city ?? null,
          region: stop?.region ?? null,
          postal_code: stop?.postal_code ?? null,
          address_key: stop?.address_key ?? null,
          quantity: stop?.quantity ?? 1,
          service_minutes: stop?.service_minutes ?? null,
          notes: stop?.notes ?? null,
        }
      })
      // A chunk sent again after a lost reply adds nothing.
      const { error } = await ctx.supabase
        .from('bulk_route_stops')
        .upsert(rows, {
          onConflict: 'organization_id,plan_id,row_number',
          ignoreDuplicates: true,
        })
      // The list can be deleted between the read above and this write.
      if (error?.code === '23503') throw notFound('List')
      if (error) throw dbError(error)
      return { throughRow }
    }),

  stops: manageJobs
    .input(
      planInput.extend({
        filter: z.enum(['all', 'problems', 'duplicates']),
        cursor: z.number().int().min(1).nullish(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const plan = await ctx.supabase
        .from('bulk_route_plans')
        .select('id')
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.planId)
        .maybeSingle()
      if (plan.error) throw dbError(plan.error)
      if (!plan.data) throw notFound('List')

      let query = ctx.supabase
        .from('bulk_route_stop_rows')
        .select(STOP_COLUMNS)
        .eq('organization_id', ctx.organizationId)
        .eq('plan_id', input.planId)
        .gte('row_number', input.cursor ?? 1)
      if (input.filter === 'problems')
        query = query.not('invalid_reason', 'is', null)
      if (input.filter === 'duplicates')
        query = query.not('duplicate_of_row', 'is', null)
      // One past the page, to know where the next one starts.
      const { data, error } = await query
        .order('row_number')
        .limit(STOPS_PAGE + 1)
      if (error) throw dbError(error)
      const rows = z.array(stopRow).parse(data)
      return {
        rows: rows.slice(0, STOPS_PAGE),
        nextCursor: rows.at(STOPS_PAGE)?.row_number ?? null,
      }
    }),

  delete: manageJobs.input(planInput).mutation(async ({ ctx, input }) => {
    const { data, error } = await ctx.supabase
      .from('bulk_route_plans')
      .delete()
      .eq('organization_id', ctx.organizationId)
      .eq('id', input.planId)
      .select('id')
    if (error) throw dbError(error)
    if (!data.length) throw notFound('List')
    return { id: input.planId }
  }),
} satisfies TRPCRouterRecord
