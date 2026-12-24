import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import {
  PLAN_ID,
  app,
  csv,
  deferred,
  failure,
  fake,
  PARSED,
  harness,
  sent,
  server,
  signIn,
  upload,
} from '#/test/bulk-routes-harness'
import { membership } from '#/test/fake-browser-supabase'
import type { HarnessArgs } from '#/test/bulk-routes-harness'

/** Saving rows, and every way of leaving while they save. */
const meta = {
  title: 'BulkRoutes/Saving',
  ...harness,
  args: { ...harness.args, urls: ['/bulk-routes', '/bulk-routes/new'] },
  tags: ['!dev', '!autodocs'],
} satisfies Meta<HarnessArgs>
export default meta
type Story = StoryObj<HarnessArgs>

const path = () => app.router.state.location.pathname
const PLAN = `/bulk-routes/${PLAN_ID}`
const company = () => screen.getByTestId('company').textContent
const dialog = () => screen.queryByRole('dialog', { name: 'Leave now?' })
const click = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }))
/** Lets every queued reply and navigation happen. */
const settle = () => new Promise((r) => setTimeout(r, 100))

/** 300 rows: the first 200 are saved and the last reply is outstanding. */
async function saving() {
  const last = deferred()
  server.handlers['bulkRoutes.appendRows'] = (input) =>
    input.firstRow === 1 ? { throughRow: 200 } : last.promise
  await signIn()
  await upload(csv(300))
  await userEvent.click(
    await screen.findByRole('button', { name: 'Import 300 rows' }, PARSED),
  )
  await screen.findByText('Saved 200 of 300')
  return {
    finish: () => last.resolve({ throughRow: 300 }),
    fail: () => last.reject(failure()),
    lose: () => last.reject(failure('NOT_FOUND', 'List not found')),
  }
}

async function asked() {
  const found = await screen.findByRole('dialog', { name: 'Leave now?' })
  await expect(found).toHaveTextContent('200 of 300 rows are saved.')
  return within(found)
}

const leaveBy = {
  link: () => click('Home'),
  switch: () => click('Company b'),
}

export const LinkStay: Story = {
  play: async () => {
    const reply = await saving()
    await leaveBy.link()
    await userEvent.click((await asked()).getByRole('button', { name: 'Stay' }))
    await expect(dialog()).toBeNull()
    await expect(path()).toBe('/bulk-routes/new')
    // Escape and the backdrop mean Stay.
    await leaveBy.link()
    await asked()
    await userEvent.keyboard('{Escape}')
    await expect(dialog()).toBeNull()
    reply.finish()
    await waitFor(() => expect(path()).toBe(PLAN))
  },
}

export const SwitchStay: Story = {
  play: async () => {
    const reply = await saving()
    await leaveBy.switch()
    await userEvent.click((await asked()).getByRole('button', { name: 'Stay' }))
    await expect(company()).toBe('a')
    reply.finish()
    await waitFor(() => expect(path()).toBe(PLAN))
    await expect(company()).toBe('a')
  },
}

export const LinkLeave: Story = {
  play: async () => {
    const reply = await saving()
    await leaveBy.link()
    await userEvent.click(
      (await asked()).getByRole('button', { name: 'Leave' }),
    )
    await screen.findByRole('heading', { name: 'Home page' })
    // The last reply arrives after Leave.
    reply.finish()
    await settle()
    await expect(path()).toBe('/')
  },
}

export const SwitchLeave: Story = {
  play: async () => {
    const reply = await saving()
    await leaveBy.switch()
    await userEvent.click(
      (await asked()).getByRole('button', { name: 'Leave' }),
    )
    await waitFor(() => expect(company()).toBe('b'))
    // The other company starts with no file.
    await screen.findByRole('button', { name: 'Choose file' })
    reply.finish()
    await settle()
    await expect(path()).toBe('/bulk-routes/new')
  },
}

export const LeaveSendsNoMore: Story = {
  play: async () => {
    const first = deferred()
    server.handlers['bulkRoutes.appendRows'] = () => first.promise
    await signIn()
    await upload(csv(300))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Import 300 rows' }, PARSED),
    )
    await screen.findByText('Saved 0 of 300')
    await leaveBy.link()
    await click('Leave')
    await screen.findByRole('heading', { name: 'Home page' })
    first.resolve({ throughRow: 200 })
    await settle()
    await expect(sent('bulkRoutes.appendRows')).toHaveLength(1)
    await expect(path()).toBe('/')
  },
}

export const ReplyAfterUnmount: Story = {
  play: async () => {
    const reply = await saving()
    // A navigation that asks nothing, as after a removed membership.
    void app.router.navigate({ to: '/', ignoreBlocker: true })
    await screen.findByRole('heading', { name: 'Home page' })
    reply.finish()
    await settle()
    await expect(path()).toBe('/')
  },
}

async function finishBehindTheDialog(way: keyof typeof leaveBy) {
  const reply = await saving()
  await leaveBy[way]()
  await asked()
  reply.finish()
  await waitFor(() => expect(path()).toBe(PLAN))
  await expect(dialog()).toBeNull()
  await expect(company()).toBe('a')
}

export const LinkFinish: Story = {
  play: () => finishBehindTheDialog('link'),
}
export const SwitchFinish: Story = {
  play: () => finishBehindTheDialog('switch'),
}

