import { addDays, format, startOfWeek } from 'date-fns'

import { fromMinutes } from '#/components/crm/format'
import { jobRow } from '#/test/job-row'
import type { JobStatus } from '#/integrations/jobs/model'
import type { CalendarDay } from './types'

export const MOCK_CREWS = [{ id: 'crew_1', name: 'Crew 1', color: '#7d5ba6' }]

// Storybook fixtures. Approximate lon/lat for each address.
const CUSTOMERS = [
  ['Maria Alvarez', '800 Macleod Trail SE', -114.0573, 51.0453],
  ['Tom Becker', '125 9 Ave SE', -114.0606, 51.0444],
  ['Dana Whitfield', '601 9 Ave SW', -114.0768, 51.0452],
  ['Hector Ruiz', '200 Barclay Parade SW', -114.0716, 51.0533],
  ['Priya Nair', '1115 4 St SW', -114.0733, 51.0408],
  ['Sam Okafor', '5111 Northland Dr NW', -114.1605, 51.0958],
  ['Lena Fischer', '3625 Shaganappi Trail NW', -114.1557, 51.0853],
  ['Carl Dunn', '1212 37 St SE', -113.9853, 51.0393],
  ['Ruth Kaplan', '100 5 Ave SW', -114.0646, 51.0486],
  ['Ben Ortiz', '2500 University Dr NW', -114.1305, 51.0784],
] as const

const JOB_TYPES = [
  'Lawn mowing',
  'Gutter cleaning',
  'HVAC tune-up',
  'Pressure washing',
  'Irrigation repair',
]
const STATUSES: Array<JobStatus> = ['completed', 'in_progress', 'assigned']
const COUNTS = [8, 10, 6, 9, 7, 4, 0]

export function getMockWeekRoutes(weekAnchor: Date): Array<CalendarDay> {
  const weekStart = startOfWeek(weekAnchor, { weekStartsOn: 1 })
  return COUNTS.map((count, dayIndex) => {
    const date = format(addDays(weekStart, dayIndex), 'yyyy-MM-dd')
    const visits = Array.from({ length: count }, (_, i) => {
      const [clientName, address, lon, lat] =
        CUSTOMERS[(i + dayIndex) % CUSTOMERS.length]
      return jobRow({
        id: `${date}-${i}`,
        date,
        start: fromMinutes(8 * 60 + i * 60),
        clientName,
        address,
        title: JOB_TYPES[(i + dayIndex) % JOB_TYPES.length],
        status: STATUSES[(i + dayIndex) % STATUSES.length],
        durationMinutes: 30 + ((i * 15) % 60),
        notes: i % 3 === 0 ? 'Gate code 4821. Dog in backyard.' : '',
        location: { lon, lat },
      })
    })
    return { date, visits }
  })
}
