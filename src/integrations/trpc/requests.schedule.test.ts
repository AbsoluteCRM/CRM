import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ORG, fake } from './test/fake-supabase'

vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const OTHER = '0198f0a0-0000-7000-8000-000000000009'
const REQ = '0198f0a0-0000-7000-8000-000000000003'
const QUOTE = '0198f0a0-0000-7000-8000-000000000004'
const PROPERTY = '0198f0a0-0000-7000-8000-000000000005'
const JOB = '0198f0a0-0000-7000-8000-000000000006'
const VISIT = '0198f0a0-0000-7000-8000-000000000007'
const DATE = '2026-11-30'
const caller = () => trpcRouter.createCaller(createTRPCContext())
const input = {
  organizationId: ORG,
  requestId: REQ,
  quoteId: QUOTE,
  date: DATE,
  duration: 45,
  property: { propertyId: PROPERTY },
}

beforeEach(() => {
  fake.reset()
  fake.rpc = {
    data: [{ job_id: JOB, visit_id: VISIT, scheduled_date: DATE }],
    error: null,
  }
})

describe('requests.scheduleVisit', () => {
  it.each(['owner', 'admin', 'dispatcher'])(
    'allows a verified %s',
    async (role) => {
      fake.setRole(role)
      await expect(caller().requests.scheduleVisit(input)).resolves.toEqual({
        jobId: JOB,
        visitId: VISIT,
        date: DATE,
      })
      expect(fake.callsTo('rpc')).toEqual([
        [
          'rpc',
          'schedule_approved_request',
          {
            p_organization_id: ORG,
            p_request_id: REQ,
            p_quote_id: QUOTE,
            p_date: DATE,
            p_duration: 45,
            p_property_id: PROPERTY,
          },
        ],
      ])
    },
  )

  it('rejects an expired session, a worker and a member of another organization', async () => {
    fake.user = null
    await expect(caller().requests.scheduleVisit(input)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    })
    fake.user = { id: 'u1' }
    fake.setRole('worker')
    await expect(caller().requests.scheduleVisit(input)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    fake.setRole('dispatcher', OTHER)
    await expect(caller().requests.scheduleVisit(input)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    expect(fake.callsTo('rpc')).toHaveLength(0)
  })

  it('uses the verified organization and normalizes the address and arrival window', async () => {
    fake.memberships = { [ORG]: 'worker', [OTHER]: 'dispatcher' }
    await caller().requests.scheduleVisit({
      ...input,
      organizationId: OTHER,
      property: {
        address: {
          address_line1: ' 1 Main St ',
          city: 'Calgary',
          country: 'ca',
        },
      },
      window: { start: '09:30', minutes: 120 },
    })
    expect(fake.callsTo('rpc')[0]).toMatchObject([
      'rpc',
      'schedule_approved_request',
      {
        p_organization_id: OTHER,
        p_address: {
          address_line1: '1 Main St',
          city: 'Calgary',
          country: 'CA',
        },
        p_window_start: '09:30',
        p_window_minutes: 120,
      },
    ])
  })

  it.each([
    { date: '2026-02-30' },
    { duration: 0 },
    { property: { propertyId: 'invalid' } },
    {
      property: {
        propertyId: PROPERTY,
        address: { address_line1: '1 Main St', city: 'Calgary', country: 'CA' },
      },
    },
    {
      property: {
        address: {
          address_line1: '1 Main St',
          city: 'Calgary',
          country: 'CA',
          latitude: 10,
        },
      },
    },
    { window: { start: '24:00', minutes: 60 } },
    { window: { start: '09:00', minutes: 0 } },
  ])('rejects invalid input before the RPC (%j)', async (patch) => {
    await expect(
      caller().requests.scheduleVisit({ ...input, ...patch }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(fake.callsTo('rpc')).toHaveLength(0)
  })

  it('returns the persisted date on retry and the job alone when a visit is gone', async () => {
    fake.rpc.data = [
      { job_id: JOB, visit_id: VISIT, scheduled_date: '2026-12-02' },
    ]
    await expect(caller().requests.scheduleVisit(input)).resolves.toMatchObject(
      { date: '2026-12-02' },
    )
    fake.rpc.data = [{ job_id: JOB, visit_id: null, scheduled_date: null }]
    await expect(caller().requests.scheduleVisit(input)).resolves.toEqual({
      jobId: JOB,
      visitId: null,
      date: null,
    })
  })

  it('preserves RPC errors for inaccessible quotes and disallowed recurring work', async () => {
    fake.rpc = {
      data: null,
      error: { code: 'P0002', message: 'Quote not found for this request' },
    }
    await expect(caller().requests.scheduleVisit(input)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    const message =
      'This quote includes recurring work. Only one-time visits can be scheduled here.'
    fake.rpc = { data: null, error: { code: '23514', message } }
    await expect(caller().requests.scheduleVisit(input)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message,
    })
  })
})

describe('requests.linkedJob', () => {
  it('looks up the converted job only in the verified organization', async () => {
    fake.memberships = { [ORG]: 'worker', [OTHER]: 'dispatcher' }
    fake.result = {
      data: { number: 'J-001', visits: [{ id: VISIT, scheduled_date: DATE }] },
      error: null,
    }
    await expect(
      caller().requests.linkedJob({ organizationId: OTHER, quoteId: QUOTE }),
    ).resolves.toEqual({ number: 'J-001', visitId: VISIT, date: DATE })
    expect(fake.callsTo('jobs.eq')).toEqual([
      ['jobs.eq', 'organization_id', OTHER],
      ['jobs.eq', 'quote_id', QUOTE],
    ])
  })
})

it('preserves the converted job number when no visit remains', async () => {
  fake.result = { data: { number: 'J-001', visits: [] }, error: null }
  await expect(
    caller().requests.linkedJob({ organizationId: ORG, quoteId: QUOTE }),
  ).resolves.toEqual({ number: 'J-001', visitId: null, date: null })
})
