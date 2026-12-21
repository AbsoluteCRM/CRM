import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { useState } from 'react'

import { getMockWeekRoutes } from './mock-routes'
import type { StopUpdate } from './types'
import { WeekCalendar } from './WeekCalendar'

const meta = {
  title: 'Calendar/WeekCalendar',
  component: WeekCalendar,
  args: {
    initialDate: new Date(2026, 9, 7),
    getWeekRoutes: getMockWeekRoutes,
    onUpdateStop: fn(() => Promise.resolve(true)),
  },
} satisfies Meta<typeof WeekCalendar>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const DaySelected: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /8 jobs/ }))
    const stops = within(canvas.getByRole('region', { name: 'Route stops' }))
    await expect(stops.getAllByRole('listitem')).toHaveLength(8)
  },
}

export const RouteMapShown: Story = {
  args: { depot: { lon: -114.0362, lat: 51.0108 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /8 jobs/ }))
    const map = canvas.getByRole('region', { name: 'Route map' })
    await waitFor(
      () => expect(map.querySelector('[data-map-ready]')).not.toBeNull(),
      { timeout: 10_000 },
    )
    await expect(within(map).getByTestId('map-stops').textContent).toMatch(
      /^Stops on the map: 1\. .*; 8\. /,
    )
    await expect(map.querySelector('canvas')).not.toBeNull()
  },
}

export const UpdateStop: Story = {
  // Keeps saved updates in state, as the calendar page does through the server.
  render: function UpdateStopRender(args) {
    const [edits, setEdits] = useState<Record<string, StopUpdate>>({})
    return (
      <WeekCalendar
        {...args}
        getWeekRoutes={(anchor) =>
          getMockWeekRoutes(anchor).map((d) => ({
            ...d,
            stops: d.stops.map((s) => ({ ...s, ...edits[s.id] })),
          }))
        }
        onUpdateStop={(stop, update) => {
          setEdits((e) => ({ ...e, [stop.id]: update }))
          return Promise.resolve(true)
        }}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /8 jobs/ }))
    const stops = within(canvas.getByRole('region', { name: 'Route stops' }))
    const [first] = stops.getAllByRole('listitem')
    await userEvent.click(
      within(first).getByRole('button', { name: /^Update / }),
    )
    const dialog = within(await canvas.findByRole('dialog'))
    await userEvent.click(dialog.getByRole('tab', { name: 'In progress' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    await expect(
      within(stops.getAllByRole('listitem')[0]).getByText('In progress'),
    ).toBeInTheDocument()
  },
}

export const FailedSaveKeepsModalOpen: Story = {
  args: { onUpdateStop: fn(() => Promise.resolve(false)) },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /8 jobs/ }))
    const stops = within(canvas.getByRole('region', { name: 'Route stops' }))
    await userEvent.click(
      within(stops.getAllByRole('listitem')[0]).getByRole('button', {
        name: /^Update /,
      }),
    )
    const dialog = within(await canvas.findByRole('dialog'))
    await userEvent.type(dialog.getByPlaceholderText(/Gate code/), 'Gate')
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(args.onUpdateStop).toHaveBeenCalled())
    await expect(canvas.getByRole('dialog')).toBeInTheDocument()
    await expect(dialog.getByPlaceholderText(/Gate code/)).toHaveValue(
      'Gate code 4821. Dog in backyard.Gate',
    )
  },
}

export const WorkerSeesReadOnlyCrewNotes: Story = {
  args: { canReschedule: false, canEditNotes: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /8 jobs/ }))
    const stops = within(canvas.getByRole('region', { name: 'Route stops' }))
    await userEvent.click(
      within(stops.getAllByRole('listitem')[0]).getByRole('button', {
        name: /^Update /,
      }),
    )
    const dialog = within(await canvas.findByRole('dialog'))
    await expect(dialog.getByPlaceholderText(/Gate code/)).toHaveAttribute(
      'readonly',
    )
    await expect(
      dialog.getByText('Ask the office to change crew notes.'),
    ).toBeVisible()
  },
}
