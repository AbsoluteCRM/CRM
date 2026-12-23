import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ORG, fake } from './test/fake-supabase'

vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const CLIENT = '0198f0a0-0000-7000-8000-000000000002'
const OTHER = '0198f0a0-0000-7000-8000-000000000003'
const INVOICE = '0198f0a0-0000-7000-8000-000000000004'
const caller = () => trpcRouter.createCaller(createTRPCContext())
const base = { organizationId: ORG }

beforeEach(() => {
  fake.reset()
  fake.setRole('admin')
  // Pinned so "overdue" doesn't depend on the day the tests run.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-30T18:00:00Z'))
  // UTC, so visit times don't depend on time-zone rules.
  fake.results.organizations = [{ data: { timezone: 'UTC' }, error: null }]
})

describe('clients phone numbers', () => {
  it.each([
    ['4035550188', '(403) 555-0188'],
    ['403.555.0188', '(403) 555-0188'],
    ['+1 403 555 0188', '+1 (403) 555-0188'],
    ['1-403-555-0188', '+1 (403) 555-0188'],
    ['+44 20 7946 0958', '+44 20 7946 0958'],
  ])('saves %s as %s', async (typed, saved) => {
    fake.result = { data: { id: CLIENT }, error: null }
    await caller().clients.update({ ...base, clientId: CLIENT, phone: typed })
    expect(fake.calls).toContainEqual(['clients.update', { phone: saved }])
  })

  it('normalizes the phone when a client is added', async () => {
    fake.result = { data: { id: CLIENT }, error: null }
    await caller().clients.create({
      ...base,
      display_name: 'Jane Smith',
      kind: 'individual',
      phone: '4035550188',
    })
    expect(fake.callsTo('clients.insert')[0][1]).toMatchObject({
      phone: '(403) 555-0188',
    })
  })
})

describe('clients.summaries', () => {
  it('adds up lifetime value, balance due and open invoices by state per client', async () => {
    fake.results.invoices = [
      {
        data: [
          {
            id: 'i1',
            client_id: CLIENT,
            status: 'sent',
            balance_cents: 5000,
            due_date: '2026-11-20',
          },
          {
            id: 'i2',
            client_id: CLIENT,
            status: 'partially_paid',
            balance_cents: 2500,
            due_date: '2026-12-20',
          },
          {
            id: 'i3',
            client_id: OTHER,
            status: 'sent',
            balance_cents: 4000,
            due_date: '2026-12-30',
          },
          {
            id: 'i4',
            client_id: OTHER,
            status: 'partially_paid',
            balance_cents: 0,
            due_date: '2026-10-01',
          },
        ],
        error: null,
      },
    ]
    fake.results.payments = [
      {
        data: [
          {
            id: 'p1',
            client_id: CLIENT,
            amount_cents: 10000,
            refunded_cents: 0,
          },
          {
            id: 'p2',
            client_id: CLIENT,
            amount_cents: 4000,
            refunded_cents: 1000,
          },
          { id: 'p3', client_id: OTHER, amount_cents: 3000, refunded_cents: 0 },
        ],
        error: null,
      },
    ]
    await expect(caller().clients.summaries(base)).resolves.toEqual({
      [CLIENT]: {
        lifetimeCents: 13000,
        balanceCents: 7500,
        overdue: 1,
        partiallyPaid: 1,
        sent: 0,
      },
      [OTHER]: {
        lifetimeCents: 3000,
        balanceCents: 4000,
        overdue: 0,
        partiallyPaid: 0,
        sent: 1,
      },
    })
    expect(fake.calls).toContainEqual(['invoices.eq', 'organization_id', ORG])
    expect(fake.calls).toContainEqual(['payments.eq', 'organization_id', ORG])
  })

  it('counts every payment and open invoice past the row cap', async () => {
    const rows = (prefix: string, row: object) =>
      Array.from({ length: 1201 }, (_, n) => ({
        id: `${prefix}${String(n).padStart(4, '0')}`,
        client_id: CLIENT,
        ...row,
      }))
    fake.tables.payments = rows('p', { amount_cents: 300, refunded_cents: 100 })
    fake.tables.invoices = rows('i', {
      status: 'sent',
      balance_cents: 100,
      due_date: '2026-11-20',
    })
    await expect(caller().clients.summaries(base)).resolves.toEqual({
      [CLIENT]: {
        lifetimeCents: 240200,
        balanceCents: 120100,
        overdue: 1201,
        partiallyPaid: 0,
        sent: 0,
      },
    })
    // Every page stays inside the organization.
    for (const table of ['payments', 'invoices']) {
      const pages = fake.callsTo(`${table}.select`).length
      expect(pages).toBeGreaterThan(1)
      expect(fake.callsTo(`${table}.eq`)).toEqual(
        Array(pages).fill([`${table}.eq`, 'organization_id', ORG]),
      )
    }
  })

  it.each(['payments', 'invoices'])(
    'fails when a page of %s fails',
    async (table) => {
      fake.results[table] = [
        { data: null, error: { message: 'timeout', code: '57014' } },
      ]
      await expect(caller().clients.summaries(base)).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
      })
    },
  )

  it('keeps workers out', async () => {
    fake.setRole('worker')
    await expect(caller().clients.summaries(base)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })
})

