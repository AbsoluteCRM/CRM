import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ORG, fake } from './test/fake-supabase'

vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const OTHER = '0198f0a0-0000-7000-8000-0000000000ff'
const CREW = '0198f0a0-0000-7000-8000-000000000002'
const caller = () => trpcRouter.createCaller(createTRPCContext())
const input = { organizationId: ORG, crewId: CREW }

beforeEach(() => {
  fake.reset()
  fake.setRole('admin')
  fake.result = { data: [{ id: CREW }], error: null }
})

describe('crew lifecycle: access', () => {
  it('rejects another company (cross-tenant)', async () => {
    await expect(
      caller().crews.archive({ organizationId: OTHER, crewId: CREW }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(fake.called('crews.update')).toBe(false)
  })

  it('rejects workers', async () => {
    fake.setRole('worker')
    await expect(
      caller().crews.setActive({ ...input, active: false }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      caller().crews.archived({ organizationId: ORG }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('lets dispatchers disable and archive, but not delete', async () => {
    fake.setRole('dispatcher')
    await expect(
      caller().crews.setActive({ ...input, active: false }),
    ).resolves.toEqual({ id: CREW })
    await expect(caller().crews.delete(input)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    expect(fake.called('rpc')).toBe(false)
  })

  it.each(['owner', 'admin'])('lets %s delete', async (role) => {
    fake.setRole(role)
    fake.rpc = { data: 3, error: null }
    await expect(caller().crews.delete(input)).resolves.toEqual({
      routesRemoved: 3,
    })
  })
})

describe('crews.setActive / archive / restore', () => {
  it('disables with a timestamp and re-enables with null', async () => {
    await caller().crews.setActive({ ...input, active: false })
    await caller().crews.setActive({ ...input, active: true })
    const updates = fake.callsTo('crews.update').map((c) => c[1]) as Array<{
      disabled_at: string | null
    }>
    expect(typeof updates[0].disabled_at).toBe('string')
    expect(updates[1]).toEqual({ disabled_at: null })
    expect(fake.callsTo('crews.eq')).toContainEqual([
      'crews.eq',
      'organization_id',
      ORG,
    ])
  })

  it('archives: empties the roster, then stamps archived_at', async () => {
    await caller().crews.archive(input)
    expect(fake.callsTo('crew_members.eq')).toEqual([
      ['crew_members.eq', 'organization_id', ORG],
      ['crew_members.eq', 'crew_id', CREW],
    ])
    expect(fake.callsTo('crews.is')).toContainEqual([
      'crews.is',
      'archived_at',
      null,
    ])
  })

  it('reports a crew that is missing or already archived', async () => {
    fake.results.crews = [{ data: [], error: null }]
    await expect(caller().crews.archive(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })

  it('lists archived crews only', async () => {
    await caller().crews.archived({ organizationId: ORG })
    expect(fake.callsTo('crews.not')).toEqual([
      ['crews.not', 'archived_at', 'is', null],
    ])
  })

  it('explains a name clash on restore', async () => {
    fake.results.crews = [
      { data: null, error: { message: 'duplicate key', code: '23505' } },
    ]
    await expect(caller().crews.restore(input)).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Another crew already has this name. Rename it first.',
    })
  })
})

describe('crews.history / delete', () => {
  it('maps the history row, and defaults when there is none', async () => {
    fake.rpc = {
      data: [
        {
          past_routes: 4,
          upcoming_routes: 1,
          completed_visits: 9,
          last_route_date: '2026-11-28',
        },
      ],
      error: null,
    }
    await expect(caller().crews.history(input)).resolves.toEqual({
      pastRoutes: 4,
      upcomingRoutes: 1,
      completedVisits: 9,
      lastRouteDate: '2026-11-28',
    })
    fake.rpc = { data: [], error: null }
    await expect(caller().crews.history(input)).resolves.toEqual({
      pastRoutes: 0,
      upcomingRoutes: 0,
      completedVisits: 0,
      lastRouteDate: null,
    })
  })

  it('only reads the history of a crew of the verified company', async () => {
    fake.results.crews = [{ data: null, error: null }]
    await expect(caller().crews.history(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    expect(fake.called('rpc')).toBe(false)
  })

  it('only deletes a crew of the verified company', async () => {
    fake.results.crews = [{ data: null, error: null }]
    await expect(caller().crews.delete(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    expect(fake.called('rpc')).toBe(false)
  })

  it('calls delete_crew once the crew is found', async () => {
    fake.rpc = { data: 0, error: null }
    await caller().crews.delete(input)
    expect(fake.callsTo('rpc')).toEqual([
      ['rpc', 'delete_crew', { p_crew_id: CREW }],
    ])
  })
})
