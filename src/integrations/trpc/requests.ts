import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { parseCompanySettings } from '#/integrations/settings/schema'
import {
  getPortal,
  hashClientIp,
  submitRequest,
  verifyCaptcha,
} from '#/server/trusted/portal'
import { requestAlertConfig } from '#/server/trusted/request-alerts'
import { dbError, notFound } from './errors'
import { publicProcedure, requireOrgPermission } from './init'
import { allRows } from './paging'
import { addressInput } from './properties'
import { REQUEST_SERVICES, requestedServices } from './request-services'

import type { TRPCRouterRecord } from '@trpc/server'

// The request statuses staff set by hand. The rest follow the request's quotes.
export const STAFF_REQUEST_STATUSES = ['rejected', 'scheduled'] as const

const slug = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)

export const portalRouter = {
  get: publicProcedure
    .input(z.object({ orgSlug: slug }))
    .query(({ input }) => getPortal(input.orgSlug)),

  submit: publicProcedure
    .input(
      z
        .object({
          orgSlug: slug,
          serviceId: z.uuid().optional(),
          serviceIds: z.array(z.uuid()).min(1).max(100).optional(),
          name: z.string().trim().min(1).max(200),
          email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
          phone: z.string().trim().max(40).nullable(),
          address: z.string().trim().min(1).max(500),
          notes: z.string().trim().max(4000).nullable(),
          // Honeypot: real visitors never see or fill this field.
          website: z.string().max(200),
          // Cloudflare Turnstile token; required when the server has a secret.
          captchaToken: z.string().max(2048).nullable().optional(),
        })
        .refine(
          ({ serviceId, serviceIds }) =>
            serviceId === undefined
              ? serviceIds !== undefined &&
                new Set(serviceIds.map((id) => id.toLowerCase())).size ===
                  serviceIds.length
              : serviceIds === undefined,
          {
            message: 'Select between 1 and 100 distinct services',
            path: ['serviceIds'],
          },
        )
        .transform(({ serviceId, serviceIds, ...input }) => ({
          ...input,
          serviceIds: serviceIds ?? (serviceId ? [serviceId] : []),
        })),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.website !== '') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Invalid submission',
        })
      }
      await verifyCaptcha(input.captchaToken ?? null, ctx.headers)
      return submitRequest({
        slug: input.orgSlug,
        serviceIds: input.serviceIds,
        name: input.name,
        email: input.email,
        phone: input.phone || null,
        address: input.address,
        notes: input.notes || null,
        ipHash: hashClientIp(ctx.headers),
      })
    }),
} satisfies TRPCRouterRecord

const manageRequests = requireOrgPermission('manageRequests')

const REQUEST_COLUMNS =
  'id, organization_id, client_id, service_id, contact_name, contact_email, contact_phone, address, notes, info_needed, status, source, submitted_at, created_at, updated_at'

const minutes = z.number().int().min(1).max(1440)