describe('orgTimezone', () => {
  it('fails on a lookup error instead of using a default zone', async () => {
    fake.results.organizations = [
      { data: null, error: { message: 'timeout', code: '57014' } },
    ]
    await expect(caller().clients.summaries(base)).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Database error',
    })
  })

  it('uses Edmonton only when the organization row is missing', async () => {
    fake.results.organizations = [{ data: null, error: null }]
    const { orgTimezone } = await import('./client-history')
    const { createSupabaseServerClient } = await import('./test/fake-supabase')
    await expect(
      orgTimezone(createSupabaseServerClient() as never, ORG),
    ).resolves.toBe('America/Edmonton')
  })
})

describe('clients.history', () => {
  it('returns ordered cart services and falls back to the lead service for older requests', async () => {
    const mow = { id: 's1', name: 'Mowing', color: '#abc' }
    const cleanup = { id: 's2', name: 'Cleanup', color: '#def' }
    fake.results.requests = [
      {
        data: [
          {
            id: 'cart',
            service_id: mow.id,
            lead_service: mow,
            request_items: [
              { service_id: cleanup.id, position: 2, service: cleanup },
              { service_id: mow.id, position: 1, service: mow },
            ],
          },
          {
            id: 'legacy',
            service_id: cleanup.id,
            lead_service: cleanup,
            request_items: [],
          },
        ],
        error: null,
      },
    ]

    const history = await caller().clients.history({
      ...base,
      clientId: CLIENT,
    })
    expect(history.requests).toMatchObject([
      { id: 'cart', services: ['Mowing', 'Cleanup'] },
      { id: 'legacy', services: ['Cleanup'] },
    ])
    expect(fake.calls).toContainEqual(['requests.eq', 'organization_id', ORG])
    expect(fake.calls).toContainEqual(['requests.eq', 'client_id', CLIENT])
  })

  it('splits visits into completed and upcoming, with crew, price and overdue invoices', async () => {
    fake.results.jobs = [
      {
        data: [
          {
            id: 'j1',
            number: 'J-1001',
            title: 'Lawn mowing',
            status: 'completed',
            preferred_crew_id: 'c1',
            job_line_items: [{ amount_cents: 5500 }],
          },
          {
            id: 'j2',
            number: 'J-1002',
            title: 'Snow removal',
            status: 'active',
            preferred_crew_id: null,
            job_line_items: [{ amount_cents: 6500 }],
          },
        ],
        error: null,
      },
    ]
    fake.results.invoices = [
      {
        data: [
          {
            id: INVOICE,
            number: 'INV-1',
            status: 'sent',
            issue_date: '2026-10-01',
            due_date: '2026-10-31',
            total_cents: 5775,
            amount_paid_cents: 0,
            balance_cents: 5775,
          },
        ],
        error: null,
      },
    ]
    fake.results.payments = [
      {
        data: [
          {
            id: 'p1',
            invoice_id: INVOICE,
            amount_cents: 1000,
            refunded_cents: 0,
            method: 'cash',
            received_at: '2026-10-05T18:00:00Z',
          },
        ],
        error: null,
      },
    ]
    fake.results.requests = [{ data: [], error: null }]
    fake.results.visits = [
      {
        data: [
          {
            id: 'v1',
            job_id: 'j1',
            status: 'completed',
            scheduled_date: '2026-11-10',
            window_start: '2026-11-10T15:00:00Z',
            completion_notes: 'All done.',
          },
          {
            id: 'v2',
            job_id: 'j2',
            status: 'scheduled',
            scheduled_date: '2026-12-05',
            window_start: '2026-12-05T16:30:00Z',
            completion_notes: null,
          },
        ],
        error: null,
      },
    ]
    fake.results.crews = [{ data: [{ id: 'c1', name: 'Oak' }], error: null }]

    const h = await caller().clients.history({ ...base, clientId: CLIENT })
    expect(h.completed).toEqual([
      expect.objectContaining({
        id: 'v1',
        start: '15:00',
        crew: 'Oak',
        priceCents: 5500,
        notes: 'All done.',
      }),
    ])
    expect(h.upcoming).toEqual([
      expect.objectContaining({ id: 'v2', start: '16:30', crew: null }),
    ])
    expect(h.invoices[0]).toMatchObject({ number: 'INV-1', overdue: true })
    expect(h.payments[0]).toMatchObject({ invoiceNumber: 'INV-1' })
    expect(h.lifetimeCents).toBe(1000)
    expect(h.balanceCents).toBe(5775)
    expect(fake.calls).toContainEqual(['jobs.eq', 'client_id', CLIENT])
    expect(fake.calls).toContainEqual(['jobs.eq', 'organization_id', ORG])
  })
})

