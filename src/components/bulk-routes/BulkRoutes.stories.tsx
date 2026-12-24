import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import '#/styles.css'
import {
  PHONE,
  PLAN_ID,
  expectNoSidewaysScroll,
  app,
  deferred,
  failure,
  harness,
  overview,
  sent,
  server,
  signIn,
} from '#/test/bulk-routes-harness'
import type { HarnessArgs } from '#/test/bulk-routes-harness'

/** The list of bulk routes and one list's page. */
const meta = {
  title: 'BulkRoutes/Pages',
  ...harness,
  tags: ['!dev', '!autodocs'],
} satisfies Meta<HarnessArgs>
export default meta
type Story = StoryObj<HarnessArgs>

const path = () => app.router.state.location.pathname
const OTHER_ID = '0198f0a0-0000-7000-8000-0000000000bb'

const LISTS = [
  overview({ problems: 4, duplicates: 2 }),
  overview({ id: OTHER_ID, name: 'flyers', stored: 200 }),
]

export const List: Story = {
  args: { handlers: { 'bulkRoutes.list': () => LISTS } },
  play: async () => {
    await signIn()
    const table = await screen.findByRole('table')
    const [, full, partial] = within(table).getAllByRole('row')
    await expect(full).toHaveTextContent('deliveries')
    await expect(full).toHaveTextContent('Dec 22, 2026')
    await expect(full).not.toHaveTextContent('Incomplete')
    await expect(partial).toHaveTextContent('Incomplete')
    await expect(partial).toHaveTextContent('200 of 300')
    await expect(
      screen.getByRole('link', { name: 'New from a file' }),
    ).toBeVisible()
    await expect(sent('bulkRoutes.list')[0]).toEqual({ organizationId: 'a' })
  },
}

export const ListOnPhone: Story = {
  ...PHONE,
  args: { handlers: { 'bulkRoutes.list': () => LISTS } },
  play: async () => {
    await signIn()
    await screen.findByRole('table')
    await expectNoSidewaysScroll()
  },
}

export const DeleteFromList: Story = {
  args: { handlers: { 'bulkRoutes.list': () => LISTS } },
  play: async () => {
    await signIn()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete flyers' }),
    )
    const dialog = screen.getByRole('dialog', { name: 'Delete flyers?' })
    await expect(dialog).toHaveTextContent('Its 200 stops are deleted too.')
    const reply = deferred()
    server.handlers['bulkRoutes.delete'] = () => reply.promise
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete' }),
    )
    await expect(
      within(dialog).getByRole('button', { name: 'Deleting…' }),
    ).toBeDisabled()
    server.handlers['bulkRoutes.list'] = () => [LISTS[0]]
    reply.resolve({ id: OTHER_ID })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.queryByText('flyers')).toBeNull())
    await expect(sent('bulkRoutes.delete')).toEqual([
      { organizationId: 'a', planId: OTHER_ID },
    ])
  },
}

export const DeleteFailed: Story = {
  args: {
    handlers: {
      'bulkRoutes.delete': () => {
        throw failure()
      },
    },
  },
  play: async () => {
    await signIn()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete deliveries' }),
    )
    const dialog = screen.getByRole('dialog')
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete' }),
    )
    await expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Couldn’t delete the list',
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    )
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

export const Empty: Story = {
  args: { handlers: { 'bulkRoutes.list': () => [] } },
  play: async () => {
    await signIn()
    await screen.findByText('No bulk routes yet')
    // Only the empty card's button, not one in the header too.
    await expect(
      screen.getAllByRole('link', { name: 'New from a file' }),
    ).toHaveLength(1)
  },
}

export const Loading: Story = {
  args: { handlers: { 'bulkRoutes.list': () => new Promise(() => {}) } },
  play: async () => {
    await signIn()
    await waitFor(() => expect(sent('bulkRoutes.list')).toHaveLength(1))
    await expect(screen.getByRole('status')).toHaveTextContent('Loading…')
  },
}

export const LoadFailed: Story = {
  args: {
    handlers: {
      'bulkRoutes.list': () => {
        throw failure()
      },
    },
  },
  play: async () => {
    await signIn()
    const alert = await screen.findByRole('alert')
    await expect(alert).toHaveTextContent('Couldn’t load bulk routes')
    server.handlers['bulkRoutes.list'] = () => LISTS
    await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    await screen.findByRole('table')
  },
}

export const Workers: Story = {
  args: { role: 'worker' },
  play: async ({ args }) => {
    await signIn(args.role)
    await screen.findByText('Bulk routes is limited to managers')
    await expect(sent('bulkRoutes.list')).toEqual([])
  },
}

const stop = (row: number, over: Record<string, unknown> = {}) => ({
  row_number: row,
  source_row: row + 1,
  raw_values: [`${row} Elm St`, 'Calgary'],
  invalid_reason: null,
  address_line1: `${row} Elm St`,
  address_line2: null,
  city: 'Calgary',
  region: 'AB',
  postal_code: 'T2P 1A1',
  quantity: 1,
  service_minutes: null,
  notes: null,
  duplicate_of_row: null,
  ...over,
})
const PROBLEM = stop(2, {
  invalid_reason: 'City is missing',
  address_line1: null,
  raw_values: ['2 Elm St', '', 'side door'],
})
const DUPLICATE = stop(3, { duplicate_of_row: 2, address_line2: '4' })

