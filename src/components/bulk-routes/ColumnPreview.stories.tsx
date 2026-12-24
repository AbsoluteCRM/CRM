import { expect, screen, userEvent, waitFor } from 'storybook/test'
import writeXlsxFile from 'write-excel-file/browser'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { newParseWorker } from '#/integrations/bulk-routes/useParseFile'
import { PARSED, harness, signIn, upload } from '#/test/bulk-routes-harness'
import type { HarnessArgs } from '#/test/bulk-routes-harness'

/** The separator menu, and the other ways of reading a file. */
const meta = {
  title: 'BulkRoutes/ColumnPreview',
  ...harness,
  args: { ...harness.args, urls: ['/bulk-routes/new'] },
  tags: ['!dev', '!autodocs'],
} satisfies Meta<HarnessArgs>
export default meta
type Story = StoryObj<HarnessArgs>

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const separator = () => screen.queryByLabelText<HTMLSelectElement>('Separator')

export const Preset: Story = {
  play: async () => {
    await signIn()
    await upload('Address;City\n1 Elm St;Calgary')
    await screen.findByRole('table', {}, PARSED)
    await expect(separator()!.value).toBe(';')
    await expect([...separator()!.options].map((o) => o.textContent)).toEqual([
      'Comma',
      'Semicolon',
      'Tab',
      'Vertical bar',
      'None',
    ])
  },
}

export const OneColumn: Story = {
  play: async () => {
    await signIn()
    await upload('Address\n1 Elm St')
    await screen.findByRole('table', {}, PARSED)
    await expect(separator()!.selectedOptions[0]).toHaveTextContent('None')
  },
}

export const NamedByTheFile: Story = {
  play: async () => {
    await signIn()
    await upload('sep=^\nAddress^City\n1 Elm St^Calgary')
    await screen.findByRole('table', {}, PARSED)
    await expect(separator()!.selectedOptions[0]).toHaveTextContent('Other (^)')
  },
}

export const Change: Story = {
  play: async () => {
    await signIn()
    await upload('Address;Town,Packages\n1 Elm St;Calgary,2')
    await screen.findByRole('table', {}, PARSED)
    await userEvent.clear(field('Name'))
    await userEvent.type(field('Name'), 'Flyers')
    await userEvent.type(field('Default province'), 'AB')
    await userEvent.selectOptions(field('Use for Town,Packages'), 'notes')

    await userEvent.selectOptions(separator()!, ',')
    await waitFor(() =>
      expect(field('Use for Packages').value).toBe('quantity'),
    )
    await expect(screen.queryByLabelText('Use for Town,Packages')).toBeNull()
    await expect(field('Name').value).toBe('Flyers')
    await expect(field('Default province').value).toBe('AB')
  },
}

/** A real first parse; later ones wait for the story. */
let held: Array<Worker> = []
function holdingWorker() {
  if (held.length === 0) {
    held.push({} as Worker)
    return newParseWorker()
  }
  const worker = {
    postMessage(data: unknown) {
      Object.assign(worker, { request: data })
    },
    terminate() {},
  } as unknown as Worker
  held.push(worker)
  return worker
}

export const ReadingAgain: Story = {
  args: { createWorker: holdingWorker },
  beforeEach: () => {
    held = []
  },
  play: async () => {
    await signIn()
    await upload('Address,City\n1 Elm St,Calgary')
    await screen.findByRole('table', {}, PARSED)
    await userEvent.selectOptions(separator()!, '\t')
    await screen.findByText('Reading…')
    await expect(separator()!.value).toBe('\t')
    await expect(separator()).toBeDisabled()
    await expect(
      screen.getByRole('switch', { name: 'Header row' }),
    ).toBeDisabled()
    await expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled()
    await expect(screen.queryByRole('table')).toBeNull()
    await expect(screen.queryByRole('tab')).toBeNull()
    // Change file still works.
    await expect(
      screen.getByRole('button', { name: 'Change file' }),
    ).toBeEnabled()

    const worker = held[1] as Worker & { request: { id: number } }
    worker.onmessage!(
      new MessageEvent('message', {
        data: { id: worker.request.id, ok: false, message: 'x' },
      }),
    )
    await screen.findByText('Couldn’t read the file with that separator')
    await expect(separator()!.value).toBe(',')
    await expect(separator()).toBeEnabled()
    await expect(field('Use for City').value).toBe('city')
    await expect(
      screen.getByRole('button', { name: 'Import 1 row' }),
    ).toBeEnabled()
  },
}

async function workbook() {
  const text = (value: string) => ({ value, type: String })
  const rows = (...values: Array<Array<string>>) =>
    values.map((row) => row.map(text))
  return writeXlsxFile([
    {
      sheet: 'North',
      data: rows(['Address', 'City'], ['1 Elm St', 'Calgary']),
    },
    { sheet: 'South', data: rows(['Street'], ['2 Oak Ave'], ['3 Oak Ave']) },
  ]).toBlob()
}

export const Excel: Story = {
  play: async () => {
    await signIn()
    await upload(await workbook(), 'routes.xlsx')
    await screen.findByRole('table', {}, PARSED)
    await expect(separator()).toBeNull()
    await userEvent.selectOptions(field('Sheet'), 'South')
    await expect(field('Use for Street').value).toBe('address')
    await expect(
      screen.getByRole('button', { name: 'Import 2 rows' }),
    ).toBeInTheDocument()
    // Without a header row the roles stay, and the first row is data.
    await userEvent.click(screen.getByRole('switch', { name: 'Header row' }))
    await expect(field('Use for Column A').value).toBe('address')
    await expect(
      screen.getByRole('button', { name: 'Import 3 rows' }),
    ).toBeInTheDocument()
  },
}
