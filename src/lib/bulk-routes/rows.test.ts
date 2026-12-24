import { describe, expect, it } from 'vitest'

import { mapRow, packRow } from './rows'
import type { Mapping, Role } from './columns'

const ROLES: Array<Role> = [
  'address',
  'unit',
  'city',
  'region',
  'postal_code',
  'quantity',
  'service_minutes',
  'notes',
  'ignore',
]
const HEADERS = ROLES.map(String)
const mapping: Mapping = { roles: ROLES, defaultCity: '', defaultRegion: '' }

const GOOD: Partial<Record<Role, string>> = {
  address: '12 Elm St',
  city: 'Calgary',
}
const cellsOf = (values: Partial<Record<Role, string>>) =>
  ROLES.map((role) => values[role] ?? '')
const map = (
  values: Partial<Record<Role, string>>,
  over: Partial<Mapping> = {},
) =>
  mapRow(
    cellsOf({ ...GOOD, ...values }),
    HEADERS,
    { ...mapping, ...over },
    'CA',
  )

const reason = (result: ReturnType<typeof mapRow>) =>
  result.ok ? null : result.reason
const stop = (result: ReturnType<typeof mapRow>) => {
  if (!result.ok) throw new Error(result.reason)
  return result.stop
}

describe('mapRow', () => {
  it('maps every column', () => {
    expect(
      stop(
        map({
          unit: '4',
          region: 'AB',
          postal_code: 'T2X 1A1',
          quantity: '3',
          service_minutes: '7.5',
          notes: 'Side door',
          ignore: 'Van 1',
        }),
      ),
    ).toEqual({
      address_line1: '12 Elm St',
      address_line2: '4',
      city: 'Calgary',
      region: 'AB',
      postal_code: 'T2X 1A1',
      quantity: 3,
      service_minutes: 8,
      notes: 'Side door',
      address_key: '12 elm st|calgary|ab|t2x1a1|ca|4',
    })
  })

  it('leaves blanks null, with one package', () => {
    expect(stop(map({}))).toMatchObject({
      address_line2: null,
      region: null,
      postal_code: null,
      notes: null,
      quantity: 1,
      service_minutes: null,
    })
  })

  it('reads a missing cell as blank', () => {
    expect(
      stop(mapRow(['12 Elm St', '', 'Calgary'], HEADERS, mapping, 'CA'))
        .quantity,
    ).toBe(1)
  })

  it('uses the defaults for blank cells only', () => {
    const defaults = { defaultCity: ' Airdrie ', defaultRegion: 'BC' }
    expect(stop(map({ city: '' }, defaults))).toMatchObject({
      city: 'Airdrie',
      region: 'BC',
    })
    expect(stop(map({ region: 'AB' }, defaults))).toMatchObject({
      city: 'Calgary',
      region: 'AB',
    })
  })

  it('has no city with neither a City column nor a default', () => {
    const roles = ROLES.map((role) => (role === 'city' ? 'ignore' : role))
    expect(stop(map({}, { roles })).city).toBeNull()
    expect(stop(map({}, { roles, defaultCity: 'Airdrie' })).city).toBe(
      'Airdrie',
    )
  })

  it.each([
    [{ address: '' }, 'Address is missing'],
    [{ address: '   ' }, 'Address is missing'],
    [{ city: '' }, 'City is missing'],
    [{ address: 'x'.repeat(201) }, 'Street is longer than 200 characters'],
    [{ unit: 'x'.repeat(101) }, 'Unit is longer than 100 characters'],
    [{ city: 'x'.repeat(101) }, 'City is longer than 100 characters'],
    [{ region: 'x'.repeat(61) }, 'Province is longer than 60 characters'],
    [
      { postal_code: 'x'.repeat(21) },
      'Postal code is longer than 20 characters',
    ],
    [{ notes: 'x'.repeat(1001) }, 'Notes is longer than 1,000 characters'],
  ])('refuses %o', (values, expected) => {
    expect(reason(map(values))).toBe(expected)
  })

  it('allows each field at its limit, counted in code points', () => {
    const result = map({
      address: '😀'.repeat(200),
      unit: '😀'.repeat(100),
      city: '😀'.repeat(100),
      region: '😀'.repeat(60),
      postal_code: '😀'.repeat(20),
      notes: '😀'.repeat(1000),
    })
    expect(reason(result)).toBeNull()
    expect(reason(map({ address: '😀'.repeat(201) }))).toBe(
      'Street is longer than 200 characters',
    )
  })

  it('measures a cell before trimming it', () => {
    // What parsing leaves of a longer cell with a space at position 1,001.
    expect(reason(map({ notes: `${'x'.repeat(1000)} ` }))).toBe(
      'Notes is longer than 1,000 characters',
    )
  })

  it.each(['-1', '1.5', '2.5', '2.01', '.0', 'two', '10001', '1e3', '1,000'])(
    'refuses %s packages',
    (quantity) => {
      expect(reason(map({ quantity }))).toBe(
        'Packages must be a whole number from 0 to 10,000',
      )
    },
  )

  it.each([
    ['0', 0],
    ['10000', 10000],
    ['2.0', 2],
    ['2.00', 2],
  ])('takes %s packages', (quantity, expected) => {
    expect(stop(map({ quantity })).quantity).toBe(expected)
  })

  it.each(['-1', '480.1', '10-15', 'ten', '0x10', 'Infinity'])(
    'refuses %s minutes',
    (service_minutes) => {
      expect(reason(map({ service_minutes }))).toBe(
        'Minutes must be a number from 0 to 480',
      )
    },
  )

  it.each([
    ['0', 0],
    ['480', 480],
    ['.5', 1],
    ['12.4', 12],
  ])('takes %s minutes', (service_minutes, expected) => {
    expect(stop(map({ service_minutes })).service_minutes).toBe(expected)
  })

  it('refuses content past the header', () => {
    const cells = [...cellsOf(GOOD), 'more']
    expect(reason(mapRow(cells, HEADERS, mapping, 'CA'))).toBe(
      'More columns than the header',
    )
    expect(mapRow([...cellsOf(GOOD), ''], HEADERS, mapping, 'CA').ok).toBe(true)
  })

  it.each([
    ['address', 'Address'],
    ['unit', 'Unit'],
    ['city', 'City'],
    ['region', 'Province'],
    ['postal_code', 'Postal code'],
    ['quantity', 'Packages'],
    ['service_minutes', 'Minutes'],
    ['notes', 'Notes'],
  ] as const)('refuses an Excel error under %s', (role, label) => {
    expect(reason(map({ [role]: '#N/A' }))).toBe(`${label} is #N/A`)
  })

  it('refuses a City error even with a default city', () => {
    expect(reason(map({ city: '#REF!' }, { defaultCity: 'Airdrie' }))).toBe(
      'City is #REF!',
    )
  })

  it('keeps an error in an ignored column', () => {
    expect(map({ ignore: '#DIV/0!' }).ok).toBe(true)
  })

  it.each(
    '#NULL! #DIV/0! #VALUE! #REF! #NAME? #NUM! #N/A #SPILL! #CALC! #FIELD! #GETTING_DATA #BLOCKED! #UNKNOWN! #CONNECT! #BUSY! #PYTHON! #EXTERNAL! #TIMEOUT!'.split(
      ' ',
    ),
  )('knows %s', (error) => {
    expect(reason(map({ notes: error }))).toBe(`Notes is ${error}`)
  })

  it('keeps every reason within what the database takes', () => {
    const cell = `#${'A'.repeat(500)}!`
    for (const role of ['address', 'city', 'quantity'] as const) {
      const result = map({ [role]: cell })
      if (!result.ok) expect(result.reason.length).toBeLessThanOrEqual(200)
    }
    expect(map({ quantity: cell }).ok).toBe(false)
  })

  it.each(['#5', '#5A', '# 5', '#B', 'Unit #N/A', '#n/a'])(
    'does not take %s for an error',
    (value) => {
      expect(map({ notes: value }).ok).toBe(true)
    },
  )
})

describe('packRow', () => {
  const ignored = (n: number, length: number) =>
    Array<string>(n).fill('x'.repeat(length))
  const roles: Array<Role> = ['address', 'notes']
  const short: Mapping = { ...mapping, roles }

  it('leaves a row within 16,000 characters alone', () => {
    const cells = ['a', 'b', ...ignored(15, 1000), 'x'.repeat(998)]
    expect(packRow(cells, short)).toBe(cells)
  })

  it('cuts only the ignored cells of a longer row, to 80', () => {
    const cells = ['a'.repeat(1001), 'b'.repeat(1001), ...ignored(20, 1000)]
    const packed = packRow(cells, {
      ...mapping,
      roles: ['address', 'notes', 'ignore'],
    })
    expect(packed.slice(0, 2)).toEqual(cells.slice(0, 2))
    expect(packed.slice(2)).toEqual(ignored(20, 80))
  })

  it('always fits', () => {
    const packed = packRow(ignored(100, 1001), {
      ...mapping,
      roles: ROLES.slice(0, 8),
    })
    expect(packed.join('')).toHaveLength(8 * 1001 + 92 * 80)
  })
})
