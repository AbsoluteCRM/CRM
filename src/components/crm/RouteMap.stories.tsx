import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { getMockWeekRoutes, MOCK_CREWS } from '../calendar/mock-routes'
import { describeVisit } from '../calendar/visit'
import RouteMap from './RouteMap'
import { demoLonLat, toVisitStops } from './route'
import type { VisitStop } from './route'
import type { JobRow } from '#/integrations/jobs/model'
import { jobRow } from '#/test/job-row'
import '#/styles.css'

function stop(
  n: number,
  grid: { x: number; y: number } | null,
  status: JobRow['status'] = 'assigned',
): VisitStop {
  const job = jobRow({
    id: `job_${n}`,
    jobId: `j_${n}`,
    number: `J-${1000 + n}`,
    clientId: `cli_${n}`,
    clientName: `Client ${n}`,
    propertyId: `prop_${n}`,
    address: `${100 + n * 11} Elbow Dr SW`,
    location: grid ? demoLonLat('Calgary', grid) : null,
    start: `${String(7 + n).padStart(2, '0')}:00`,
    status,
    sequence: n,
  })
  return { job, driveFromPrev: 10, eta: job.start }
}

const STOPS = [
  stop(1, { x: 30, y: 30 }, 'completed'),
  stop(2, { x: 70, y: 25 }),
  stop(3, { x: 75, y: 80 }),
  stop(4, { x: 20, y: 70 }),
]

const meta = {
  title: 'CRM/RouteMap',
  component: RouteMap,
  args: { stops: STOPS, color: '#3f7fa8', onSelect: fn() },
  decorators: [
    (Story) => (
      <div style={{ width: 640 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof RouteMap>

export default meta
type Story = StoryObj<typeof meta>

async function mapReady(canvasElement: HTMLElement) {
  const region = within(canvasElement).getByRole('region', {
    name: 'Route map',
  })
  await waitFor(
    () => expect(region.querySelector('[data-map-ready]')).not.toBeNull(),
    { timeout: 10_000 },
  )
  return region
}

export const CrewRoute: Story = {
  play: async ({ canvasElement }) => {
    const region = await mapReady(canvasElement)
    await expect(within(region).getByTestId('map-stops').textContent).toMatch(
      /4\. 144 Elbow Dr SW, ETA 11/,
    )
    await expect(
      within(canvasElement).queryByRole('region', {
        name: 'Stops not on the map',
      }),
    ).toBeNull()
  },
}

export const ActiveJob: Story = {
  args: { activeJobId: 'job_2', showLegs: false },
  play: async ({ canvasElement }) => {
    await mapReady(canvasElement)
  },
}

export const StopsWithoutLocation: Story = {
  args: { stops: [...STOPS.slice(0, 2), stop(5, null), stop(6, null)] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const region = await mapReady(canvasElement)
    const text = within(region).getByTestId('map-stops').textContent
    await expect(text).toContain('1. ')
    await expect(text).not.toContain('155 Elbow Dr SW')
    const unplaced = within(
      canvas.getByRole('region', { name: 'Stops not on the map' }),
    )
    await expect(unplaced.getAllByRole('listitem')).toHaveLength(2)
    await expect(unplaced.getByText('155 Elbow Dr SW')).toBeInTheDocument()
    await expect(unplaced.getByText('3')).toBeInTheDocument()
  },
}

export const SelectFromMap: Story = {
  args: { stops: [STOPS[1]], depot: null },
  play: async ({ args, canvasElement }) => {
    const region = await mapReady(canvasElement)
    // A single stop is centred, so a click in the middle of the map hits it.
    const viewport = region.querySelector<HTMLElement>('.ol-viewport')!
    const rect = viewport.getBoundingClientRect()
    const coords = {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: viewport, coords },
      { keys: '[/MouseLeft]', target: viewport, coords },
    ])
    await waitFor(() => expect(args.onSelect).toHaveBeenCalledWith('job_2'))
  },
}

const OTHER = demoLonLat('Calgary', { x: 50, y: 50 })!

/** Another crew's day drawn faded; a click on it picks that crew. */
export const OtherCrewsWhenThisOneIsEmpty: Story = {
  args: {
    stops: [],
    notice: 'No stops for Crew 1 on this day',
    otherRoutes: [
      {
        id: 'crew_2',
        name: 'Crew 2',
        color: '#c2410c',
        path: [OTHER],
        points: [OTHER],
      },
    ],
    onSelectRoute: fn(),
    // Centred on the other crew's stop, so a click in the middle hits it.
    frameBounds: [
      OTHER.lon - 0.05,
      OTHER.lat - 0.03,
      OTHER.lon + 0.05,
      OTHER.lat + 0.03,
    ],
  },
  play: async ({ args, canvasElement }) => {
    const region = await mapReady(canvasElement)
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent(
      'No stops for Crew 1 on this day',
    )
    const viewport = region.querySelector<HTMLElement>('.ol-viewport')!
    const rect = viewport.getBoundingClientRect()
    const coords = {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: viewport, coords },
      { keys: '[/MouseLeft]', target: viewport, coords },
    ])
    await waitFor(() =>
      expect(args.onSelectRoute).toHaveBeenCalledWith('crew_2'),
    )
  },
}

const DEPOT = { lon: -114.0362, lat: 51.0108 }
const DAY_STOPS = toVisitStops(
  getMockWeekRoutes(new Date(2026, 9, 7))[0].visits.slice(0, 5),
  DEPOT,
)

/** How the calendar draws a day: filling its column, with no leg minutes. */
export const CalendarDay: Story = {
  args: {
    stops: DAY_STOPS,
    depot: DEPOT,
    color: MOCK_CREWS[0].color,
    describe: describeVisit,
    fill: true,
    showLegs: false,
  },
  decorators: [
    (Story) => (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: 560,
          height: 480,
        }}
      >
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const region = await mapReady(canvasElement)
    // The map fills the 560 by 480 frame.
    await expect(region.offsetWidth).toBe(560)
    await expect(region.offsetHeight).toBe(480)
    await expect(within(region).getByTestId('map-stops').textContent).toContain(
      `1. ${DAY_STOPS[0].job.clientName}`,
    )
  },
}

export const CalendarUnplacedStop: Story = {
  ...CalendarDay,
  args: {
    ...CalendarDay.args,
    stops: DAY_STOPS.map((s, i) =>
      i === 2 ? { ...s, job: { ...s.job, location: null } } : s,
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const unplaced = within(
      await canvas.findByRole('region', { name: 'Stops not on the map' }),
    )
    await expect(
      unplaced.getByText(DAY_STOPS[2].job.clientName),
    ).toBeInTheDocument()
    await expect(unplaced.getByText('3')).toBeInTheDocument()
  },
}
