import { expect, fireEvent, fn, userEvent, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import ScheduleVisitForm from './ScheduleVisitForm'

const property = {
  id: '0198f0a0-0000-7000-8000-000000000005',
  client_id: '0198f0a0-0000-7000-8000-000000000006',
  organization_id: '0198f0a0-0000-7000-8000-000000000001',
  name: 'Home',
  address_line1: '1 Main Street',
  address_line2: null,
  city: 'Calgary',
  region: 'AB',
  postal_code: null,
  country: 'CA',
  latitude: null,
  longitude: null,
  geocode_source: null,
  access_notes: null,
  lot_size_sqft: null,
  created_at: '2026-11-01T12:00:00Z',
  updated_at: '2026-11-01T12:00:00Z',
}

const meta = {
  title: 'Requests/ScheduleVisitForm',
  component: ScheduleVisitForm,
  args: {
    title: 'Spring clean-up',
    requestAddress: '12 Main Street SW, Calgary',
    preferredPropertyId: null,
    properties: [],
    busy: false,
    error: null,
    onCancel: fn(),
    onSchedule: fn(() => Promise.resolve()),
  },
} satisfies Meta<typeof ScheduleVisitForm>

export default meta
type Story = StoryObj<typeof meta>

export const NewProperty: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/12 Main Street SW/)).toBeVisible()
    await userEvent.type(
      canvas.getByLabelText('Street address'),
      '12 Main Street SW',
    )
    await userEvent.type(canvas.getByLabelText('City'), 'Calgary')
    await fireEvent.change(canvas.getByLabelText('Visit date'), {
      target: { value: '2026-12-02' },
    })
    await userEvent.click(
      canvas.getByRole('button', { name: 'Schedule visit' }),
    )
    await expect(args.onSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        property: {
          address: {
            address_line1: '12 Main Street SW',
            address_line2: '',
            city: 'Calgary',
            region: '',
            postal_code: '',
            country: 'CA',
          },
        },
        date: '2026-12-02',
        duration: 60,
      }),
    )
  },
}

export const ExistingPropertyRetry: Story = {
  args: {
    properties: [property],
    preferredPropertyId: property.id,
    error: 'The visit could not be saved. Try again.',
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(args.error!)).toBeVisible()
    await expect(canvas.getByLabelText('Service property')).toHaveValue(
      property.id,
    )
    await fireEvent.change(canvas.getByLabelText('Visit date'), {
      target: { value: '2026-12-03' },
    })
    await fireEvent.change(
      canvas.getByLabelText('Arrival window start (optional)'),
      { target: { value: '09:00' } },
    )
    await userEvent.type(
      canvas.getByLabelText('Arrival window length (minutes)'),
      '90',
    )
    await userEvent.click(
      canvas.getByRole('button', { name: 'Schedule visit' }),
    )
    await expect(args.onSchedule).toHaveBeenCalledWith({
      property: { propertyId: property.id },
      date: '2026-12-03',
      duration: 60,
      window: { start: '09:00', minutes: 90 },
    })
  },
}
