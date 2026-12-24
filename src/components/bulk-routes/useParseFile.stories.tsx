import { expect, screen, userEvent, waitFor } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { harness, signIn, upload } from '#/test/bulk-routes-harness'
import type { HarnessArgs } from '#/test/bulk-routes-harness'
import type { ParseReply, ParseRequest } from '#/lib/bulk-routes/parse.worker'

/** Which Worker reply counts, and when the page gives up on one. */
type Fake = Worker & { request: ParseRequest; terminated: boolean }
let workers: Array<Fake> = []

function fakeWorker() {
  const worker = {
    terminated: false,
    postMessage(request: ParseRequest) {
      worker.request = request
    },
    terminate() {
      worker.terminated = true
    },
  } as unknown as Fake
  workers.push(worker)
  return worker
}

/** Sends a reply as if from `worker`, even one already stopped. */
function reply(worker: Fake, header: string, separator = ',') {
  const answer: ParseReply = {
    id: worker.request.id,
    ok: true,
    file: {
      separator,
      sheets: [
        {
          name: '',
          rows: [
            { sourceRow: 1, cells: [header] },
            { sourceRow: 2, cells: ['1 Elm St'] },
          ],
          rowCount: 2,
          width: 1,
        },
      ],
    },
  }
  worker.onmessage!(new MessageEvent('message', { data: answer }))
}

const meta = {
  title: 'BulkRoutes/useParseFile',
  ...harness,
  args: {
    ...harness.args,
    urls: ['/bulk-routes/new'],
    createWorker: fakeWorker,
  },
  beforeEach: async (context) => {
    workers = []
    return harness.beforeEach(context)
  },
  tags: ['!dev', '!autodocs'],
} satisfies Meta<HarnessArgs>
export default meta
type Story = StoryObj<HarnessArgs>

const started = (n: number) =>
  waitFor(() => expect(workers[n - 1]?.request).toBeDefined())

export const LateReplies: Story = {
  play: async () => {
    await signIn()
    await upload('old', 'old.csv')
    await started(1)
    await screen.findByText('Reading old.csv…')
    await userEvent.click(screen.getByRole('button', { name: 'Change file' }))
    await upload('new', 'new.csv')
    await started(2)
    await expect(workers[0].terminated).toBe(true)

    reply(workers[0], 'Old address')
    await expect(screen.getByRole('status')).toHaveTextContent('new.csv')
    reply(workers[1], 'Address')
    await screen.findByLabelText('Use for Address')

    // An older separator reply is ignored too.
    const separator = screen.getByLabelText<HTMLSelectElement>('Separator')
    await userEvent.selectOptions(separator, ';')
    await userEvent.click(screen.getByRole('button', { name: 'Change file' }))
    await upload('third', 'third.csv')
    await started(4)
    reply(workers[2], 'Old separator', ';')
    await expect(screen.getByRole('status')).toHaveTextContent('third.csv')
    reply(workers[3], 'Street')
    await screen.findByLabelText('Use for Street')
    await expect(screen.queryByLabelText('Use for Old separator')).toBeNull()
  },
}

export const GivesUpAfter30Seconds: Story = {
  play: async () => {
    await signIn()
    let expire: (() => void) | undefined
    const real = window.setTimeout
    window.setTimeout = ((run: () => void, ms?: number) => {
      if (ms !== 30_000) return real(run, ms)
      expire = run
      return 0
    }) as typeof window.setTimeout
    try {
      await upload('slow')
      await started(1)
    } finally {
      window.setTimeout = real
    }
    expire!()
    await expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t read this file',
    )
    await expect(workers[0].terminated).toBe(true)
  },
}

export const WorkerCrashes: Story = {
  play: async () => {
    await signIn()
    await upload('bad')
    await started(1)
    workers[0].onerror!(new ErrorEvent('error'))
    await expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t read this file',
    )
  },
}
