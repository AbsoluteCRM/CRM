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
      sourceDate: DATE,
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

  it.each(['owner', 'admin', 'dispatcher'])(
    'returns scoped coordinates for %s',
    async (role) => {
      fake.setRole(role)
      const job = {
        id: JOB,
        kind: 'as_needed',
        title: 'Snow',
        number: '1',
        status: 'active',
        job_line_items: [],
      }
      fake.results.jobs = [
        {
          data: [
            { ...job, properties: { latitude: 51, longitude: -114 } },
            { ...job, id: SERVICE, properties: null },
          ],
          error: null,
        },
      ]
      expect(
        (await caller().routes.savedJobOptions({ organizationId: ORG })).items,
      ).toMatchObject([
        { latitude: 51, longitude: -114 },
        { latitude: null, longitude: null },
      ])
      expect(fake.callsTo('jobs.eq')).toContainEqual([
        'jobs.eq',
        'organization_id',
        ORG,
      ])
    },
  )
  it('uses direct stop relationships even when valuation tables link the same records', async () => {
    fake.results.saved_routes = [{ data: [], error: null }]
    fake.results.jobs = [{ data: [], error: null }]
    const routes = caller().routes
    await routes.savedList({ organizationId: ORG })
    await expect(
      routes.savedDetail({ organizationId: ORG, savedRouteId: SAVED }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await routes.savedJobOptions({ organizationId: ORG })

    const stops =
      'saved_route_jobs!saved_route_jobs_organization_id_saved_route_id_fkey'
    const jobKey = 'saved_route_jobs_organization_id_job_id_fkey'
    const [list, detail] = fake.callsTo('saved_routes.select')
    expect(list[1]).toContain(`${stops}(count)`)
    expect(detail[1]).toContain(`${stops}(`)
    expect(detail[1]).toContain(`jobs!${jobKey}(`)
    expect(fake.callsTo('jobs.select')[0][1]).toContain(
      `claimed:saved_route_jobs!${jobKey}()`,
    )
  })

  it('excludes active assignments before paging jobs', async () => {
    fake.results.jobs = [{ data: [], error: null }]
    await caller().routes.savedJobOptions({ organizationId: ORG })
    expect(fake.callsTo('jobs.eq')).toContainEqual([
      'jobs.eq',
      'claimed.active',
      true,
    ])
    expect(fake.callsTo('jobs.is')).toContainEqual(['jobs.is', 'claimed', null])
    const methods = fake.calls.map(([key]) => key)
    expect(methods.indexOf('jobs.is')).toBeLessThan(
      methods.indexOf('jobs.limit'),
    )
  })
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
        'create_awaiting_job',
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

describe('automation and dispatch backlog', () => {
  const run = {
    organizationId: OTHER,
    savedRouteId: SAVED,
    occurrenceDate: DATE,
    revision: 4,
  }
  const schedule = {
    organizationId: OTHER,
    jobId: JOB,
    visitId: null,
    occurrenceDate: null,
    date: DATE,
    crewId: CREW,
  }
  const work = {
    job_id: JOB,
    visit_id: null,
    due_date: null,
    occurrence_date: null,
    kind: 'one_off',
    title: 'Cleanup',
    client_name: 'Sam',
  }
  it.each(['owner', 'admin', 'dispatcher'])(
    'scopes all dispatch actions to the selected membership for %s',
    async (role) => {
      fake.memberships = { [ORG]: 'owner', [OTHER]: role }
      fake.rpc = { data: Array(31).fill(work), error: null }
      const api = caller()
      const page = await api.jobs.backlog({ organizationId: OTHER, cursor: 30 })
      expect(page.items).toHaveLength(30)
      expect(page.nextCursor).toBe(60)
      fake.rpc = { data: VISIT, error: null }
      await api.jobs.scheduleBacklog(schedule)
      await api.jobs.createServiceJob({
        ...createJobInput,
        organizationId: OTHER,
        kind: 'one_off',
        startDate: null,
      })
      await api.routes.retryRun(run)
      await api.routes.editPublishedRun({
        ...run,
        action: 'remove',
        remove: [VISIT],
      })
      await api.routes.publishedStops({
        organizationId: OTHER,
        deploymentId: DAILY,
      })
      await api.routes.runOutcomes({ organizationId: OTHER, month: MONTH })
      expect(fake.callsTo('rpc')).toEqual([
        ['rpc', 'job_backlog', { p_org: OTHER, p_offset: 30, p_limit: 31 }],
        [
          'rpc',
          'schedule_backlog_job',
          {
            p_org: OTHER,
            p_job: JOB,
            p_visit: null,
            p_occurrence: null,
            p_date: DATE,
            p_crew: CREW,
          },
        ],
        [
          'rpc',
          'create_awaiting_job',
          expect.objectContaining({
            p_org: OTHER,
            p_start: null,
            p_kind: 'one_off',
          }),
        ],
        [
          'rpc',
          'retry_route_run',
          { p_org: OTHER, p_id: SAVED, p_occurrence: DATE, p_revision: 4 },
        ],
        [
          'rpc',
          'edit_published_run',
          {
            p_org: OTHER,
            p_id: SAVED,
            p_occurrence: DATE,
            p_revision: 4,
            p_action: 'remove',
            p_date: null,
            p_remove: [VISIT],
          },
        ],
      ])
      for (const table of [
        'saved_route_runs',
        'saved_route_deployment_visits',
      ]) {
        expect(fake.callsTo(table + '.eq')).toContainEqual([
          table + '.eq',
          'organization_id',
          OTHER,
        ])
      }
      expect(fake.callsTo('saved_route_runs.lte')).toContainEqual([
        'saved_route_runs.lte',
        'deployment_date',
        '2026-11-30',
      ])
    },
  )
  it.each(['worker', 'portal', null])(
    'blocks dispatch calls in another org with role %s',
    async (role) => {
      fake.memberships = { [ORG]: 'owner', ...(role ? { [OTHER]: role } : {}) }
      const api = caller()
      for (const call of [
        () => api.jobs.backlog({ organizationId: OTHER }),
        () => api.jobs.scheduleBacklog(schedule),
        () =>
          api.jobs.createServiceJob({
            ...createJobInput,
            organizationId: OTHER,
            kind: 'one_off',
            startDate: null,
          }),
        () => api.routes.retryRun(run),
        () => api.routes.editPublishedRun({ ...run, action: 'skip' }),
        () =>
          api.routes.publishedStops({
            organizationId: OTHER,
            deploymentId: DAILY,
          }),
        () => api.routes.runOutcomes({ organizationId: OTHER, month: MONTH }),
      ])
        await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(fake.called('rpc')).toBe(false)
      expect(fake.called('saved_route_runs.select')).toBe(false)
      expect(fake.called('saved_route_deployment_visits.select')).toBe(false)
    },
  )
  const outlookInput = {
    organizationId: ORG,
    month: MONTH,
    jobIds: [JOB],
    schedule: {
      cadence: 'weekly' as const,
      weekdays: [2],
      startDate: DATE,
      endDate: null,
    },
  }

  it.each(['owner', 'admin', 'dispatcher'])(
    'limits %s outlooks to the selected membership',
    async (role) => {
      fake.memberships = { [ORG]: 'worker', [OTHER]: role }
      fake.rpc = { data: { jobs: [], runs: [] }, error: null }
      await caller().routes.deploymentOutlook({
        ...outlookInput,
        organizationId: OTHER,
      })
      expect(fake.callsTo('rpc')).toEqual([
        [
          'rpc',
          'route_deployment_outlook',
          expect.objectContaining({ p_org: OTHER }),
        ],
      ])
    },
  )
  it.each(['worker', 'portal', null])(
    'denies %s outlook access before any RPC',
    async (role) => {
      fake.setRole(role)
      await expect(
        caller().routes.deploymentOutlook(outlookInput),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(fake.called('rpc')).toBe(false)
    },
  )
  it('validates month pages and scopes draft outlooks to the active organization', async () => {
    const input = outlookInput
    fake.rpc = { data: { jobs: [], runs: [] }, error: null }
    await caller().routes.deploymentOutlook(input)
    expect(fake.callsTo('rpc')[0]).toEqual([
      'rpc',
      'route_deployment_outlook',
      expect.objectContaining({
        p_org: ORG,
        p_input: expect.objectContaining({ month: MONTH, jobIds: [JOB] }),
      }),
    ])
    await expect(
      caller().routes.deploymentOutlook({ ...input, month: DATE }),
    ).rejects.toThrow()
    await expect(
      caller().routes.deploymentOutlook({ ...input, jobIds: [JOB, JOB] }),
    ).rejects.toThrow()
    expect(fake.callsTo('rpc')).toHaveLength(1)
  })
  it.each(['worker', 'portal', null])(
    'denies conversion previews to %s',
    async (role) => {
      fake.setRole(role)
      await expect(
        caller().routes.conversionPreview({
          organizationId: ORG,
          jobId: JOB,
          schedule: {
            cadence: 'weekly',
            weekdays: [3],
            startDate: DATE,
            endDate: null,
          },
          alternate: false,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(fake.called('rpc')).toBe(false)
    },
  )
  it.each(['owner', 'admin', 'dispatcher'])(
    'reviews standalone work as %s in the authorized organization',
    async (role) => {
      fake.memberships = { [OTHER]: 'worker', [ORG]: role }
      fake.rpc = { data: [], error: null }
      await caller().routes.conversionPreview({
        organizationId: ORG,
        jobId: JOB,
        schedule: {
          cadence: 'weekly',
          weekdays: [3],
          startDate: DATE,
          endDate: null,
        },
        alternate: false,
      })
      expect(fake.callsTo('rpc')[0]).toEqual([
        'rpc',
        'route_conversion',
        expect.objectContaining({ p_org: ORG, p_job: JOB, p_alternate: false }),
      ])
    },
  )
  it('binds selected service dates to the reviewed deployment', async () => {
    const agreementOverrides = { [JOB]: DATE }
    const sources = { [JOB]: '2026-11-05' }
    const review = {
      ...preview,
      items: [{ ...preview.items[0], sourceDate: sources[JOB] }],
    }
    fake.rpc = { data: review, error: null }
    const result = await caller().routes.previewDeployment({
      ...previewInput,
      agreementOverrides,
      occurrenceDate: DATE,
    })
    expect(result).toEqual(review)
    fake.rpc = {
      data: {
        status: 'deployed',
        routeId: DAILY,
        visitIds: [VISIT],
        items: review.items,
      },
      error: null,
    }
    await caller().routes.deployDefinition({
      ...previewInput,
      agreementOverrides,
      occurrenceDate: DATE,
      review: result,
      requestId: REQUEST,
    })
    expect(fake.callsTo('rpc')[1]).toEqual([
      'rpc',
      'deploy_saved_route',
      expect.objectContaining({
        p_choices: { agreementOverrides },
        p_review: review,
      }),
    ])
  })
  it('rejects incomplete publication settings and invalid backlog edits', async () => {
    const api = caller()
    const base = {
      organizationId: ORG,
      name: 'Test',
      defaultCrewId: CREW,
      jobIds: [JOB],
    }
    const weekly = {
      cadence: 'weekly' as const,
      weekdays: [2],
      startDate: DATE,
      endDate: null,
    }
    for (const invalidSchedule of [
      { ...weekly, publishMode: 'full' as const },
      { ...weekly, publishMode: 'rolling' as const, leadDays: 366 },
      { ...weekly, publishMode: 'rolling' as const },
    ]) {
      await expect(
        api.routes.saveDefinition({ ...base, schedule: invalidSchedule }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }
    await expect(
      api.routes.saveDefinition({
        ...base,
        defaultCrewId: null,
        schedule: { ...weekly, publishMode: 'rolling', leadDays: 0 },
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(
      api.jobs.createServiceJob({
        ...createJobInput,
        mode: 'standalone',
        startDate: null,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(
      api.routes.editPublishedRun({
        ...run,
        organizationId: ORG,
        action: 'remove',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(fake.called('rpc')).toBe(false)
  })
  it('surfaces simultaneous assignment as a conflict', async () => {
    fake.rpc = { data: null, error: { code: '40001', message: 'Changed' } }
    await expect(
      caller().jobs.scheduleBacklog({ ...schedule, organizationId: ORG }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
  })
})

describe('saved route revenue', () => {
  const period = {
    organizationId: ORG,
    savedRouteId: SAVED,
    startMonth: MONTH,
    endMonth: MONTH,
  }
  const patch = { rates: [], counts: [], offer: null }
  const input = { ...period, revision: 4, version: 2, patch }
  it.each(['dispatcher', 'worker', 'portal', null])(
    'blocks %s before reading or saving',
    async (role) => {
      fake.setRole(role)
      await expect(caller().routes.savedValue(period)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(caller().routes.saveValue(input)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect(fake.called('rpc')).toBe(false)
    },
  )
  it('uses the selected company role for both financial operations', async () => {
    const read = { ...period, organizationId: OTHER }
    const write = { ...input, organizationId: OTHER }
    const companies: Array<Record<string, string>> = [
      { [ORG]: 'owner' },
      { [ORG]: 'owner', [OTHER]: 'dispatcher' },
    ]
    for (const memberships of companies) {
      fake.memberships = memberships
      await expect(caller().routes.savedValue(read)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(caller().routes.saveValue(write)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }
    expect(fake.called('rpc')).toBe(false)
    fake.memberships = { [ORG]: 'owner', [OTHER]: 'admin' }
    fake.rpc = {
      data: {
        jobs: [],
        offer: null,
        missing: false,
        revision: 4,
        version: 2,
        fingerprint: 'b',
      },
      error: null,
    }
    await caller().routes.savedValue(read)
    fake.rpc = { data: 3, error: null }
    await caller().routes.saveValue(write)
    expect(fake.callsTo('rpc')).toEqual([
      [
        'rpc',
        'read_saved_route_value',
        expect.objectContaining({ p_org: OTHER }),
      ],
      [
        'rpc',
        'save_saved_route_value',
        expect.objectContaining({ p_org: OTHER }),
      ],
    ])
  })
  it.each(['admin', 'owner'])(
    'scopes %s reads and writes to the authorized tenant',
    async (role) => {
      fake.setRole(role)
      await expect(
        caller().routes.savedValue({ ...period, organizationId: OTHER }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      fake.rpc = {
        data: {
          jobs: [],
          offer: null,
          missing: false,
          revision: 4,
          version: 2,
          fingerprint: 'a',
        },
        error: null,
      }
      await expect(caller().routes.savedValue(period)).resolves.toEqual(
        fake.rpc.data,
      )
      fake.rpc = { data: 3, error: null }
      await expect(caller().routes.saveValue(input)).resolves.toBe(3)
      const scope = { p_org: ORG, p_id: SAVED, p_start: MONTH, p_end: MONTH }
      expect(fake.callsTo('rpc')).toEqual([
        ['rpc', 'read_saved_route_value', { ...scope, p_chunk: MONTH }],
        [
          'rpc',
          'save_saved_route_value',
          { ...scope, p_revision: 4, p_version: 2, p_patch: patch },
        ],
      ])
    },
  )
})
