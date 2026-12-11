import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_BUSINESS_HOURS } from '#/integrations/settings/schema'
import { OnboardingStepError, persistOnboarding } from './onboarding-persist'
import type { OnboardingApi, OnboardingDetails } from './onboarding-persist'

const NEW_ORG = '0198f0a0-0000-7000-8000-0000000000b2'

const service = (name: string): OnboardingDetails['services'][number] => ({
  name,
  description: null,
  unit: 'visit',
  default_price_cents: 5000,
  default_duration_minutes: 60,
  color: '#7fb547',
  equipment: [],
  frequency: 'weekly',
  season_start_month: null,
  season_end_month: null,
})

const details: OnboardingDetails = {
  address: { street: ' 1 Yard Rd ', city: 'Calgary', region: 'AB', postal: '' },
  hours: DEFAULT_BUSINESS_HOURS,
  areas: ['Calgary', 'Airdrie'],
  services: [service('Lawn Mowing'), service('Fertilization')],
}

function makeApi(over: Partial<OnboardingApi> = {}) {
  const inputs: Array<{ organizationId: string }> = []
  const record =
    <TInput extends { organizationId: string }, TResult>(
      fn: (input: TInput) => Promise<TResult>,
    ) =>
    (input: TInput) => {
      inputs.push(input)
      return fn(input)
    }
  const api = {
    updateProfile: vi.fn(record(() => Promise.resolve())),
    updateSettings: vi.fn(record(() => Promise.resolve())),
    listServices: vi.fn(
      record(() => Promise.resolve([] as Array<{ name: string }>)),
    ),
    createService: vi.fn(record(() => Promise.resolve())),
    ...over,
  } satisfies OnboardingApi
  return Object.assign(api, { inputs })
}

describe('persistOnboarding', () => {
  it('writes address, hours, areas and services to the new organization only', async () => {
    const api = makeApi()
    await persistOnboarding(api, NEW_ORG, details)

    expect(api.updateProfile).toHaveBeenCalledWith({
      organizationId: NEW_ORG,
      address_line1: '1 Yard Rd',
      city: 'Calgary',
      region: 'AB',
      postal_code: '',
    })
    expect(api.updateSettings).toHaveBeenCalledWith({
      organizationId: NEW_ORG,
      business_hours: DEFAULT_BUSINESS_HOURS,
      service_areas: ['Calgary', 'Airdrie'],
    })
    expect(api.listServices).toHaveBeenCalledWith({ organizationId: NEW_ORG })
    expect(api.createService).toHaveBeenCalledTimes(2)
    // Every call carries the new organization's id explicitly.
    expect(api.inputs).toHaveLength(5)
    expect(api.inputs.every((i) => i.organizationId === NEW_ORG)).toBe(true)
  })

  it('retries after one service fails and creates only the missing ones', async () => {
    const created: Array<string> = []
    let fail = true
    const api = makeApi({
      listServices: vi.fn(() =>
        Promise.resolve(created.map((name) => ({ name }))),
      ),
      createService: vi.fn((input: { name: string }) => {
        if (input.name === 'Fertilization' && fail) {
          return Promise.reject(new Error('Network down'))
        }
        created.push(input.name)
        return Promise.resolve()
      }),
    })

    const first = persistOnboarding(api, NEW_ORG, details)
    await expect(first).rejects.toBeInstanceOf(OnboardingStepError)
    await expect(first).rejects.toThrow(/services: Network down/)
    expect(created).toEqual(['Lawn Mowing'])

    fail = false
    await persistOnboarding(api, NEW_ORG, details)
    // No duplicate "Lawn Mowing" (it would hit the unique name index).
    expect(created).toEqual(['Lawn Mowing', 'Fertilization'])
  })

  it('names the step when the server rejects a value', async () => {
    const api = makeApi({
      updateSettings: vi.fn(() => Promise.reject(new Error('Bad hours'))),
    })
    await expect(persistOnboarding(api, NEW_ORG, details)).rejects.toThrow(
      'Couldn’t save your hours and service areas: Bad hours',
    )
    expect(api.createService).not.toHaveBeenCalled()
  })
})
