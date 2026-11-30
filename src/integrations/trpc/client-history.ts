import * as Sentry from '@sentry/tanstackstart-react'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { dbError } from './errors'
import { requireOrgPermission } from './init'
import type { createSupabaseServerClient } from '#/lib/supabase/server'

import type { TRPCRouterRecord } from '@trpc/server'

const manageClients = requireOrgPermission('manageClients')
const recordPayments = requireOrgPermission('viewRevenue')

/** Invoices that are issued and not void: the ones that carry a balance. */
const OPEN_STATUSES = ['sent', 'partially_paid'] as const
const ISSUED_STATUSES = ['sent', 'partially_paid', 'paid'] as const

/** The org's calendar date today, "2026-11-30". */
export function localToday(timezone: string, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

/** "13:00" in the org's timezone, or null. */
function localTime(iso: string | null, timezone: string) {
  if (!iso) return null
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso))
}

/** What a payment still counts for after refunds. */
const netPaid = (p: { amount_cents: number; refunded_cents: number }) =>
  p.amount_cents - p.refunded_cents

export async function orgTimezone(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  organizationId: string,
) {
  const { data } = await supabase
    .from('organizations')
    .select('timezone')
    .eq('id', organizationId)
    .maybeSingle()
  return data?.timezone ?? 'America/Edmonton'
}

