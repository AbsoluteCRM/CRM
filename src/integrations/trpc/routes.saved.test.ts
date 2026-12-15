import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ORG, fake } from './test/fake-supabase'

vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')
const caller = () => trpcRouter.createCaller(createTRPCContext())

const OTHER = '0198f0a0-0000-7000-8000-000000000009'
const SAVED = '0198f0a0-0000-7000-8000-000000000010'
const JOB = '0198f0a0-0000-7000-8000-000000000020'
const VISIT = '0198f0a0-0000-7000-8000-000000000030'
const CREW = '0198f0a0-0000-7000-8000-000000000040'
const DAILY = '0198f0a0-0000-7000-8000-000000000050'
const REQUEST = '0198f0a0-0000-7000-8000-000000000060'
const PROPERTY = '0198f0a0-0000-7000-8000-000000000070'
const CLIENT = '0198f0a0-0000-7000-8000-000000000080'
const SERVICE = '0198f0a0-0000-7000-8000-000000000090'
const DATE = '2026-11-03'
const MONTH = '2026-11-01'

const recurringRoute = {
  id: SAVED,
  name: 'West Tuesday',
  revision: 4,
  default_crew_id: CREW,
  saved_route_schedules: {
    cadence: 'weekly',
    weekdays: [2],
    month_day: null,
    start_date: DATE,
    end_date: null,
  },
  saved_route_jobs: [{ count: 2 }],
}
const previewInput = {
  organizationId: ORG,
  savedRouteId: SAVED,
  date: DATE,
  occurrenceDate: DATE,
  crewId: CREW,
}
const preview = {
  savedRouteId: SAVED,
  name: 'West Tuesday',
  revision: 4,
  date: DATE,
  occurrenceDate: DATE,
  crewId: CREW,
  defaultCrewId: null,
  suggestedCrewId: CREW,
  suggestions: [{ crewId: CREW, count: 1, areas: ['West'] }],
  areas: ['West'],
  routeId: DAILY,
  routeStatus: 'published' as const,
  items: [
    {
      jobId: JOB,
      title: 'Winter driveway',
      clientName: 'Sam',
      address: '6 Route Way',
      city: 'Edmonton',
      area: 'West',
      areaCrewId: CREW,
      action: 'create' as const,
      reason: null,
      visitId: null,
      existingDate: null,
      assignedRouteId: null,
      jobUpdatedAt: '2026-10-19T12:00:00.000Z',
      visitUpdatedAt: null,
      visitChoices: [],
    },
  ],
}
const createJobInput = {
  organizationId: ORG,
  clientId: CLIENT,
  propertyId: PROPERTY,
  serviceId: SERVICE,
  kind: 'as_needed' as const,
  startDate: DATE,
  priceCents: 7500,
  durationMinutes: 30,
}

beforeEach(() => {
  fake.reset()
  fake.setRole('dispatcher')
})

