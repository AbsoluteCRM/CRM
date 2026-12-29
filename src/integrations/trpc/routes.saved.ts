import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import {
  valuePeriod,
  valueSave,
  valueSnapshot,
  readPeriod,
} from '#/integrations/routes/route-value'
import { dbError, notFound } from './errors'
import { requireOrgPermission } from './init'
import type { TRPCRouterRecord } from '@trpc/server'

const manageRoutes = requireOrgPermission('manageJobs')
const PAGE_SIZE = 30
const MAX_STOPS = 500
const uuid = z.uuid()
const date = z.iso.date()
const revision = z.number().int().positive().max(2147483647)
const page = {
  cursor: uuid.nullish(),
  search: z.string().trim().max(120).optional(),
}
const conversion = z.array(
  z.object({
    id: uuid,
    date: date.nullable(),
    updatedAt: z.iso.datetime({ offset: true }),
    action: z.enum(['protected', 'reuse', 'retire']),
  }),
)
const dateRange = {
  alternates: z.record(uuid, z.boolean()).optional(),
  conversions: z.record(uuid, conversion).optional(),
  approvals: z.record(uuid, z.record(date, date)).optional(),
  publishMode: z.enum(['manual', 'full', 'rolling']).optional(),
  leadDays: z.number().int().min(0).max(365).nullish(),
  startDate: date,
  endDate: date.nullable(),
}

const schedule = z
  .discriminatedUnion('cadence', [
    z.object({
      ...dateRange,
      cadence: z.literal('monthly'),
      monthDay: z.number().int().min(1).max(31),
    }),
    z.object({
      ...dateRange,
      cadence: z.enum(['weekly', 'biweekly']),
      weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    }),
  ])
  .refine(
    ({ startDate, endDate }) => endDate === null || endDate >= startDate,
    {
      path: ['endDate'],
      message: 'End date must be on or after the start date',
    },
  )

  .refine(
    (s) =>
      s.publishMode === 'rolling' ? s.leadDays != null : s.leadDays == null,
    { message: 'Only rolling schedules require a lead time' },
  )
  .refine((s) => s.publishMode !== 'full' || !!s.endDate, {
    message: 'Full publication requires an end date',
  })

const routeFields = 'id, name, revision, default_crew_id'
// Route valuation tables also connect routes, stops and jobs. Follow the direct keys.
const routeStops =
  'saved_route_jobs!saved_route_jobs_organization_id_saved_route_id_fkey'
const stopJobKey = 'saved_route_jobs_organization_id_job_id_fkey'
const scheduleFields =
  'saved_route_schedules(cadence, weekdays, month_day, start_date, end_date, publish_mode, lead_days)'
const jobFields =
  'id, route_frequency, rrule, kind, title, number, status, clients(display_name), properties(address_line1, city, latitude, longitude), job_line_items(position, description, services(name))'
const jobOption = z.object({
  frequency: z.string().nullish(),
  alternate: z.boolean().optional(),
  needsConversion: z.boolean().optional(),
  id: uuid,
  kind: z.enum(['one_off', 'recurring', 'as_needed']),
  title: z.string(),
  number: z.string(),
  clientName: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  latitude: z.number().nullish(),
  longitude: z.number().nullish(),
  serviceNames: z.array(z.string()),
  status: z.enum(['active', 'on_hold', 'completed', 'cancelled']),
})
type JobOption = z.infer<typeof jobOption>
type ScheduleRow = {
  publish_mode: string
  lead_days: number | null
  cadence: string
  month_day: number | null
  weekdays: Array<number> | null
  start_date: string
  end_date: string | null
}

function readSchedule(row: ScheduleRow | null) {
  if (!row) return null
  const dates = {
    publishMode: row.publish_mode,
    leadDays: row.lead_days,
    startDate: row.start_date,
    endDate: row.end_date,
  }
  return schedule.parse(
    row.cadence === 'monthly'
      ? { ...dates, cadence: row.cadence, monthDay: row.month_day }
      : { ...dates, cadence: row.cadence, weekdays: row.weekdays },
  )
}

