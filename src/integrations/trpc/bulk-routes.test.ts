import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ORG, fake } from './test/fake-supabase'

vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const OTHER = '0198f0a0-0000-7000-8000-000000000009'
const PLAN = '0198f0a0-0000-7000-8000-0000000000aa'
const api = () => trpcRouter.createCaller(createTRPCContext()).bulkRoutes

const overview = {
  id: PLAN,
  name: 'deliveries',
  plan_date: '2026-12-22',
  country: 'CA',
  row_total: 300,
  stored: 300,
  problems: 4,
  duplicates: 2,
}
const planRecord = {
  source_headers: ['Address', 'City', 'Packages'],
  mapping: {
    roles: ['address', 'city', 'quantity'],
    defaultCity: '',
    defaultRegion: '',
  },
  country: 'CA',
  row_total: 300,
}
const stopRecord = (row_number: number) => ({
  row_number,
  source_row: row_number + 1,
  raw_values: ['1 A St'],
  invalid_reason: null,
  address_line1: '1 A St',
  address_line2: null,
  city: null,
  region: null,
  postal_code: null,
  quantity: 1,
  service_minutes: null,
  notes: null,
  duplicate_of_row: null,
})
const newPlan = {
  name: 'deliveries',
  planDate: '2026-12-22',
  country: 'CA',
  headers: ['Address', 'City', 'Packages'],
  mapping: {
    roles: ['address' as const, 'city' as const, 'quantity' as const],
    defaultCity: '',
    defaultRegion: '',
  },
  rowTotal: 2,
}
const row = (cells: Array<string>, sourceRow = 2) => ({ sourceRow, cells })

type Organization = { organizationId: string }
const PROCEDURES: Array<[string, (org: Organization) => Promise<unknown>]> = [
  ['list', (org) => api().list(org)],
  ['get', (org) => api().get({ ...org, planId: PLAN })],
  ['create', (org) => api().create({ ...org, ...newPlan })],
  [
    'appendRows',
    (org) =>
      api().appendRows({
        ...org,
        planId: PLAN,
        firstRow: 1,
        rows: [row(['1 A St', 'Calgary', '1'])],
      }),
  ],
  ['stops', (org) => api().stops({ ...org, planId: PLAN, filter: 'all' })],
  ['delete', (org) => api().delete({ ...org, planId: PLAN })],
]

/** What the database holds for one successful call of each procedure. */
function answers() {
  fake.results = {
    bulk_route_plan_overview: [{ data: [overview], error: null }],
    bulk_route_plans: [{ data: [planRecord], error: null }],
  }
}
function answersFor(name: string) {
  answers()
  const plans = (data: unknown) => ({ data, error: null })
  if (name === 'create')
    fake.results.bulk_route_plans = [plans([]), plans({ id: PLAN })]
  if (name === 'delete') fake.results.bulk_route_plans = [plans([{ id: PLAN }])]
}
const dataCalls = () =>
  fake.calls.filter(([key]) => key.startsWith('bulk_route'))
const orgFilters = () =>
  dataCalls()
    .filter(
      ([key, column]) => key.endsWith('.eq') && column === 'organization_id',
    )
    .map(([, , value]) => value)

beforeEach(() => {
  fake.reset()
  fake.setRole('dispatcher')
})

describe.each(PROCEDURES)('bulkRoutes.%s', (name, call) => {
  it.each(['owner', 'admin', 'dispatcher'])('allows %s', async (role) => {
    fake.setRole(role)
    answersFor(name)
    await expect(call({ organizationId: ORG })).resolves.toBeDefined()
  })

  it.each([
    ['a worker', 'worker'],
    ['a portal user or non-member', null],
  ])('refuses %s without touching the tables', async (_, role) => {
    fake.setRole(role)
    await expect(call({ organizationId: ORG })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    expect(dataCalls()).toEqual([])
  })

  it('refuses a signed-out caller', async () => {
    fake.user = null
    await expect(call({ organizationId: ORG })).rejects.toThrow('UNAUTHORIZED')
    expect(dataCalls()).toEqual([])
  })

  it("refuses another organization's member", async () => {
    await expect(call({ organizationId: OTHER })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    expect(dataCalls()).toEqual([])
  })

  it('works only in the named organization for a multi-org user', async () => {
    fake.memberships = { [ORG]: 'admin', [OTHER]: 'dispatcher' }
    answersFor(name)
    await call({ organizationId: OTHER })
    expect(orgFilters().every((value) => value === OTHER)).toBe(true)
    const written = [
      ...fake.callsTo('bulk_route_plans.insert'),
      ...fake.callsTo('bulk_route_stops.upsert'),
    ].flatMap(([, payload]) => payload)
    expect(orgFilters().length + written.length).toBeGreaterThan(0)
    for (const value of written)
      expect(value).toMatchObject({ organization_id: OTHER })
  })

  it('surfaces a database error without its message', async () => {
    fake.result = { data: null, error: { message: 'boom' } }
    await expect(call({ organizationId: ORG })).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Database error',
    })
  })
})

