import { useState } from 'react'
import type { ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/tanstack-react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { ValueEditor } from './RouteValueTab'

type Props = ComponentProps<typeof ValueEditor>
const month = '2026-06-01'
const job = {
  id: '0198f0a0-0000-7000-8000-000000000001',
  title: 'Lawn mowing',
  frequency: 'weekly',
  price: '7500',
  rate: null,
  months: [{ month, active: true, scheduled: 4, override: null }],
}
const sample: Props['data'] = {
  revision: 1,
  version: 0,
  fingerprint: 'sample',
  missing: false,
  offer: { mode: 'percent', value: '70' },
  jobs: [
    job,
    {
      ...job,
      id: '0198f0a0-0000-7000-8000-000000000002',
      title: 'Garden maintenance',
      rate: { basis: 'monthly', cents: '30000' },
      months: [{ ...job.months[0], scheduled: 0 }],
    },
  ],
}
function Example(props: Props) {
  const [fields, setFields] = useState<Props['fields']>({})
  return (
    <ValueEditor
      {...props}
      fields={fields}
      change={(edit) => setFields({ ...fields, ...edit })}
      discard={() => setFields({})}
    />
  )
}
const meta = {
  title: 'Route Builder/Route Value',
  component: ValueEditor,
  args: {
    period: {
      savedRouteId: '0198f0a0-0000-7000-8000-000000000003',
      startMonth: month,
      endMonth: month,
    },
    data: sample,
    fields: {},
    change: fn(),
    discard: fn(),
    reload: fn(),
    save: fn(),
    pending: false,
    stale: false,
  },
  render: (args) => <Example {...args} />,
} satisfies Meta<typeof ValueEditor>
export default meta
type Story = StoryObj<typeof meta>
export const Comparison: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('$420.00')).toBeVisible()
    await expect(canvas.getByText('Retained 30%')).toBeVisible()
    await userEvent.selectOptions(
      canvas.getByLabelText(/Offer for this period/),
      'flat',
    )
    await userEvent.type(canvas.getByLabelText('Amount ($)'), '700')
    await expect(canvas.getByText('Offer exceeds route revenue')).toBeVisible()
    await userEvent.click(canvas.getByText('Save value'))
    await expect(args.save).toHaveBeenCalledWith(
      expect.objectContaining({
        patch: {
          offer: { mode: 'flat', value: '70000' },
          rates: [],
          counts: [],
        },
      }),
    )
  },
}
export const Phone: Story = {
  render: (args) => (
    <div style={{ maxWidth: 340 }}>
      <Example {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const input = canvas.getAllByLabelText('2026-06 visits')[0]
    await userEvent.clear(input)
    await userEvent.type(input, '0')
    await expect(canvas.getByText('$210.00')).toBeVisible()
    await userEvent.click(canvas.getByText('Reset'))
    await expect(input).toHaveValue('4')
    await expect(canvas.getByText('$420.00')).toBeVisible()
  },
}
export const Unpriced: Story = {
  args: {
    data: {
      ...sample,
      missing: true,
      jobs: [{ ...job, price: null, frequency: 'as_needed' }],
    },
  },
}
export const Conflict: Story = { args: { stale: true } }
export const Saving: Story = { args: { pending: true } }
