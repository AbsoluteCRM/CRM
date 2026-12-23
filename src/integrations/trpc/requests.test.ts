import { beforeEach, describe, expect, it, vi } from 'vitest'

type State = {
  user: { id: string } | null
  role: string | null
  result: { data: unknown; error: null | Record<string, string> }
  rpc: { data: unknown; error: null | { message: string } }
  rpcCalls: Array<[string, Record<string, unknown>]>
  calls: Array<[string, ...Array<unknown>]>
  /** The organizations row the trusted portal code reads by slug. */
  org: Record<string, unknown> | null
  adminCalls: Array<[string, ...Array<unknown>]>
}

const state = vi.hoisted<State>(() => ({
  user: null,
  role: 'admin',
  result: { data: null, error: null },
  rpc: { data: null, error: null },
  rpcCalls: [],
  calls: [],
  org: null,
  adminCalls: [],
}))

const env = vi.hoisted<Record<string, string | undefined>>(() => ({
  PORTAL_IP_HMAC_KEY: 'test-key-test-key-test-key',
}))

vi.mock('#/env', () => ({ env }))

vi.mock('#/server/trusted/supabase-admin', () => ({
  createSupabaseAdminClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push([name, args])
      return Promise.resolve(state.rpc)
    },
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq']) {
        q[m] = (...a: Array<unknown>) => (
          state.adminCalls.push([`${table}.${m}`, ...a]),
          q
        )
      }
      q.maybeSingle = () => Promise.resolve({ data: state.org, error: null })
      return q
    },
    storage: {
      from: () => ({
        createSignedUrl: (path: string) =>
          Promise.resolve({
            data: { signedUrl: `https://files.test/${path}?token=t` },
            error: null,
          }),
      }),
    },
  }),
}))

vi.mock('#/lib/supabase/server', () => {
  const chain = (table: string) => {
    const q: Record<string, unknown> = {}
    let organizationId: unknown
    let after: string | undefined
    let limit = Infinity
    // A paged read gets what the Data API would send: the rows past its cursor
    // in id order, silently cut to the 1,000-row cap.
    const done = () => {
      const { data, error } = state.result
      if (after === undefined || !Array.isArray(data)) {
        return Promise.resolve({ data, error })
      }
      const cursor = after
      const rows = (data as Array<{ id: string }>)
        .filter((row) => row.id > cursor)
        .sort((x, y) => x.id.localeCompare(y.id))
      return Promise.resolve({
        data: rows.slice(0, Math.min(limit, 1000)),
        error,
      })
    }
    for (const m of ['select', 'eq', 'gt', 'update', 'order', 'limit']) {
      q[m] = (...a: Array<unknown>) => {
        state.calls.push([`${table}.${m}`, ...a])
        if (m === 'gt') after = String(a[1])
        if (m === 'limit') limit = Number(a[0])
        if (m === 'eq' && a[0] === 'organization_id') organizationId = a[1]
        return q
      }
    }
    q.maybeSingle = () =>
      Promise.resolve({
        data:
          state.role && (organizationId === ORG || organizationId === OTHER_ORG)
            ? {
                id: 'm1',
                organization_id: organizationId,
                role: state.role,
                status: 'active',
              }
            : null,
        error: null,
      })
    q.then = (r: (v: unknown) => unknown) => done().then(r)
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
    }),
  }
})

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const ORG = '0198f0a0-0000-7000-8000-000000000001'
const SVC = '0198f0a0-0000-7000-8000-000000000002'
const REQ = '0198f0a0-0000-7000-8000-000000000003'
const OTHER_ORG = '0198f0a0-0000-7000-8000-000000000004'
const OTHER_SERVICE = '0198f0a0-0000-7000-8000-000000000005'
const OUTSIDE_ORG = '0198f0a0-0000-7000-8000-000000000006'

const publicCaller = (ip: string | null = '203.0.113.7') =>
  trpcRouter.createCaller(
    createTRPCContext({
      req: new Request('http://x', ip ? { headers: { 'x-real-ip': ip } } : {}),
    }),
  )
const staffCaller = () => trpcRouter.createCaller(createTRPCContext())

const submitInput = {
  orgSlug: 'acme-lawn',
  serviceId: SVC,
  name: ' Jane ',
  email: 'Jane@Example.com',
  phone: null,
  address: '1 Main St',
  notes: null,
  website: '',
}

const orgRow = (settings: Record<string, unknown> = {}) => ({
  id: ORG,
  name: 'Acme',
  email: 'hello@acme.test',
  phone: '403-555-0100',
  address_line1: '1 Main St',
  city: 'Calgary',
  region: 'AB',
  postal_code: 'T2P 1A1',
  timezone: 'America/Edmonton',
  logo_path: null,
  settings,
})

