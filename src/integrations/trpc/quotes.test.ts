import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as QuoteEmail from '#/server/quote-email'
import type * as TrustedQuotes from '#/server/trusted/quotes'
import type * as Portal from '#/server/trusted/portal'

type Result = {
  data: unknown
  error: null | { message: string; code?: string }
}
type State = {
  user: { id: string } | null
  role: string | null
  results: Record<string, Array<Result>>
  rpc: Result
  rpcCalls: Array<[string, Record<string, unknown>]>
  calls: Array<[string, ...Array<unknown>]>
  adminRpcCalls: Array<[string, Record<string, unknown>]>
  adminRpc: Result
  memberName: string | null
}

const state = vi.hoisted<State>(() => ({
  user: null,
  role: 'admin',
  results: {},
  rpc: { data: null, error: null },
  rpcCalls: [],
  calls: [],
  adminRpcCalls: [],
  adminRpc: { data: null, error: null },
  memberName: null,
}))

const delivery = vi.hoisted(() => ({
  config: vi.fn(() => ({
    key: 'test',
    sender: 'office@example.com',
    origin: 'https://example.com',
  })),
  send: vi.fn(),
  record: vi.fn(),
}))
vi.mock('#/server/quote-email', async (original) => ({
  ...(await original<typeof QuoteEmail>()),
  quoteEmailConfig: delivery.config,
  sendQuoteEmail: delivery.send,
}))
// issueQuoteLink stays real, so its admin RPC is checked below.
vi.mock('#/server/trusted/quotes', async (original) => ({
  ...(await original<typeof TrustedQuotes>()),
  recordQuoteDelivery: delivery.record,
}))

vi.mock('#/env', () => ({
  env: { PORTAL_IP_HMAC_KEY: 'test-key-test-key-test-key' },
}))

vi.mock('#/server/trusted/supabase-admin', () => ({
  createSupabaseAdminClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      state.adminRpcCalls.push([name, args])
      return Promise.resolve(state.adminRpc)
    },
  }),
}))

// Each awaited query on a table consumes the next queued result for it.
vi.mock('#/lib/supabase/server', () => {
  const chain = (table: string) => {
    const q: Record<string, unknown> = {}
    const next = () =>
      Promise.resolve(
        (state.results[table] as Array<Result> | undefined)?.shift() ?? {
          data: [],
          error: null,
        },
      )
    for (const m of [
      'select',
      'eq',
      'update',
      'insert',
      'delete',
      'order',
      'limit',
      'is',
      'or',
    ]) {
      q[m] = (...a: Array<unknown>) => (
        state.calls.push([`${table}.${m}`, ...a]),
        q
      )
    }
    const single = () =>
      table === 'organization_members'
        ? Promise.resolve({
            data: state.role
              ? {
                  id: 'm1',
                  // The org the procedure asked about (multi-org members).
                  organization_id:
                    [...state.calls]
                      .reverse()
                      .find(
                        ([k, column]) =>
                          k === 'organization_members.eq' &&
                          column === 'organization_id',
                      )?.[2] ?? ORG,
                  role: state.role,
                  status: 'active',
                  display_name: state.memberName,
                }
              : null,
            error: null,
          })
        : next().then((r) => ({
            ...r,
            data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data,
          }))
    q.maybeSingle = single
    q.single = single
    q.then = (r: (v: unknown) => unknown) => next().then(r)
    return q
  }
  return {
    createSupabaseServerClient: () => ({
      auth: {
        getUser: () =>
          Promise.resolve(
            state.user
              ? { data: { user: state.user }, error: null }
              : { data: { user: null }, error: { message: 'no session' } },
          ),
      },
      from: (table: string) => chain(table),
      rpc: (name: string, args: Record<string, unknown>) => {
        state.rpcCalls.push([name, args])
        return Promise.resolve(state.rpc)
      },
    }),
  }
})

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const ORG = '0198f0a0-0000-7000-8000-000000000001'
const REQ = '0198f0a0-0000-7000-8000-000000000003'
const QUOTE = '0198f0a0-0000-7000-8000-000000000004'
const LINE = '0198f0a0-0000-7000-8000-000000000005'
const TAX = '0198f0a0-0000-7000-8000-000000000006'
const SERVICE = '0198f0a0-0000-7000-8000-000000000007'
const TOKEN_ID = '0198f0a0-0000-7000-8000-000000000040'
const USER = '0198f0a0-0000-7000-8000-0000000000a1'

const caller = () => trpcRouter.createCaller(createTRPCContext())

const lineInput = {
  organizationId: ORG,
  quoteId: QUOTE,
  serviceId: null,
  description: 'Mow',
  quantity: 2,
  unitPriceCents: 5000,
  isOptional: false,
  frequency: 'one_time' as const,
  seasonStartMonth: null,
  seasonEndMonth: null,
  taxRateIds: [TAX, TAX],
}

