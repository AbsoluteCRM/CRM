import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ORG, fake } from './test/fake-supabase'

vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const OTHER = '0198f0a0-0000-7000-8000-000000000009'
const caller = () => trpcRouter.createCaller(createTRPCContext())

beforeEach(() => {
  fake.reset()
  fake.setRole('dispatcher')
})

describe('clients.list', () => {
  it('rejects unauthenticated callers', async () => {
    fake.user = null
    await expect(
      caller().clients.list({ organizationId: ORG }),
    ).rejects.toThrow('UNAUTHORIZED')
    expect(fake.calls).toEqual([])
  })

  it('rejects non-members before querying clients', async () => {
    fake.setRole(null)
    await expect(
      caller().clients.list({ organizationId: ORG }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(fake.called('clients.select')).toBe(false)
  })

  it('rejects a malformed organization id', async () => {
    await expect(
      caller().clients.list({ organizationId: 'nope' }),
    ).rejects.toThrow()
  })

  it('scopes to the org, excludes archived, and orders by name', async () => {
    fake.tables.clients = [
      { id: 'c1', display_name: 'beta' },
      { id: 'c2', display_name: 'Alpha' },
    ]
    await expect(
      caller().clients.list({ organizationId: ORG }),
    ).resolves.toEqual([
      { id: 'c2', display_name: 'Alpha' },
      { id: 'c1', display_name: 'beta' },
    ])
    expect(fake.calls).toContainEqual(['clients.eq', 'organization_id', ORG])
    expect(fake.calls).toContainEqual(['clients.is', 'archived_at', null])
  })

  it('returns every client past the row cap, ordered by name', async () => {
    // Ids run against the names, so id order and name order differ.
    fake.tables.clients = Array.from({ length: 1204 }, (_, n) => ({
      id: `0198f0a0-0000-7000-8000-${String(n).padStart(12, '0')}`,
      display_name: `Client ${String(1203 - n).padStart(4, '0')}`,
    }))
    const clients = await caller().clients.list({ organizationId: ORG })
    expect(clients.map((c) => c.display_name)).toEqual(
      Array.from(
        { length: 1204 },
        (_, n) => `Client ${String(n).padStart(4, '0')}`,
      ),
    )
    expect(
      fake
        .callsTo('clients.eq')
        .filter(([, column]) => column === 'organization_id'),
    ).toHaveLength(fake.callsTo('clients.gt').length)
  })

  it('uses only the verified org for a multi-org user', async () => {
    fake.memberships = { [ORG]: 'admin', [OTHER]: 'dispatcher' }
    await caller().clients.list({ organizationId: OTHER })
    expect(fake.callsTo('clients.eq')).toEqual([
      ['clients.eq', 'organization_id', OTHER],
    ])
  })

  it('does not select stripe_customer_id', async () => {
    await caller().clients.list({ organizationId: ORG })
    const [select] = fake.callsTo('clients.select')
    expect(String(select[1])).not.toContain('stripe_customer_id')
  })

  it('returns an empty list when RLS hides the rows', async () => {
    await expect(
      caller().clients.list({ organizationId: ORG }),
    ).resolves.toEqual([])
  })

  it('surfaces database errors without the raw message', async () => {
    fake.result = { data: null, error: { message: 'boom' } }
    const error = caller().clients.list({ organizationId: ORG })
    await expect(error).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Database error',
      cause: { message: 'boom' },
    })
  })
})
