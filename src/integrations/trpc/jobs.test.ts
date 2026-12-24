import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ORG, fake } from './test/fake-supabase'
import {
  detectConflicts,
  pickableCrews,
  localDateTime,
  parsePoint,
  uiStatus,
  zonedInstant,
} from '#/integrations/jobs/model'
import type { JobCrew, JobRow } from '#/integrations/jobs/model'

vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const OTHER = '0198f0a0-0000-7000-8000-0000000000ff'
const VISIT = '0198f0a0-0000-7000-8000-000000000010'
const VISIT_2 = '0198f0a0-0000-7000-8000-000000000011'
const JOB = '0198f0a0-0000-7000-8000-000000000020'
const CREW = '0198f0a0-0000-7000-8000-000000000030'
const ROUTE = '0198f0a0-0000-7000-8000-000000000040'
const caller = () => trpcRouter.createCaller(createTRPCContext())

/** A `visits` row with its embeds, as the board query returns it. */
function visitRecord(over: Record<string, unknown> = {}) {
  return {
    id: VISIT,
    status: 'scheduled',
    scheduled_date: '2026-11-30',
    // 09:00 in Regina (UTC-6 all year).
    window_start: '2026-11-30T15:00:00.000Z',
    window_end: '2026-11-30T17:00:00.000Z',
    duration_minutes: 60,
    completion_notes: null,
    jobs: {
      id: JOB,
      number: 'J-1042',
      title: 'Lawn Mowing',
      kind: 'one_off',
      instructions: 'Text on the way.',
      clients: { id: 'c1', display_name: 'Jane Smith', phone: '555-0100' },
      job_line_items: [
        {
          position: 2,
          description: 'Edging',
          amount_cents: 1500,
          services: null,
        },
        {
          position: 1,
          description: 'Lawn Mowing',
          amount_cents: 5500,
          services: { id: 's1', name: 'Lawn Mowing', color: '#2f7350' },
        },
      ],
    },
    properties: {
      id: 'p1',
      name: null,
      address_line1: '12 Elm St',
      city: 'Edmonton',
      region: 'AB',
      latitude: 53.5,
      longitude: -113.5,
      access_notes: 'Side gate',
      lot_size_sqft: 4000,
    },
    route_stops: {
      route_id: ROUTE,
      sequence: 2,
      planned_arrival: '2026-11-30T15:00:00.000Z',
      routes: { crew_id: CREW },
    },
    invoice_visits: [],
    ...over,
  }
}

beforeEach(() => {
  fake.reset()
  fake.setRole('admin')
  fake.results.organizations = [
    { data: [{ timezone: 'America/Regina' }], error: null },
  ]
})

it.each(['awaiting', 'standalone'] as const)(
  'creates %s recurring jobs in the selected organization',
  async (mode) => {
    fake.memberships = { [ORG]: 'worker', [OTHER]: 'dispatcher' }
    fake.rpc = { data: JOB, error: null }
    await caller().jobs.createServiceJob({
      organizationId: OTHER,
      clientId: VISIT,
      propertyId: CREW,
      serviceId: ROUTE,
      kind: 'recurring',
      mode,
      startDate: mode === 'awaiting' ? null : '2027-02-01',
      priceCents: 500,
      durationMinutes: 30,
    })
    expect(fake.callsTo('rpc')[0]).toEqual([
      'rpc',
      mode === 'awaiting' ? 'create_awaiting_job' : 'create_route_service_job',
      expect.objectContaining({
        p_org: OTHER,
        p_start: mode === 'awaiting' ? null : '2027-02-01',
      }),
    ])
  },
)

