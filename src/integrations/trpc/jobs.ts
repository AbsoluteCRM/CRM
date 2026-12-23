import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { localToday, orgTimezone } from './client-history'
import { dbError } from './errors'
import { organizationProcedure, requireOrgPermission } from './init'
import { allRows } from './paging'
import { can } from '#/integrations/organization/permissions'
import {
  addMinutesISO,
  localDateTime,
  parsePoint,
  shiftDate,
  uiStatus,
  zonedInstant,
} from '#/integrations/jobs/model'
import type {
  JobBoard,
  JobCrew,
  JobMember,
  JobRoute,
  JobRow,
} from '#/integrations/jobs/model'
import type { createSupabaseServerClient } from '#/lib/supabase/server'
import type { Database } from '#/types/database'

import type { TRPCRouterRecord } from '@trpc/server'

type Supabase = ReturnType<typeof createSupabaseServerClient>

type Functions = Database['public']['Functions']
type MyRoute = Functions['worker_my_routes']['Returns'][number]
type RawStop = Functions['worker_route_stops']['Returns'][number]
/** The generated RPC types mark every column non-null; these can be null. */
type WorkerStop = Omit<
  RawStop,
  | 'planned_arrival'
  | 'window_start'
  | 'latitude'
  | 'longitude'
  | 'completion_notes'
  | 'job_instructions'
  | 'visit_instructions'
  | 'client_phone'
  | 'region'
  | 'access_notes'
  | 'price_cents'
> & {
  planned_arrival: string | null
  window_start: string | null
  latitude: number | null
  longitude: number | null
  completion_notes: string | null
  job_instructions: string | null
  visit_instructions: string | null
  client_phone: string | null
  region: string | null
  access_notes: string | null
  price_cents: number | null
}

const manageJobs = requireOrgPermission('manageJobs')

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM')

/** Workers read through RPCs one day at a time, so their range is capped. */
const WORKER_MAX_DAYS = 62
/** Arrival window length when a visit had none. */
const DEFAULT_WINDOW_MINUTES = 120

const VISIT_SELECT =
  'id, status, scheduled_date, window_start, window_end, duration_minutes, completion_notes, jobs(id, number, title, kind, instructions, clients(id, display_name, phone), job_line_items(position, description, amount_cents, services(id, name, color))), properties(id, name, address_line1, city, region, latitude, longitude, access_notes, lot_size_sqft), route_stops(route_id, sequence, planned_arrival, routes(crew_id)), invoice_visits(is_void, invoices(id, number, status, balance_cents, total_cents))'

function visitQuery(supabase: Supabase, organizationId: string) {
  return supabase
    .from('visits')
    .select(VISIT_SELECT)
    .eq('organization_id', organizationId)
}

type VisitRecord = NonNullable<
  Awaited<ReturnType<typeof visitQuery>>['data']
>[number]

/** A visit with its job, client, property, route stop and invoice, as a row. */
export function toRow(
  v: VisitRecord,
  timezone: string,
  showPrices: boolean,
): JobRow {
  const job = v.jobs
  const property = v.properties
  const stop = v.route_stops
  const lines = [...job.job_line_items].sort((a, b) => a.position - b.position)
  const invoice = v.invoice_visits.find((iv) => !iv.is_void)?.invoices
  const eta = stop?.planned_arrival
    ? localDateTime(stop.planned_arrival, timezone).time
    : null
  return {
    id: v.id,
    jobId: job.id,
    number: job.number,
    title: job.title,
    kind: job.kind,
    clientId: job.clients.id,
    clientName: job.clients.display_name,
    clientPhone: job.clients.phone,
    propertyId: property.id,
    address: property.address_line1,
    city: property.city,
    region: property.region,
    location:
      property.latitude !== null && property.longitude !== null
        ? { lat: property.latitude, lon: property.longitude }
        : null,
    accessNotes: property.access_notes,
    lotSizeSqft: property.lot_size_sqft,
    date: v.scheduled_date ?? '',
    start: v.window_start
      ? localDateTime(v.window_start, timezone).time
      : (eta ?? '08:00'),
    durationMinutes: v.duration_minutes,
    status: uiStatus(v.status, stop !== null),
    crewId: stop?.routes.crew_id ?? null,
    routeId: stop?.route_id ?? null,
    sequence: stop?.sequence ?? null,
    eta,
    services: lines.map((l) => ({
      id: l.services?.id ?? null,
      name: l.services?.name ?? l.description,
      color: l.services?.color ?? null,
    })),
    priceCents: showPrices
      ? lines.reduce((sum, l) => sum + (l.amount_cents ?? 0), 0)
      : null,
    notes: job.instructions ?? '',
    completionNotes: v.completion_notes ?? '',
    invoice: invoice
      ? {
          id: invoice.id,
          number: invoice.number,
          status: invoice.status,
          balanceCents: invoice.balance_cents ?? invoice.total_cents ?? 0,
        }
      : null,
  }
}