describe('clients.recordPayment', () => {
  const pay = (amountCents: number) =>
    caller().clients.recordPayment({
      ...base,
      invoiceId: INVOICE,
      amountCents,
      method: 'etransfer',
    })

  it('records a payment against an issued invoice in the verified org', async () => {
    fake.results.invoices = [
      {
        data: {
          id: INVOICE,
          client_id: CLIENT,
          status: 'sent',
          balance_cents: 5000,
        },
        error: null,
      },
    ]
    fake.results.payments = [{ data: null, error: null }]
    await expect(pay(5000)).resolves.toEqual({ invoiceId: INVOICE })
    expect(fake.calls).toContainEqual(['invoices.eq', 'organization_id', ORG])
    expect(fake.calls).toContainEqual([
      'payments.insert',
      {
        organization_id: ORG,
        invoice_id: INVOICE,
        client_id: CLIENT,
        method: 'etransfer',
        amount_cents: 5000,
      },
    ])
  })

  it('refuses more than the balance', async () => {
    fake.results.invoices = [
      {
        data: {
          id: INVOICE,
          client_id: CLIENT,
          status: 'sent',
          balance_cents: 5000,
        },
        error: null,
      },
    ]
    await expect(pay(5001)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(fake.called('payments.insert')).toBe(false)
  })

  it('refuses a draft invoice and one outside the org', async () => {
    fake.results.invoices = [
      {
        data: {
          id: INVOICE,
          client_id: CLIENT,
          status: 'draft',
          balance_cents: 5000,
        },
        error: null,
      },
      { data: null, error: null },
    ]
    await expect(pay(100)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(pay(100)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(fake.called('payments.insert')).toBe(false)
  })

  it('lets only owners and managers record payments', async () => {
    fake.setRole('dispatcher')
    await expect(pay(100)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
