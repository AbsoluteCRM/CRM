import { expect, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { toVisitStops } from '#/components/crm/route'
import { RouteMap } from './RouteMap'
import { getMockWeekRoutes, MOCK_CREWS } from './mock-routes'
import '#/styles.css'

const day = getMockWeekRoutes(new Date(2026, 9, 7))[0]
const depot = { lon: -114.0362, lat: 51.0108 }
const stops = toVisitStops(day.visits.slice(0, 5), depot)

const meta = {
  title: 'Calendar/RouteMap',
  component: RouteMap,
  args: { stops, depot, color: MOCK_CREWS[0].color },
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
} satisfies Meta<typeof RouteMap>

export default meta
type Story = StoryObj<typeof meta>

export const DayRoute: Story = {
  play: async ({ canvasElement }) => {
    const region = within(canvasElement).getByRole('region', {
      name: 'Route map',
    })
    await waitFor(
      () => expect(region.querySelector('[data-map-ready]')).not.toBeNull(),
      { timeout: 10_000 },
    )
    // The map fills the 560 by 480 frame.
    await expect(region.offsetWidth).toBe(560)
    await expect(region.offsetHeight).toBe(480)
    await expect(within(region).getByTestId('map-stops').textContent).toContain(
      `1. ${stops[0].job.clientName}`,
    )
  },
}

export const UnplacedStop: Story = {
  args: {
    stops: stops.map((s, i) =>
      i === 2 ? { ...s, job: { ...s.job, location: null } } : s,
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const unplaced = within(
      await canvas.findByRole('region', { name: 'Stops not on the map' }),
    )
    await expect(
      unplaced.getByText(stops[2].job.clientName),
    ).toBeInTheDocument()
    await expect(unplaced.getByText('3')).toBeInTheDocument()
  },
}

export const NoStops: Story = {
  args: { stops: [] },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole('region', { name: 'Route map' }),
    ).toBeNull()
  },
}