async function loadCrewsAndMembers(supabase: Supabase, org: string) {
  const [crews, members] = await Promise.all([
    supabase
      .from('crews')
      .select(
        'id, name, color, vehicle, default_start_location, disabled_at, crew_members(member_id, is_lead)',
      )
      .eq('organization_id', org)
      .is('archived_at', null)
      .order('name', { ascending: true }),
    supabase
      .from('organization_members')
      .select('id, display_name, color, status, rating')
      .eq('organization_id', org)
      .order('display_name', { ascending: true }),
  ])
  if (crews.error) throw dbError(crews.error)
  if (members.error) throw dbError(members.error)
  const crewList: Array<JobCrew> = crews.data.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    vehicle: c.vehicle,
    yard: parsePoint(c.default_start_location),
    memberIds: c.crew_members.map((m) => m.member_id),
    leadId: c.crew_members.find((m) => m.is_lead)?.member_id ?? null,
    disabledAt: c.disabled_at,
  }))
  const memberList: Array<JobMember> = members.data
    .filter((m) => m.status !== 'disabled')
    .map((m) => ({ id: m.id, name: m.display_name, color: m.color }))
  const ratings = new Map(
    members.data.map((m) => [
      m.id,
      m.rating === null ? null : Number(m.rating),
    ]),
  )
  return { crews: crewList, members: memberList, ratings }
}

/** Office staff: tables under RLS. */
async function officeBoard(
  supabase: Supabase,
  org: string,
  range: { from?: string; to?: string },
  showPrices: boolean,
) {
  const visits = () => {
    let query = visitQuery(supabase, org).neq('status', 'unscheduled')
    if (range.from) query = query.gte('scheduled_date', range.from)
    if (range.to) query = query.lte('scheduled_date', range.to)
    return query
  }
  const routes = () => {
    let query = supabase
      .from('routes')
      .select('id, crew_id, route_date, status, route_members(member_id)')
      .eq('organization_id', org)
    if (range.from) query = query.gte('route_date', range.from)
    if (range.to) query = query.lte('route_date', range.to)
    return query
  }
  const [v, r, timezone] = await Promise.all([
    allRows(visits),
    allRows(routes),
    orgTimezone(supabase, org),
  ])
  return {
    rows: v
      .map((row) => toRow(row, timezone, showPrices))
      .sort((a, b) => a.date.localeCompare(b.date)),
    routes: r.map((x): JobRoute => ({
      id: x.id,
      crewId: x.crew_id,
      date: x.route_date,
      status: x.status,
      memberIds: x.route_members.map((m) => m.member_id),
    })),
  }
}