const PRICED_SERVICE = {
  id: SVC,
  name: 'Mowing',
  description: null,
  unit: 'visit',
  default_price_cents: 4500,
  default_duration_minutes: 45,
  color: '#7fb547',
  frequency: 'weekly',
  season_start_month: null,
  season_end_month: null,
}

beforeEach(() => {
  env.TURNSTILE_SECRET_KEY = undefined
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  state.org = orgRow()
  state.adminCalls = []
  state.user = { id: 'u1' }
  state.role = 'admin'
  state.result = {
    data: [
      {
        id: REQ,
        service_id: SVC,
        request_items: [],
        lead_service: PRICED_SERVICE,
      },
    ],
    error: null,
  }
  state.rpc = { data: REQ, error: null }
  state.rpcCalls = []
  state.calls = []
})

describe('portal.get', () => {
  it('returns the public profile and services for a slug without a session', async () => {
    state.user = null
    state.rpc = {
      data: { organization_name: 'Acme', services: [PRICED_SERVICE] },
      error: null,
    }
    const portal = await publicCaller().portal.get({ orgSlug: 'acme-lawn' })
    expect(portal).toMatchObject({
      organization_name: 'Acme',
      accepting: true,
      brand_color: '#2f7350',
      logo_url: null,
      contact: {
        email: 'hello@acme.test',
        phone: '403-555-0100',
        address: '1 Main St · Calgary, AB · T2P 1A1',
      },
      service_areas: [],
      services: [PRICED_SERVICE],
    })
    expect(portal.business_hours?.mon).toEqual({
      closed: false,
      open: '08:00',
      close: '17:00',
    })
    expect(state.adminCalls).toContainEqual([
      'organizations.eq',
      'slug',
      'acme-lawn',
    ])
    expect(state.rpcCalls[0]).toEqual(['get_portal', { p_slug: 'acme-lawn' }])
  })

  it('returns only allow-listed fields', async () => {
    state.org = {
      ...orgRow({ workers_see_prices: true, invoice_prefix: 'X-' }),
      stripe_account_id: 'acct_secret',
    }
    state.rpc = { data: { services: [] }, error: null }
    const portal = await publicCaller().portal.get({ orgSlug: 'acme-lawn' })
    const json = JSON.stringify(portal)
    expect(json).not.toContain(ORG)
    expect(json).not.toContain('acct_secret')
    expect(json).not.toContain('invoice_prefix')
    expect(json).not.toContain('workers_see_prices')
  })

  it('applies the company’s visibility settings', async () => {
    state.org = {
      ...orgRow({
        brand_color: '#245a7a',
        service_areas: ['Calgary NW'],
        online_requests: {
          tagline: 'Lawns done right',
          mission: 'Greener yards',
          show_prices: false,
          show_hours: false,
          show_contact: false,
        },
      }),
      logo_path: `${ORG}/branding/logo.png`,
    }
    state.rpc = { data: { services: [PRICED_SERVICE] }, error: null }
    const portal = await publicCaller().portal.get({ orgSlug: 'acme-lawn' })
    expect(portal).toMatchObject({
      brand_color: '#245a7a',
      tagline: 'Lawns done right',
      mission: 'Greener yards',
      contact: null,
      business_hours: null,
      service_areas: ['Calgary NW'],
      logo_url: `https://files.test/${ORG}/branding/logo.png?token=t`,
    })
    expect(portal.services[0].default_price_cents).toBeNull()
  })

  it('hides services and stops accepting when requests are switched off', async () => {
    state.org = orgRow({ online_requests: { enabled: false } })
    const portal = await publicCaller().portal.get({ orgSlug: 'acme-lawn' })
    expect(portal.accepting).toBe(false)
    expect(portal.services).toEqual([])
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('404s on an unknown slug and rejects malformed slugs', async () => {
    state.org = null
    await expect(
      publicCaller().portal.get({ orgSlug: 'nope' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      publicCaller().portal.get({ orgSlug: 'Bad Slug!' }),
    ).rejects.toThrow()
  })
})

describe('portal.submit', () => {
  it('submits with normalised fields and a hashed IP, never the raw IP', async () => {
    state.user = null
    await expect(publicCaller().portal.submit(submitInput)).resolves.toEqual({
      id: REQ,
    })
    const [name, args] = state.rpcCalls[0]
    expect(name).toBe('submit_request_cart')
    expect(args).toMatchObject({
      p_slug: 'acme-lawn',
      p_service_ids: [SVC],
      p_name: 'Jane',
      p_email: 'jane@example.com',
    })
    expect(args.p_ip_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(args)).not.toContain('203.0.113.7')
  })

  it('submits ordered services in one database call', async () => {
    await expect(
      publicCaller().portal.submit({
        ...submitInput,
        serviceId: undefined,
        serviceIds: [OTHER_SERVICE, SVC],
      }),
    ).resolves.toEqual({ id: REQ })
    expect(state.rpcCalls).toHaveLength(1)
    expect(state.rpcCalls[0][1].p_service_ids).toEqual([OTHER_SERVICE, SVC])
  })

  it.each([
    {},
    { serviceIds: [] },
    { serviceIds: [SVC, SVC.toUpperCase()] },
    { serviceId: SVC, serviceIds: [OTHER_SERVICE] },
  ])('rejects an invalid selection without writing (%o)', async (selection) => {
    await expect(
      publicCaller().portal.submit({
        ...submitInput,
        serviceId: undefined,
        ...selection,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('hashes different IPs differently', async () => {
    await publicCaller('203.0.113.7').portal.submit(submitInput)
    await publicCaller('203.0.113.8').portal.submit(submitInput)
    expect(state.rpcCalls[0][1].p_ip_hash).not.toBe(
      state.rpcCalls[1][1].p_ip_hash,
    )
  })

  it('refuses submissions when online requests are switched off', async () => {
    state.org = orgRow({ online_requests: { enabled: false } })
    await expect(
      publicCaller().portal.submit(submitInput),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('404s a submission for an unknown slug before writing', async () => {
    state.org = null
    await expect(
      publicCaller().portal.submit(submitInput),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('requires a passing bot check when Turnstile is configured', async () => {
    env.TURNSTILE_SECRET_KEY = 'ts-secret'
    const verify = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(new Response(JSON.stringify({ success: false }))),
    )
    vi.stubGlobal('fetch', verify)
    await expect(
      publicCaller().portal.submit(submitInput),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(verify).not.toHaveBeenCalled()
    await expect(
      publicCaller().portal.submit({ ...submitInput, captchaToken: 'bad' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(state.rpcCalls).toHaveLength(0)

    verify.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ success: true }))),
    )
    await expect(
      publicCaller().portal.submit({ ...submitInput, captchaToken: 'good' }),
    ).resolves.toEqual({ id: REQ })
    const [url, init] = verify.mock.calls.at(-1)!
    expect(url).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    )
    const body = new URLSearchParams(String(init.body))
    expect(body.get('secret')).toBe('ts-secret')
    expect(body.get('response')).toBe('good')
  })

  it('skips the bot check outside production when Turnstile has no key', async () => {
    const verify = vi.fn()
    vi.stubGlobal('fetch', verify)
    await expect(publicCaller().portal.submit(submitInput)).resolves.toEqual({
      id: REQ,
    })
    expect(verify).not.toHaveBeenCalled()
  })

  it('refuses every submission in production when Turnstile has no key', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const verify = vi.fn()
    vi.stubGlobal('fetch', verify)
    await expect(
      publicCaller().portal.submit({
        ...submitInput,
        captchaToken: 'good',
      }),
    ).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Portal is not configured',
    })
    expect(verify).not.toHaveBeenCalled()
    expect(state.rpcCalls).toHaveLength(0)
    expect(state.adminCalls).toHaveLength(0)
  })

  it('rejects a filled honeypot without calling the database', async () => {
    await expect(
      publicCaller().portal.submit({ ...submitInput, website: 'spam.com' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('rejects invalid email and empty address', async () => {
    await expect(
      publicCaller().portal.submit({ ...submitInput, email: 'nope' }),
    ).rejects.toThrow()
    await expect(
      publicCaller().portal.submit({ ...submitInput, address: '  ' }),
    ).rejects.toThrow()
    expect(state.rpcCalls).toHaveLength(0)
  })

  it.each([
    ['portal_rate_limited', 'TOO_MANY_REQUESTS'],
    ['portal_invalid_service', 'BAD_REQUEST'],
    ['portal_not_found', 'NOT_FOUND'],
    ['something else', 'INTERNAL_SERVER_ERROR'],
  ])('maps %s to %s', async (message, code) => {
    state.rpc = { data: null, error: { message } }
    await expect(
      publicCaller().portal.submit(submitInput),
    ).rejects.toMatchObject({ code })
  })
})

describe('requests (staff)', () => {
  it('rejects unauthenticated callers and workers', async () => {
    state.user = null
    await expect(
      staffCaller().requests.list({ organizationId: ORG }),
    ).rejects.toThrow('UNAUTHORIZED')
    state.user = { id: 'u1' }
    state.role = 'worker'
    await expect(
      staffCaller().requests.list({ organizationId: ORG }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      staffCaller().requests.setStatus({
        organizationId: ORG,
        id: REQ,
        status: 'rejected',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(state.calls.some(([k]) => k.startsWith('requests.'))).toBe(false)
  })

  it('returns every request past the row cap, newest first', async () => {
    // Ids run against the dates. One time per second has no fraction.
    const submitted = (n: number) =>
      `2026-01-01T00:${String(Math.floor(n / 120)).padStart(2, '0')}:${String(Math.floor(n / 2) % 60).padStart(2, '0')}${n % 2 ? '.5' : ''}+00:00`
    state.result = {
      data: Array.from({ length: 1204 }, (_, n) => ({
        id: `0198f0a0-0000-7000-8000-${String(1203 - n).padStart(12, '0')}`,
        submitted_at: submitted(n),
        service_id: null,
        request_items: [],
        lead_service: null,
      })),
      error: null,
    }
    const requests = await staffCaller().requests.list({ organizationId: ORG })
    expect(requests.map((r) => r.submitted_at)).toEqual(
      Array.from({ length: 1204 }, (_, n) => submitted(1203 - n)),
    )
    const calls = (name: string) => state.calls.filter(([m]) => m === name)
    expect(
      calls('requests.eq').filter(([, column]) => column === 'organization_id'),
    ).toHaveLength(calls('requests.gt').length)
  })

  it('rejects non-members', async () => {
    state.role = null
    await expect(
      staffCaller().requests.list({ organizationId: ORG }),
    ).rejects.toThrow('You do not have access to this organization')
  })

  it.each(['owner', 'admin', 'dispatcher'])(
    'lists requests for %s',
    async (role) => {
      state.role = role
      await expect(
        staffCaller().requests.list({ organizationId: ORG }),
      ).resolves.toMatchObject([
        { id: REQ, services: [{ id: SVC, name: 'Mowing' }] },
      ])
    },
  )

  it('rejects portal roles and organizations outside the caller’s memberships', async () => {
    await expect(
      staffCaller().requests.list({ organizationId: OUTSIDE_ORG }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    state.role = 'portal'
    await expect(
      staffCaller().requests.list({ organizationId: ORG }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(state.calls.some(([key]) => key.startsWith('requests.'))).toBe(false)
  })

  it('reads only the selected organization for a user with two memberships and sorts its cart', async () => {
    const cleanup = { id: OTHER_SERVICE, name: 'Cleanup', color: '#abc' }
    state.result = {
      data: [
        {
          id: REQ,
          service_id: SVC,
          lead_service: PRICED_SERVICE,
          request_items: [
            { service_id: OTHER_SERVICE, service: cleanup, position: 2 },
            { service_id: SVC, service: PRICED_SERVICE, position: 1 },
          ],
        },
      ],
      error: null,
    }
    const staff = staffCaller()
    for (const organizationId of [ORG, OTHER_ORG]) {
      state.calls = []
      await expect(
        staff.requests.list({ organizationId }),
      ).resolves.toMatchObject([
        { id: REQ, services: [{ id: SVC, name: 'Mowing' }, cleanup] },
      ])
      // Once for the page of rows, once for the empty page that ends the read.
      const scoped = ['requests.eq', 'organization_id', organizationId]
      expect(state.calls.filter(([key]) => key === 'requests.eq')).toEqual([
        scoped,
        scoped,
      ])
    }
  })

  it('scopes list and setStatus to the verified org', async () => {
    await staffCaller().requests.list({ organizationId: ORG })
    expect(state.calls).toContainEqual(['requests.eq', 'organization_id', ORG])
    state.calls = []
    await staffCaller().requests.setStatus({
      organizationId: ORG,
      id: REQ,
      status: 'rejected',
    })
    expect(state.calls).toContainEqual(['requests.eq', 'organization_id', ORG])
    expect(state.calls).toContainEqual(['requests.eq', 'id', REQ])
  })

  it.each(['submitted', 'reviewing', 'estimated', 'approved', 'converted'])(
    'refuses to set the quote-driven status %s by hand',
    async (status) => {
      await expect(
        staffCaller().requests.setStatus({
          organizationId: ORG,
          id: REQ,
          status: status as never,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      expect(state.calls.some(([k]) => k.startsWith('requests.'))).toBe(false)
    },
  )

  it.each(['rejected', 'scheduled'] as const)(
    'sets the staff-owned status %s',
    async (status) => {
      await staffCaller().requests.setStatus({
        organizationId: ORG,
        id: REQ,
        status,
      })
      expect(state.calls).toContainEqual(['requests.update', { status }])
    },
  )

  it('404s when setStatus matches no row', async () => {
    state.result = { data: [], error: null }
    await expect(
      staffCaller().requests.setStatus({
        organizationId: ORG,
        id: REQ,
        status: 'rejected',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