describe.each(
  PROCEDURES.filter(([name]) => !['list', 'create'].includes(name)),
)('bulkRoutes.%s on another organization’s list', (_, call) => {
  it('is NOT_FOUND and writes nothing', async () => {
    // RLS and the organization filter both return no row.
    fake.result = { data: [], error: null }
    await expect(call({ organizationId: ORG })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'List not found',
    })
    expect(fake.called('bulk_route_stops.upsert')).toBe(false)
    expect(fake.called('bulk_route_stop_rows.select')).toBe(false)
    expect(orgFilters()).toContain(ORG)
  })
})

describe('bulkRoutes.list', () => {
  it('reads at most 100 lists, newest first', async () => {
    answers()
    await expect(api().list({ organizationId: ORG })).resolves.toEqual([
      overview,
    ])
    expect(fake.calls).toContainEqual([
      'bulk_route_plan_overview.order',
      'created_at',
      { ascending: false },
    ])
    expect(fake.calls).toContainEqual(['bulk_route_plan_overview.limit', 100])
  })
})

describe('bulkRoutes.create', () => {
  const create = (over: Partial<typeof newPlan> = {}) =>
    api().create({ organizationId: ORG, ...newPlan, ...over })
  const inserted = () => fake.callsTo('bulk_route_plans.insert')[0]?.[1]

  it('stores the details and returns the id', async () => {
    answersFor('create')
    await expect(create()).resolves.toEqual({ id: PLAN })
    expect(inserted()).toEqual({
      organization_id: ORG,
      name: 'deliveries',
      plan_date: '2026-12-22',
      country: 'CA',
      source_headers: newPlan.headers,
      mapping: newPlan.mapping,
      row_total: 2,
    })
  })

  it('stops at 100 lists', async () => {
    fake.results.bulk_route_plans = [
      { data: Array.from({ length: 100 }, () => ({ id: PLAN })), error: null },
    ]
    await expect(create()).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'You have 100 lists. Delete an old one first.',
    })
    expect(fake.called('bulk_route_plans.insert')).toBe(false)
  })

  it('cleans every text field', async () => {
    answersFor('create')
    await create({
      name: ' \0list\uD83C ',
      headers: ['Address\uD83C', 'Ci\0ty', 'Packages'],
      mapping: {
        ...newPlan.mapping,
        defaultCity: 'Air\0drie',
        defaultRegion: '\uDC00B',
      },
    })
    expect(inserted()).toMatchObject({
      name: 'list\uFFFD',
      source_headers: ['Address\uFFFD', 'City', 'Packages'],
      mapping: { defaultCity: 'Airdrie', defaultRegion: '\uFFFDB' },
    })
  })

  it('counts lengths in code points', async () => {
    answersFor('create')
    await expect(
      create({
        name: '😀'.repeat(120),
        headers: ['😀'.repeat(200), 'City', 'Packages'],
      }),
    ).resolves.toEqual({ id: PLAN })
  })

  const roles = (...values: typeof newPlan.mapping.roles) => ({
    ...newPlan.mapping,
    roles: values,
  })
  it.each<[string, Partial<typeof newPlan>]>([
    ['a blank name', { name: ' \0 ' }],
    ['a long name', { name: 'x'.repeat(121) }],
    ['a long header', { headers: ['x'.repeat(201), 'City', 'Packages'] }],
    ['a bad date', { planDate: '2026-13-01' }],
    ['a bad country', { country: 'Canada' }],
    ['no rows', { rowTotal: 0 }],
    ['too many rows', { rowTotal: 1001 }],
    ['no address column', { mapping: roles('city', 'city', 'quantity') }],
    ['a role used twice', { mapping: roles('address', 'city', 'city') }],
    ['fewer roles than headers', { mapping: roles('address') }],
  ])('refuses %s', async (_, over) => {
    answersFor('create')
    await expect(create(over)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(fake.called('bulk_route_plans.insert')).toBe(false)
  })
})

