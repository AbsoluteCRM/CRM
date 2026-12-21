import {
  expect,
  fireEvent,
  fn,
  userEvent,
  waitFor,
  within,
} from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { useState } from 'react'

import { jobRow } from '#/test/job-row'
import { getMockWeekRoutes, MOCK_CREWS } from './mock-routes'
import type { StopUpdate } from './types'
import { WeekCalendar } from './WeekCalendar'

const meta = {
  title: 'Calendar/WeekCalendar',
  component: WeekCalendar,
  args: {
    initialDate: new Date(2026, 9, 7),
    crews: MOCK_CREWS,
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
            visits: d.visits.map((v) => {
              const edit = edits[v.id] as StopUpdate | undefined
              if (!edit) return v
              return {
                ...v,
                date: edit.date,
                start: edit.time,
                durationMinutes: edit.durationMinutes,
                notes: edit.notes,
                status:
                  edit.status === 'in-progress'
                    ? 'in_progress'
                    : edit.status === 'completed'
                      ? 'completed'
                      : 'assigned',
              }
            }),
          }))
        }
        onUpdateStop={(job, update) => {
          setEdits((e) => ({ ...e, [job.id]: update }))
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

const LONE_VISIT = jobRow({
  id: 'lone',
  clientName: 'Maria Alvarez',
  start: '09:00',
  location: { lon: -114.0573, lat: 51.0453 },
})

export const LastStopMovedAway: Story = {
  render: function LastStopMovedRender(args) {
    const [date, setDate] = useState('2026-10-05')
    return (
      <WeekCalendar
        {...args}
        getWeekRoutes={() =>
          ['2026-10-05', '2026-10-06'].map((d) => ({
            date: d,
            visits: d === date ? [LONE_VISIT] : [],
          }))
        }
        onUpdateStop={(_job, update) => {
          setDate(update.date)
          return Promise.resolve(true)
        }}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /1 job/ }))
    const stops = within(canvas.getByRole('region', { name: 'Route stops' }))
    await expect(
      canvas.getByRole('region', { name: 'Route map' }),
    ).toBeInTheDocument()

    await userEvent.click(stops.getByRole('button', { name: /^Update / }))
    const dialog = await canvas.findByRole('dialog')
    fireEvent.change(dialog.querySelector('input[type="date"]')!, {
      target: { value: '2026-10-06' },
    })
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Save changes' }),
    )

    await waitFor(() =>
      expect(canvas.queryByRole('region', { name: 'Route map' })).toBeNull(),
    )
    await expect(stops.getByText(/^0 stops/)).toBeInTheDocument()
    await expect(stops.queryAllByRole('listitem')).toHaveLength(0)
  },
}
