import type { Frequency } from '#/integrations/services/types'
import type { BusinessHours } from '#/integrations/settings/schema'

type OnboardingServiceInput = {
  name: string
  description: string | null
  unit: 'monthly' | 'hour' | 'visit' | 'sqft' | 'linear_ft' | 'yard' | 'bag'
  default_price_cents: number
  default_duration_minutes: number | null
  color: string
  equipment: Array<string>
  frequency: Frequency
  season_start_month: number | null
  season_end_month: number | null
  precipitation_type?: 'none' | 'rain' | 'snow' | 'any'
  precipitation_action?: 'none' | 'schedule' | 'reschedule'
}

/**
 * The writes onboarding makes. Every one takes the organization id as an
 * argument: onboarding runs while another organization may be active, so
 * nothing may fall back to the active organization.
 */
export type OnboardingApi = {
  updateProfile: (input: {
    organizationId: string
    address_line1: string
    city: string
    region: string
    postal_code: string
  }) => Promise<unknown>
  updateSettings: (input: {
    organizationId: string
    business_hours: BusinessHours
    service_areas: Array<string>
  }) => Promise<unknown>
  listServices: (input: {
    organizationId: string
  }) => Promise<Array<{ name: string }>>
  createService: (
    input: OnboardingServiceInput & { organizationId: string },
  ) => Promise<unknown>
}

export type OnboardingDetails = {
  address: { street: string; city: string; region: string; postal: string }
  hours: BusinessHours
  areas: Array<string>
  services: Array<OnboardingServiceInput>
}

/** A failure that names the step that failed, so the user can go back and fix it. */
export class OnboardingStepError extends Error {
  step: string
  constructor(step: string, cause: unknown) {
    super(
      `Couldn’t save your ${step}: ${cause instanceof Error ? cause.message : 'Unknown error'}`,
    )
    this.step = step
  }
}

async function runStep<T>(name: string, run: () => Promise<T>) {
  try {
    return await run()
  } catch (error) {
    throw new OnboardingStepError(name, error)
  }
}

/**
 * Saves the onboarding answers to a freshly created organization. Safe to run
 * again after a partial failure: profile and settings writes set the same
 * values, and services are created only if no service of that name exists.
 */
export async function persistOnboarding(
  api: OnboardingApi,
  organizationId: string,
  details: OnboardingDetails,
) {
  await runStep('address', () =>
    api.updateProfile({
      organizationId,
      address_line1: details.address.street.trim(),
      city: details.address.city.trim(),
      region: details.address.region.trim(),
      postal_code: details.address.postal.trim(),
    }),
  )
  await runStep('hours and service areas', () =>
    api.updateSettings({
      organizationId,
      business_hours: details.hours,
      service_areas: details.areas,
    }),
  )
  await runStep('services', async () => {
    const existing = new Set(
      (await api.listServices({ organizationId })).map((s) =>
        s.name.toLowerCase(),
      ),
    )
    for (const service of details.services) {
      if (existing.has(service.name.toLowerCase())) continue
      await api.createService({ ...service, organizationId })
      existing.add(service.name.toLowerCase())
    }
  })
}