export const clientHistoryRouter = {
  /**
   * Money per client for the client list: lifetime value (payments received,
   * less refunds), balance due on issued invoices, and how many open
   * invoices are overdue, partly paid (not yet due) or sent unpaid (not yet
   * due). Each open invoice is counted once, overdue first.
   */
  summaries: manageClients.query(({ ctx }) =>
    Sentry.startSpan({ name: 'clients.summaries' }, async () => {
      const [invoices, payments, timezone] = await Promise.all([
        ctx.supabase
          .from('invoices')
          .select('client_id, status, balance_cents, due_date')
          .eq('organization_id', ctx.organizationId)
          .in('status', [...OPEN_STATUSES]),
        ctx.supabase
          .from('payments')
          .select('client_id, amount_cents, refunded_cents, status')
          .eq('organization_id', ctx.organizationId)
          .in('status', ['succeeded', 'partially_refunded']),
        orgTimezone(ctx.supabase, ctx.organizationId),
      ])
      if (invoices.error) throw dbError(invoices.error)
      if (payments.error) throw dbError(payments.error)

      const today = localToday(timezone)
      type Summary = {
        lifetimeCents: number
        balanceCents: number
        overdue: number
        partiallyPaid: number
        sent: number
      }
      const byClient: Record<string, Summary> = {}
      const row = (id: string) =>
        (byClient[id] ??= {
          lifetimeCents: 0,
          balanceCents: 0,
          overdue: 0,
          partiallyPaid: 0,
          sent: 0,
        })
      for (const p of payments.data)
        row(p.client_id).lifetimeCents += netPaid(p)
      for (const i of invoices.data) {
        const r = row(i.client_id)
        const balance = i.balance_cents ?? 0
        r.balanceCents += balance
        if (balance <= 0) continue
        if (i.due_date && i.due_date < today) r.overdue += 1
        else if (i.status === 'partially_paid') r.partiallyPaid += 1
        else r.sent += 1
      }
      return byClient
    }),
  ),

  /** One client's visits, invoices, payments and requests, for their profile. */
  history: manageClients
    .input(z.object({ clientId: z.uuid() }))
    .query(({ ctx, input }) =>
      Sentry.startSpan({ name: 'clients.history' }, async () => {
        const org = ctx.organizationId
        const [jobs, invoices, payments, requests, timezone] =
          await Promise.all([
            ctx.supabase
              .from('jobs')
              .select(
                'id, number, title, status, preferred_crew_id, job_line_items(amount_cents)',
              )
              .eq('organization_id', org)
              .eq('client_id', input.clientId),
            ctx.supabase
              .from('invoices')
              .select(
                'id, number, status, issue_date, due_date, total_cents, amount_paid_cents, balance_cents',
              )
              .eq('organization_id', org)
              .eq('client_id', input.clientId)
              .neq('status', 'draft')
              .order('issue_date', { ascending: false }),
            ctx.supabase
              .from('payments')
              .select(
                'id, invoice_id, amount_cents, refunded_cents, status, method, received_at',
              )
              .eq('organization_id', org)
              .eq('client_id', input.clientId)
              .in('status', ['succeeded', 'partially_refunded'])
              .order('received_at', { ascending: false }),
            ctx.supabase
              .from('requests')
              .select('id, submitted_at, notes, service_id')
              .eq('organization_id', org)
              .eq('client_id', input.clientId),
            orgTimezone(ctx.supabase, org),
          ])
        for (const r of [jobs, invoices, payments, requests]) {
          if (r.error) throw dbError(r.error)
        }
        const jobRows = jobs.data ?? []
        const jobIds = jobRows.map((j) => j.id)
        const crewIds = [
          ...new Set(
            jobRows
              .map((j) => j.preferred_crew_id)
              .filter((id): id is string => !!id),
          ),
        ]
        const serviceIds = [
          ...new Set((requests.data ?? []).map((r) => r.service_id)),
        ]

        const [visits, crews, services] = await Promise.all([
          jobIds.length
            ? ctx.supabase
                .from('visits')
                .select(
                  'id, job_id, status, scheduled_date, window_start, completion_notes, actual_end',
                )
                .eq('organization_id', org)
                .in('job_id', jobIds)
            : Promise.resolve({ data: [], error: null }),
          crewIds.length
            ? ctx.supabase
                .from('crews')
                .select('id, name')
                .eq('organization_id', org)
                .in('id', crewIds)
            : Promise.resolve({ data: [], error: null }),
          serviceIds.length
            ? ctx.supabase
                .from('services')
                .select('id, name')
                .eq('organization_id', org)
                .in('id', serviceIds)
            : Promise.resolve({ data: [], error: null }),
        ])
        for (const r of [visits, crews, services]) {
          if (r.error) throw dbError(r.error)
        }

        const today = localToday(timezone)
        const jobById = new Map(jobRows.map((j) => [j.id, j]))
        const crewName = new Map(
          (crews.data ?? []).map((c) => [c.id, c.name] as const),
        )
        const serviceName = new Map(
          (services.data ?? []).map((s) => [s.id, s.name] as const),
        )
        const invoiceNumber = new Map(
          (invoices.data ?? []).map((i) => [i.id, i.number] as const),
        )

        const visitRows = (visits.data ?? [])
          .filter((v) => v.scheduled_date !== null)
          .map((v) => {
            const job = jobById.get(v.job_id)
            return {
              id: v.id,
              date: v.scheduled_date as string,
              start: localTime(v.window_start, timezone),
              status: v.status,
              jobNumber: job?.number ?? '',
              title: job?.title ?? 'Visit',
              crew: job?.preferred_crew_id
                ? (crewName.get(job.preferred_crew_id) ?? null)
                : null,
              priceCents: (job?.job_line_items ?? []).reduce(
                (s, l) => s + (l.amount_cents ?? 0),
                0,
              ),
              notes: v.completion_notes,
            }
          })

        const invoiceRows = (invoices.data ?? []).map((i) => ({
          id: i.id,
          number: i.number,
          status: i.status,
          issueDate: i.issue_date,
          dueDate: i.due_date,
          totalCents: i.total_cents ?? 0,
          balanceCents: i.balance_cents ?? 0,
          overdue:
            (i.balance_cents ?? 0) > 0 &&
            i.status !== 'void' &&
            !!i.due_date &&
            i.due_date < today,
        }))

        const paymentRows = (payments.data ?? []).map((p) => ({
          id: p.id,
          invoiceNumber: invoiceNumber.get(p.invoice_id) ?? '',
          amountCents: netPaid(p),
          method: p.method,
          receivedAt: p.received_at,
        }))

        return {
          today,
          completed: visitRows
            .filter((v) => v.status === 'completed')
            .sort((a, b) => b.date.localeCompare(a.date)),
          upcoming: visitRows
            .filter(
              (v) =>
                v.date >= today &&
                (v.status === 'scheduled' || v.status === 'in_progress'),
            )
            .sort((a, b) =>
              (a.date + (a.start ?? '')).localeCompare(
                b.date + (b.start ?? ''),
              ),
            ),
          invoices: invoiceRows,
          payments: paymentRows,
          requests: (requests.data ?? []).map((r) => ({
            id: r.id,
            submittedAt: r.submitted_at,
            service: serviceName.get(r.service_id) ?? 'Service',
            notes: r.notes,
          })),
          lifetimeCents: paymentRows.reduce((s, p) => s + p.amountCents, 0),
          balanceCents: invoiceRows
            .filter((i) =>
              (OPEN_STATUSES as ReadonlyArray<string>).includes(i.status),
            )
            .reduce((s, i) => s + i.balanceCents, 0),
        }
      }),
    ),

  /** Owners and managers record a cash, cheque, e-transfer or card payment. */
  recordPayment: recordPayments
    .input(
      z.object({
        invoiceId: z.uuid(),
        amountCents: z.number().int().positive(),
        method: z.enum(['card', 'etransfer', 'cheque', 'cash']),
      }),
    )
    .mutation(({ ctx, input }) =>
      Sentry.startSpan({ name: 'clients.recordPayment' }, async () => {
        const { data: invoice, error } = await ctx.supabase
          .from('invoices')
          .select('id, client_id, status, balance_cents')
          .eq('organization_id', ctx.organizationId)
          .eq('id', input.invoiceId)
          .maybeSingle()
        if (error) throw dbError(error)
        if (!invoice) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Invoice not found',
          })
        }
        if (
          !(ISSUED_STATUSES as ReadonlyArray<string>).includes(invoice.status)
        ) {
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Payments can only be recorded on issued invoices',
          })
        }
        if (input.amountCents > (invoice.balance_cents ?? 0)) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'The payment is more than the balance due',
          })
        }
        const inserted = await ctx.supabase.from('payments').insert({
          organization_id: ctx.organizationId,
          invoice_id: invoice.id,
          client_id: invoice.client_id,
          method: input.method,
          amount_cents: input.amountCents,
        })
        if (inserted.error) throw dbError(inserted.error)
        return { invoiceId: invoice.id }
      }),
    ),
} satisfies TRPCRouterRecord
