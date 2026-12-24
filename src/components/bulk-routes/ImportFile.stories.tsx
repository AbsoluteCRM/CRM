import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { localDateTime, shiftDate } from '#/integrations/jobs/model'
import '#/styles.css'
import {
  PHONE,
  expectNoSidewaysScroll,
  PLAN_ID,
  app,
  csv,
  deferred,
  failure,
  PARSED,
  harness,
  sent,
  server,
  signIn,
  upload,
} from '#/test/bulk-routes-harness'
import type { HarnessArgs } from '#/test/bulk-routes-harness'

/** New from a file: choosing it, checking its columns and starting. */
const meta = {
  title: 'BulkRoutes/ImportFile',
  ...harness,
  args: { ...harness.args, urls: ['/bulk-routes/new'] },
  tags: ['!dev', '!autodocs'],
} satisfies Meta<HarnessArgs>
export default meta
type Story = StoryObj<HarnessArgs>

const button = (name: string | RegExp) =>
  screen.findByRole('button', { name }, PARSED)
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const reason = () => document.getElementById('import-reason')?.textContent

const MIXED = [
  'Address,City,Packages,Gate code',
  '1 Elm St,Calgary,2,11',
  ',Calgary,1,12',
  '1 elm st,CALGARY,1,13',
  '2 Elm St,Calgary,2.5,14',
].join('\n')

export const ChooseAFile: Story = {
  play: async () => {
    await signIn()
    await button('Choose file')
    await screen.findByText('CSV or Excel, up to 1,000 rows')
    await upload(new Uint8Array(5 * 1024 * 1024 + 1), 'big.csv')
    await expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file is larger than 5 MB',
    )
    // The input hides other types; a dropped file is checked too.
    const transfer = new DataTransfer()
    transfer.items.add(new File(['x'], 'list.pdf'))
    screen.getByTestId('drop-area').dispatchEvent(
      new DragEvent('drop', {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    )
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Choose a .csv or .xlsx file',
      ),
    )
    await upload('', 'empty.csv')
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('This file is empty'),
    )
  },
}

export const Preview: Story = {
  play: async () => {
    await signIn()
    await upload(MIXED)
    await screen.findByRole('table', {}, PARSED)
    await expect(field('Name').value).toBe('deliveries')
    await expect(field('Date').value).toBe(
      shiftDate(
        localDateTime(new Date().toISOString(), 'America/Edmonton').date,
        1,
      ),
    )
    await expect(field('Country').value).toBe('CA')
    await expect(field('Use for Gate code').value).toBe('ignore')
    await expect(screen.getByRole('status')).toHaveTextContent('2 ready')
    await expect(await button('Import 4 rows')).toBeEnabled()

    await userEvent.click(screen.getByRole('tab', { name: /^Problems\s*2$/ }))
    const table = screen.getByRole('table')
    await expect(table).toHaveTextContent('Address is missing')
    await expect(table).toHaveTextContent(
      'Packages must be a whole number from 0 to 10,000',
    )
    await userEvent.click(screen.getByRole('tab', { name: /^Duplicates\s*1$/ }))
    await expect(screen.getByRole('table')).toHaveTextContent(
      'Same address as row 2',
    )

    await userEvent.clear(field('Name'))
    await expect(reason()).toBe('Enter a name')
    await expect(await button('Import 4 rows')).toBeDisabled()
    await userEvent.type(field('Name'), 'Flyers')

    const date = field('Date').value
    await userEvent.clear(field('Date'))
    await expect(reason()).toBe('Pick a date')
    await expect(await button('Import 4 rows')).toBeDisabled()
    await userEvent.type(field('Date'), date)
    await expect(await button('Import 4 rows')).toBeEnabled()

    // A role held by another column moves here.
    await userEvent.click(screen.getByRole('tab', { name: 'First 20' }))
    await userEvent.selectOptions(field('Use for Gate code'), 'address')
    await expect(field('Use for Address').value).toBe('ignore')
    await userEvent.selectOptions(field('Use for Gate code'), 'ignore')
    await expect(reason()).toBe('Pick the Address column')
    await expect(screen.queryByRole('tab')).toBeNull()
    await expect(screen.queryByText('Result')).toBeNull()

    // Another file keeps the typed name.
    await userEvent.click(await button('Change file'))
    await upload(csv(1), 'other.csv')
    await screen.findByText('other.csv')
    await expect(field('Name').value).toBe('Flyers')
    await expect(await button('Import 1 row')).toBeEnabled()
  },
}

export const NoCityColumn: Story = {
  play: async () => {
    await signIn()
    await upload('Address\n1 Elm St\n2 Elm St')
    await screen.findByRole('table', {}, PARSED)
    const warning =
      'No city column. Set a default city unless the addresses have one.'
    await screen.findByText(warning)
    await expect(await button('Import 2 rows')).toBeEnabled()
    await userEvent.type(field('Default city'), 'Calgary')
    await expect(screen.queryByText(warning)).toBeNull()
    await expect(await button('Import 2 rows')).toBeEnabled()
  },
}

