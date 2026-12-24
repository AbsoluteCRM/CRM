import { describe, expect, it } from 'vitest'

import { parseCsv } from './parse'
import { NO_SEPARATOR, separatorOf, sepLine } from './separator'

const file = (
  heading: string | null,
  line: (i: number) => string,
  count = 12,
) =>
  [
    ...(heading === null ? [] : [heading]),
    ...Array.from({ length: count }, (_, i) => line(i)),
  ].join('\n') + '\n'

describe('separatorOf', () => {
  it.each([1, 5, 8])('reads two semicolon columns with %i rows', (count) => {
    expect(
      separatorOf(file('Address;Packages', (i) => `${i} A St;1`, count)),
    ).toBe(';')
  })

  it('ignores blank lines', () => {
    const lines = file('Address;Packages', (i) => `${i} A St;1`).split('\n')
    lines.splice(4, 0, '')
    expect(separatorOf(lines.join('\n'))).toBe(';')
    expect(
      separatorOf(
        'Address;Packages\n' +
          '\n'.repeat(200) +
          file(null, (i) => `${i} A St;1`),
      ),
    ).toBe(';')
    expect(
      separatorOf('\n  \r\n' + file('Address;Packages', () => '1 A St;1')),
    ).toBe(';')
  })

  it('reads semicolons with commas in addresses and notes', () => {
    expect(
      separatorOf(
        file('Address;Notes', (i) => `${i} A St, Calgary, AB;a, b, c, d`),
      ),
    ).toBe(';')
  })

  it.each([';', '\t', '|'])('prefers %j over the commas', (d) => {
    expect(
      separatorOf(file(null, (i) => `100 ${i} Ave SW, Calgary, AB${d}0`)),
    ).toBe(d)
    expect(
      separatorOf(file(null, (i) => `100 ${i} Ave SW, Calgary, AB${d}0${d}x`)),
    ).toBe(d)
    expect(
      separatorOf(
        file(`Address, City${d}Packages`, (i) => `${i} A St, Calgary${d}1`),
      ),
    ).toBe(d)
  })

  it('allows a short row', () => {
    expect(
      separatorOf(
        file('Address;Packages', (i) => (i === 3 ? '3 A St' : `${i} A St;1`)),
      ),
    ).toBe(';')
  })

  it('reads commas', () => {
    expect(
      separatorOf(file('Address,Packages', (i) => `"${i} A St, Calgary",1`)),
    ).toBe(',')
    expect(separatorOf(file(null, (i) => `"${i} A St, Calgary",1`))).toBe(',')
    expect(separatorOf(file('Address,Notes', (i) => `${i} A St,"a; b"`))).toBe(
      ',',
    )
  })

  it('reads commas with semicolons in some notes', () => {
    expect(
      separatorOf(
        file('Address,Notes', (i) => `${i} A St,${i < 4 ? 'a; b' : 'ok'}`),
      ),
    ).toBe(',')
  })

  it.each(['Address', 'Addresses', 'Mailing address', 'Site address'])(
    'finds one column under %s',
    (heading) => {
      for (const line of [
        (i: number) => `${i} A St`,
        (i: number) => `"${i} A St, Calgary, AB"`,
        (i: number) => `${i} A St, Calgary, AB`,
      ])
        expect(separatorOf(file(heading, line))).toBe(NO_SEPARATOR)
    },
  )

  it.each([
    ['sep=;', ';'],
    ['sep=,', ','],
    ['sep=\t', '\t'],
    ['sep=:', ':'],
    ['"sep=;"', ';'],
    ['SEP=;', ';'],
    ['"Sep=:"', ':'],
  ])('obeys a %j line', (line, expected) => {
    expect(separatorOf(`${line}\nA,B;C\n1,2;3\n`)).toBe(expected)
  })

  it('takes a line it cannot obey as a row', () => {
    expect(sepLine('sep="\nx\n')).toBeNull()
    expect(sepLine('sep=;;\nx\n')).toBeNull()
    expect(sepLine('sep=;,Address\nx\n')).toBeNull()
    expect(separatorOf('sep="\nx\n')).not.toBe('"')
  })

  it('splits on the best candidate when papaparse cannot guess', () => {
    // The second-widest first row wins no majority, and no guess is possible.
    const text = 'a;b\n' + 'c\n'.repeat(9)
    expect(separatorOf(text)).toBe(';')
    expect(separatorOf('Where\n1 A St\n2 A St\n')).toBe(NO_SEPARATOR)
  })

  it('has no separator for an empty file', () => {
    expect(separatorOf('')).toBe(NO_SEPARATOR)
  })

  const encode = (text: string) => new TextEncoder().encode(text)
  const cells = (text: string, separator?: string) =>
    parseCsv(encode(text), separator).sheets[0].rows.map((row) => row.cells)

  // Known wrong guesses: the picker puts each right.
  it('guesses wrong on one column under an unknown heading', () => {
    const text = file('Where', (i) => `${i} A St, Calgary, AB`)
    expect(separatorOf(text)).toBe(',')
    expect(cells(text, NO_SEPARATOR)[1]).toEqual(['0 A St, Calgary, AB'])
  })

  it('guesses wrong on an unquoted semicolon in a comma file', () => {
    const text = file('Address,Notes; access', (i) => `${i} A St,x; y`)
    expect(separatorOf(text)).toBe(';')
    expect(cells(text, ',')[1]).toEqual(['0 A St', 'x; y'])
  })

  it('guesses wrong on a quoted semicolon that is not in the first cell', () => {
    const text = file('Address,"Notes; access"', (i) => `${i} A St,"x; y"`)
    expect(separatorOf(text)).toBe(';')
    expect(cells(text, ',')[0]).toEqual(['Address', 'Notes; access'])
    expect(cells(text, ',')[1]).toEqual(['0 A St', 'x; y'])
  })
})