/** Workers: their published routes, through the worker RPCs, day by day. */
async function workerBoard(
  supabase: Supabase,
  org: string,
  range: { from?: string; to?: string },
  crews: Array<JobCrew>,
) {
  const timezone = await orgTimezone(supabase, org)
  const today = localToday(timezone)
  const to = range.to ?? shiftDate(today, 28)
  let from = range.from ?? shiftDate(today, -30)
  if (from < shiftDate(to, -(WORKER_MAX_DAYS - 1))) {
    from = shiftDate(to, -(WORKER_MAX_DAYS - 1))
  }
  const dates: Array<string> = []
  for (let d = from; d <= to; d = shiftDate(d, 1)) dates.push(d)

  const days = await Promise.all(
    dates.map((d) => supabase.rpc('worker_my_routes', { p_date: d })),
  )
  const myRoutes = days.flatMap((res) => {
    if (res.error) throw dbError(res.error)
    return ((res.data as Array<MyRoute> | null) ?? []).filter(
      (r) => r.organization_id === org,
    )
  })
  const stopLists = await Promise.all(
    myRoutes.map((r) =>
      supabase.rpc('worker_route_stops', { p_route_id: r.route_id }),
    ),
  )
  const rows: Array<JobRow> = []
  myRoutes.forEach((route, i) => {
    const res = stopLists[i]
    if (res.error) throw dbError(res.error)
    for (const s of (res.data as Array<WorkerStop> | null) ?? []) {
      const eta = s.planned_arrival
        ? localDateTime(s.planned_arrival, timezone).time
        : null
      rows.push({
        id: s.visit_id,
        jobId: s.job_id,
        number: s.job_title,
        title: s.job_title,
        kind: 'one_off',
        clientId: null,
        clientName: s.client_name,
        clientPhone: s.client_phone,
        propertyId: s.property_id,
        address: s.address_line1,
        city: s.city,
        region: s.region,
        location:
          s.latitude !== null && s.longitude !== null
            ? { lat: s.latitude, lon: s.longitude }
            : null,
        accessNotes: s.access_notes,
        lotSizeSqft: null,
        date: route.route_date,
        start: s.window_start
          ? localDateTime(s.window_start, timezone).time
          : (eta ?? '08:00'),
        durationMinutes: s.duration_minutes,
        status: uiStatus(s.visit_status, true),
        crewId: route.crew_id,
        routeId: route.route_id,
        sequence: s.sequence,
        eta,
        services: [{ id: null, name: s.job_title, color: null }],
        priceCents: s.price_cents,
        notes: [s.job_instructions, s.visit_instructions]
          .filter(Boolean)
          .join('\n'),
        completionNotes: s.completion_notes ?? '',
        invoice: null,
      })
    }
  })
  // Workers can't read route_members; the default roster stands in.
  const routes: Array<JobRoute> = myRoutes.map((r) => ({
    id: r.route_id,
    crewId: r.crew_id,
    date: r.route_date,
    status: r.status,
    memberIds: crews.find((c) => c.id === r.crew_id)?.memberIds ?? [],
  }))
  return { rows, routes }
}

/** The visit's date, crew and window, for the edits below. */
async function loadVisit(supabase: Supabase, org: string, visitId: string) {
  const { data, error } = await supabase
    .from('visits')
    .select(
      'id, job_id, status, scheduled_date, window_start, window_end, duration_minutes, jobs(kind), route_stops(id, routes(crew_id))',
    )
    .eq('organization_id', org)
    .eq('id', visitId)
    .maybeSingle()
  if (error) throw dbError(error)
  if (!data)
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Job not found' })
  return data
}

/** Puts a visit last on its crew's route for its date, creating the route. */
async function addStop(
  supabase: Supabase,
  org: string,
  visit: {
    id: string
    scheduled_date: string
    window_start: string | null
    duration_minutes: number
  },
  crewId: string,
) {
  const existing = await supabase
    .from('routes')
    .select('id')
    .eq('organization_id', org)
    .eq('crew_id', crewId)
    .eq('route_date', visit.scheduled_date)
    .maybeSingle()
  if (existing.error) throw dbError(existing.error)
  let routeId = existing.data?.id
  if (!routeId) {
    const created = await supabase
      .from('routes')
      .insert({
        organization_id: org,
        crew_id: crewId,
        route_date: visit.scheduled_date,
      })
      .select('id')
      .single()
    if (created.error) throw dbError(created.error)
    routeId = created.data.id
    // Published, so the crew sees it (the update stamps published_at).
    const published = await supabase
      .from('routes')
      .update({ status: 'published' })
      .eq('organization_id', org)
      .eq('id', routeId)
    if (published.error) throw dbError(published.error)
  }
  const last = await supabase
    .from('route_stops')
    .select('sequence')
    .eq('organization_id', org)
    .eq('route_id', routeId)
    .order('sequence', { ascending: false })
    .limit(1)
  if (last.error) throw dbError(last.error)
  const inserted = await supabase.from('route_stops').insert({
    organization_id: org,
    route_id: routeId,
    visit_id: visit.id,
    sequence: (last.data[0]?.sequence ?? 0) + 1,
    planned_arrival: visit.window_start,
    planned_departure: visit.window_start
      ? addMinutesISO(visit.window_start, visit.duration_minutes)
      : null,
  })
  if (inserted.error) throw dbError(inserted.error)
}

/** A one-off job is done (or cancelled) with its only visit. */
async function closeOneOff(
  supabase: Supabase,
  org: string,
  jobId: string,
  status: 'completed' | 'cancelled',
) {
  const { error } = await supabase
    .from('jobs')
    .update({ status })
    .eq('organization_id', org)
    .eq('id', jobId)
    .eq('kind', 'one_off')
    .eq('status', 'active')
  if (error) throw dbError(error)
}

