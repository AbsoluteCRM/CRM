import { useState } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import type { Meta, StoryObj } from '@storybook/tanstack-react'
import type {
  CompletionPhoto,
  PendingPhoto,
} from '#/integrations/jobs/completion-photos'
import { CompletionPhotos } from './CompletionPhotos'
import '#/styles.css'

const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/n5sAAAAASUVORK5CYII='

function Preview({
  photos,
  upload,
  ...args
}: React.ComponentProps<typeof CompletionPhotos>) {
  const [saved, setSaved] = useState(photos ?? [])
  return (
    <div className="crm-app max-w-[720px] p-4">
      <CompletionPhotos
        {...args}
        photos={saved}
        upload={async (photo) => {
          await upload(photo)
          setSaved((current) => [
            ...current,
            { id: photo.requestId, kind: photo.kind, url: image },
          ])
        }}
      />
    </div>
  )
}

const meta = {
  title: 'Jobs/Completion photos',
  component: CompletionPhotos,
  render: (args) => <Preview {...args} />,
  args: {
    photos: [],
    canUpload: true,
    upload: fn(async () => {}),
    onPendingChange: fn(),
  },
} satisfies Meta<typeof CompletionPhotos>

export default meta
type Story = StoryObj<typeof meta>

async function selectPng(
  canvas: ReturnType<typeof within>,
  kind: 'before' | 'after',
) {
  const blob = await (await fetch(image)).blob()
  await userEvent.upload(
    canvas.getByLabelText(`Choose ${kind} photo`),
    new File([blob], 'appointment.png', { type: 'image/png' }),
  )
}

export const UploadAndSave: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await selectPng(canvas, 'before')
    await expect(canvas.getByAltText('Unsaved before photo')).toBeVisible()
    await expect(args.upload).not.toHaveBeenCalled()
    await userEvent.click(canvas.getByRole('button', { name: 'Add photo' }))
    await expect(
      await canvas.findByRole('link', { name: 'Open before photo 1' }),
    ).toHaveAttribute('target', '_blank')
    await expect(
      canvas.queryByAltText('Unsaved before photo'),
    ).not.toBeInTheDocument()
  },
}

export const RetryKeepsRequest: Story = {
  args: { upload: fn<(photo: PendingPhoto) => Promise<void>>(async () => {}) },
  play: async ({ canvasElement, args }) => {
    const upload = args.upload as ReturnType<
      typeof fn<(photo: PendingPhoto) => Promise<void>>
    >
    upload.mockRejectedValueOnce(new Error('Try again.'))
    const canvas = within(canvasElement)
    await selectPng(canvas, 'after')
    await userEvent.click(canvas.getByRole('button', { name: 'Add photo' }))
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Try again.',
    )
    await userEvent.click(
      canvas.getByRole('button', { name: 'Retry add photo' }),
    )
    await waitFor(() => expect(args.upload).toHaveBeenCalledTimes(2))
    await expect(upload.mock.calls[1][0].kind).toBe('after')
    await expect(upload.mock.calls[1][0].requestId).toMatch(/^[\da-f-]{36}$/)
    await expect(upload.mock.calls[0][0].requestId).toBe(
      upload.mock.calls[1][0].requestId,
    )
    await expect(
      await canvas.findByRole('link', { name: 'Open after photo 1' }),
    ).toBeVisible()
  },
}

export const DiscardPreview: Story = {
  args: { upload: fn(async () => {}) },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await selectPng(canvas, 'before')
    await userEvent.click(canvas.getByRole('button', { name: 'Discard photo' }))
    await expect(args.upload).not.toHaveBeenCalled()
    await expect(
      canvas.queryByAltText('Unsaved before photo'),
    ).not.toBeInTheDocument()
  },
}

const saved: Array<CompletionPhoto> = [
  { id: 'saved-before', kind: 'before', url: image },
]

export const ReadOnly: Story = {
  args: { photos: saved, canUpload: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('link', { name: 'Open before photo 1' }),
    ).toBeVisible()
    await expect(
      canvas.queryByRole('button', { name: 'Upload from device' }),
    ).not.toBeInTheDocument()
  },
}

export const SavedPhotos: Story = { args: { photos: saved } }

async function leaveWhileCameraPermissionPending(
  canvasElement: HTMLElement,
  leave: string,
) {
  const canvas = within(canvasElement)
  const stream = document.createElement('canvas').captureStream()
  const [track] = stream.getVideoTracks()
  const stop = fn(track.stop.bind(track))
  track.stop = stop
  let resolvePermission!: (stream: MediaStream) => void
  const pending = new Promise<MediaStream>((resolve) => {
    resolvePermission = resolve
  })
  const mediaDevices = navigator.mediaDevices
  const original = mediaDevices.getUserMedia
  mediaDevices.getUserMedia = fn(() => pending)
  try {
    const before = within(canvas.getByRole('region', { name: 'Before photos' }))
    await userEvent.click(before.getByRole('button', { name: 'Take photo' }))
    await expect(before.getByRole('status')).toHaveTextContent(
      'Waiting for camera',
    )
    await userEvent.click(canvas.getByRole('button', { name: leave }))
    resolvePermission(stream)
    await waitFor(() => expect(stop).toHaveBeenCalledOnce())
  } finally {
    mediaDevices.getUserMedia = original
    if (track.readyState !== 'ended') track.stop()
  }
}

export const LeaveWhileCameraPermissionPending: Story = {
  render: (args) => <CameraPermissionPreview args={args} />,
  play: ({ canvasElement }) =>
    leaveWhileCameraPermissionPending(canvasElement, 'Close photos'),
}

export const HideWhileCameraPermissionPending: Story = {
  render: (args) => <CameraPermissionPreview args={args} />,
  play: ({ canvasElement }) =>
    leaveWhileCameraPermissionPending(canvasElement, 'Hide photos'),
}

function CameraPermissionPreview({
  args,
}: {
  args: React.ComponentProps<typeof CompletionPhotos>
}) {
  const [open, setOpen] = useState(true)
  const [active, setActive] = useState(true)
  return (
    <div className="crm-app max-w-[720px] p-4">
      <button onClick={() => setOpen(false)}>Close photos</button>
      <button onClick={() => setActive(false)}>Hide photos</button>
      {open && <CompletionPhotos {...args} active={active} />}
    </div>
  )
}