export const requestsRouter = {
  /** The company switch, the caller's own switch, and whether this server sends. */
  alertSettings: manageRequests.query(async ({ ctx }) => {
    const org = await ctx.supabase
      .from('organizations')
      .select('settings')
      .eq('id', ctx.organizationId)
      .maybeSingle()
    if (org.error) throw dbError(org.error)
    if (!org.data) throw notFound('Organization')
    const optIn = await ctx.supabase
      .from('request_alert_opt_ins')
      .select('member_id')
      .eq('organization_id', ctx.organizationId)
      .eq('member_id', ctx.memberId)
      .maybeSingle()
    if (optIn.error) throw dbError(optIn.error)
    return {
      companyEnabled: parseCompanySettings(org.data.settings).request_alerts
        .enabled,
      enabled: optIn.data !== null,
      sending: requestAlertConfig() !== null,
    }
  }),

  setAlerts: manageRequests
    .input(z.object({ enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const table = ctx.supabase.from('request_alert_opt_ins')
      // Turning on twice keeps the first row, and so its alerted_through.
      const { error } = input.enabled
        ? await table.upsert(
            {
              organization_id: ctx.organizationId,
              member_id: ctx.memberId,
              user_id: ctx.user.id,
            },
            {
              onConflict: 'organization_id,member_id,user_id',
              ignoreDuplicates: true,
            },
          )
        : await table
            .delete()
            .eq('organization_id', ctx.organizationId)
            .eq('member_id', ctx.memberId)
      if (error) throw dbError(error)
      return { enabled: input.enabled }
    }),

  linkedJob: manageRequests
    .input(z.object({ quoteId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('jobs')
        .select('number, visits(id, scheduled_date)')
        .eq('organization_id', ctx.organizationId)
        .eq('quote_id', input.quoteId)
        .order('scheduled_date', {
          referencedTable: 'visits',
          ascending: false,
          nullsFirst: false,
        })
        .order('id', { referencedTable: 'visits' })
        .limit(1, { referencedTable: 'visits' })
        .maybeSingle()
      if (error) throw dbError(error)
      if (!data) return null
      const visit = data.visits.at(0)
      return {
        number: data.number,
        visitId: visit?.id ?? null,
        date: visit?.scheduled_date ?? null,
      }
    }),

  scheduleVisit: manageRequests
    .input(
      z.object({
        requestId: z.uuid(),
        quoteId: z.uuid(),
        date: z.iso.date(),
        duration: minutes,
        property: z.union([
          z.object({ propertyId: z.uuid() }).strict(),
          z.object({ address: addressInput }).strict(),
        ]),
        window: z
          .object({
            start: z.iso.time({ precision: -1 }),
            minutes,
          })
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc(
        'schedule_approved_request',
        {
          p_organization_id: ctx.organizationId,
          p_request_id: input.requestId,
          p_quote_id: input.quoteId,
          p_date: input.date,
          p_duration: input.duration,
          ...('propertyId' in input.property
            ? { p_property_id: input.property.propertyId }
            : { p_address: input.property.address }),
          p_window_start: input.window?.start,
          p_window_minutes: input.window?.minutes,
        },
      )
      if (error) throw dbError(error)
      // Generated types cannot see that the RPC's left join can return null.
      const result:
        | {
            job_id: string
            visit_id: string | null
            scheduled_date: string | null
          }
        | undefined = data.at(0)
      if (!result) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'The scheduled job could not be loaded. Try again.',
        })
      }
      return {
        jobId: result.job_id,
        visitId: result.visit_id,
        date: result.scheduled_date,
      }
    }),
  list: manageRequests.query(async ({ ctx }) => {
    const requests = await allRows(() =>
      ctx.supabase
        .from('requests')
        .select(`${REQUEST_COLUMNS}, ${REQUEST_SERVICES}`)
        .eq('organization_id', ctx.organizationId),
    )
    // Newest first. Timestamps compare by code unit: a locale collation would
    // misplace the ones that have no fraction of a second.
    requests.sort((a, b) =>
      a.submitted_at < b.submitted_at
        ? 1
        : a.submitted_at > b.submitted_at
          ? -1
          : 0,
    )
    return requests.map(({ request_items, lead_service, ...request }) => ({
      ...request,
      services: requestedServices({
        request_items,
        lead_service,
        service_id: request.service_id,
      }),
    }))
  }),

  setStatus: manageRequests
    .input(
      z.object({
        id: z.uuid(),
        // Staff own only these two. The quote sync sets reviewing,
        // estimated, approved and converted (docs/database/tables/requests.md).
        status: z.enum(STAFF_REQUEST_STATUSES),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('requests')
        .update({ status: input.status })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.id)
        .select(REQUEST_COLUMNS)
      if (error) throw dbError(error)
      if (data.length === 0) throw notFound('Request')
      return data[0]
    }),

  setInfoNeeded: manageRequests
    .input(
      z.object({
        id: z.uuid(),
        note: z.string().trim().max(2000).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('requests')
        .update({ info_needed: input.note || null })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.id)
        .select(REQUEST_COLUMNS)
      if (error) throw dbError(error)
      if (data.length === 0) throw notFound('Request')
      return data[0]
    }),
} satisfies TRPCRouterRecord