describe('time and shape helpers', () => {
  it('converts wall-clock times in the company timezone, across DST', () => {
    expect(zonedInstant('2026-11-30', '09:00', 'America/Toronto')).toBe(
      '2026-11-30T14:00:00.000Z',
    )
    expect(zonedInstant('2026-07-15', '09:00', 'America/Toronto')).toBe(
      '2026-07-15T13:00:00.000Z',
    )
    expect(
      localDateTime('2026-12-01T03:30:00.000Z', 'America/Toronto'),
    ).toEqual({ date: '2026-11-30', time: '22:30' })
  })

  it('keeps Alberta at UTC-6 in winter', () => {
    expect(zonedInstant('2027-01-12', '08:00', 'America/Edmonton')).toBe(
      '2027-01-12T14:00:00.000Z',
    )
  })

  it('reads a PostGIS point from hex EWKB', () => {
    // SRID=4326;POINT(-113.5 53.5)
    expect(
      parsePoint('0101000020E61000000000000000605CC00000000000C04A40'),
    ).toEqual({ lon: -113.5, lat: 53.5 })
    expect(parsePoint(null)).toBeNull()
    expect(parsePoint('not hex')).toBeNull()
  })

  it('maps visit statuses for the screens', () => {
    expect(uiStatus('scheduled', false)).toBe('scheduled')
    expect(uiStatus('scheduled', true)).toBe('assigned')
    expect(uiStatus('no_show', true)).toBe('no_show')
  })

  it('flags overlapping open visits on the same crew and day', () => {
    const base = {
      crewId: CREW,
      date: '2026-11-30',
      status: 'assigned',
      durationMinutes: 60,
      clientName: 'X',
    }
    const rows = [
      { ...base, id: 'a', number: 'J-1', start: '09:00' },
      { ...base, id: 'b', number: 'J-2', start: '09:30' },
      { ...base, id: 'c', number: 'J-3', start: '11:00' },
      { ...base, id: 'd', number: 'J-4', start: '09:15', status: 'completed' },
    ] as Array<JobRow>
    const crews = [{ id: CREW, name: 'Truck 1' }] as Array<JobCrew>
    const conflicts = detectConflicts(rows, crews)
    expect([...conflicts.keys()].sort()).toEqual(['a', 'b'])
    expect(conflicts.get('a')?.[0].message).toContain('J-2')
  })
})

