import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { ConfirmDiscard, Modal, ShowMore, TextInput } from './ui'

const meta = {
  title: 'CRM/Overlays',
  parameters: { layout: 'fullscreen' },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

const onBlurSave = fn((_value: string) => {})
const onClose = fn(() => {})

export const EscapeBlursFieldBeforeClosing: Story = {
  render: () => (
    <Modal open onClose={() => onClose()} title="Edit">
      <TextInput
        aria-label="Name"
        defaultValue=""
        onBlur={(e) => onBlurSave(e.target.value)}
      />
    </Modal>
  ),
  play: async ({ canvasElement }) => {
    onBlurSave.mockClear()
    onClose.mockClear()
    const canvas = within(canvasElement.ownerDocument.body)
    await userEvent.type(canvas.getByLabelText('Name'), 'Pat')
    await userEvent.keyboard('{Escape}')
    await expect(onBlurSave).toHaveBeenCalledWith('Pat')
    await expect(onClose).toHaveBeenCalled()
    await expect(onBlurSave.mock.invocationCallOrder[0]).toBeLessThan(
      onClose.mock.invocationCallOrder[0],
    )
  },
}

export const ConfirmDiscardKeepsDraftOnCancel: Story = {
  render: () => {
    const [open, setOpen] = useState(true)
    const [discarded, setDiscarded] = useState(false)
    return (
      <div>
        <p>{discarded ? 'Discarded' : 'Editing'}</p>
        <ConfirmDiscard
          open={open}
          onCancel={() => setOpen(false)}
          onDiscard={() => {
            setOpen(false)
            setDiscarded(true)
          }}
        />
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('button', { name: 'Keep editing' }))
    await expect(canvas.getByText('Editing')).toBeVisible()
    await expect(canvas.queryByRole('dialog')).toBeNull()
  },
}

export const ShowMoreShowsCounts: Story = {
  render: () => {
    const [shown, setShown] = useState(40)
    return <ShowMore shown={shown} total={95} onMore={() => setShown(95)} />
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Showing 40 of 95')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Show more' }))
    await expect(canvas.queryByText(/Showing/)).toBeNull()
  },
}
