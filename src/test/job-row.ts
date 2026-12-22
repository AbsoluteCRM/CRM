import type { JobRow } from '#/integrations/jobs/model'

/** A visit for tests and stories; override what matters. */
export function jobRow(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: 'job_1',
    jobId: 'j_1',
    number: 'J-1001',
    title: 'Lawn Mowing',
    kind: 'one_off',
    clientId: 'cli_1',
    clientName: 'Client 1',
    clientPhone: null,
    propertyId: 'prop_1',
    address: '111 Elbow Dr SW',
    city: 'Calgary',
    region: 'AB',
    location: null,
    accessNotes: null,
    lotSizeSqft: null,
    date: '2026-11-02',
    start: '08:00',
    durationMinutes: 45,
    status: 'assigned',
    crewId: 'crew_1',
    routeId: 'route_1',
    sequence: 1,
    eta: null,
    services: [],
    priceCents: 6500,
    notes: '',
    completionNotes: '',
    invoice: null,
    ...overrides,
  }
}
