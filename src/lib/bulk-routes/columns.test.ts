import { describe, expect, it } from 'vitest'

import { detectMapping, headersOf } from './columns'

const SYNONYMS = {
  address: [
    'address',
    'addresses',
    'full address',
    'street address',
    'delivery address',
    'mailing address',
    'site address',
    'addr',
    'street',
    'address 1',
    'address line 1',
    'line 1',
  ],
  unit: ['unit', 'apt', 'apartment', 'suite', 'address 2', 'address line 2'],
  city: ['city', 'town', 'municipality'],
  region: ['province', 'prov', 'state', 'region'],
  postal_code: ['postal code', 'postal', 'postcode', 'zip', 'zip code'],
  quantity: [
    'quantity',
    'qty',
    'packages',
    'parcels',
    'pieces',
    'boxes',
    'count',
  ],
  service_minutes: [
    'service minutes',
    'minutes',
    'service time',
    'stop minutes',
    'duration',
    'time on site',
  ],
  notes: ['notes', 'note', 'comments', 'instructions', 'delivery notes'],
}

describe('detectMapping', () => {
  it.each(
    Object.entries(SYNONYMS).flatMap(([role, headers]) =>
      headers.map((header) => [header, role]),
    ),
  )('reads %s as %s', (header, role) => {
    expect(detectMapping([header])).toEqual([role])
  })

  it('ignores case, spaces and punctuation', () => {
    expect(detectMapping(['  POSTAL-CODE ', 'Qty.', 'Address_Line_1'])).toEqual(
      ['postal_code', 'quantity', 'address'],
    )
  })

  it('ignores anything else', () => {
    expect(detectMapping(['Van', 'Column C', ''])).toEqual([
      'ignore',
      'ignore',
      'ignore',
    ])
  })

  it('takes the first column of a role', () => {
    expect(detectMapping(['Town', 'City', 'Qty', 'Boxes'])).toEqual([
      'city',
      'ignore',
      'quantity',
      'ignore',
    ])
  })

  it('takes the street header when there is a City column', () => {
    expect(detectMapping(['Full address', 'Street', 'City'])).toEqual([
      'ignore',
      'address',
      'city',
    ])
  })

  it('takes the full address header when there is no City column', () => {
    expect(detectMapping(['Street', 'Full address'])).toEqual([
      'ignore',
      'address',
    ])
  })

  it('takes whichever address header there is', () => {
    expect(detectMapping(['Address', 'City'])).toEqual(['address', 'city'])
    expect(detectMapping(['Street'])).toEqual(['address'])
  })
})

describe('headersOf', () => {
  const rows = (...table: Array<Array<string>>) =>
    table.map((cells) => ({ cells }))

  it('uses the first row, naming blank columns by letter', () => {
    expect(headersOf(rows(['Address', '', 'City'], ['1 A St']), true)).toEqual([
      'Address',
      'Column B',
      'City',
    ])
  })

  it('cuts a header to 200 characters', () => {
    const [header] = headersOf(rows(['😀'.repeat(500)]), true)
    expect(header).toBe('😀'.repeat(200))
  })

  it('keeps a heading row shorter than the rows under it', () => {
    expect(headersOf(rows(['Address'], ['1 A St', 'x']), true)).toEqual([
      'Address',
    ])
  })

  it('names every column by letter without a header row', () => {
    expect(headersOf(rows(['1 A St'], ['2 A St', 'x']), false)).toEqual([
      'Column A',
      'Column B',
    ])
  })

  it('goes past Z', () => {
    const headers = headersOf(rows(Array<string>(100).fill('')), true)
    expect([headers[25], headers[26], headers[99]]).toEqual([
      'Column Z',
      'Column AA',
      'Column CV',
    ])
  })

  it('has no headers without rows', () => {
    expect(headersOf([], true)).toEqual([])
    expect(headersOf([], false)).toEqual([])
  })
})
