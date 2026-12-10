import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { dbError } from './errors'
import { MAX_CENTS } from './limits'
import { requireOrgPermission } from './init'
import {
  messagePage,
  quoteMessageBodySchema,
  quoteMessageCursorSchema,
  quoteMessageSchema,
} from '#/integrations/quotes/public.schemas'
import {
  generateQuoteToken,
  quoteEmailConfig,
  quoteRecipient,
  sendQuoteEmail,
} from '#/server/quote-email'
import { recordQuoteDelivery } from '#/server/trusted/quotes'

import type { TRPCRouterRecord } from '@trpc/server'

const QUOTE_COLUMNS =
  'id, organization_id, number, client_id, property_id, request_id, revision, status, title, message, conditions, valid_until, subtotal_cents, tax_cents, total_cents, sent_at, approved_at, declined_reason, created_at, updated_at'

const LINE_COLUMNS =
  'id, quote_id, service_id, position, description, quantity, unit_price_cents, amount_cents, is_optional, is_selected, frequency, season_start_month, season_end_month, quote_line_item_taxes(tax_rate_id, percentage, amount_cents)'

// token_hash is never selected: staff only see delivery state.
const DELIVERY_COLUMNS =
  'id, delivery_status, delivery_attempts, last_delivery_error, expires_at, revoked_at, viewed_at, created_at'

// Quote and line writes are office-staff only, the same set that manages requests.
const manageQuotes = requireOrgPermission('manageRequests')

const date = z.iso.date()

type Ctx = Parameters<Parameters<typeof manageQuotes.query>[0]>[0]['ctx']

async function scopedQuote(ctx: Ctx, quoteId: string) {
  const { data, error } = await ctx.supabase
    .from('quotes')
    .select(QUOTE_COLUMNS)
    .eq('organization_id', ctx.organizationId)
    .eq('id', quoteId)
    .maybeSingle()
  if (error) throw dbError(error)
  if (!data)
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Quote not found' })
  return data
}