async function failBehindTheDialog(way: keyof typeof leaveBy) {
  const reply = await saving()
  await leaveBy[way]()
  await asked()
  reply.fail()
  await screen.findByText('Saving stopped at 200 of 300')
  await expect(dialog()).toBeNull()
  await expect(path()).toBe('/bulk-routes/new')
  await expect(company()).toBe('a')
  // Nothing is saving now, so nothing asks.
  await leaveBy[way]()
  await expect(dialog()).toBeNull()
}

export const LinkFailure: Story = {
  play: async () => {
    await failBehindTheDialog('link')
    await screen.findByRole('heading', { name: 'Home page' })
  },
}
export const SwitchFailure: Story = {
  play: async () => {
    await failBehindTheDialog('switch')
    await waitFor(() => expect(company()).toBe('b'))
  },
}

async function finishWithoutAsking(way: keyof typeof leaveBy) {
  const reply = await saving()
  reply.finish()
  await waitFor(() => expect(path()).toBe(PLAN))
  await leaveBy[way]()
  await expect(dialog()).toBeNull()
}

export const LinkAfterFinish: Story = {
  play: async () => {
    await finishWithoutAsking('link')
    await screen.findByRole('heading', { name: 'Home page' })
  },
}
export const SwitchAfterFinish: Story = {
  play: async () => {
    await finishWithoutAsking('switch')
    await waitFor(() => expect(company()).toBe('b'))
  },
}

export const BackFinishBack: Story = {
  args: { browser: true },
  play: async () => {
    const reply = await saving()
    app.router.history.back()
    await asked()
    reply.finish()
    await waitFor(() => expect(path()).toBe(PLAN))
    await expect(dialog()).toBeNull()
    // The page before the import shows, not only its address.
    app.router.history.back()
    await waitFor(() => expect(path()).toBe('/bulk-routes'))
    await screen.findByRole('heading', { name: 'Bulk routes' })
    await expect(dialog()).toBeNull()
  },
}

export const BackLeave: Story = {
  args: { browser: true },
  play: async () => {
    await saving()
    app.router.history.back()
    await userEvent.click(
      (await asked()).getByRole('button', { name: 'Leave' }),
    )
    await waitFor(() => expect(path()).toBe('/bulk-routes'))
  },
}

/** Whether closing or reloading the tab would ask first. */
function beforeUnloadAsks() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

export const ClosingTheTab: Story = {
  args: { browser: true },
  play: async () => {
    const reply = await saving()
    await expect(beforeUnloadAsks()).toBe(true)
    reply.finish()
    await waitFor(() => expect(path()).toBe(PLAN))
    await expect(beforeUnloadAsks()).toBe(false)
  },
}

export const CompanyGoneFromTheList: Story = {
  play: async () => {
    const reply = await saving()
    await leaveBy.switch()
    await asked()
    // Any refusal reloads the memberships; company b is no longer there.
    void app.queryClient
      .fetchQuery({
        queryKey: ['refused'],
        queryFn: () => Promise.reject(failure('FORBIDDEN', 'No')),
      })
      .catch(() => {})
    await waitFor(() => expect(fake.loads).toHaveLength(2))
    fake.loads[1].resolve({
      data: [membership('a', 'dispatcher')],
      error: null,
    })
    await settle()
    await click('Leave')
    await screen.findByText('Saving stopped at 200 of 300')
    await expect(company()).toBe('a')
    reply.finish()
    await settle()
    await expect(path()).toBe('/bulk-routes/new')
    await expect(
      screen.getByRole('button', { name: 'Retry' }),
    ).toBeInTheDocument()
  },
}

export const Stopped: Story = {
  play: async () => {
    const reply = await saving()
    reply.fail()
    await screen.findByText('Saving stopped at 200 of 300')
    await expect(
      screen.getByRole('link', { name: 'Open list' }),
    ).toHaveAttribute('href', PLAN)
    server.handlers['bulkRoutes.appendRows'] = () => ({ throughRow: 300 })
    await click('Retry')
    await waitFor(() => expect(path()).toBe(PLAN))
    // Only the rows not yet saved are sent again.
    await expect(sent('bulkRoutes.appendRows').at(-1)).toMatchObject({
      firstRow: 201,
    })
    await expect(sent('bulkRoutes.create')).toHaveLength(1)
  },
}

export const Deleted: Story = {
  play: async () => {
    const reply = await saving()
    reply.lose()
    await screen.findByText('This list was deleted')
    await expect(
      screen.getByRole('link', { name: 'Go to bulk routes' }),
    ).toHaveAttribute('href', '/bulk-routes')
  },
}

export const LeftWhileStarting: Story = {
  play: async () => {
    const created = deferred()
    server.handlers['bulkRoutes.create'] = () => created.promise
    await signIn()
    await upload(csv(3))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Import 3 rows' }, PARSED),
    )
    await screen.findByRole('button', { name: 'Starting…' })
    await leaveBy.link()
    await screen.findByRole('heading', { name: 'Home page' })
    created.resolve({ id: PLAN_ID })
    await settle()
    await expect(sent('bulkRoutes.appendRows')).toEqual([])
    await expect(path()).toBe('/')
  },
}