const PLAN_URL = `/bulk-routes/${PLAN_ID}`
const planStory = {
  urls: [PLAN_URL],
  handlers: {
    'bulkRoutes.get': () =>
      overview({ row_total: 3, stored: 3, problems: 1, duplicates: 1 }),
    'bulkRoutes.stops': (input: Record<string, unknown>) => ({
      rows:
        input.filter === 'problems'
          ? [PROBLEM]
          : input.filter === 'duplicates'
            ? [DUPLICATE]
            : [stop(1, { service_minutes: 10 }), PROBLEM, DUPLICATE],
      nextCursor: null,
    }),
  },
}

export const Plan: Story = {
  args: planStory,
  play: async () => {
    await signIn()
    await screen.findByRole('heading', { name: 'deliveries' })
    await screen.findByText('December 22, 2026')
    const table = await screen.findByRole('table')
    const [, good, problem, duplicate] = within(table).getAllByRole('row')
    await expect(within(good).getByRole('img', { name: 'Ready' })).toBeVisible()
    await expect(good).toHaveTextContent('1 Elm St')
    await expect(problem).toHaveTextContent('City is missing')
    // What the file held, without the blanks.
    await expect(problem).toHaveTextContent('2 Elm St · side door')
    await expect(duplicate).toHaveTextContent('Same address as row 2')
    await expect(duplicate).toHaveTextContent('3 Elm St, unit 4')
    await expect(duplicate).toHaveTextContent('—')

    await userEvent.click(screen.getByRole('tab', { name: /Problems/ }))
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(2))
    await expect(sent('bulkRoutes.stops').at(-1)).toMatchObject({
      organizationId: 'a',
      planId: PLAN_ID,
      filter: 'problems',
    })
  },
}

export const ShowMoreRows: Story = {
  args: {
    urls: [PLAN_URL],
    handlers: {
      'bulkRoutes.get': () => overview({ row_total: 150, stored: 150 }),
      'bulkRoutes.stops': (input) => {
        const from = (input.cursor as number | undefined) ?? 1
        const count = from === 1 ? 100 : 50
        return {
          rows: Array.from({ length: count }, (_, i) => stop(from + i)),
          nextCursor: from === 1 ? 101 : null,
        }
      },
    },
  },
  play: async () => {
    await signIn()
    await screen.findByText('Showing 100 of 150')
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(151))
    await expect(sent('bulkRoutes.stops')[1]).toMatchObject({ cursor: 101 })
    await expect(screen.queryByText(/Showing/)).toBeNull()
  },
}

export const NoDuplicates: Story = {
  args: {
    urls: [PLAN_URL],
    handlers: {
      'bulkRoutes.stops': (input) => ({
        rows: input.filter === 'all' ? [stop(1)] : [],
        nextCursor: null,
      }),
    },
  },
  play: async () => {
    await signIn()
    await screen.findByRole('table')
    await userEvent.click(screen.getByRole('tab', { name: /Duplicates/ }))
    await screen.findByText('No duplicates')
    await userEvent.click(screen.getByRole('tab', { name: /Problems/ }))
    await screen.findByText('No problems')
  },
}

export const Incomplete: Story = {
  args: {
    urls: [PLAN_URL],
    handlers: { 'bulkRoutes.get': () => overview({ stored: 200 }) },
  },
  play: async () => {
    await signIn()
    await screen.findByText(
      '200 of 300 rows saved. Delete this list and upload the file again.',
    )
  },
}

export const NotFound: Story = {
  args: {
    urls: [PLAN_URL],
    handlers: {
      'bulkRoutes.get': () => {
        throw failure('NOT_FOUND', 'List not found')
      },
    },
  },
  play: async () => {
    await signIn()
    await screen.findByText('List not found')
    await expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    await expect(
      screen.getByRole('link', { name: 'Go to bulk routes' }),
    ).toHaveAttribute('href', '/bulk-routes')
  },
}

export const PlanLoadFailed: Story = {
  args: {
    urls: [PLAN_URL],
    handlers: {
      'bulkRoutes.get': () => {
        throw failure()
      },
    },
  },
  play: async () => {
    await signIn()
    const alert = await screen.findByRole('alert')
    await expect(alert).toHaveTextContent('Couldn’t load this list')
    server.handlers['bulkRoutes.get'] = () => overview()
    await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    await screen.findByRole('heading', { name: 'deliveries' })
  },
}

export const DeleteFromPlan: Story = {
  args: { urls: [PLAN_URL] },
  play: async () => {
    await signIn()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete deliveries?' })
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete' }),
    )
    await waitFor(() => expect(path()).toBe('/bulk-routes'))
    await expect(sent('bulkRoutes.delete')).toEqual([
      { organizationId: 'a', planId: PLAN_ID },
    ])
  },
}

export const PlanOnPhone: Story = {
  ...PHONE,
  args: planStory,
  play: async () => {
    await signIn()
    await screen.findByText('City is missing')
    await expectNoSidewaysScroll()
  },
}

export const ThousandsOfRows: Story = {
  args: {
    urls: [PLAN_URL],
    handlers: {
      'bulkRoutes.get': () =>
        overview({ row_total: 1000, stored: 1000, problems: 1000 }),
      'bulkRoutes.stops': () => ({ rows: [stop(1)], nextCursor: 2 }),
    },
  },
  play: async () => {
    await signIn()
    await screen.findByRole('tab', { name: /^All\s*1,000$/ })
    await screen.findByRole('tab', { name: /^Problems\s*1,000$/ })
    await screen.findByText('Showing 1 of 1,000')
  },
}
