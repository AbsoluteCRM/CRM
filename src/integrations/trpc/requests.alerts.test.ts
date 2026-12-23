import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ORG, fake } from './test/fake-supabase'

vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))

const { createTRPCContext } = await import('./init')
const { trpcRouter } = await import('./router')

const OTHER_ORG = '0198f0a0-0000-7000-8000-000000000004'
const caller = () => trpcRouter.createCaller(createTRPCContext())

const settings = (value: unknown = {}) => ({
  data: { settings: value },
  error: null,
})
const row = (data: unknown) => ({ data, error: null })

beforeEach(() => fake.reset())
afterEach(() => vi.unstubAllEnvs())

describe('requests.alertSettings', () => {
  it.each(['owner', 'admin', 'dispatcher'])(
    'reads both switches for a %s, scoped to the company and member',
    async (role) => {
      fake.setRole(role)
      fake.results.organizations = [
        settings({ request_alerts: { enabled: true } }),
      ]
      fake.results.request_alert_opt_ins = [row({ member_id: 'm1' })]
      await expect(
        caller().requests.alertSettings({ organizationId: ORG }),
      ).resolves.toEqual({
        companyEnabled: true,
        enabled: true,
        sending: false,
      })
      expect(fake.calls).toContainEqual(['organizations.eq', 'id', ORG])
      expect(fake.calls).toContainEqual([
        'request_alert_opt_ins.eq',
        'organization_id',
        ORG,
      ])
      expect(fake.calls).toContainEqual([
        'request_alert_opt_ins.eq',
        'member_id',
        'm1',
      ])
    },
  )

  it.each([
    {},
    { request_alerts: { enabled: 'true' } },
    { request_alerts: true },
  ])('reads %j and no opt-in as off', async (value) => {
    fake.results.organizations = [settings(value)]
    fake.results.request_alert_opt_ins = [row(null)]
    await expect(
      caller().requests.alertSettings({ organizationId: ORG }),
    ).resolves.toMatchObject({ companyEnabled: false, enabled: false })
  })

  it('says when this server sends', async () => {
    for (const [name, value] of Object.entries({
      NODE_ENV: 'production',
      REQUEST_ALERTS_SENDER: '1',
      RESEND_API_KEY: 'secret',
      RESEND_FROM_EMAIL: 'requests@example.com',
      SERVER_URL: 'https://crm.example.com',
    }))
      vi.stubEnv(name, value)
    fake.results.organizations = [settings()]
    fake.results.request_alert_opt_ins = [row(null)]
    await expect(
      caller().requests.alertSettings({ organizationId: ORG }),
    ).resolves.toMatchObject({ sending: true })
  })
})

describe('requests.setAlerts', () => {
  it('turns on by adding the caller’s own row, and twice is harmless', async () => {
    for (let i = 0; i < 2; i++)
      await expect(
        caller().requests.setAlerts({ organizationId: ORG, enabled: true }),
      ).resolves.toEqual({ enabled: true })
    expect(fake.callsTo('request_alert_opt_ins.upsert')).toHaveLength(2)
    expect(fake.calls).toContainEqual([
      'request_alert_opt_ins.upsert',
      { organization_id: ORG, member_id: 'm1', user_id: 'u1' },
      {
        onConflict: 'organization_id,member_id,user_id',
        ignoreDuplicates: true,
      },
    ])
  })

  it('turns off by deleting only that row, and twice is harmless', async () => {
    for (let i = 0; i < 2; i++)
      await expect(
        caller().requests.setAlerts({ organizationId: ORG, enabled: false }),
      ).resolves.toEqual({ enabled: false })
    expect(fake.callsTo('request_alert_opt_ins.delete')).toHaveLength(2)
    expect(fake.calls).toContainEqual([
      'request_alert_opt_ins.eq',
      'organization_id',
      ORG,
    ])
    expect(fake.calls).toContainEqual([
      'request_alert_opt_ins.eq',
      'member_id',
      'm1',
    ])
  })
})

describe('request alert access', () => {
  const both = (organizationId: string) => [
    () => caller().requests.alertSettings({ organizationId }),
    () => caller().requests.setAlerts({ organizationId, enabled: true }),
  ]
  const expectRefused = async (organizationId: string, code = 'FORBIDDEN') => {
    for (const call of both(organizationId))
      await expect(call()).rejects.toMatchObject({ code })
    expect(
      fake.calls.filter(([key]) => key.startsWith('request_alert')),
    ).toEqual([])
  }

  it('refuses a worker', async () => {
    fake.setRole('worker')
    await expectRefused(ORG)
  })

  it('refuses a portal user or non-member', async () => {
    fake.setRole(null)
    await expectRefused(ORG)
  })

  it('refuses another company (cross-tenant)', async () => {
    await expectRefused(OTHER_ORG)
  })

  it('refuses a signed-out caller', async () => {
    fake.user = null
    await expectRefused(ORG, 'UNAUTHORIZED')
  })

  it('uses only the company asked for when the caller has two', async () => {
    fake.memberships = { [ORG]: 'owner', [OTHER_ORG]: 'dispatcher' }
    await caller().requests.setAlerts({
      organizationId: OTHER_ORG,
      enabled: false,
    })
    const filters = fake.callsTo('request_alert_opt_ins.eq')
    expect(filters).toContainEqual([
      'request_alert_opt_ins.eq',
      'organization_id',
      OTHER_ORG,
    ])
    expect(filters.flat()).not.toContain(ORG)
  })
})