function readJob(row: {
  id: string
  route_frequency: string | null
  rrule: string | null
  kind: JobOption['kind']
  title: string
  number: string
  status: JobOption['status']
  clients: { display_name: string } | null
  properties: {
    address_line1: string
    city: string
    latitude: number | null
    longitude: number | null
  } | null
  job_line_items: Array<{
    position: number
    description: string
    services: { name: string } | null
  }>
}): JobOption {
  return {
    id: row.id,
    needsConversion: row.kind === 'recurring' && !row.route_frequency,
    frequency:
      row.route_frequency ??
      (row.kind === 'one_off'
        ? 'one_time'
        : row.kind === 'as_needed'
          ? 'as_needed'
          : /^FREQ=WEEKLY;(INTERVAL=2;)?BYDAY=(MO|TU|WE|TH|FR|SA|SU)$/.test(
                row.rrule ?? '',
              )
            ? row.rrule?.includes('INTERVAL')
              ? 'biweekly'
              : 'weekly'
            : /^FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01])$/.test(
                  row.rrule ?? '',
                )
              ? 'monthly'
              : null),
    kind: row.kind,
    title: row.title,
    number: row.number,
    status: row.status,
    clientName: row.clients?.display_name ?? null,
    address: row.properties?.address_line1 ?? null,
    city: row.properties?.city ?? null,
    latitude: row.properties?.latitude ?? null,
    longitude: row.properties?.longitude ?? null,
    serviceNames: [...row.job_line_items]
      .sort((a, b) => a.position - b.position)
      .map((line) => line.services?.name ?? line.description),
  }
}

const savedSummary = z.object({
  id: uuid,
  name: z.string(),
  revision,
  defaultCrewId: uuid.nullable(),
  schedule: schedule.nullable(),
  stopCount: z.number().int().nonnegative(),
})

function readPage<T extends { id: string }>(items: Array<T>) {
  return {
    items: items.slice(0, PAGE_SIZE),
    nextCursor: items.length > PAGE_SIZE ? items[PAGE_SIZE - 1].id : null,
  }
}

function searchPattern(search: string) {
  return '%' + search.replace(/[\\%_]/g, '\\$&') + '%'
}

const routeStatus = z.enum([
  'draft',
  'optimized',
  'published',
  'in_progress',
  'completed',
])

const monthResult = z.object({
  entries: z.array(
    z.object({
      savedRouteId: uuid,
      name: z.string(),
      revision,
      occurrenceDate: date.nullable(),
      date,
      status: z.enum([
        'projected',
        'skipped',
        'draft',
        'published',
        'in_progress',
        'completed',
        'covered',
        'changed',
      ]),
      routeId: uuid.nullable(),
      crewId: uuid.nullable(),
      deploymentId: uuid.nullable(),
      canReview: z.boolean(),
    }),
  ),
  routes: z.array(
    z.object({
      routeId: uuid,
      date,
      crewId: uuid,
      crewName: z.string(),
      status: routeStatus,
    }),
  ),
})

const routeJobs = z
  .array(uuid)
  .max(MAX_STOPS)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: 'Each job can appear only once on the route',
  })
const previewInputs = z.object({
  savedRouteId: uuid,
  date,
  occurrenceDate: date.optional(),
  crewId: uuid.optional(),
  agreementOverrides: z
    .record(uuid, date)
    .refine((v) => Object.keys(v).length <= MAX_STOPS)
    .optional(),
  choices: z
    .record(uuid, uuid)
    .refine((choices) => Object.keys(choices).length <= MAX_STOPS)
    .optional(),
})