const visitInput = z.object({ visitId: z.uuid() })

const completionPhotosOutput = z.object({
  canUpload: z.boolean(),
  photos: z.array(
    z.object({
      id: z.guid(),
      kind: z.enum(['before', 'after']),
      url: z.url({ protocol: /^https$/ }),
    }),
  ),
})

// Supabase Data API caps each response at 1,000 rows.
const COMPLETION_PHOTO_PAGE_SIZE = 1000

async function officeCompletionPhotos(
  supabase: Supabase,
  organizationId: string,
  visitId: string,
) {
  const photos = []
  let cursor: { created_at: string; request_id: string } | undefined
  do {
    let pageQuery = supabase
      .from('visit_completion_photos')
      .select('request_id, kind, public_url, created_at')
      .eq('organization_id', organizationId)
      .eq('visit_id', visitId)
    if (cursor)
      pageQuery = pageQuery.or(
        `created_at.gt.${cursor.created_at},and(created_at.eq.${cursor.created_at},request_id.gt.${cursor.request_id})`,
      )
    const { data, error } = await pageQuery
      .order('created_at')
      .order('request_id')
      .limit(COMPLETION_PHOTO_PAGE_SIZE)
    if (error) throw dbError(error)
    for (const photo of data) {
      photos.push({
        id: photo.request_id,
        kind: photo.kind,
        url: photo.public_url,
      })
    }
    cursor =
      data.length === COMPLETION_PHOTO_PAGE_SIZE ? data.at(-1) : undefined
  } while (cursor)
  return photos
}

