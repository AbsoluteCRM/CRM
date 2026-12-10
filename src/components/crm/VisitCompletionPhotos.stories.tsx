import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createTRPCClient, TRPCClientError } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { TRPCProvider } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'
import { VisitCompletionPhotos } from './CompletionPhotos'
import '#/styles.css'

const team = '0198f0a0-0000-7000-8000-000000000001'
const visit = '0198f0a0-0000-7000-8000-000000000002'
const firstViewer = '0198f0a0-0000-7000-8000-000000000003'
const nextViewer = '0198f0a0-0000-7000-8000-000000000004'
const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/n5sAAAAASUVORK5CYII='
const queries = fn()
const pendingChange = fn()

function GalleryFixture() {
  const [queryClient] = useState(() => new QueryClient())
  const [viewer, setViewer] = useState(firstViewer)
  const [server] = useState(() => ({ denied: false }))
  const [client] = useState(() =>
    createTRPCClient<TRPCRouter>({
      links: [
        () =>
          ({ op }) =>
            observable((observer) => {
              queries(op.input)
              if (server.denied) {
                observer.error(
                  new TRPCClientError('Visit not found', {
                    result: {
                      error: {
                        code: -32004,
                        message: 'Visit not found',
                        data: { code: 'NOT_FOUND', httpStatus: 404 },
                      },
                    },
                  }),
                )
                return
              }
              const input = op.input as { viewerId?: string }
              if (input.viewerId === nextViewer) return
              observer.next({
                result: {
                  type: 'data',
                  data: {
                    canUpload: false,
                    photos: [{ id: visit, kind: 'before', url: image }],
                  },
                },
              })
              observer.complete()
            }),
      ],
    }),
  )
  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <div className="crm-app max-w-[720px] space-y-3 p-4">
          <button
            type="button"
            onClick={() => {
              server.denied = true
              void queryClient.invalidateQueries()
            }}
          >
            Remove visit access
          </button>
          <button type="button" onClick={() => setViewer(nextViewer)}>
            Switch user
          </button>
          <VisitCompletionPhotos
            organizationId={team}
            visitId={visit}
            viewerId={viewer}
            disabled={false}
            onPendingChange={pendingChange}
          />
        </div>
      </TRPCProvider>
    </QueryClientProvider>
  )
}

const meta = {
  title: 'Jobs/Completion photo access',
  component: GalleryFixture,
} satisfies Meta<typeof GalleryFixture>

export default meta
type Story = StoryObj<typeof meta>

export const RefetchDenialRemovesCachedPhotos: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole('link', { name: 'Open before photo 1' }),
    ).toBeVisible()
    await userEvent.click(
      canvas.getByRole('button', { name: 'Remove visit access' }),
    )
    await expect(await canvas.findByText('Couldn’t load photos')).toBeVisible()
    await expect(
      canvas.queryByRole('link', { name: 'Open before photo 1' }),
    ).not.toBeInTheDocument()
  },
}

export const SwitchingUserDoesNotRenderThePreviousGallery: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole('link', { name: 'Open before photo 1' }),
    ).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Switch user' }))
    await waitFor(() =>
      expect(queries).toHaveBeenCalledWith({
        organizationId: team,
        visitId: visit,
        viewerId: nextViewer,
      }),
    )
    await expect(await canvas.findByText('Loading photos…')).toBeVisible()
    await expect(
      canvas.queryByRole('link', { name: 'Open before photo 1' }),
    ).not.toBeInTheDocument()
  },
}
