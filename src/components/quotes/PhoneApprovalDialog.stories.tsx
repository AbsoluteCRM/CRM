import { expect, fn, userEvent, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'
import PhoneApprovalDialog from './PhoneApprovalDialog'

const meta = {
  title: 'Quotes/PhoneApprovalDialog',
  component: PhoneApprovalDialog,
  args: {
    open: true,
    onOpenChange: fn(),
    number: 'Q-0012',
    total: '$262.50',
    onConfirm: fn(async () => true),
  },
} satisfies Meta<typeof PhoneApprovalDialog>
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)

export const NoteRequired: Story = {
  play: async ({ args }) => {
    const canvas = body()
    await expect(
      canvas.getByText(/approved quote Q-0012 \(\$262\.50\) by phone/),
    ).toBeVisible()
    const record = canvas.getByRole('button', { name: 'Record approval' })
    await expect(record).toBeDisabled()
    await userEvent.type(canvas.getByLabelText('Who approved, and when'), '   ')
    await expect(record).toBeDisabled()
    await expect(args.onConfirm).not.toHaveBeenCalled()
  },
}

export const RecordsTrimmedNote: Story = {
  play: async ({ args }) => {
    const canvas = body()
    await userEvent.type(
      canvas.getByLabelText('Who approved, and when'),
      '  Jane Doe, call on Dec 11 at 2 pm  ',
    )
    await userEvent.click(
      canvas.getByRole('button', { name: 'Record approval' }),
    )
    await expect(args.onConfirm).toHaveBeenCalledWith(
      'Jane Doe, call on Dec 11 at 2 pm',
    )
    await expect(args.onOpenChange).toHaveBeenCalledWith(false)
  },
}

export const Pending: Story = {
  args: { pending: true },
  play: async () => {
    const canvas = body()
    await expect(
      canvas.getByRole('button', { name: 'Recording…' }),
    ).toBeDisabled()
    await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  },
}

export const ErrorKeepsNote: Story = {
  args: {
    onConfirm: fn(async () => false),
    error: 'this quote is no longer waiting for approval',
  },
  play: async ({ args }) => {
    const canvas = body()
    const note = canvas.getByLabelText('Who approved, and when')
    await userEvent.type(note, 'Jane Doe by phone')
    await userEvent.click(
      canvas.getByRole('button', { name: 'Record approval' }),
    )
    await expect(args.onConfirm).toHaveBeenCalled()
    await expect(canvas.getByRole('alert')).toHaveTextContent(
      'this quote is no longer waiting for approval',
    )
    await expect(note).toHaveValue('Jane Doe by phone')
    await expect(args.onOpenChange).not.toHaveBeenCalled()
  },
}

export const Cancel: Story = {
  play: async ({ args }) => {
    await userEvent.click(body().getByRole('button', { name: 'Cancel' }))
    await expect(args.onOpenChange).toHaveBeenCalledWith(false)
    await expect(args.onConfirm).not.toHaveBeenCalled()
  },
}