function deploymentChoices({
  choices,
  agreementOverrides,
}: Pick<z.infer<typeof previewInputs>, 'choices' | 'agreementOverrides'>) {
  return {
    ...choices,

    ...(agreementOverrides && { agreementOverrides }),
  }
}
const outlookResult = z.object({
  jobs: z
    .array(
      z.object({
        jobId: uuid,
        title: z.string(),
        clientName: z.string().nullable(),
        kind: z.enum(['recurring', 'one_off', 'as_needed']),
        frequency: z.string().nullish(),
        rrule: z.string().nullable(),
        startDate: date.nullable(),
        endDate: date.nullable(),
        lines: z.array(
          z.object({ name: z.string().nullable(), description: z.string() }),
        ),
      }),
    )
    .max(MAX_STOPS),
  runs: z
    .array(
      z.object({
        occurrenceDate: date,
        date: date.nullable(),
        state: z.string(),
        reason: z.string().nullable(),
        items: z
          .array(
            z.object({
              jobId: uuid,
              sourceDate: date.nullable(),
              action: z.string(),
              reason: z.string().nullable(),
            }),
          )
          .max(MAX_STOPS),
      }),
    )
    .max(31),
})
const previewItem = z.object({
  sourceDate: date.nullable(),
  jobId: uuid,
  title: z.string(),
  clientName: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  area: z.string().nullable(),
  areaCrewId: uuid.nullable(),
  action: z.enum([
    'create',
    'move',
    'reuse',
    'attached',
    'blocked',
    'excluded',
  ]),
  reason: z.string().nullable(),
  visitId: uuid.nullable(),
  existingDate: date.nullable(),
  assignedRouteId: uuid.nullable(),
  jobUpdatedAt: z.string(),
  visitUpdatedAt: z.string().nullable(),
  visitChoices: z.array(
    z.object({
      id: uuid,
      windowStart: z.string().nullable(),
      status: z.string(),
    }),
  ),
})

const previewResult = z.object({
  savedRouteId: uuid,
  name: z.string(),
  revision,
  date,
  occurrenceDate: date.nullable(),
  crewId: uuid.nullable(),
  defaultCrewId: uuid.nullable(),
  suggestedCrewId: uuid.nullable(),
  suggestions: z.array(
    z.object({
      crewId: uuid,
      count: z.number().int().positive(),
      areas: z.array(z.string()),
    }),
  ),
  areas: z.array(z.string()),
  routeId: uuid.nullable(),
  routeStatus: routeStatus.nullable(),
  items: z.array(previewItem).max(MAX_STOPS),
})

const deployResult = z.object({
  status: z.enum(['deployed', 'covered', 'no_changes']),
  routeId: uuid.nullable(),
  visitIds: z.array(uuid),
  items: z.array(previewItem).max(MAX_STOPS),
})

function staleOnConcurrentWrite(error: { code?: string; message: string }) {
  // SQLSTATE 40001 also covers stale review fingerprints. Database lock races
  // should lead to the same refresh path as a stale draft on the client.
  if (error.code === '40001' || error.code === '40P01') {
    return new TRPCError({
      code: 'CONFLICT',
      message: 'Routing changed. Reload and review the current plan.',
      cause: error,
    })
  }
  return dbError(error)
}