/** Resolve main's prospect fallback without weakening client availability checks. */
async function resolveQuoteRecipient(
  ctx: Ctx,
  quote: { client_id: string | null; request_id: string | null },
) {
  const [client, request] = await Promise.all([
    quote.client_id
      ? ctx.supabase
          .from('clients')
          .select('display_name, email, archived_at')
          .eq('organization_id', ctx.organizationId)
          .eq('id', quote.client_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    quote.request_id
      ? ctx.supabase
          .from('requests')
          .select('contact_name, contact_email')
          .eq('organization_id', ctx.organizationId)
          .eq('id', quote.request_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  if (client.error) throw dbError(client.error)
  if (request.error) throw dbError(request.error)
  return {
    email: client.data?.email?.trim() || request.data?.contact_email || null,
    name: client.data?.display_name || request.data?.contact_name || 'there',
    isClient: quote.client_id !== null,
    unavailable:
      !!quote.client_id && (!client.data || !!client.data.archived_at),
  }
}

async function deliver(ctx: Ctx, quoteId: string, retry: boolean) {
  const quote = await scopedQuote(ctx, quoteId)
  const config = quoteEmailConfig()
  const [recipient, organization] = await Promise.all([
    resolveQuoteRecipient(ctx, quote),
    ctx.supabase
      .from('organizations')
      .select('name, email')
      .eq('id', ctx.organizationId)
      .maybeSingle(),
  ])
  if (organization.error) throw dbError(organization.error)
  if (recipient.unavailable || !organization.data)
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'Client or organization is unavailable.',
    })
  const email = quoteRecipient(recipient.email)
  const { token, tokenHash } = generateQuoteToken()
  const result = retry
    ? await ctx.supabase.rpc('rotate_quote_token', {
        p_quote_id: quoteId,
        p_new_token_hash: tokenHash,
      })
    : await ctx.supabase.rpc('send_quote', {
        p_quote_id: quoteId,
        p_token_hash: tokenHash,
      })
  if (result.error) throw dbError(result.error)
  const outcome = await sendQuoteEmail(config, {
    organization: organization.data.name,
    organizationEmail: organization.data.email,
    number: quote.number,
    title: quote.title,
    validUntil: quote.valid_until ?? '',
    email,
    token,
    tokenId: result.data,
  })
  try {
    await recordQuoteDelivery(result.data, outcome)
    return { id: quoteId, deliveryStatus: outcome.status }
  } catch {
    // Provider acceptance can precede a crash or recording failure. Pending is
    // deliberately recoverable by rotating the token, never automatic retry.
    return { id: quoteId, deliveryStatus: 'pending' as const }
  }
}

export const quotesRouter = {
  send: manageQuotes
    .input(z.object({ quoteId: z.uuid() }))
    .mutation(({ ctx, input }) => deliver(ctx, input.quoteId, false)),
  retryDelivery: manageQuotes
    .input(z.object({ quoteId: z.uuid() }))
    .mutation(({ ctx, input }) => deliver(ctx, input.quoteId, true)),
  listMessages: manageQuotes
    .input(
      z.object({
        quoteId: z.uuid(),
        cursor: quoteMessageCursorSchema.optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      await scopedQuote(ctx, input.quoteId)
      let query = ctx.supabase
        .from('quote_messages')
        .select('id, body, sender_kind, created_at')
        .eq('organization_id', ctx.organizationId)
        .eq('quote_id', input.quoteId)
      if (input.cursor)
        query = query.or(
          `created_at.lt.${input.cursor.beforeCreatedAt},and(created_at.eq.${input.cursor.beforeCreatedAt},id.lt.${input.cursor.beforeId})`,
        )
      const { data, error } = await query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(50)
      if (error) throw dbError(error)
      return messagePage(data)
    }),
  postMessage: manageQuotes
    .input(
      z.object({
        quoteId: z.uuid(),
        body: quoteMessageBodySchema,
        clientMessageId: z.uuid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc('post_quote_message', {
        p_organization_id: ctx.organizationId,
        p_quote_id: input.quoteId,
        p_body: input.body,
        p_client_message_id: input.clientMessageId,
      })
      if (error) throw dbError(error)
      return quoteMessageSchema.parse(data[0])
    }),
  taxRates: manageQuotes.query(async ({ ctx }) => {
    const { data, error } = await ctx.supabase
      .from('tax_rates')
      .select('id, name, percentage')
      .eq('organization_id', ctx.organizationId)
      .is('archived_at', null)
      .order('name', { ascending: true })
    if (error) throw dbError(error)
    return data
  }),

  listForRequest: manageQuotes
    .input(z.object({ requestId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('quotes')
        .select(QUOTE_COLUMNS)
        .eq('organization_id', ctx.organizationId)
        .eq('request_id', input.requestId)
        .order('revision', { ascending: false })
      if (error) throw dbError(error)
      return data
    }),

  get: manageQuotes
    .input(z.object({ quoteId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const [quote, lines, delivery] = await Promise.all([
        ctx.supabase
          .from('quotes')
          .select(QUOTE_COLUMNS)
          .eq('organization_id', ctx.organizationId)
          .eq('id', input.quoteId)
          .maybeSingle(),
        ctx.supabase
          .from('quote_line_items')
          .select(LINE_COLUMNS)
          .eq('organization_id', ctx.organizationId)
          .eq('quote_id', input.quoteId)
          .order('position', { ascending: true }),
        ctx.supabase
          .from('quote_share_tokens')
          .select(DELIVERY_COLUMNS)
          .eq('organization_id', ctx.organizationId)
          .eq('quote_id', input.quoteId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ])
      if (quote.error) throw dbError(quote.error)
      if (lines.error) throw dbError(lines.error)
      if (delivery.error) throw dbError(delivery.error)
      if (!quote.data) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Quote not found' })
      }
      const recipient = await resolveQuoteRecipient(ctx, quote.data)
      return {
        quote: quote.data,
        lines: lines.data,
        delivery: delivery.data,
        recipient: {
          email: recipient.email,
          name: recipient.name,
          // Before approval the quote has no client; approving creates or links one.
          isClient: quote.data.client_id !== null,
        },
      }
    }),

  createDraft: manageQuotes
    .input(
      z.object({
        requestId: z.uuid(),
        copyFromQuoteId: z.uuid().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase.rpc(
        'create_request_quote_draft',
        {
          p_organization_id: ctx.organizationId,
          p_request_id: input.requestId,
          p_copy_from_quote_id: input.copyFromQuoteId ?? undefined,
        },
      )
      if (error) throw dbError(error)
      return { id: data }
    }),

  update: manageQuotes
    .input(
      z.object({
        quoteId: z.uuid(),
        title: z.string().trim().min(1).max(200),
        message: z.string().trim().max(4000).nullable(),
        conditions: z.string().trim().max(4000).nullable(),
        validUntil: date.nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('quotes')
        .update({
          title: input.title,
          message: input.message || null,
          conditions: input.conditions || null,
          valid_until: input.validUntil,
        })
        .eq('organization_id', ctx.organizationId)
        .eq('id', input.quoteId)
        .select(QUOTE_COLUMNS)
      if (error) throw dbError(error)
      if (data.length === 0) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Quote not found' })
      }
      return data[0]
    }),

  upsertLine: manageQuotes
    .input(
      z
        .object({
          quoteId: z.uuid(),
          lineId: z.uuid().nullable().optional(),
          serviceId: z
            .uuid()
            .transform((id) => id.toLowerCase())
            .nullable(),
          description: z.string().trim().min(1).max(500),
          quantity: z.number().positive().max(99999999).multipleOf(0.01),
          unitPriceCents: z.number().int().min(0).max(MAX_CENTS),
          isOptional: z.boolean(),
          frequency: z.enum(['one_time', 'weekly', 'biweekly', 'monthly']),
          seasonStartMonth: z.number().int().min(1).max(12).nullable(),
          seasonEndMonth: z.number().int().min(1).max(12).nullable(),
          taxRateIds: z.array(z.uuid()).max(10),
        })
        .refine(
          (v) => (v.seasonStartMonth === null) === (v.seasonEndMonth === null),
          {
            message: 'Set both active months or neither',
            path: ['seasonEndMonth'],
          },
        ),
    )
    .mutation(async ({ ctx, input }) => {
      let frequency: typeof input.frequency | undefined = input.frequency
      let previousServiceId: string | null | undefined
      if (input.serviceId) {
        if (input.lineId) {
          const previous = await ctx.supabase
            .from('quote_line_items')
            .select('service_id')
            .eq('organization_id', ctx.organizationId)
            .eq('quote_id', input.quoteId)
            .eq('id', input.lineId)
            .maybeSingle()
          if (previous.error) throw dbError(previous.error)
          if (!previous.data) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: 'Line not found',
            })
          }
          previousServiceId = previous.data.service_id
        }

        if (previousServiceId === input.serviceId) {
          // A catalog edit must not rewrite the cadence already quoted.
          frequency = undefined
        } else {
          const service = await ctx.supabase
            .from('services')
            .select('frequency')
            .eq('organization_id', ctx.organizationId)
            .eq('id', input.serviceId)
            .maybeSingle()
          if (service.error) throw dbError(service.error)
          if (!service.data) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: 'Service not found',
            })
          }
          frequency = service.data.frequency
        }
      }

      const fields = {
        service_id: input.serviceId,
        description: input.description,
        quantity: input.quantity,
        unit_price_cents: input.unitPriceCents,
        is_optional: input.isOptional,
        ...(frequency === undefined ? {} : { frequency }),
        season_start_month: input.seasonStartMonth,
        season_end_month: input.seasonEndMonth,
      }

      let lineId = input.lineId ?? null
      if (lineId) {
        let update = ctx.supabase
          .from('quote_line_items')
          .update(fields)
          .eq('organization_id', ctx.organizationId)
          .eq('quote_id', input.quoteId)
          .eq('id', lineId)
        if (previousServiceId !== undefined) {
          update =
            previousServiceId === null
              ? update.is('service_id', null)
              : update.eq('service_id', previousServiceId)
        }
        const { data, error } = await update.select('id')
        if (error) throw dbError(error)
        if (data.length === 0) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Line not found',
          })
        }
      } else {
        const last = await ctx.supabase
          .from('quote_line_items')
          .select('position')
          .eq('organization_id', ctx.organizationId)
          .eq('quote_id', input.quoteId)
          .order('position', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (last.error) throw dbError(last.error)
        const { data, error } = await ctx.supabase
          .from('quote_line_items')
          .insert({
            ...fields,
            organization_id: ctx.organizationId,
            quote_id: input.quoteId,
            position: (last.data?.position ?? 0) + 1,
          })
          .select('id')
          .single()
        if (error) throw dbError(error)
        lineId = data.id
      }

      const removed = await ctx.supabase
        .from('quote_line_item_taxes')
        .delete()
        .eq('organization_id', ctx.organizationId)
        .eq('line_item_id', lineId)
      if (removed.error) throw dbError(removed.error)

      if (input.taxRateIds.length > 0) {
        const { error } = await ctx.supabase
          .from('quote_line_item_taxes')
          .insert(
            // The database fills percentage and amount_cents; only these three columns are granted.
            [...new Set(input.taxRateIds)].map(
              (taxRateId) =>
                ({
                  organization_id: ctx.organizationId,
                  line_item_id: lineId,
                  tax_rate_id: taxRateId,
                }) as never,
            ),
          )
        if (error) throw dbError(error)
      }

      const { data, error } = await ctx.supabase
        .from('quote_line_items')
        .select(LINE_COLUMNS)
        .eq('organization_id', ctx.organizationId)
        .eq('id', lineId)
        .single()
      if (error) throw dbError(error)
      return data
    }),

  deleteLine: manageQuotes
    .input(z.object({ quoteId: z.uuid(), lineId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const { data, error } = await ctx.supabase
        .from('quote_line_items')
        .delete()
        .eq('organization_id', ctx.organizationId)
        .eq('quote_id', input.quoteId)
        .eq('id', input.lineId)
        .select('id')
      if (error) throw dbError(error)
      if (data.length === 0) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Line not found' })
      }
      return { id: input.lineId }
    }),

  pullBack: manageQuotes
    .input(z.object({ quoteId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await scopedQuote(ctx, input.quoteId)
      const { error } = await ctx.supabase.rpc('pull_back_quote', {
        p_quote_id: input.quoteId,
      })
      if (error) throw dbError(error)
      return { id: input.quoteId }
    }),
} satisfies TRPCRouterRecord