describe('bulkRoutes.appendRows', () => {
  const append = (rows: Array<ReturnType<typeof row>>, firstRow = 1) =>
    api().appendRows({ organizationId: ORG, planId: PLAN, firstRow, rows })
  const upserted = () =>
    fake.callsTo('bulk_route_stops.upsert')[0]?.[1] as Array<
      Record<string, unknown>
    >

  beforeEach(answers)

  it('judges each row itself and upserts without overwriting', async () => {
    await expect(
      append([row(['1 A St', 'Calgary', '2'], 3), row(['', 'x', ''], 5)], 7),
    ).resolves.toEqual({ throughRow: 8 })
    const [good, bad] = upserted()
    expect(good).toEqual({
      organization_id: ORG,
      plan_id: PLAN,
      row_number: 7,
      source_row: 3,
      raw_values: ['1 A St', 'Calgary', '2'],
      invalid_reason: null,
      address_line1: '1 A St',
      address_line2: null,
      city: 'Calgary',
      region: null,
      postal_code: null,
      address_key: '1 a st|calgary|||ca|',
      quantity: 2,
      service_minutes: null,
      notes: null,
    })
    expect(Object.keys(bad)).toEqual(Object.keys(good))
    expect(bad).toMatchObject({
      row_number: 8,
      invalid_reason: 'Address is missing',
      address_line1: null,
      address_key: null,
      city: null,
      quantity: 1,
    })
    expect(fake.callsTo('bulk_route_stops.upsert')[0][2]).toEqual({
      onConflict: 'organization_id,plan_id,row_number',
      ignoreDuplicates: true,
    })
  })

  it('cleans cells without trimming them', async () => {
    const long = `${'x'.repeat(1000)} `
    await append([
      row(['1 A St\uD83C\0', 'Calgary', '']),
      row([long, 'Calgary', '']),
    ])
    expect(upserted()[0].raw_values).toEqual(['1 A St\uFFFD', 'Calgary', ''])
    expect(upserted()[1]).toMatchObject({
      raw_values: [long, 'Calgary', ''],
      invalid_reason: 'Street is longer than 200 characters',
    })
  })

  it('refuses rows past the row total', async () => {
    await expect(
      append([row(['1 A St']), row(['2 A St'])], 300),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'More rows than this list holds',
    })
    expect(fake.called('bulk_route_stops.upsert')).toBe(false)
  })

  it.each([
    ['201 rows', Array.from({ length: 201 }, () => row(['1 A St']))],
    ['no rows', []],
    ['a cell over 1,001 characters', [row(['x'.repeat(1002)])]],
    ['a row over 16,000', [row(Array<string>(17).fill('x'.repeat(1000)))]],
    ['101 cells', [row(Array<string>(101).fill(''))]],
    ['a row number of 0', [row(['1 A St'], 0)]],
  ])('refuses %s', async (_, rows) => {
    await expect(append(rows)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(fake.called('bulk_route_stops.upsert')).toBe(false)
  })

  it('is NOT_FOUND when the list goes before the write', async () => {
    fake.results.bulk_route_stops = [
      { data: null, error: { message: 'fk', code: '23503' } },
    ]
    await expect(append([row(['1 A St'])])).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })
})

describe('bulkRoutes.stops', () => {
  const stops = (filter: 'all' | 'problems' | 'duplicates', cursor?: number) =>
    api().stops({ organizationId: ORG, planId: PLAN, filter, cursor })
  const answer = (count: number) => {
    fake.results.bulk_route_plans = [{ data: [{ id: PLAN }], error: null }]
    fake.results.bulk_route_stop_rows = [
      {
        data: Array.from({ length: count }, (_, i) => stopRecord(i + 1)),
        error: null,
      },
    ]
  }

  it('pages 100 rows in row order', async () => {
    answer(101)
    const page = await stops('all')
    expect(page.rows).toHaveLength(100)
    expect(page.nextCursor).toBe(101)
    expect(fake.calls).toContainEqual([
      'bulk_route_stop_rows.gte',
      'row_number',
      1,
    ])
    expect(fake.calls).toContainEqual(['bulk_route_stop_rows.limit', 101])
    expect(fake.called('bulk_route_stop_rows.not')).toBe(false)
  })

  it('starts at the cursor and has no next page at the end', async () => {
    answer(100)
    await expect(stops('all', 101)).resolves.toMatchObject({
      nextCursor: null,
    })
    expect(fake.calls).toContainEqual([
      'bulk_route_stop_rows.gte',
      'row_number',
      101,
    ])
  })

  it.each([
    ['problems', 'invalid_reason'],
    ['duplicates', 'duplicate_of_row'],
  ] as const)('filters %s', async (filter, column) => {
    answer(0)
    await stops(filter)
    expect(fake.calls).toContainEqual([
      'bulk_route_stop_rows.not',
      column,
      'is',
      null,
    ])
  })
})