const runInput = z.object({
  savedRouteId: uuid,
  occurrenceDate: date,
  revision,
})
const revenue = requireOrgPermission('viewRevenue')
export const savedRoutesRouter = {
  savedValue: revenue.input(valuePeriod).query(async ({ ctx, input }) => {
    const result = await readPeriod(
      input.startMonth,
      input.endMonth,
      async (p_chunk) => {
        const { data, error } = await ctx.supabase.rpc(
          'read_saved_route_value',
          {
            p_org: ctx.organizationId,
            p_id: input.savedRouteId,
            p_start: input.startMonth,
            p_end: input.endMonth,
            p_chunk,
          },
        )
        if (error) throw dbError(error)
        return valueSnapshot.parse(data)
      },
    )
    if (!result)
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'Route changed during loading. Reload to try again.',
      })
    return result
  }),
  saveValue: revenue.input(valueSave).mutation(async ({ ctx, input }) => {
    const { data, error } = await ctx.supabase.rpc('save_saved_route_value', {
      p_org: ctx.organizationId,
      p_id: input.savedRouteId,
      p_start: input.startMonth,
      p_end: input.endMonth,
      p_revision: input.revision,
      p_version: input.version,
      p_patch: input.patch,
    })
    if (error) throw staleOnConcurrentWrite(error)
    return data
  }),

  retryRun: manageRoutes.input(runInput).mutation(async ({ ctx, input }) => {
    const { error } = await ctx.supabase.rpc('retry_route_run', {
      p_org: ctx.organizationId,
      p_id: input.savedRouteId,
      p_occurrence: input.occurrenceDate,
      p_revision: input.revision,
    })
    if (error) throw staleOnConcurrentWrite(error)
  }),
  publishedStops: manageRoutes
    .input(z.object({ deploymentId: uuid }))
    .query(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('saved_route_deployment_visits')
        .select(
          'visits(id,jobs(title,clients(display_name),properties(address_line1)))',
        )
        .eq('organization_id', ctx.organizationId)
        .eq('deployment_id', input.deploymentId)
      if (error) throw dbError(error)
      return data.flatMap(({ visits: v }) =>
        v
          ? [
              {
                id: v.id,
                label: [
                  v.jobs.title,
                  v.jobs.clients.display_name,
                  v.jobs.properties.address_line1,
                ]
                  .filter(Boolean)
                  .join(' · '),
              },
            ]
          : [],
      )
    }),
  editPublishedRun: manageRoutes
    .input(
      runInput
        .extend({
          action: z.enum(['move', 'move_confirmed', 'skip', 'remove']),
          date: date.optional(),
          remove: z.array(uuid).min(1).max(MAX_STOPS).optional(),
        })
        .refine(
          (v) =>
            (v.action === 'move' || v.action === 'move_confirmed') ===
              !!v.date && (v.action === 'remove') === !!v.remove,
        ),
    )
    .mutation(async ({ ctx, input }) => {
      const { error } = await ctx.supabase.rpc('edit_published_run', {
        p_org: ctx.organizationId,
        p_id: input.savedRouteId,
        p_occurrence: input.occurrenceDate,
        p_revision: input.revision,
        p_action: input.action,
        p_date: input.date ?? null,
        p_remove: input.remove ?? [],
      })
      if (error) throw staleOnConcurrentWrite(error)
    }),
  runOutcomes: manageRoutes
    .input(z.object({ month: date.refine((m) => m.endsWith('-01')) }))
    .query(async ({ ctx, input }) => {
      const end = new Date(input.month)
      end.setUTCMonth(end.getUTCMonth() + 1, 0)
      const runs = []
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await ctx.supabase
          .from('saved_route_runs')
          .select(
            'saved_route_id,occurrence_date,deployment_date,revision,state,reason,attempts',
          )
          .eq('organization_id', ctx.organizationId)
          .gte('deployment_date', input.month)
          .lte('deployment_date', end.toISOString().slice(0, 10))
          .order('saved_route_id')
          .order('occurrence_date')
          .range(offset, offset + 499)
        if (error) throw dbError(error)
        runs.push(...data)
        if (data.length < 500) return runs
      }
    }),
  savedList: manageRoutes
    .input(
      z.object({
        ...page,
        type: z.enum(['all', 'as_needed', 'recurring']).optional(),
      }),
    )
    .output(
      z.object({ items: z.array(savedSummary), nextCursor: uuid.nullable() }),
    )
    .query(async ({ ctx, input }) => {
      let query = ctx.supabase
        .from('saved_routes')
        .select(`${routeFields}, ${scheduleFields}, ${routeStops}(count)`)
        .eq('organization_id', ctx.organizationId)
        .is('archived_at', null)
        .order('id', { ascending: false })
        .limit(PAGE_SIZE + 1)
      if (input.cursor) query = query.lt('id', input.cursor)
      if (input.search) query = query.ilike('name', searchPattern(input.search))
      if (input.type === 'as_needed')
        query = query.is('saved_route_schedules', null)
      if (input.type === 'recurring') {
        query = query.not('saved_route_schedules', 'is', null)
      }

      const { data, error } = await query
      if (error) throw dbError(error)
      return readPage(
        data.map((row) => ({
          id: row.id,
          name: row.name,
          revision: row.revision,
          defaultCrewId: row.default_crew_id,
          schedule: readSchedule(row.saved_route_schedules),
          stopCount: row.saved_route_jobs[0]?.count ?? 0,
        })),
      )
    }),

  savedDetail: manageRoutes
    .input(z.object({ savedRouteId: uuid }))
    .output(savedSummary.extend({ jobs: z.array(jobOption).max(MAX_STOPS) }))
    .query(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('saved_routes')
        .select(
          `${routeFields}, ${scheduleFields}, ${routeStops}(position, alternate, jobs!${stopJobKey}(${jobFields}))`,
        )
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.savedRouteId)
        .is('archived_at', null)
        .maybeSingle()
      if (error) throw dbError(error)
      if (!data) throw notFound('Saved route')

      const jobs = data.saved_route_jobs
        .sort((a, b) => a.position - b.position)
        .map(({ jobs: job, alternate }) => ({ ...readJob(job), alternate }))
      return {
        id: data.id,
        name: data.name,
        revision: data.revision,
        defaultCrewId: data.default_crew_id,
        schedule: readSchedule(data.saved_route_schedules),
        stopCount: jobs.length,
        jobs,
      }
    }),

  conversionPreview: manageRoutes
    .input(
      z.object({
        savedRouteId: uuid.optional(),
        jobId: uuid,
        schedule,
        alternate: z.boolean(),
      }),
    )
    .output(conversion)
    .query(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc('route_conversion', {
        p_org: ctx.organizationId,
        p_job: input.jobId,
        p_schedule: {
          ...input.schedule,
          savedRouteId: input.savedRouteId ?? null,
        },
        p_alternate: input.alternate,
      })
      if (error) throw staleOnConcurrentWrite(error)
      return conversion.parse(data)
    }),
  saveDefinition: manageRoutes
    .input(
      z
        .object({
          savedRouteId: uuid.optional(),
          revision: revision.optional(),
          name: z.string().trim().min(1).max(120),
          defaultCrewId: uuid.nullable(),
          jobIds: routeJobs,
          schedule: schedule.nullable(),
        })
        .refine(
          (v) =>
            !v.schedule?.publishMode ||
            v.schedule.publishMode === 'manual' ||
            !!v.defaultCrewId,
          { message: 'Select an active crew for automatic publication' },
        )
        .refine(
          (value) =>
            (value.savedRouteId === undefined) ===
            (value.revision === undefined),
          {
            path: ['revision'],
            message: 'Reload the saved route before editing',
          },
        ),
    )
    .output(z.object({ id: uuid, revision }))
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc('save_route_definition', {
        p_org: ctx.organizationId,
        p_id: input.savedRouteId ?? null,
        p_revision: input.revision ?? null,
        p_name: input.name,
        p_crew: input.defaultCrewId,
        p_jobs: input.jobIds,
        p_schedule: input.schedule,
      })
      if (error) throw staleOnConcurrentWrite(error)
      return { id: data, revision: (input.revision ?? 0) + 1 }
    }),

  archiveDefinition: manageRoutes
    .input(z.object({ savedRouteId: uuid, revision }))
    .output(z.object({ id: uuid }))
    .mutation(async ({ ctx, input }) => {
      const { error } = await ctx.supabase.rpc('archive_route_definition', {
        p_org: ctx.organizationId,
        p_id: input.savedRouteId,
        p_revision: input.revision,
      })
      if (error) throw staleOnConcurrentWrite(error)
      return { id: input.savedRouteId }
    }),

  savedJobOptions: manageRoutes
    .input(z.object(page))
    .output(
      z.object({ items: z.array(jobOption), nextCursor: uuid.nullable() }),
    )
    .query(async ({ ctx, input }) => {
      let query = ctx.supabase
        .from('jobs')
        .select(
          `${jobFields}, claimed:saved_route_jobs!${stopJobKey}(), matching_client:clients(), matching_property:properties()`,
        )
        .eq('organization_id', ctx.organizationId)
        .eq('claimed.active', true)
        .is('claimed', null)
        .eq('status', 'active')
        .order('id', { ascending: false })
        .limit(PAGE_SIZE + 1)
      if (input.cursor) query = query.lt('id', input.cursor)
      if (input.search) {
        const pattern = searchPattern(input.search)
        const quoted = JSON.stringify(pattern)
        query = query
          .ilike('matching_client.display_name', pattern)
          .ilike('matching_property.address_line1', pattern)
          .or(
            `title.ilike.${quoted},number.ilike.${quoted},matching_client.not.is.null,matching_property.not.is.null`,
          )
      }
      const { data, error } = await query
      if (error) throw dbError(error)
      return readPage(data.map(readJob))
    }),

  deploymentMonth: manageRoutes
    .input(
      z.object({
        month: date.refine(
          (value) => value.endsWith('-01'),
          'Choose the first day of the month',
        ),
      }),
    )
    .output(monthResult)
    .query(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc('saved_route_month', {
        p_org: ctx.organizationId,
        p_month: input.month,
      })
      if (error) throw dbError(error)
      return monthResult.parse(data)
    }),

  setOccurrenceOverride: manageRoutes
    .input(
      z
        .object({
          savedRouteId: uuid,
          occurrenceDate: date,
          revision,
          action: z.enum(['skip', 'move', 'restore']),
          date: date.optional(),
        })
        .refine(
          (value) =>
            value.action === 'move'
              ? value.date !== undefined && value.date !== value.occurrenceDate
              : value.date === undefined,
          { path: ['date'], message: 'Choose a different date for a move' },
        ),
    )
    .output(z.object({ savedRouteId: uuid, occurrenceDate: date }))
    .mutation(async ({ ctx, input }) => {
      const { error } = await ctx.supabase.rpc('set_saved_route_override', {
        p_org: ctx.organizationId,
        p_id: input.savedRouteId,
        p_occurrence: input.occurrenceDate,
        p_revision: input.revision,
        p_action: input.action,
        p_date: input.date ?? null,
      })
      if (error) throw staleOnConcurrentWrite(error)
      return {
        savedRouteId: input.savedRouteId,
        occurrenceDate: input.occurrenceDate,
      }
    }),

  deploymentOutlook: manageRoutes
    .input(
      previewInputs
        .omit({ date: true })
        .extend({
          savedRouteId: uuid.optional(),
          revision: revision.optional(),
          schedule,
          jobIds: routeJobs,
          month: date.refine((m) => m.endsWith('-01')),
        })
        .refine((v) => !!v.savedRouteId === !!v.revision),
    )
    .output(outlookResult)
    .query(async ({ ctx, input }) => {
      const {
        savedRouteId,
        revision: routeRevision,
        schedule: routeSchedule,
        crewId,
        jobIds,
        month,
        occurrenceDate,
      } = input
      const { data, error } = await ctx.supabase.rpc(
        'route_deployment_outlook',
        {
          p_org: ctx.organizationId,
          p_input: {
            savedRouteId,
            revision: routeRevision,
            schedule: routeSchedule,
            crewId,
            jobIds,
            month,
            occurrenceDate,
            choices: deploymentChoices(input),
          },
        },
      )
      if (error) throw staleOnConcurrentWrite(error)
      return outlookResult.parse(data)
    }),
  previewDeployment: manageRoutes
    .input(previewInputs)
    .output(previewResult)
    .query(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc('preview_saved_route', {
        p_org: ctx.organizationId,
        p_id: input.savedRouteId,
        p_date: input.date,
        p_occurrence: input.occurrenceDate ?? null,
        p_crew: input.crewId ?? null,
        p_choices: deploymentChoices(input),
      })
      if (error) throw staleOnConcurrentWrite(error)
      return previewResult.parse(data)
    }),

  deployDefinition: manageRoutes
    .input(
      previewInputs.extend({
        crewId: uuid,
        review: previewResult,
        requestId: uuid,
        allowPublished: z.boolean().default(false),
      }),
    )
    .output(deployResult)
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc('deploy_saved_route', {
        p_org: ctx.organizationId,
        p_id: input.savedRouteId,
        p_date: input.date,
        p_occurrence: input.occurrenceDate ?? null,
        p_crew: input.crewId,
        p_choices: deploymentChoices(input),
        p_review: input.review,
        p_request: input.requestId,
        p_allow_published: input.allowPublished,
      })
      if (error) throw staleOnConcurrentWrite(error)
      return deployResult.parse(data)
    }),
} satisfies TRPCRouterRecord