export const NothingToImport: Story = {
  play: async () => {
    await signIn()
    await upload('Address,City\n,Calgary\n,Airdrie')
    await screen.findByRole('table', {}, PARSED)
    await expect(reason()).toBe('No rows can be used')
    await expect(await button('Import 2 rows')).toBeDisabled()
  },
}

export const TooManyRows: Story = {
  play: async () => {
    await signIn()
    await upload(csv(1001))
    await screen.findByRole('table', {}, PARSED)
    await expect(reason()).toBe('1,001 rows. The limit is 1,000.')
    await expect(await button('Import')).toBeDisabled()
    await expect(screen.queryByRole('tab')).toBeNull()
  },
}

export const TooManyColumns: Story = {
  play: async () => {
    await signIn()
    const header = Array.from({ length: 101 }, (_, i) => `h${i}`).join(',')
    await upload(`${header}\n1,2`)
    await screen.findByRole('table', {}, PARSED)
    await expect(reason()).toBe('101 columns. The limit is 100.')
  },
}

export const HundredProblemsAtATime: Story = {
  play: async () => {
    await signIn()
    await upload(
      ['Address,City', ...Array<string>(150).fill(',Calgary')].join('\n'),
    )
    await userEvent.click(
      await screen.findByRole('tab', { name: /^Problems\s*150$/ }, PARSED),
    )
    await screen.findByText('Showing 100 of 150')
    await userEvent.click(await button('Show more'))
    await expect(screen.queryByText(/Showing/)).toBeNull()
  },
}

export const Starting: Story = {
  args: { handlers: { 'bulkRoutes.create': () => new Promise(() => {}) } },
  play: async () => {
    await signIn()
    await upload(MIXED)
    await userEvent.click(await button('Import 4 rows'))
    await screen.findByRole('progressbar', { name: 'Starting the import' })
    await expect(await button('Starting…')).toBeDisabled()
    for (const control of [
      field('Name'),
      field('Date'),
      field('Country'),
      field('Default city'),
      field('Default province'),
      field('Use for Address'),
      screen.getByRole('switch', { name: 'Header row' }),
      await button('Change file'),
      screen.getByRole('tab', { name: 'First 20' }),
    ])
      await expect(control).toBeDisabled()
  },
}

export const CouldNotStart: Story = {
  args: {
    handlers: {
      'bulkRoutes.create': () => {
        throw failure()
      },
    },
  },
  play: async () => {
    await signIn()
    await upload(MIXED)
    await userEvent.click(await button('Import 4 rows'))
    const alert = await screen.findByRole('alert')
    await expect(alert).toHaveTextContent('Couldn’t start the import')
    await expect(alert).toHaveTextContent(
      'Check your connection and try again.',
    )
    server.handlers['bulkRoutes.create'] = () => {
      throw failure(
        'BAD_REQUEST',
        'You have 100 lists. Delete an old one first.',
      )
    }
    await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'You have 100 lists. Delete an old one first.',
      ),
    )
    await expect(screen.getByRole('alert')).not.toHaveTextContent(
      'Check your connection',
    )
    await expect(sent('bulkRoutes.appendRows')).toEqual([])
  },
}

export const SavesInChunks: Story = {
  play: async () => {
    await signIn()
    await upload(csv(300))
    const second = deferred()
    server.handlers['bulkRoutes.appendRows'] = (input) =>
      input.firstRow === 1 ? { throughRow: 200 } : second.promise
    await userEvent.click(await button('Import 300 rows'))
    await screen.findByText('Saved 200 of 300')
    await expect(
      screen.getByRole('progressbar', { name: 'Saving' }),
    ).toHaveAttribute('aria-valuenow', '200')

    const [created] = sent('bulkRoutes.create')
    await expect(created).toMatchObject({
      organizationId: 'a',
      name: 'deliveries',
      country: 'CA',
      headers: ['Address', 'City', 'Packages'],
      mapping: { roles: ['address', 'city', 'quantity'] },
      rowTotal: 300,
    })
    const [first, rest] = sent('bulkRoutes.appendRows')
    await expect([first.firstRow, first.rows.length]).toEqual([1, 200])
    await expect([rest.firstRow, rest.rows.length]).toEqual([201, 100])
    await expect(first.rows[0]).toEqual({
      sourceRow: 2,
      cells: ['1 Elm St', 'Calgary', '1'],
    })
    second.resolve({ throughRow: 300 })
    await waitFor(() =>
      expect(app.router.state.location.pathname).toBe(
        `/bulk-routes/${PLAN_ID}`,
      ),
    )
  },
}

export const PreviewOnPhone: Story = {
  ...PHONE,
  play: async () => {
    await signIn()
    await upload(MIXED)
    await screen.findByRole('table', {}, PARSED)
    await expectNoSidewaysScroll()
  },
}