beforeEach(() => {
  state.user = { id: USER }
  state.role = 'admin'
  state.results = {}
  state.rpc = { data: QUOTE, error: null }
  state.rpcCalls = []
  state.calls = []
  state.adminRpcCalls = []
  state.adminRpc = {
    data: [
      {
        token_id: TOKEN_ID,
        token: 'c'.repeat(64),
        recipient_email: 'pat@example.com',
      },
    ],
    error: null,
  }
  state.memberName = null
  delivery.config.mockReset().mockReturnValue({
    key: 'test',
    sender: 'office@example.com',
    origin: 'https://example.com',
  })
  delivery.send
    .mockReset()
    .mockResolvedValue({ status: 'sent', messageId: 'provider-1' })
  delivery.record.mockReset().mockResolvedValue(undefined)
})

describe('quote delivery and conversation boundaries', () => {
  const input = { organizationId: ORG, quoteId: QUOTE }
  const message = {
    id: LINE,
    body: 'Hello',
    sender_kind: 'staff',
    created_at: '2026-10-27T12:00:00Z',
    staff_user_id: 'private',
  }
  function ready() {
    state.results.quotes = [
      {
        data: {
          id: QUOTE,
          client_id: REQ,
          title: 'Mow',
          number: 'Q-1',
          valid_until: '2026-12-01',
        },
        error: null,
      },
    ]
    state.results.clients = [
      {
        data: { email: 'customer@example.com', archived_at: null },
        error: null,
      },
    ]
    state.results.organizations = [
      { data: { name: 'Office', email: null }, error: null },
    ]
  }
  it.each(['worker', 'portal', null])(
    'denies %s on every new endpoint before domain queries',
    async (role) => {
      state.role = role
      const api = caller().quotes
      for (const call of [
        () => api.send(input),
        () => api.retryDelivery(input),
        () => api.listMessages(input),
        () =>
          api.postMessage({ ...input, body: 'Hello', clientMessageId: LINE }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
      expect(state.rpcCalls).toEqual([])
      expect(state.adminRpcCalls).toEqual([])
    },
  )
  it.each(['owner', 'admin', 'dispatcher'])(
    'allows %s and records structured provider acceptance',
    async (role) => {
      state.role = role
      ready()
      await expect(caller().quotes.send(input)).resolves.toEqual({
        id: QUOTE,
        deliveryStatus: 'sent',
      })
      expect(state.calls).toContainEqual(['quotes.eq', 'organization_id', ORG])
      expect(state.calls).toContainEqual(['quotes.eq', 'id', QUOTE])
      expect(delivery.record).toHaveBeenCalledWith(TOKEN_ID, {
        status: 'sent',
        messageId: 'provider-1',
      })
      expect(state.adminRpcCalls).toEqual([
        [
          'send_quote_as',
          {
            p_organization_id: ORG,
            p_quote_id: QUOTE,
            p_actor_user_id: USER,
            p_issued_ip_hash: null,
          },
        ],
      ])
      expect(state.rpcCalls).toEqual([])
    },
  )
  it('mints the link as the session user, ignoring an actor id in the input', async () => {
    ready()
    const spoofed = {
      ...input,
      actorUserId: '0198f0a0-0000-7000-8000-0000000000ff',
    } as typeof input
    await caller().quotes.send(spoofed)
    expect(state.adminRpcCalls).toEqual([
      ['send_quote_as', expect.objectContaining({ p_actor_user_id: USER })],
    ])
  })
  it('rejects a quote hidden by the active org even for a multi-org member before the ID-only RPC', async () => {
    state.results.quotes = [{ data: null, error: null }]
    await expect(caller().quotes.retryDelivery(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    expect(state.rpcCalls).toEqual([])
    expect(state.adminRpcCalls).toEqual([])
    expect(delivery.config).not.toHaveBeenCalled()
  })
  it('validates saved recipient before committing a send', async () => {
    ready()
    state.results.clients = [
      { data: { email: 'invalid', archived_at: null }, error: null },
    ]
    await expect(caller().quotes.send(input)).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    })
    expect(state.rpcCalls).toEqual([])
    expect(state.adminRpcCalls).toEqual([])
  })
  it.each(['send', 'retryDelivery'] as const)(
    '%s refuses an archived linked client even with a valid request fallback',
    async (operation) => {
      ready()
      const quote = state.results.quotes[0].data as Record<string, unknown>
      quote.request_id = REQ
      state.results.clients = [
        {
          data: { email: 'archived@example.com', archived_at: '2026-10-01' },
          error: null,
        },
      ]
      state.results.requests = [
        {
          data: { contact_email: 'valid@example.com', contact_name: 'Pat' },
          error: null,
        },
      ]
      await expect(caller().quotes[operation](input)).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
      })
      expect(state.rpcCalls).toEqual([])
      expect(state.adminRpcCalls).toEqual([])
      expect(delivery.send).not.toHaveBeenCalled()
    },
  )
  it('records a transport failure and reports pending when recording fails', async () => {
    ready()
    delivery.send.mockResolvedValue({ status: 'failed', messageId: null })
    await expect(caller().quotes.retryDelivery(input)).resolves.toEqual({
      id: QUOTE,
      deliveryStatus: 'failed',
    })
    expect(state.adminRpcCalls[0]?.[0]).toBe('rotate_quote_token_as')
    ready()
    delivery.record.mockRejectedValue(new Error('private failure'))
    await expect(caller().quotes.retryDelivery(input)).resolves.toEqual({
      id: QUOTE,
      deliveryStatus: 'pending',
    })
  })
  it('returns only safe messages and filters history by quote and active org', async () => {
    ready()
    state.results.quote_messages = [{ data: [message], error: null }]
    const page = await caller().quotes.listMessages(input)
    expect(page.messages[0]).toEqual({
      id: LINE,
      body: 'Hello',
      sender_kind: 'staff',
      created_at: message.created_at,
    })
    expect(state.calls).toContainEqual([
      'quote_messages.eq',
      'organization_id',
      ORG,
    ])
    expect(state.calls).toContainEqual(['quote_messages.eq', 'quote_id', QUOTE])
  })
  it('posts with explicit org scope and strips private attribution', async () => {
    state.rpc = { data: [message], error: null }
    const result = await caller().quotes.postMessage({
      ...input,
      body: ' Hello ',
      clientMessageId: LINE,
    })
    expect(result).not.toHaveProperty('staff_user_id')
    expect(state.rpcCalls).toContainEqual([
      'post_quote_message',
      {
        p_organization_id: ORG,
        p_quote_id: QUOTE,
        p_body: 'Hello',
        p_client_message_id: LINE,
      },
    ])
  })
  it('rejects unpaired cursors before domain access', async () => {
    await expect(
      caller().quotes.listMessages({
        ...input,
        cursor: { beforeId: LINE } as never,
      }),
    ).rejects.toThrow()
    expect(state.rpcCalls).toEqual([])
    expect(state.adminRpcCalls).toEqual([])
  })
})

describe('quotes access', () => {
  it('rejects unauthenticated callers, workers and non-members on every procedure', async () => {
    const calls = (): Array<Promise<unknown>> => [
      caller().quotes.listForRequest({ organizationId: ORG, requestId: REQ }),
      caller().quotes.get({ organizationId: ORG, quoteId: QUOTE }),
      caller().quotes.taxRates({ organizationId: ORG }),
      caller().quotes.createDraft({ organizationId: ORG, requestId: REQ }),
      caller().quotes.update({
        organizationId: ORG,
        quoteId: QUOTE,
        title: 'T',
        message: null,
        conditions: null,
        validUntil: null,
      }),
      caller().quotes.upsertLine(lineInput),
      caller().quotes.deleteLine({
        organizationId: ORG,
        quoteId: QUOTE,
        lineId: LINE,
      }),
      caller().quotes.pullBack({ organizationId: ORG, quoteId: QUOTE }),
      caller().quotes.send({ organizationId: ORG, quoteId: QUOTE }),
      caller().quotes.retryDelivery({ organizationId: ORG, quoteId: QUOTE }),
      caller().requests.setInfoNeeded({
        organizationId: ORG,
        id: REQ,
        note: 'x',
      }),
    ]

    state.user = null
    for (const p of calls()) await expect(p).rejects.toThrow('UNAUTHORIZED')
    state.user = { id: USER }
    state.role = 'worker'
    for (const p of calls()) {
      await expect(p).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    state.role = 'portal'
    for (const p of calls()) {
      await expect(p).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    state.role = null
    for (const p of calls()) {
      await expect(p).rejects.toThrow('You do not have access')
    }
    expect(state.rpcCalls).toHaveLength(0)
    expect(state.adminRpcCalls).toHaveLength(0)
    expect(
      state.calls.some(([k]) => !k.startsWith('organization_members.')),
    ).toBe(false)
  })

  it.each(['owner', 'admin', 'dispatcher'])('allows %s', async (role) => {
    state.role = role
    state.results.quotes = [{ data: { id: QUOTE }, error: null }]
    await expect(
      caller().quotes.pullBack({ organizationId: ORG, quoteId: QUOTE }),
    ).resolves.toEqual({ id: QUOTE })
  })
})

describe('quotes reads', () => {
  it('lists only active tax rates for the org', async () => {
    state.results.tax_rates = [{ data: [{ id: TAX }], error: null }]
    await expect(
      caller().quotes.taxRates({ organizationId: ORG }),
    ).resolves.toEqual([{ id: TAX }])
    expect(state.calls).toContainEqual(['tax_rates.eq', 'organization_id', ORG])
    expect(state.calls).toContainEqual(['tax_rates.is', 'archived_at', null])
  })

  it('scopes listForRequest to the org and request', async () => {
    await caller().quotes.listForRequest({
      organizationId: ORG,
      requestId: REQ,
    })
    expect(state.calls).toContainEqual(['quotes.eq', 'organization_id', ORG])
    expect(state.calls).toContainEqual(['quotes.eq', 'request_id', REQ])
  })

  it('get returns quote, lines, delivery and the recipient, and never selects the token hash', async () => {
    state.results.quotes = [
      { data: { id: QUOTE, client_id: null, request_id: REQ }, error: null },
    ]
    state.results.quote_line_items = [{ data: [{ id: LINE }], error: null }]
    state.results.quote_share_tokens = [
      { data: { delivery_status: 'sent' }, error: null },
    ]
    state.results.requests = [
      {
        data: {
          contact_name: 'Pat Prospect',
          contact_email: 'pat@example.com',
        },
        error: null,
      },
    ]
    state.results.organizations = [
      { data: { name: 'Acme', currency: 'CAD' }, error: null },
    ]
    await expect(
      caller().quotes.get({ organizationId: ORG, quoteId: QUOTE }),
    ).resolves.toEqual({
      quote: { id: QUOTE, client_id: null, request_id: REQ },
      lines: [{ id: LINE }],
      delivery: { delivery_status: 'sent' },
      approval: null,
      recipient: {
        email: 'pat@example.com',
        name: 'Pat Prospect',
        isClient: false,
      },
    })
    const tokenSelect = state.calls.find(
      ([k]) => k === 'quote_share_tokens.select',
    )
    expect(String(tokenSelect?.[1])).not.toContain('token_hash')
    expect(String(tokenSelect?.[1])).not.toContain('issued_ip_hash')
    expect(String(tokenSelect?.[1])).toContain('recipient_email')
    for (const t of ['quotes', 'quote_line_items', 'quote_share_tokens']) {
      expect(state.calls).toContainEqual([`${t}.eq`, 'organization_id', ORG])
    }
    expect(state.calls).toContainEqual(['requests.eq', 'organization_id', ORG])
  })

  describe('get approval source', () => {
    const approved = {
      id: QUOTE,
      client_id: REQ,
      request_id: null,
      status: 'approved',
      approved_at: '2026-12-11T15:00:00Z',
      approved_by_user_id: null,
      approved_via: null,
      approval_note: null,
      approval_user_agent: null,
      approval_staff_session: null,
      approval_same_network: null,
    }
    const get = async (quote: Record<string, unknown>) => {
      state.results.quotes = [{ data: { ...approved, ...quote }, error: null }]
      state.results.clients = [
        { data: { email: 'c@example.com', display_name: 'C' }, error: null },
      ]
      return (
        await caller().quotes.get({ organizationId: ORG, quoteId: QUOTE })
      ).approval
    }

    it('maps a customer link approval with its warnings', async () => {
      await expect(
        get({
          approved_via: 'customer_link',
          approval_user_agent: 'Mozilla/5.0',
          approval_staff_session: true,
          approval_same_network: true,
        }),
      ).resolves.toEqual({
        via: 'customer_link',
        at: approved.approved_at,
        by: null,
        note: null,
        userAgent: 'Mozilla/5.0',
        staffSession: true,
        sameNetwork: true,
      })
      expect(state.calls).not.toContainEqual([
        'organization_members.select',
        'display_name',
      ])
    })

    it('resolves the recording staff member for a phone approval, in the active org', async () => {
      state.memberName = 'Dana Ruiz'
      await expect(
        get({
          approved_via: 'staff_phone',
          approved_by_user_id: USER,
          approval_note: 'Jane Doe, call on Dec 11 at 2 pm',
        }),
      ).resolves.toMatchObject({
        via: 'staff_phone',
        by: 'Dana Ruiz',
        note: 'Jane Doe, call on Dec 11 at 2 pm',
      })
      expect(state.calls).toContainEqual([
        'organization_members.select',
        'display_name',
      ])
      expect(state.calls).toContainEqual([
        'organization_members.eq',
        'user_id',
        USER,
      ])
    })

    it('shows no name when the recording user was deleted', async () => {
      await expect(
        get({ approved_via: 'staff_phone', approval_note: 'Jane, by phone' }),
      ).resolves.toMatchObject({ via: 'staff_phone', by: null })
    })

    it('maps an approval made before tracking began', async () => {
      await expect(get({})).resolves.toMatchObject({
        via: null,
        at: approved.approved_at,
      })
    })

    it('has no approval before the quote is approved', async () => {
      await expect(
        get({ status: 'sent', approved_at: null }),
      ).resolves.toBeNull()
    })
  })

  it('404s when the quote is missing', async () => {
    state.results.quotes = [{ data: null, error: null }]
    await expect(
      caller().quotes.get({ organizationId: ORG, quoteId: QUOTE }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('quotes writes', () => {
  it.each(['owner', 'admin', 'dispatcher'])(
    'creates a fresh draft transactionally for %s',
    async (role) => {
      state.role = role
      await expect(
        caller().quotes.createDraft({
          organizationId: ORG,
          requestId: REQ,
        }),
      ).resolves.toEqual({ id: QUOTE })
      expect(state.rpcCalls).toEqual([
        [
          'create_request_quote_draft',
          {
            p_organization_id: ORG,
            p_request_id: REQ,
            p_copy_from_quote_id: undefined,
          },
        ],
      ])
      expect(
        state.calls.some(([key]) => key.startsWith('quote_line_items.')),
      ).toBe(false)
    },
  )

  it('passes the source revision to the same RPC when copying a quote', async () => {
    await expect(
      caller().quotes.createDraft({
        organizationId: ORG,
        requestId: REQ,
        copyFromQuoteId: QUOTE,
      }),
    ).resolves.toEqual({ id: QUOTE })
    expect(state.rpcCalls).toEqual([
      [
        'create_request_quote_draft',
        {
          p_organization_id: ORG,
          p_request_id: REQ,
          p_copy_from_quote_id: QUOTE,
        },
      ],
    ])
    expect(
      state.calls.some(([key]) => key.startsWith('quote_line_items.')),
    ).toBe(false)
  })

  it('returns not found for a draft request outside the selected organization', async () => {
    state.rpc = {
      data: null,
      error: { code: 'P0002', message: 'request not found' },
    }
    await expect(
      caller().quotes.createDraft({
        organizationId: ORG,
        requestId: REQ,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(state.rpcCalls).toHaveLength(1)
    expect(state.rpcCalls[0][1].p_organization_id).toBe(ORG)
  })

  it.each([
    ['P0002', 'NOT_FOUND'],
    ['55000', 'CONFLICT'],
    ['42501', 'FORBIDDEN'],
    ['23514', 'BAD_REQUEST'],
    [undefined, 'INTERNAL_SERVER_ERROR'],
  ])('maps database error %s to %s', async (code, trpcCode) => {
    state.results.quotes = [{ data: { id: QUOTE }, error: null }]
    state.rpc = { data: null, error: { message: 'boom', code } }
    await expect(
      caller().quotes.pullBack({ organizationId: ORG, quoteId: QUOTE }),
    ).rejects.toMatchObject({ code: trpcCode })
  })

  it('update sends only the editable fields, scoped to the org', async () => {
    state.results.quotes = [{ data: [{ id: QUOTE }], error: null }]
    await caller().quotes.update({
      organizationId: ORG,
      quoteId: QUOTE,
      title: ' Spring ',
      message: '',
      conditions: 'After site visit',
      validUntil: '2026-12-31',
    })
    expect(state.calls).toContainEqual([
      'quotes.update',
      {
        title: 'Spring',
        message: null,
        conditions: 'After site visit',
        valid_until: '2026-12-31',
      },
    ])
    expect(state.calls).toContainEqual(['quotes.eq', 'organization_id', ORG])
    expect(state.calls).toContainEqual(['quotes.eq', 'id', QUOTE])
  })

  it('update 404s when no row matches and rejects a bad date', async () => {
    state.results.quotes = [{ data: [], error: null }]
    const input = {
      organizationId: ORG,
      quoteId: QUOTE,
      title: 'T',
      message: null,
      conditions: null,
      validUntil: null,
    }
    await expect(caller().quotes.update(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    await expect(
      caller().quotes.update({ ...input, validUntil: 'tomorrow' }),
    ).rejects.toThrow()
  })

  it('upsertLine inserts after the last position and attaches deduped taxes, with no amounts or status', async () => {
    state.results.quote_line_items = [
      { data: [{ position: 3 }], error: null },
      { data: { id: LINE }, error: null },
      { data: { id: LINE }, error: null },
    ]
    await caller().quotes.upsertLine(lineInput)
    const insert = state.calls.find(([k]) => k === 'quote_line_items.insert')
    expect(insert?.[1]).toEqual({
      service_id: null,
      description: 'Mow',
      quantity: 2,
      unit_price_cents: 5000,
      is_optional: false,
      frequency: 'one_time',
      season_start_month: null,
      season_end_month: null,
      organization_id: ORG,
      quote_id: QUOTE,
      position: 4,
    })
    expect(state.calls).toContainEqual([
      'quote_line_item_taxes.insert',
      [{ organization_id: ORG, line_item_id: LINE, tax_rate_id: TAX }],
    ])
  })

  it.each(['weekly', 'as_needed'])(
    'uses the active organization service frequency %s for a new quote line',
    async (frequency) => {
      state.results.services = [{ data: { frequency }, error: null }]
      state.results.quote_line_items = [
        { data: [], error: null },
        { data: { id: LINE }, error: null },
        { data: { id: LINE }, error: null },
      ]
      await caller().quotes.upsertLine({ ...lineInput, serviceId: SERVICE })

      expect(state.calls).toContainEqual([
        'services.eq',
        'organization_id',
        ORG,
      ])
      expect(state.calls).toContainEqual(['services.eq', 'id', SERVICE])
      expect(state.calls).toContainEqual([
        'quote_line_items.insert',
        expect.objectContaining({ service_id: SERVICE, frequency }),
      ])
    },
  )

  it('accepts the as-needed frequency on a custom quote line', async () => {
    state.results.quote_line_items = [
      { data: [], error: null },
      { data: { id: LINE }, error: null },
      { data: { id: LINE }, error: null },
    ]
    await caller().quotes.upsertLine({ ...lineInput, frequency: 'as_needed' })
    expect(state.calls).toContainEqual([
      'quote_line_items.insert',
      expect.objectContaining({ service_id: null, frequency: 'as_needed' }),
    ])
  })

  it('preserves the quoted frequency when the same service UUID uses uppercase', async () => {
    state.results.quote_line_items = [
      { data: { service_id: SERVICE }, error: null },
      { data: [{ id: LINE }], error: null },
      { data: { id: LINE }, error: null },
    ]
    await caller().quotes.upsertLine({
      ...lineInput,
      serviceId: SERVICE.toUpperCase(),
      lineId: LINE,
      taxRateIds: [],
    })

    const update = state.calls.find(
      ([key]) => key === 'quote_line_items.update',
    )
    // As sent: JSON drops undefined keys.
    expect(JSON.parse(JSON.stringify(update?.[1]))).not.toHaveProperty(
      'frequency',
    )
    expect(state.calls.some(([key]) => key.startsWith('services.'))).toBe(false)
  })

  it('rejects an unavailable service before writing a quote line', async () => {
    await expect(
      caller().quotes.upsertLine({ ...lineInput, serviceId: SERVICE }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(state.calls.some(([key]) => key === 'quote_line_items.insert')).toBe(
      false,
    )
  })

  it('upsertLine updates an existing line scoped to its quote', async () => {
    state.results.quote_line_items = [
      { data: [{ id: LINE }], error: null },
      { data: { id: LINE }, error: null },
    ]
    await caller().quotes.upsertLine({
      ...lineInput,
      lineId: LINE,
      taxRateIds: [],
    })
    expect(state.calls).toContainEqual([
      'quote_line_items.eq',
      'quote_id',
      QUOTE,
    ])
    expect(state.calls).toContainEqual(['quote_line_items.eq', 'id', LINE])
    expect(state.calls.some(([k]) => k === 'quote_line_items.insert')).toBe(
      false,
    )
    expect(
      state.calls.some(([k]) => k === 'quote_line_item_taxes.insert'),
    ).toBe(false)
    expect(state.calls).toContainEqual(['quote_line_item_taxes.delete'])
  })

  it('upsertLine 404s on a line from another quote and rejects bad numbers', async () => {
    state.results.quote_line_items = [{ data: [], error: null }]
    await expect(
      caller().quotes.upsertLine({ ...lineInput, lineId: LINE }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      caller().quotes.upsertLine({ ...lineInput, quantity: 0 }),
    ).rejects.toThrow()
    await expect(
      caller().quotes.upsertLine({ ...lineInput, unitPriceCents: -1 }),
    ).rejects.toThrow()
    await expect(
      caller().quotes.upsertLine({ ...lineInput, quantity: 1.005 }),
    ).rejects.toThrow()
    await expect(
      caller().quotes.upsertLine({ ...lineInput, unitPriceCents: 2 ** 31 }),
    ).rejects.toThrow()
    await expect(
      caller().quotes.upsertLine({ ...lineInput, seasonStartMonth: 5 }),
    ).rejects.toThrow()
    await expect(
      caller().quotes.upsertLine({
        ...lineInput,
        seasonStartMonth: 13,
        seasonEndMonth: 14,
      }),
    ).rejects.toThrow()
  })

  it('deleteLine is scoped and 404s when nothing matches', async () => {
    state.results.quote_line_items = [{ data: [{ id: LINE }], error: null }]
    await expect(
      caller().quotes.deleteLine({
        organizationId: ORG,
        quoteId: QUOTE,
        lineId: LINE,
      }),
    ).resolves.toEqual({ id: LINE })
    expect(state.calls).toContainEqual([
      'quote_line_items.eq',
      'quote_id',
      QUOTE,
    ])
    state.results.quote_line_items = [{ data: [], error: null }]
    await expect(
      caller().quotes.deleteLine({
        organizationId: ORG,
        quoteId: QUOTE,
        lineId: LINE,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('pullBack 404s on a quote outside the active org without calling the RPC', async () => {
    state.results.quotes = [{ data: null, error: null }]
    await expect(
      caller().quotes.pullBack({ organizationId: ORG, quoteId: QUOTE }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(state.calls).toContainEqual(['quotes.eq', 'organization_id', ORG])
    expect(state.rpcCalls).toHaveLength(0)
    expect(state.adminRpcCalls).toHaveLength(0)
  })

  it('pullBack calls pull_back_quote', async () => {
    state.results.quotes = [{ data: { id: QUOTE }, error: null }]
    await caller().quotes.pullBack({ organizationId: ORG, quoteId: QUOTE })
    expect(state.rpcCalls[0]).toEqual([
      'pull_back_quote',
      { p_quote_id: QUOTE },
    ])
  })

  it('setInfoNeeded writes only info_needed, scoped to the org, and clears blanks', async () => {
    state.results.requests = [{ data: [{ id: REQ }], error: null }]
    await caller().requests.setInfoNeeded({
      organizationId: ORG,
      id: REQ,
      note: '  ',
    })
    expect(state.calls).toContainEqual([
      'requests.update',
      { info_needed: null },
    ])
    expect(state.calls).toContainEqual(['requests.eq', 'organization_id', ORG])
    state.results.requests = [{ data: [], error: null }]
    await expect(
      caller().requests.setInfoNeeded({
        organizationId: ORG,
        id: REQ,
        note: 'sqft?',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('quotes.send and retryDelivery', () => {
  const configure = async () => {
    const actual = await vi.importActual<typeof QuoteEmail>(
      '#/server/quote-email',
    )
    delivery.config.mockImplementation(actual.quoteEmailConfig)
    delivery.send.mockImplementation(actual.sendQuoteEmail)
    vi.stubEnv('RESEND_API_KEY', 're_test')
    vi.stubEnv('RESEND_FROM_EMAIL', 'quotes@acme.test')
    vi.stubEnv('SERVER_URL', 'https://app.acme.test')
  }
  const queueRecipient = () => {
    state.results.quotes = [
      {
        data: {
          id: QUOTE,
          number: 'Q-0007',
          title: 'Spring cleanup',
          message: 'Thanks for asking!',
          valid_until: '2026-12-01',
          total_cents: 34900,
          client_id: null,
          request_id: REQ,
          status: 'sent',
        },
        error: null,
      },
    ]
    state.results.requests = [
      {
        data: {
          contact_name: 'Pat Prospect',
          contact_email: 'pat@example.com',
        },
        error: null,
      },
    ]
    state.results.organizations = [
      { data: { name: 'Acme Lawn', currency: 'CAD' }, error: null },
    ]
  }
  const resend = (response: Response | Error) => {
    const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
      response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve(response),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('refuses to send when email isn’t configured, before touching the quote', async () => {
    await configure()
    queueRecipient()
    vi.stubEnv('RESEND_API_KEY', '')
    await expect(
      caller().quotes.send({ organizationId: ORG, quoteId: QUOTE }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
    expect(state.rpcCalls).toHaveLength(0)
    expect(state.adminRpcCalls).toHaveLength(0)
  })

  it('mints the link in the database as the caller, emails it, and never returns it', async () => {
    await configure()
    queueRecipient()
    const token = 'd'.repeat(64)
    state.adminRpc = {
      data: [{ token_id: TOKEN_ID, token, recipient_email: 'pat@example.com' }],
      error: null,
    }
    const fetchMock = resend(
      new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }),
    )
    const result = await caller().quotes.send({
      organizationId: ORG,
      quoteId: QUOTE,
    })
    expect(result).toEqual({ id: QUOTE, deliveryStatus: 'sent' })
    expect(JSON.stringify(result)).not.toContain(token)

    expect(state.adminRpcCalls).toEqual([
      [
        'send_quote_as',
        {
          p_organization_id: ORG,
          p_quote_id: QUOTE,
          p_actor_user_id: USER,
          p_issued_ip_hash: null,
        },
      ],
    ])
    expect(state.rpcCalls).toEqual([])

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    const body = JSON.parse(String(init.body)) as {
      to: Array<string>
      subject: string
      text: string
    }
    expect(body.to).toEqual(['pat@example.com'])
    expect(body.subject).toBe('Your quote is ready to review')
    expect(body.text).toContain(`/q/${token}`)
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(
      `quote-delivery-${TOKEN_ID}`,
    )
    expect(delivery.record).toHaveBeenCalledWith(TOKEN_ID, {
      status: 'sent',
      messageId: 'msg_1',
    })
  })

  const recorded = (recipient_email: string) => ({
    data: [{ token_id: TOKEN_ID, token: 'd'.repeat(64), recipient_email }],
    error: null,
  })
  const emailedTo = (fetchMock: ReturnType<typeof resend>) =>
    (JSON.parse(String(fetchMock.mock.calls[0]?.[1].body)) as { to: unknown })
      .to
  const accepted = () =>
    new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 })

  it.each(['send', 'retryDelivery'] as const)(
    '%s emails the address the database recorded when it changed after the first read',
    async (operation) => {
      await configure()
      queueRecipient()
      state.adminRpc = recorded('changed@example.com')
      const fetchMock = resend(accepted())
      await caller().quotes[operation]({
        organizationId: ORG,
        quoteId: QUOTE,
      })
      expect(emailedTo(fetchMock)).toEqual(['changed@example.com'])
    },
  )

  it('emails the recorded fallback address for a whitespace-only client email', async () => {
    await configure()
    queueRecipient()
    const quote = state.results.quotes[0].data as Record<string, unknown>
    quote.client_id = REQ
    state.results.clients = [
      { data: { email: '\t\u00a0', archived_at: null }, error: null },
    ]
    state.adminRpc = recorded('pat@example.com')
    const fetchMock = resend(accepted())
    await caller().quotes.send({ organizationId: ORG, quoteId: QUOTE })
    expect(emailedTo(fetchMock)).toEqual(['pat@example.com'])
  })

  it('records a failed delivery, emailing nobody, when the recorded address is invalid', async () => {
    await configure()
    queueRecipient()
    state.adminRpc = recorded('not-an-address')
    const fetchMock = resend(accepted())
    await expect(
      caller().quotes.send({ organizationId: ORG, quoteId: QUOTE }),
    ).resolves.toMatchObject({ deliveryStatus: 'failed' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(delivery.record).toHaveBeenCalledWith(TOKEN_ID, {
      status: 'failed',
      messageId: null,
    })
  })

  it('records the sender network hash from X-Real-IP', async () => {
    await configure()
    queueRecipient()
    resend(new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }))
    const req = new Request('https://app.acme.test/api/trpc', {
      headers: { 'x-real-ip': '203.0.113.7' },
    })
    await trpcRouter
      .createCaller(createTRPCContext({ req }))
      .quotes.send({ organizationId: ORG, quoteId: QUOTE })
    const { auditIpHash } = await vi.importActual<typeof Portal>(
      '#/server/trusted/portal',
    )
    const hash = auditIpHash(req.headers)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(state.adminRpcCalls[0]?.[1].p_issued_ip_hash).toBe(hash)
  })

  it('mints for the active organization of a multi-org member', async () => {
    await configure()
    queueRecipient()
    resend(new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }))
    const ORG_B = '0198f0a0-0000-7000-8000-0000000000b2'
    await caller().quotes.send({ organizationId: ORG_B, quoteId: QUOTE })
    expect(state.adminRpcCalls[0]?.[1].p_organization_id).toBe(ORG_B)
    expect(state.calls).toContainEqual(['quotes.eq', 'organization_id', ORG_B])
    expect(state.calls).not.toContainEqual([
      'quotes.eq',
      'organization_id',
      ORG,
    ])
  })

  it('keeps the quote sent and records a failed delivery when the email fails', async () => {
    await configure()
    queueRecipient()
    resend(new Response('nope', { status: 422 }))
    await expect(
      caller().quotes.send({ organizationId: ORG, quoteId: QUOTE }),
    ).resolves.toMatchObject({ deliveryStatus: 'failed' })
    expect(delivery.record).toHaveBeenCalledWith(TOKEN_ID, {
      status: 'failed',
      messageId: null,
    })
  })

  it('maps minting errors (e.g. no lines) without emailing', async () => {
    await configure()
    queueRecipient()
    const fetchMock = resend(new Response('{}'))
    state.adminRpc = {
      data: null,
      error: { message: 'add at least one line before sending', code: '55000' },
    }
    await expect(
      caller().quotes.send({ organizationId: ORG, quoteId: QUOTE }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(delivery.record).not.toHaveBeenCalled()
  })

  it('retryDelivery rotates the link as the caller before emailing again', async () => {
    await configure()
    queueRecipient()
    resend(new Response(JSON.stringify({ id: 'msg_2' }), { status: 200 }))
    await caller().quotes.retryDelivery({ organizationId: ORG, quoteId: QUOTE })
    expect(state.adminRpcCalls).toEqual([
      [
        'rotate_quote_token_as',
        {
          p_organization_id: ORG,
          p_quote_id: QUOTE,
          p_actor_user_id: USER,
          p_issued_ip_hash: null,
        },
      ],
    ])
    expect(state.rpcCalls).toEqual([])
  })
  it.each(['send', 'retryDelivery'] as const)(
    '%s rejects invalid request email before mutating the quote or token',
    async (operation) => {
      await configure()
      queueRecipient()
      state.results.requests = [
        {
          data: { contact_name: 'Pat', contact_email: 'invalid' },
          error: null,
        },
      ]
      await expect(
        caller().quotes[operation]({ organizationId: ORG, quoteId: QUOTE }),
      ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
      expect(state.rpcCalls).toEqual([])
      expect(state.adminRpcCalls).toEqual([])
      expect(delivery.send).not.toHaveBeenCalled()
    },
  )
})

describe('quotes.recordPhoneApproval', () => {
  const input = {
    organizationId: ORG,
    quoteId: QUOTE,
    note: '  Jane Doe, call on Dec 11 at 2 pm  ',
  }

  it.each(['owner', 'admin', 'dispatcher'])(
    'lets %s record it for the active organization with the trimmed note',
    async (role) => {
      state.role = role
      state.rpc = { data: QUOTE, error: null }
      await expect(caller().quotes.recordPhoneApproval(input)).resolves.toEqual(
        { id: QUOTE },
      )
      expect(state.rpcCalls).toEqual([
        [
          'record_phone_approval',
          {
            p_organization_id: ORG,
            p_quote_id: QUOTE,
            p_note: 'Jane Doe, call on Dec 11 at 2 pm',
          },
        ],
      ])
      expect(state.adminRpcCalls).toEqual([])
    },
  )

  it.each(['worker', 'portal', null])(
    'forbids %s before any database call',
    async (role) => {
      state.role = role
      await expect(
        caller().quotes.recordPhoneApproval(input),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(state.rpcCalls).toEqual([])
    },
  )

  it('rejects signed-out callers', async () => {
    state.user = null
    await expect(
      caller().quotes.recordPhoneApproval(input),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(state.rpcCalls).toEqual([])
  })

  it('passes only the active organization of a multi-org member', async () => {
    const ORG_B = '0198f0a0-0000-7000-8000-0000000000b2'
    await caller().quotes.recordPhoneApproval({
      ...input,
      organizationId: ORG_B,
    })
    expect(state.rpcCalls[0]?.[1].p_organization_id).toBe(ORG_B)
    expect(JSON.stringify(state.rpcCalls)).not.toContain(ORG)
  })

  it.each([
    ['P0002', 'quote not found', 'NOT_FOUND'],
    ['55000', 'this quote is no longer waiting for approval', 'CONFLICT'],
    ['55000', 'this quote has expired', 'CONFLICT'],
    ['23514', 'add a note of 1 to 500 characters', 'BAD_REQUEST'],
  ])('maps %s (%s) to %s', async (code, message, trpcCode) => {
    state.rpc = { data: null, error: { code, message } }
    await expect(
      caller().quotes.recordPhoneApproval(input),
    ).rejects.toMatchObject({ code: trpcCode, message })
  })

  it.each(['', '   ', 'x'.repeat(501)])(
    'rejects a blank or overlong note before the database',
    async (note) => {
      await expect(
        caller().quotes.recordPhoneApproval({ ...input, note }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      expect(state.rpcCalls).toEqual([])
    },
  )
})