describe('jobs: access', () => {
  it('rejects unauthenticated callers', async () => {
    fake.user = null
    await expect(caller().jobs.board({ organizationId: ORG })).rejects.toThrow(
      'UNAUTHORIZED',
    )
  })

  it('rejects another company (cross-tenant)', async () => {
    await expect(
      caller().jobs.board({ organizationId: OTHER }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      caller().jobs.cancel({ organizationId: OTHER, visitId: VISIT }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(fake.called('visits.update')).toBe(false)
  })

  it('scopes a member of several companies to the one asked for', async () => {
    fake.memberships = { [ORG]: 'dispatcher', [OTHER]: 'worker' }
    await caller().jobs.board({ organizationId: ORG })
    expect(fake.callsTo('visits.eq')).toContainEqual([
      'visits.eq',
      'organization_id',
      ORG,
    ])
    await expect(
      caller().jobs.cancel({ organizationId: OTHER, visitId: VISIT }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it.each([
    ['cancel', { visitId: VISIT }],
    ['reschedule', { visitId: VISIT, start: '10:00' }],
    ['assignCrew', { visitId: VISIT, crewId: null }],
    ['updateNotes', { jobId: JOB, notes: 'x' }],
    [
      'reorderRoute',
      {
        routeId: ROUTE,
        date: '2026-11-30',
        stops: [{ visitId: VISIT, eta: '09:00' }],
      },
    ],
  ] as const)('rejects workers on %s', async (name, input) => {
    fake.setRole('worker')
    const procedure = caller().jobs[name] as (i: unknown) => Promise<unknown>
    await expect(
      procedure({ organizationId: ORG, ...input }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(fake.called('visits.update')).toBe(false)
    expect(fake.called('route_stops.update')).toBe(false)
  })

  it.each(['owner', 'admin', 'dispatcher'])(
    'lets %s cancel a job',
    async (role) => {
      fake.setRole(role)
      fake.results.visits = [
        { data: [{ id: VISIT, job_id: JOB }], error: null },
      ]
      await expect(
        caller().jobs.cancel({ organizationId: ORG, visitId: VISIT }),
      ).resolves.toBeUndefined()
    },
  )
})

describe('jobs.board', () => {
  it('turns visits into rows with crew, services, price and invoice', async () => {
    fake.results.visits = [
      {
        data: [
          visitRecord({
            invoice_visits: [
              {
                is_void: true,
                invoices: {
                  id: 'i0',
                  number: 'INV-1',
                  status: 'void',
                  balance_cents: 0,
                  total_cents: 7000,
                },
              },
              {
                is_void: false,
                invoices: {
                  id: 'i1',
                  number: 'INV-2',
                  status: 'sent',
                  balance_cents: 7350,
                  total_cents: 7350,
                },
              },
            ],
          }),
        ],
        error: null,
      },
    ]
    const board = await caller().jobs.board({
      organizationId: ORG,
      from: '2026-11-30',
      to: '2026-11-30',
    })
    expect(board.rows).toHaveLength(1)
    expect(board.rows[0]).toMatchObject({
      id: VISIT,
      number: 'J-1042',
      clientName: 'Jane Smith',
      start: '09:00',
      eta: '09:00',
      status: 'assigned',
      crewId: CREW,
      routeId: ROUTE,
      location: { lat: 53.5, lon: -113.5 },
      services: [
        { id: 's1', name: 'Lawn Mowing', color: '#2f7350' },
        { id: null, name: 'Edging', color: null },
      ],
      priceCents: 7000,
      notes: 'Text on the way.',
      invoice: {
        id: 'i1',
        number: 'INV-2',
        status: 'sent',
        balanceCents: 7350,
      },
    })
    expect(fake.callsTo('visits.gte')).toContainEqual([
      'visits.gte',
      'scheduled_date',
      '2026-11-30',
    ])
    expect(fake.callsTo('visits.neq')).toContainEqual([
      'visits.neq',
      'status',
      'unscheduled',
    ])
  })

  const id = (n: number) =>
    `0198f0a0-0000-7000-8000-${String(n).padStart(12, '0')}`
  // Ids run against the dates, so id order and date order differ.
  const day = (n: number) => (n < 28 ? '2026-12-21' : '2026-12-01')
  const store = (visits: number, routes: number) => {
    fake.tables.visits = Array.from({ length: visits }, (_, n) =>
      visitRecord({ id: id(n), scheduled_date: day(n) }),
    )
    fake.tables.routes = Array.from({ length: routes }, (_, n) => ({
      id: id(n),
      crew_id: CREW,
      route_date: day(n),
      status: 'published',
      route_members: [],
    }))
  }

  it('returns every visit and route when a range passes the row cap', async () => {
    store(1204, 1100)
    const board = await caller().jobs.board({ organizationId: ORG })
    expect(new Set(board.rows.map((r) => r.id)).size).toBe(1204)
    expect(board.rows).toHaveLength(1204)
    expect(board.rows.filter((r) => r.date === '2026-12-21')).toHaveLength(28)
    expect(board.rows.at(-1)?.date).toBe('2026-12-21')
    expect(new Set(board.routes.map((r) => r.id)).size).toBe(1100)
    for (const table of ['visits', 'routes']) {
      expect(
        fake
          .callsTo(`${table}.eq`)
          .filter(([, column]) => column === 'organization_id'),
      ).toHaveLength(fake.callsTo(`${table}.gt`).length)
    }
  })

  it('returns every row when the row cap is under the page size', async () => {
    fake.maxRows = 7
    store(30, 20)
    const board = await caller().jobs.board({ organizationId: ORG })
    expect(new Set(board.rows.map((r) => r.id)).size).toBe(30)
    expect(new Set(board.routes.map((r) => r.id)).size).toBe(20)
  })

  it('fails the whole read when a later page fails', async () => {
    fake.results.visits = [
      { data: [visitRecord()], error: null },
      { data: null, error: { message: 'boom' } },
    ]
    await expect(caller().jobs.board({ organizationId: ORG })).rejects.toThrow(
      'Database error',
    )
  })

  it('hides prices from dispatchers', async () => {
    fake.setRole('dispatcher')
    fake.results.visits = [{ data: [visitRecord()], error: null }]
    const board = await caller().jobs.board({ organizationId: ORG })
    expect(board.rows[0].priceCents).toBeNull()
  })

  it('shows a visit without a route stop as unassigned', async () => {
    fake.results.visits = [
      { data: [visitRecord({ route_stops: null })], error: null },
    ]
    const board = await caller().jobs.board({ organizationId: ORG })
    expect(board.rows[0]).toMatchObject({
      status: 'scheduled',
      crewId: null,
      eta: null,
    })
  })

  it('returns crews with their default roster, lead and yard', async () => {
    fake.results.crews = [
      {
        data: [
          {
            id: CREW,
            name: 'Truck 1',
            color: '#123456',
            vehicle: 'F-150',
            default_start_location:
              '0101000020E61000000000000000605CC00000000000C04A40',
            disabled_at: '2026-11-01T00:00:00Z',
            crew_members: [
              { member_id: 'm1', is_lead: false },
              { member_id: 'm2', is_lead: true },
            ],
          },
        ],
        error: null,
      },
    ]
    fake.results.routes = [
      {
        data: [
          {
            id: ROUTE,
            crew_id: CREW,
            route_date: '2026-11-30',
            status: 'published',
            route_members: [{ member_id: 'm2' }],
          },
        ],
        error: null,
      },
    ]
    const board = await caller().jobs.board({ organizationId: ORG })
    expect(board.crews[0]).toMatchObject({
      memberIds: ['m1', 'm2'],
      leadId: 'm2',
      yard: { lon: -113.5, lat: 53.5 },
      disabledAt: '2026-11-01T00:00:00Z',
    })
    // The signed-in member (m1 in the fake) is on this crew.
    expect(board.myCrewId).toBe(CREW)
    expect(board.routes[0].memberIds).toEqual(['m2'])
  })

  it('reads workers’ routes through the worker RPCs, for this company only', async () => {
    fake.setRole('worker')
    fake.rpc = {
      data: [
        {
          route_id: ROUTE,
          organization_id: OTHER,
          crew_id: CREW,
          route_date: '2026-11-30',
          status: 'published',
        },
      ],
      error: null,
    }
    const board = await caller().jobs.board({
      organizationId: ORG,
      from: '2026-11-24',
      to: '2026-11-30',
    })
    expect(board.rows).toEqual([])
    const rpcs = fake.callsTo('rpc')
    expect(rpcs.every((c) => c[1] === 'worker_my_routes')).toBe(true)
    expect(rpcs).toHaveLength(7)
    expect(fake.called('visits.select')).toBe(false)
  })

  it('caps a worker’s range at 62 days', async () => {
    fake.setRole('worker')
    fake.rpc = { data: [], error: null }
    await caller().jobs.board({
      organizationId: ORG,
      from: '2026-01-01',
      to: '2026-12-31',
    })
    expect(fake.callsTo('rpc')).toHaveLength(62)
  })
})

describe('jobs.start / complete / cancel', () => {
  it('starts only a scheduled visit', async () => {
    fake.results.visits = [{ data: [], error: null }]
    await expect(
      caller().jobs.start({ organizationId: ORG, visitId: VISIT }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(fake.callsTo('visits.update')).toContainEqual([
      'visits.update',
      { status: 'in_progress' },
    ])
    expect(fake.callsTo('visits.eq')).toContainEqual([
      'visits.eq',
      'status',
      'scheduled',
    ])
  })

  it('sends workers through worker_start_visit and worker_complete_visit', async () => {
    fake.setRole('worker')
    await caller().jobs.start({ organizationId: ORG, visitId: VISIT })
    await caller().jobs.complete({
      organizationId: ORG,
      visitId: VISIT,
      notes: '  Done ',
    })
    expect(fake.callsTo('rpc')).toEqual([
      ['rpc', 'worker_start_visit', { p_visit_id: VISIT }],
      ['rpc', 'worker_complete_visit', { p_visit_id: VISIT, p_notes: 'Done' }],
    ])
    expect(fake.called('visits.update')).toBe(false)
  })

  it('completes with notes and the signed-in member, then closes a one-off job', async () => {
    fake.results.visits = [{ data: [{ id: VISIT, job_id: JOB }], error: null }]
    await caller().jobs.complete({
      organizationId: ORG,
      visitId: VISIT,
      notes: ' Gate latched. ',
    })
    expect(fake.callsTo('visits.update')).toContainEqual([
      'visits.update',
      {
        status: 'completed',
        completion_notes: 'Gate latched.',
        completed_by_member_id: 'm1',
      },
    ])
    expect(fake.callsTo('jobs.update')).toContainEqual([
      'jobs.update',
      { status: 'completed' },
    ])
    expect(fake.callsTo('jobs.eq')).toContainEqual([
      'jobs.eq',
      'kind',
      'one_off',
    ])
    // Nothing is invoiced.
    expect(fake.called('rpc')).toBe(false)
  })

  it('keeps completion notes when none are sent (office and worker)', async () => {
    fake.results.visits = [{ data: [{ id: VISIT, job_id: JOB }], error: null }]
    await caller().jobs.complete({ organizationId: ORG, visitId: VISIT })
    expect(fake.callsTo('visits.update')).toContainEqual([
      'visits.update',
      { status: 'completed', completed_by_member_id: 'm1' },
    ])

    fake.setRole('worker')
    await caller().jobs.complete({ organizationId: ORG, visitId: VISIT })
    expect(fake.callsTo('rpc')).toContainEqual([
      'rpc',
      'worker_complete_visit',
      { p_visit_id: VISIT },
    ])
  })

  it('refuses to complete a closed visit', async () => {
    fake.results.visits = [{ data: [], error: null }]
    await expect(
      caller().jobs.complete({
        organizationId: ORG,
        visitId: VISIT,
        notes: '',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(fake.called('jobs.update')).toBe(false)
  })
})

describe('jobs.reschedule', () => {
  const loaded = (over: Record<string, unknown> = {}) => ({
    data: [
      {
        id: VISIT,
        job_id: JOB,
        status: 'scheduled',
        scheduled_date: '2026-11-30',
        window_start: '2026-11-30T15:00:00.000Z',
        window_end: '2026-11-30T17:00:00.000Z',
        duration_minutes: 60,
        jobs: { kind: 'one_off' },
        route_stops: { id: 'stop1', routes: { crew_id: CREW } },
        ...over,
      },
    ],
    error: null,
  })

  it('moves the window to the new start time, keeping its length', async () => {
    fake.results.visits = [loaded(), { data: null, error: null }]
    await caller().jobs.reschedule({
      organizationId: ORG,
      visitId: VISIT,
      start: '13:30',
    })
    expect(fake.callsTo('visits.update')).toContainEqual([
      'visits.update',
      {
        scheduled_date: '2026-11-30',
        duration_minutes: 60,
        window_start: '2026-11-30T19:30:00.000Z',
        window_end: '2026-11-30T21:30:00.000Z',
      },
    ])
    // Same day: the stop's planned arrival follows.
    expect(fake.callsTo('route_stops.update')).toContainEqual([
      'route_stops.update',
      {
        planned_arrival: '2026-11-30T19:30:00.000Z',
        planned_departure: '2026-11-30T20:30:00.000Z',
      },
    ])
  })

  it('keeps the crew when moving to another day, creating its route', async () => {
    fake.results.visits = [loaded(), { data: null, error: null }]
    fake.results.routes = [
      { data: null, error: null },
      { data: [{ id: ROUTE }], error: null },
      { data: null, error: null },
    ]
    fake.results.route_stops = [
      { data: [{ sequence: 3 }], error: null },
      { data: null, error: null },
    ]
    await caller().jobs.reschedule({
      organizationId: ORG,
      visitId: VISIT,
      date: '2026-12-02',
    })
    expect(fake.callsTo('routes.insert')).toContainEqual([
      'routes.insert',
      { organization_id: ORG, crew_id: CREW, route_date: '2026-12-02' },
    ])
    expect(fake.callsTo('routes.update')).toContainEqual([
      'routes.update',
      { status: 'published' },
    ])
    expect(fake.callsTo('route_stops.insert')).toContainEqual([
      'route_stops.insert',
      {
        organization_id: ORG,
        route_id: ROUTE,
        visit_id: VISIT,
        sequence: 4,
        planned_arrival: '2026-12-02T15:00:00.000Z',
        planned_departure: '2026-12-02T16:00:00.000Z',
      },
    ])
  })

  it('refuses a closed visit', async () => {
    fake.results.visits = [loaded({ status: 'completed' })]
    await expect(
      caller().jobs.reschedule({
        organizationId: ORG,
        visitId: VISIT,
        durationMinutes: 90,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(fake.called('visits.update')).toBe(false)
  })

  it('needs something to change', async () => {
    await expect(
      caller().jobs.reschedule({ organizationId: ORG, visitId: VISIT }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})

describe('jobs.assignCrew', () => {
  const loaded = (crewId: string | null, kind = 'one_off') => ({
    data: [
      {
        id: VISIT,
        job_id: JOB,
        status: 'scheduled',
        scheduled_date: '2026-11-30',
        window_start: null,
        window_end: null,
        duration_minutes: 45,
        jobs: { kind },
        route_stops: crewId
          ? { id: 'stop1', routes: { crew_id: crewId } }
          : null,
      },
    ],
    error: null,
  })

  it('moves the stop to the crew’s existing route and updates the job’s crew', async () => {
    fake.results.visits = [loaded(null)]
    fake.results.routes = [{ data: [{ id: ROUTE }], error: null }]
    fake.results.route_stops = [
      { data: null, error: null },
      { data: [], error: null },
      { data: null, error: null },
    ]
    await caller().jobs.assignCrew({
      organizationId: ORG,
      visitId: VISIT,
      crewId: CREW,
    })
    expect(fake.called('route_stops.delete')).toBe(true)
    expect(fake.called('routes.insert')).toBe(false)
    expect(fake.callsTo('route_stops.insert')).toContainEqual([
      'route_stops.insert',
      {
        organization_id: ORG,
        route_id: ROUTE,
        visit_id: VISIT,
        sequence: 1,
        planned_arrival: null,
        planned_departure: null,
      },
    ])
    expect(fake.callsTo('jobs.update')).toContainEqual([
      'jobs.update',
      { preferred_crew_id: CREW },
    ])
  })

  it('unassigns without touching a recurring job’s crew hint', async () => {
    fake.results.visits = [loaded(CREW, 'recurring')]
    await caller().jobs.assignCrew({
      organizationId: ORG,
      visitId: VISIT,
      crewId: null,
    })
    expect(fake.called('route_stops.delete')).toBe(true)
    expect(fake.called('route_stops.insert')).toBe(false)
    expect(fake.called('jobs.update')).toBe(false)
  })

  it('does nothing when the crew is unchanged', async () => {
    fake.results.visits = [loaded(CREW)]
    await caller().jobs.assignCrew({
      organizationId: ORG,
      visitId: VISIT,
      crewId: CREW,
    })
    expect(fake.called('route_stops.delete')).toBe(false)
  })
})

describe('jobs.updateNotes / reorderRoute', () => {
  it('saves trimmed notes, or clears them', async () => {
    fake.results.jobs = [{ data: [{ id: JOB }], error: null }]
    await caller().jobs.updateNotes({
      organizationId: ORG,
      jobId: JOB,
      notes: '   ',
    })
    expect(fake.callsTo('jobs.update')).toContainEqual([
      'jobs.update',
      { instructions: null },
    ])
  })

  it('reports a missing job', async () => {
    fake.results.jobs = [{ data: [], error: null }]
    await expect(
      caller().jobs.updateNotes({
        organizationId: ORG,
        jobId: JOB,
        notes: 'x',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  const stops = {
    data: [
      {
        id: 'sA',
        visit_id: VISIT,
        sequence: 1,
        visits: { duration_minutes: 60 },
      },
      {
        id: 'sB',
        visit_id: VISIT_2,
        sequence: 2,
        visits: { duration_minutes: 30 },
      },
    ],
    error: null,
  }

  it('rejects an order that doesn’t match the route', async () => {
    fake.results.route_stops = [stops]
    await expect(
      caller().jobs.reorderRoute({
        organizationId: ORG,
        routeId: ROUTE,
        date: '2026-11-30',
        stops: [{ visitId: VISIT, eta: '09:00' }],
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(fake.called('route_stops.update')).toBe(false)
  })

  it('moves stops out of the way, then saves the new order and arrivals', async () => {
    fake.results.route_stops = [stops]
    await caller().jobs.reorderRoute({
      organizationId: ORG,
      routeId: ROUTE,
      date: '2026-11-30',
      stops: [
        { visitId: VISIT_2, eta: '08:00' },
        { visitId: VISIT, eta: '08:50' },
      ],
    })
    const updates = fake.callsTo('route_stops.update').map((c) => c[1])
    expect(updates).toEqual([
      { sequence: 1001 },
      { sequence: 1002 },
      {
        sequence: 1,
        planned_arrival: '2026-11-30T14:00:00.000Z',
        planned_departure: '2026-11-30T14:30:00.000Z',
      },
      {
        sequence: 2,
        planned_arrival: '2026-11-30T14:50:00.000Z',
        planned_departure: '2026-11-30T15:50:00.000Z',
      },
    ])
  })
})

describe('jobs: completion photos', () => {
  const photo = {
    id: '00000000-0000-0000-0000-00000000c610',
    kind: 'after',
    url: 'https://images.example.com/photo.png',
  }

  it.each(['owner', 'admin', 'dispatcher'])(
    'scopes %s gallery and capability to the selected visit and organization',
    async (role) => {
      fake.memberships = { [ORG]: 'worker', [OTHER]: role }
      fake.results.visits = [{ data: [{ id: VISIT }], error: null }]
      fake.results.visit_completion_photos = [
        {
          data: [
            { request_id: photo.id, kind: photo.kind, public_url: photo.url },
          ],
          error: null,
        },
      ]
      fake.rpc = { data: true, error: null }
      await expect(
        caller().jobs.completionPhotos({
          organizationId: OTHER,
          visitId: VISIT,
        }),
      ).resolves.toEqual({ canUpload: true, photos: [photo] })
      expect(fake.callsTo('visits.eq')).toEqual([
        ['visits.eq', 'organization_id', OTHER],
        ['visits.eq', 'id', VISIT],
      ])
      expect(fake.callsTo('visit_completion_photos.eq')).toEqual([
        ['visit_completion_photos.eq', 'organization_id', OTHER],
        ['visit_completion_photos.eq', 'visit_id', VISIT],
      ])
      expect(fake.callsTo('rpc')).toContainEqual([
        'rpc',
        'visit_completion_photo_can_upload',
        { p_organization_id: OTHER, p_visit_id: VISIT },
      ])
    },
  )

  it('loads beyond the Data API cap with a stable cursor for equal timestamps', async () => {
    const created = '2026-12-10T16:00:00+00:00'
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      request_id: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`,
      kind: 'after',
      public_url: `https://images.example.com/${index}.png`,
      created_at: created,
    }))
    fake.results.visits = [{ data: [{ id: VISIT }], error: null }]
    fake.results.visit_completion_photos = [
      { data: rows.slice(0, 1000), error: null },
      { data: rows.slice(1000), error: null },
    ]
    fake.rpc = { data: true, error: null }
    const result = await caller().jobs.completionPhotos({
      organizationId: ORG,
      visitId: VISIT,
    })
    expect(result.photos.map(({ id }) => id)).toEqual(
      rows.map(({ request_id }) => request_id),
    )
    expect(fake.callsTo('visit_completion_photos.limit')).toEqual([
      ['visit_completion_photos.limit', 1000],
      ['visit_completion_photos.limit', 1000],
    ])
    expect(fake.callsTo('visit_completion_photos.or')).toEqual([
      [
        'visit_completion_photos.or',
        `created_at.gt.${created},and(created_at.eq.${created},request_id.gt.${rows[999].request_id})`,
      ],
    ])
    expect(fake.callsTo('visit_completion_photos.eq')).toEqual([
      ['visit_completion_photos.eq', 'organization_id', ORG],
      ['visit_completion_photos.eq', 'visit_id', VISIT],
      ['visit_completion_photos.eq', 'organization_id', ORG],
      ['visit_completion_photos.eq', 'visit_id', VISIT],
    ])
  })

  it('rejects a queued query bound to a previous viewer before reading the visit', async () => {
    fake.user = { id: VISIT }
    await expect(
      caller().jobs.completionPhotos({
        organizationId: ORG,
        visitId: VISIT,
        viewerId: OTHER,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(fake.called('visits.select')).toBe(false)
    expect(fake.called('visit_completion_photos.select')).toBe(false)
    expect(fake.called('rpc')).toBe(false)
  })

  it('does not read photos for an invisible visit or another company', async () => {
    await expect(
      caller().jobs.completionPhotos({ organizationId: ORG, visitId: VISIT }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      caller().jobs.completionPhotos({ organizationId: OTHER, visitId: VISIT }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(fake.called('visit_completion_photos.select')).toBe(false)
  })

  it('uses only the rostered worker RPC and preserves its read-only gallery', async () => {
    fake.setRole('worker')
    fake.rpc = { data: { canUpload: false, photos: [photo] }, error: null }
    await expect(
      caller().jobs.completionPhotos({ organizationId: ORG, visitId: VISIT }),
    ).resolves.toEqual({ canUpload: false, photos: [photo] })
    expect(fake.callsTo('rpc')).toContainEqual([
      'rpc',
      'worker_visit_completion_photos',
      { p_organization_id: ORG, p_visit_id: VISIT },
    ])
    expect(fake.called('visits.select')).toBe(false)
    expect(fake.called('visit_completion_photos.select')).toBe(false)
    fake.rpc = {
      data: null,
      error: { code: 'P0002', message: 'Visit not found' },
    }
    await expect(
      caller().jobs.completionPhotos({ organizationId: ORG, visitId: VISIT_2 }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('rejects unauthenticated callers and portal users', async () => {
    fake.user = null
    await expect(
      caller().jobs.completionPhotos({ organizationId: ORG, visitId: VISIT }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    fake.user = { id: 'portal' }
    fake.setRole(null)
    await expect(
      caller().jobs.completionPhotos({ organizationId: ORG, visitId: VISIT }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('pickableCrews', () => {
  const crew = (id: string, over: Partial<JobCrew> = {}): JobCrew => ({
    id,
    name: id,
    color: null,
    vehicle: null,
    yard: null,
    memberIds: ['m1'],
    leadId: null,
    disabledAt: null,
    ...over,
  })

  it('hides disabled and empty crews but keeps the current one', () => {
    const crews = [
      crew('a'),
      crew('off', { disabledAt: '2026-11-01T00:00:00Z' }),
      crew('empty', { memberIds: [] }),
    ]
    expect(pickableCrews(crews, null).map((c) => c.id)).toEqual(['a'])
    expect(pickableCrews(crews, 'off').map((c) => c.id)).toEqual(['a', 'off'])
  })
})