const backlogRows = z.array(
  z.object({
    job_id: z.uuid(),
    visit_id: z.uuid().nullable(),
    occurrence_date: z.iso.date().nullable(),
    due_date: z.iso.date().nullable(),
    kind: z.enum(['one_off', 'recurring', 'as_needed']),
    route_frequency: z.string().nullish(),
    title: z.string(),
    client_name: z.string(),
  }),
)
export const jobsRouter = {
  backlog: manageJobs
    .input(
      z.object({
        cursor: z.number().int().nonnegative().max(2147483647).nullish(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const offset = input.cursor ?? 0
      const { data, error } = await ctx.supabase.rpc('job_backlog', {
        p_org: ctx.organizationId,
        p_offset: offset,
        p_limit: 31,
      })
      if (error) throw dbError(error)
      const rows = backlogRows.parse(data)
      return {
        items: rows.slice(0, 30),
        nextCursor: rows.length > 30 ? offset + 30 : null,
      }
    }),
  scheduleBacklog: manageJobs
    .input(
      z.object({
        jobId: z.uuid(),
        visitId: z.uuid().nullable(),
        occurrenceDate: z.iso.date().nullable(),
        date: z.iso.date(),
        crewId: z.uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc('schedule_backlog_job', {
        p_org: ctx.organizationId,
        p_job: input.jobId,
        p_visit: input.visitId,
        p_occurrence: input.occurrenceDate,
        p_date: input.date,
        p_crew: input.crewId ?? null,
      })
      if (error?.code === '40001' || error?.code === '40P01')
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'Backlog changed. Refresh and review the job.',
        })
      if (error) throw dbError(error)
      return { visitId: data }
    }),
  createServiceJob: manageJobs
    .input(
      z
        .object({
          clientId: z.uuid(),
          propertyId: z.uuid(),
          serviceId: z.uuid(),
          kind: z.enum(['as_needed', 'recurring', 'one_off']),
          mode: z.enum(['awaiting', 'standalone']).default('awaiting'),
          startDate: z.iso.date().nullable(),
          endDate: z.iso.date().nullish(),
          priceCents: z.number().int().min(0).max(999_999_999),
          durationMinutes: z.number().int().min(1).max(1440),
          instructions: z.string().trim().max(4000).nullish(),
          windowStart: hhmm.nullish(),
          windowMinutes: z.number().int().min(1).max(1440).nullish(),
        })
        .refine(
          ({ kind, startDate, endDate, mode }) =>
            kind === 'one_off'
              ? startDate === null && !endDate
              : mode === 'awaiting' || !!startDate,
          { message: 'Standalone service needs a start date' },
        )
        .refine(
          ({ startDate, endDate }) =>
            !endDate || !startDate || endDate >= startDate,
          {
            path: ['endDate'],
            message: 'End date must be on or after the start date',
          },
        )
        .refine(
          ({ windowStart, windowMinutes }) =>
            (windowStart == null) === (windowMinutes == null),
          {
            path: ['windowStart'],
            message: 'Provide a start time and length for the arrival window',
          },
        ),
    )
    .output(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc(
        input.mode === 'awaiting'
          ? 'create_awaiting_job'
          : 'create_route_service_job',
        {
          p_org: ctx.organizationId,
          p_client: input.clientId,
          p_property: input.propertyId,
          p_service: input.serviceId,
          p_kind: input.kind,
          p_start: input.startDate,
          p_end: input.endDate ?? null,
          p_price: input.priceCents,
          p_duration: input.durationMinutes,
          p_instructions: input.instructions ?? null,
          p_window_start: input.windowStart ?? null,
          p_window_minutes: input.windowMinutes ?? null,
        },
      )
      if (error) throw dbError(error)
      return { id: data }
    }),

  /**
   * Visits between `from` and `to` (inclusive, company dates), with the
   * crews, members and routes needed to show them. Office staff read tables
   * under RLS; workers get their own published routes through the worker
   * RPCs (at most 62 days at a time).
   */
  board: organizationProcedure
    .input(z.object({ from: isoDate.optional(), to: isoDate.optional() }))
    .query(async ({ ctx, input }): Promise<JobBoard> => {
      const org = ctx.organizationId
      const { crews, members, ratings } = await loadCrewsAndMembers(
        ctx.supabase,
        org,
      )
      const myCrewId =
        crews.find((c) => c.memberIds.includes(ctx.memberId))?.id ?? null
      const { rows, routes } = can.manageJobs(ctx.role)
        ? await officeBoard(ctx.supabase, org, input, can.viewRevenue(ctx.role))
        : await workerBoard(ctx.supabase, org, input, crews)
      return {
        rows,
        crews,
        members,
        routes,
        myCrewId,
        myRating: ratings.get(ctx.memberId) ?? null,
      }
    }),

  /** One visit, for the job drawer when it isn't in the loaded range. */
  visit: manageJobs.input(visitInput).query(async ({ ctx, input }) => {
    const [res, timezone] = await Promise.all([
      visitQuery(ctx.supabase, ctx.organizationId)
        .eq('id', input.visitId)
        .maybeSingle(),
      orgTimezone(ctx.supabase, ctx.organizationId),
    ])
    if (res.error) throw dbError(res.error)
    if (!res.data) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Job not found' })
    }
    return toRow(res.data, timezone, can.viewRevenue(ctx.role))
  }),

  completionPhotos: organizationProcedure
    .input(visitInput.extend({ viewerId: z.uuid().optional() }))
    .output(completionPhotosOutput)
    .query(async ({ ctx, input }) => {
      // The viewer ID partitions the browser cache. Authorize using the
      // current request even if a queued client query used another identity.
      if (input.viewerId !== undefined && input.viewerId !== ctx.user.id)
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Photo viewer changed',
        })
      const organizationId = ctx.organizationId
      const { visitId } = input
      const args = { p_organization_id: organizationId, p_visit_id: visitId }
      if (ctx.role === 'worker') {
        const { data, error } = await ctx.supabase.rpc(
          'worker_visit_completion_photos',
          args,
        )
        if (error) throw dbError(error)
        return completionPhotosOutput.parse(data)
      }

      const visit = await ctx.supabase
        .from('visits')
        .select('id')
        .eq('organization_id', organizationId)
        .eq('id', visitId)
        .maybeSingle()
      if (visit.error) throw dbError(visit.error)
      if (!visit.data) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Visit not found' })
      }
      const [photos, capability] = await Promise.all([
        officeCompletionPhotos(ctx.supabase, organizationId, visitId),
        ctx.supabase.rpc('visit_completion_photo_can_upload', args),
      ])
      if (capability.error) throw dbError(capability.error)
      return completionPhotosOutput.parse({
        canUpload: capability.data,
        photos,
      })
    }),

  /** Starts a visit. Workers go through `worker_start_visit`. */
  start: organizationProcedure
    .input(visitInput)
    .mutation(async ({ ctx, input }) => {
      if (!can.manageJobs(ctx.role)) {
        const { error } = await ctx.supabase.rpc('worker_start_visit', {
          p_visit_id: input.visitId,
        })
        if (error) throw dbError(error)
        return
      }
      const { data, error } = await ctx.supabase
        .from('visits')
        .update({ status: 'in_progress' })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.visitId)
        .eq('status', 'scheduled')
        .select('id')
      if (error) throw dbError(error)
      if (data.length === 0) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'Only a scheduled job can be started',
        })
      }
    }),

  /**
   * Completes a visit. Notes are optional: when omitted the visit's existing
   * completion notes are kept. Office staff are recorded as the person who
   * completed it; workers go through `worker_complete_visit`. Nothing is
   * invoiced or sent.
   */
  complete: organizationProcedure
    .input(visitInput.extend({ notes: z.string().max(4000).optional() }))
    .mutation(async ({ ctx, input }) => {
      const notes = input.notes?.trim()
      if (!can.manageJobs(ctx.role)) {
        // The function coalesces a missing note with the stored one.
        const { error } = await ctx.supabase.rpc('worker_complete_visit', {
          p_visit_id: input.visitId,
          ...(notes === undefined ? {} : { p_notes: notes }),
        })
        if (error) throw dbError(error)
        return
      }
      const { data, error } = await ctx.supabase
        .from('visits')
        .update({
          status: 'completed',
          ...(notes === undefined ? {} : { completion_notes: notes || null }),
          completed_by_member_id: ctx.memberId,
        })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.visitId)
        .in('status', ['scheduled', 'in_progress'])
        .select('id, job_id')
      if (error) throw dbError(error)
      const row = data.at(0)
      if (!row) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'This job is already closed',
        })
      }
      await closeOneOff(
        ctx.supabase,
        ctx.organizationId,
        row.job_id,
        'completed',
      )
    }),

  cancel: manageJobs.input(visitInput).mutation(async ({ ctx, input }) => {
    const { data, error } = await ctx.supabase
      .from('visits')
      .update({ status: 'cancelled' })
      .eq('organization_id', ctx.organizationId)
      .eq('id', input.visitId)
      .in('status', ['scheduled', 'in_progress'])
      .select('id, job_id')
    if (error) throw dbError(error)
    const row = data.at(0)
    if (!row) {
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'This job is already closed',
      })
    }
    await closeOneOff(ctx.supabase, ctx.organizationId, row.job_id, 'cancelled')
  }),

  /**
   * Moves a visit to another date or start time, or changes how long it
   * takes. The arrival window keeps its length. A visit on a crew's route
   * stays with that crew on the new date.
   */
  reschedule: manageJobs
    .input(
      visitInput
        .extend({
          date: isoDate.optional(),
          start: hhmm.optional(),
          durationMinutes: z.number().int().min(5).max(1440).optional(),
        })
        .refine(
          (v) =>
            v.date !== undefined ||
            v.start !== undefined ||
            v.durationMinutes !== undefined,
          { message: 'Nothing to change' },
        ),
    )
    .mutation(async ({ ctx, input }) => {
      const org = ctx.organizationId
      const [visit, timezone] = await Promise.all([
        loadVisit(ctx.supabase, org, input.visitId),
        orgTimezone(ctx.supabase, org),
      ])
      if (!['scheduled', 'in_progress'].includes(visit.status)) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'A closed job can’t be rescheduled',
        })
      }
      const date = input.date ?? visit.scheduled_date
      if (!date) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Pick a date' })
      }
      const duration = input.durationMinutes ?? visit.duration_minutes
      const current = visit.window_start
        ? localDateTime(visit.window_start, timezone)
        : null
      const time = input.start ?? current?.time
      const length =
        visit.window_start && visit.window_end
          ? Math.round(
              (Date.parse(visit.window_end) - Date.parse(visit.window_start)) /
                60_000,
            )
          : DEFAULT_WINDOW_MINUTES
      const windowStart =
        time && (input.date !== undefined || input.start !== undefined)
          ? zonedInstant(date, time, timezone)
          : visit.window_start

      const { error } = await ctx.supabase
        .from('visits')
        .update({
          scheduled_date: date,
          duration_minutes: duration,
          window_start: windowStart,
          window_end: windowStart ? addMinutesISO(windowStart, length) : null,
        })
        .eq('organization_id', org)
        .eq('id', input.visitId)
      if (error) throw dbError(error)

      const stop = visit.route_stops
      const moved = date !== visit.scheduled_date
      if (stop && moved) {
        // The reschedule trigger removed the old stop.
        await addStop(
          ctx.supabase,
          org,
          {
            id: visit.id,
            scheduled_date: date,
            window_start: windowStart,
            duration_minutes: duration,
          },
          stop.routes.crew_id,
        )
      } else if (stop) {
        const planned = await ctx.supabase
          .from('route_stops')
          .update({
            planned_arrival: windowStart,
            planned_departure: windowStart
              ? addMinutesISO(windowStart, duration)
              : null,
          })
          .eq('organization_id', org)
          .eq('id', stop.id)
        if (planned.error) throw dbError(planned.error)
      }
    }),

  /** Puts a visit on a crew's route for its day, or takes it off (null). */
  assignCrew: manageJobs
    .input(visitInput.extend({ crewId: z.uuid().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const org = ctx.organizationId
      const visit = await loadVisit(ctx.supabase, org, input.visitId)
      if (!visit.scheduled_date) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Schedule the job before assigning a crew',
        })
      }
      if (!['scheduled', 'in_progress'].includes(visit.status)) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'A closed job can’t change crews',
        })
      }
      if ((visit.route_stops?.routes.crew_id ?? null) === input.crewId) return

      const removed = await ctx.supabase
        .from('route_stops')
        .delete()
        .eq('organization_id', org)
        .eq('visit_id', input.visitId)
      if (removed.error) throw dbError(removed.error)

      if (input.crewId) {
        await addStop(
          ctx.supabase,
          org,
          {
            id: visit.id,
            scheduled_date: visit.scheduled_date,
            window_start: visit.window_start,
            duration_minutes: visit.duration_minutes,
          },
          input.crewId,
        )
      }
      // One-off jobs keep their crew hint in step (Teams performance reads it).
      if (visit.jobs.kind === 'one_off') {
        const hint = await ctx.supabase
          .from('jobs')
          .update({ preferred_crew_id: input.crewId })
          .eq('organization_id', org)
          .eq('id', visit.job_id)
        if (hint.error) throw dbError(hint.error)
      }
    }),

  /** The job's instructions, shown to the crew on every visit. */
  updateNotes: manageJobs
    .input(z.object({ jobId: z.uuid(), notes: z.string().max(4000) }))
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('jobs')
        .update({ instructions: input.notes.trim() || null })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.jobId)
        .select('id')
      if (error) throw dbError(error)
      if (data.length === 0) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Job not found' })
      }
    }),

  /**
   * Saves a new stop order and planned arrivals for one route. `stops` must
   * list exactly the route's visits. Stops move to high sequence numbers
   * first, because each update commits on its own and two stops can't share
   * a number.
   */
  reorderRoute: manageJobs
    .input(
      z.object({
        routeId: z.uuid(),
        date: isoDate,
        stops: z
          .array(z.object({ visitId: z.uuid(), eta: hhmm }))
          .min(1)
          .max(60),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const org = ctx.organizationId
      const [existing, timezone] = await Promise.all([
        ctx.supabase
          .from('route_stops')
          .select('id, visit_id, sequence, visits(duration_minutes)')
          .eq('organization_id', org)
          .eq('route_id', input.routeId),
        orgTimezone(ctx.supabase, org),
      ])
      if (existing.error) throw dbError(existing.error)
      const byVisit = new Map(existing.data.map((s) => [s.visit_id, s]))
      const wanted = new Set(input.stops.map((s) => s.visitId))
      if (
        wanted.size !== input.stops.length ||
        wanted.size !== byVisit.size ||
        input.stops.some((s) => !byVisit.has(s.visitId))
      ) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'The route changed. Refresh and try again.',
        })
      }
      for (const [i, s] of existing.data.entries()) {
        const { error } = await ctx.supabase
          .from('route_stops')
          .update({ sequence: 1000 + i + 1 })
          .eq('organization_id', org)
          .eq('id', s.id)
        if (error) throw dbError(error)
      }
      for (const [i, s] of input.stops.entries()) {
        const stop = byVisit.get(s.visitId)!
        const arrival = zonedInstant(input.date, s.eta, timezone)
        const { error } = await ctx.supabase
          .from('route_stops')
          .update({
            sequence: i + 1,
            planned_arrival: arrival,
            planned_departure: addMinutesISO(
              arrival,
              stop.visits.duration_minutes,
            ),
          })
          .eq('organization_id', org)
          .eq('id', stop.id)
        if (error) throw dbError(error)
      }
    }),
} satisfies TRPCRouterRecord