describe('saved route reads and authorization', () => {
  it.each(['owner', 'admin', 'dispatcher'])(
    'shows projections to %s without writing',
    async (role) => {
      fake.setRole(role)
      fake.rpc = { data: { entries: [], routes: [] }, error: null }
      await expect(
        caller().routes.deploymentMonth({ organizationId: ORG, month: MONTH }),
      ).resolves.toEqual({ entries: [], routes: [] })
      expect(fake.callsTo('rpc')).toEqual([
        ['rpc', 'saved_route_month', { p_org: ORG, p_month: MONTH }],
      ])
    },
  )

  it.each(['worker', 'portal', null])(
    'blocks %s from planning or deploying',
    async (role) => {
      fake.setRole(role)
      await expect(
        caller().routes.savedList({ organizationId: ORG }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(
        caller().routes.deployDefinition({
          ...previewInput,
          review: preview,
          requestId: REQUEST,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        caller().jobs.createServiceJob(createJobInput),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect(fake.called('saved_routes.select')).toBe(false)
      expect(fake.called('rpc')).toBe(false)
    },
  )

  it('rejects an unauthenticated request', async () => {
    fake.user = null
    await expect(
      caller().routes.previewDeployment(previewInput),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    })
    expect(fake.called('rpc')).toBe(false)
  })

  it('scopes table reads and RPCs to the requested active organization', async () => {
    fake.memberships = { [ORG]: 'dispatcher', [OTHER]: 'admin' }
    fake.results.saved_routes = [{ data: [recurringRoute], error: null }]
    const summary = await caller().routes.savedList({
      organizationId: OTHER,
      type: 'recurring',
    })
    expect(summary).toEqual({
      items: [
        {
          id: SAVED,
          name: 'West Tuesday',
          revision: 4,
          defaultCrewId: CREW,
          schedule: {
            cadence: 'weekly',
            weekdays: [2],
            startDate: DATE,
            endDate: null,
          },
          stopCount: 2,
        },
      ],
      nextCursor: null,
    })
    expect(fake.callsTo('saved_routes.eq')).toContainEqual([
      'saved_routes.eq',
      'organization_id',
      OTHER,
    ])
    fake.rpc = { data: preview, error: null }
    await caller().routes.previewDeployment({
      ...previewInput,
      organizationId: OTHER,
    })
    expect(fake.callsTo('rpc')).toEqual([
      [
        'rpc',
        'preview_saved_route',
        {
          p_org: OTHER,
          p_id: SAVED,
          p_date: DATE,
          p_occurrence: DATE,
          p_crew: CREW,
          p_choices: {},
        },
      ],
    ])
  })

  it('rejects a non-member before querying a different organization', async () => {
    await expect(
      caller().routes.savedDetail({
        organizationId: OTHER,
        savedRouteId: SAVED,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(fake.called('saved_routes.select')).toBe(false)
  })

  it('treats a saved ID outside the selected organization as missing', async () => {
    await expect(
      caller().routes.savedDetail({
        organizationId: ORG,
        savedRouteId: SAVED,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(fake.callsTo('saved_routes.eq')).toEqual([
      ['saved_routes.eq', 'organization_id', ORG],
      ['saved_routes.eq', 'id', SAVED],
    ])
  })

  it('validates a projection month before calling the RPC', async () => {
    await expect(
      caller().routes.deploymentMonth({
        organizationId: ORG,
        month: DATE,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(fake.called('rpc')).toBe(false)
  })
})

describe('saved route writes', () => {
  it('saves ordered jobs in one scoped RPC', async () => {
    fake.rpc = { data: SAVED, error: null }
    const schedule = {
      cadence: 'monthly' as const,
      monthDay: 3,
      startDate: DATE,
      endDate: null,
    }
    await expect(
      caller().routes.saveDefinition({
        organizationId: ORG,
        name: '  Monthly lawn  ',
        defaultCrewId: null,
        jobIds: [JOB],
        schedule,
      }),
    ).resolves.toEqual({ id: SAVED, revision: 1 })
    expect(fake.callsTo('rpc')).toEqual([
      [
        'rpc',
        'save_route_definition',
        {
          p_org: ORG,
          p_id: null,
          p_revision: null,
          p_name: 'Monthly lawn',
          p_crew: null,
          p_jobs: [JOB],
          p_schedule: schedule,
        },
      ],
    ])
  })

  it('accepts a validated published confirmation and forwards the exact review and request key', async () => {
    fake.rpc = {
      data: {
        status: 'deployed',
        routeId: DAILY,
        visitIds: [VISIT],
        items: preview.items,
      },
      error: null,
    }
    await expect(
      caller().routes.deployDefinition({
        ...previewInput,
        review: preview,
        requestId: REQUEST,
        allowPublished: true,
      }),
    ).resolves.toMatchObject({
      status: 'deployed',
      routeId: DAILY,
      visitIds: [VISIT],
    })
    expect(fake.callsTo('rpc')).toEqual([
      [
        'rpc',
        'deploy_saved_route',
        {
          p_org: ORG,
          p_id: SAVED,
          p_date: DATE,
          p_occurrence: DATE,
          p_crew: CREW,
          p_choices: {},
          p_review: preview,
          p_request: REQUEST,
          p_allow_published: true,
        },
      ],
    ])
  })

  it.each(['40001', '40P01'])(
    'maps concurrent write code %s to a review conflict',
    async (code) => {
      fake.rpc = { data: null, error: { code, message: 'database details' } }
      await expect(
        caller().routes.deployDefinition({
          ...previewInput,
          review: preview,
          requestId: REQUEST,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'Routing changed. Reload and review the current plan.',
      })
    },
  )

  it('rejects an unexpected database preview instead of reporting a bogus success', async () => {
    fake.rpc = { data: { items: [] }, error: null }
    await expect(
      caller().routes.previewDeployment(previewInput),
    ).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
    })
  })

  it('creates service agreements without sending a visit date or writing multiple tables', async () => {
    fake.rpc = { data: JOB, error: null }
    await expect(
      caller().jobs.createServiceJob(createJobInput),
    ).resolves.toEqual({ id: JOB })
    expect(fake.callsTo('rpc')).toEqual([
      [
        'rpc',
        'create_route_service_job',
        {
          p_org: ORG,
          p_client: CLIENT,
          p_property: PROPERTY,
          p_service: SERVICE,
          p_kind: 'as_needed',
          p_start: DATE,
          p_end: null,
          p_price: 7500,
          p_duration: 30,
          p_instructions: null,
          p_window_start: null,
          p_window_minutes: null,
        },
      ],
    ])
  })

  it('validates window defaults before attempting to create a service job', async () => {
    await expect(
      caller().jobs.createServiceJob({
        ...createJobInput,
        windowStart: '08:00',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(fake.called('rpc')).toBe(false)
  })
})
