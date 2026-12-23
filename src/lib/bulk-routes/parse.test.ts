import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import {
  cell,
  errorCell,
  storedZipDeclaringZero,
  textCell,
  xlsx,
  xlsxFromXml,
} from '#/test/xlsx-fixtures'
import { detectMapping, headersOf } from './columns'
import { MAX_UNZIPPED_BYTES } from './limits'
import { FileRefused, errorsAsText, parseCsv, parseXlsx } from './parse'
import { mapRow } from './rows'
import { NO_SEPARATOR } from './separator'
import type { ParsedSheet } from './parse'
import type { Value } from '#/test/xlsx-fixtures'

const encode = (text: string) => new TextEncoder().encode(text)
const csv = (text: string, separator?: string) =>
  parseCsv(encode(text), separator)
const oneSheet = (rows: Array<Array<Value>>) => xlsx([{ name: 'Sheet1', rows }])
const sourceRows = (sheet: ParsedSheet) => sheet.rows.map((r) => r.sourceRow)
const MB = 1024 * 1024

/** Each data row as the preview would judge it. */
function judge(sheet: ParsedSheet) {
  const headers = headersOf(sheet.rows, true)
  const mapping = {
    roles: detectMapping(headers),
    defaultCity: '',
    defaultRegion: '',
  }
  return sheet.rows.slice(1).map((row) => {
    const result = mapRow(row.cells, headers, mapping, 'CA')
    return result.ok ? 'ok' : result.reason
  })
}

describe('parseCsv', () => {
  it('reads a comma file, dropping a BOM', () => {
    expect(csv('\uFEFFAddress,City\n"1 A St, rear",Calgary\n')).toEqual({
      separator: ',',
      sheets: [
        {
          name: '',
          rows: [
            { sourceRow: 1, cells: ['Address', 'City'] },
            { sourceRow: 2, cells: ['1 A St, rear', 'Calgary'] },
          ],
          rowCount: 2,
          width: 2,
        },
      ],
    })
  })

  it('refuses a file of separators read with that separator', () => {
    expect(() => csv(',,\n,,\n', ',')).toThrow('This file is empty')
  })

  it('splits on the separator it is given', () => {
    const text = 'Address;Packages\n1 A St;2\n'
    expect(csv(text).separator).toBe(';')
    const file = csv(text, ',')
    expect(file.separator).toBe(',')
    expect(file.sheets[0].rows[1].cells).toEqual(['1 A St;2'])
  })

  it('reads one column, keeping its commas', () => {
    const file = csv('Address\n1 A St, Calgary, AB\n')
    expect(file.separator).toBe(NO_SEPARATOR)
    expect(file.sheets[0].rows[1].cells).toEqual(['1 A St, Calgary, AB'])
  })

  it.each([undefined, ','])(
    'drops the sep= line but counts it (separator %j)',
    (separator) => {
      const file = csv('sep=;\r\n\r\nAddress;City\r\n1 A St;x\r\n', separator)
      const [sheet] = file.sheets
      expect(sourceRows(sheet)).toEqual([3, 4])
      expect(sheet.rows[0].cells[0]).toBe(
        separator === ',' ? 'Address;City' : 'Address',
      )
    },
  )

  it('numbers rows as the file has them, blank ones included', () => {
    const [sheet] = csv('\n,,\nAddress,City,,\n\n"1\nA St",x,,\n,,,\n').sheets
    expect(sourceRows(sheet)).toEqual([3, 5])
    expect(sheet.rowCount).toBe(2)
    expect(sheet.width).toBe(2)
    expect(sheet.rows[1].cells).toEqual(['1\nA St', 'x'])
  })

  it('keeps a short row short and an unnamed column with content', () => {
    const [sheet] = csv(
      'Address,City\n1 A St,x\n2 A St\n3 A St,x,more\n',
    ).sheets
    expect(sheet.width).toBe(3)
    expect(sheet.rows.map((r) => r.cells.length)).toEqual([2, 2, 1, 3])
    expect(judge(sheet)).toEqual([
      'ok',
      'City is missing',
      'More columns than the header',
    ])
  })

  it('trims, cleans and cuts each cell', () => {
    const [sheet] = csv(`a,b,c\n  x\0y ,${'😀'.repeat(1200)},z\n`).sheets
    expect(sheet.rows[1].cells).toEqual(['xy', '😀'.repeat(1001), 'z'])
  })

  it('still reads a cell with a space at position 1,001 as too long', () => {
    const [sheet] = csv(`Address,Notes\n1 A St,${'x'.repeat(1000)} y\n`).sheets
    expect(sheet.rows[1].cells[1]).toBe(`${'x'.repeat(1000)} `)
    expect(judge(sheet)).toEqual(['Notes is longer than 1,000 characters'])
  })

  it('keeps a heading and 1,000 rows, and counts the rest', () => {
    const [sheet] = csv('Address,City\n' + '1 A St,x\n'.repeat(1240)).sheets
    expect(sheet.rows).toHaveLength(1001)
    expect(sheet.rowCount).toBe(1241)
  })

  it('cuts off at 100 columns and reports the widest row', () => {
    const wide = Array<string>(101).fill('x').join(',')
    const [sheet] = csv(`a,b,c,d,e\n${wide}\n`).sheets
    expect(sheet.width).toBe(101)
    expect(sheet.rows[1].cells).toHaveLength(100)
  })

  it('refuses a file that is not UTF-8', () => {
    expect(() => parseCsv(new Uint8Array([0x41, 0xe9, 0x0a]))).toThrow(
      new FileRefused('Save the file as CSV UTF-8'),
    )
  })

  it.each(['', '\n\n', 'sep=;\n'])('refuses %j as empty', (text) => {
    expect(() => csv(text)).toThrow('This file is empty')
  })
})

describe('parseXlsx', () => {
  it('returns every sheet with its name', async () => {
    const file = await parseXlsx(
      await xlsx([
        { name: 'Monday', rows: [['Address'], ['1 A St']] },
        { name: 'Tuesday', rows: [['Address'], ['2 A St']] },
      ]),
    )
    expect(file.separator).toBeNull()
    expect(file.sheets.map((s) => [s.name, s.rows[1].cells[0]])).toEqual([
      ['Monday', '1 A St'],
      ['Tuesday', '2 A St'],
    ])
  })

  it('keeps an empty sheet beside one with rows', async () => {
    const file = await parseXlsx(
      await xlsx([
        { name: 'Blank', rows: [] },
        { name: 'Stops', rows: [['Address']] },
      ]),
    )
    expect(file.sheets[0]).toEqual({
      name: 'Blank',
      rows: [],
      rowCount: 0,
      width: 0,
    })
  })

  it('turns values into text', async () => {
    const [sheet] = (
      await parseXlsx(
        await oneSheet([
          [' 1 A St ', new Date(Date.UTC(2026, 11, 22)), 0, 2.5, true, false],
        ]),
      )
    ).sheets
    expect(sheet.rows[0].cells).toEqual([
      '1 A St',
      '2026-12-22',
      '0',
      '2.5',
      'TRUE',
      'FALSE',
    ])
  })

  it('reads the same table as a CSV does', async () => {
    const table = [
      [],
      ['Address', '', 'City'],
      [],
      ['1 A St', '', 'Calgary'],
      ['2 A St'],
      [],
      [],
    ]
    const padded = table.map((row) => [...row, '', ''])
    const [fromXlsx] = (await parseXlsx(await oneSheet(padded))).sheets
    const [fromCsv] = csv(padded.map((row) => row.join(',')).join('\n')).sheets
    expect(sourceRows(fromXlsx)).toEqual([2, 4, 5])
    expect(sourceRows(fromCsv)).toEqual([2, 4, 5])
    expect([fromXlsx.rowCount, fromXlsx.width]).toEqual([3, 3])
    expect([fromCsv.rowCount, fromCsv.width]).toEqual([3, 3])
    expect(fromXlsx.rows[0].cells).toEqual(['Address', '', 'City'])
    expect(fromXlsx.rows.map((r) => r.cells)).toEqual([
      fromCsv.rows[0].cells,
      fromCsv.rows[1].cells,
      // xlsx rows are full width; a CSV row stays as short as it was.
      ['2 A St', '', ''],
    ])
  })

  it('cuts off rows and columns as for a CSV', async () => {
    const rows = Array.from({ length: 1005 }, () => ['1 A St'])
    const wide = Array.from({ length: 101 }, () => 'x')
    const [sheet] = (await parseXlsx(await oneSheet([wide, ...rows]))).sheets
    expect(sheet.rows).toHaveLength(1001)
    expect(sheet.rowCount).toBe(1006)
    expect(sheet.width).toBe(101)
    expect(sheet.rows[0].cells).toHaveLength(100)
  })

  it('refuses a file with no rows', async () => {
    await expect(parseXlsx(await oneSheet([]))).rejects.toThrow(
      'This file is empty',
    )
    await expect(parseXlsx(new Uint8Array())).rejects.toThrow(
      'This file is empty',
    )
  })

  it.each([
    ['not a zip', encode('Address\n1 A St\n')],
    ['another zip', zipSync({ 'a.txt': encode('x') })],
  ])("can't read %s", async (_, bytes) => {
    await expect(parseXlsx(bytes)).rejects.toThrow(
      new FileRefused("Couldn't read this file"),
    )
  })

  it("can't read a corrupt directory", async () => {
    const bytes = await oneSheet([['Address']])
    await expect(parseXlsx(bytes.slice(0, -10))).rejects.toThrow(
      "Couldn't read this file",
    )
  })
})

describe('the size check', () => {
  const tooLarge = 'This file is too large. Save it as CSV.'

  it('refuses a deflated entry that declares more than 25 MB', async () => {
    const bytes = zipSync({ 'a.xml': new Uint8Array(MAX_UNZIPPED_BYTES + 1) })
    expect(bytes.length).toBeLessThan(MB)
    await expect(parseXlsx(bytes)).rejects.toThrow(tooLarge)
  })

  it('refuses a stored entry that declares nothing', async () => {
    const bytes = storedZipDeclaringZero(MAX_UNZIPPED_BYTES + 1)
    await expect(parseXlsx(bytes)).rejects.toThrow(tooLarge)
  })

  it('counts each entry on the same bytes', async () => {
    const bytes = storedZipDeclaringZero(MB, 26)
    expect(bytes.length).toBeLessThan(2 * MB)
    await expect(parseXlsx(bytes)).rejects.toThrow(tooLarge)
    // Under the limit, the same trick gets past the size check.
    await expect(parseXlsx(storedZipDeclaringZero(MB, 24))).rejects.toThrow(
      "Couldn't read this file",
    )
  })
})

describe('text Postgres cannot store', () => {
  it('replaces half a surrogate pair and keeps an emoji', async () => {
    const bytes = await xlsxFromXml([
      textCell('A1', 'Address_xD83C_') + textCell('B1', 'Notes'),
      textCell('A2', '1 A St_xD83C_') + textCell('B2', '😀 ok'),
      cell('A3', 't="str"><v>2 A St_x0000_</v>'),
    ])
    const [sheet] = (await parseXlsx(bytes)).sheets
    expect(sheet.rows.map((r) => r.cells)).toEqual([
      ['Address\uFFFD', 'Notes'],
      ['1 A St\uFFFD', '😀 ok'],
      ['2 A St', ''],
    ])
    for (const row of sheet.rows)
      for (const value of row.cells)
        expect(value).not.toMatch(/\0|\p{Surrogate}/u)
  })
})

describe('Excel error cells', () => {
  it.each([
    ['<c r="A1" t="e"><v>#N/A</v></c>', 'before and after nothing'],
    ['<c t="e" r="A1" s="0"><v>#N/A</v></c>', 'before r and s'],
    ['<c r="A1" s="0" t="e"><v>#N/A</v></c>', 'after r and s'],
    ["<c r='A1' t='e'><v>#N/A</v></c>", 'in single quotes'],
    ['<c r="A1" t="e"><f>NA()</f><v>#N/A</v></c>', 'with a formula'],
  ])('keeps the text of %s (%s)', async (xml) => {
    const [sheet] = (await parseXlsx(await xlsxFromXml([xml]))).sheets
    expect(sheet.rows[0].cells).toEqual(['#N/A'])
  })

  it('rewrites only cell types, not text that looks like one', async () => {
    const [sheet] = (
      await parseXlsx(
        await xlsxFromXml([
          textCell('A1', 't="e" &lt;c t="e"&gt;') + errorCell('B1', '#NAME?'),
        ]),
      )
    ).sheets
    expect(sheet.rows[0].cells).toEqual(['t="e" <c t="e">', '#NAME?'])
  })

  it('allows a namespace prefix, with a hyphen', () => {
    expect(errorsAsText('<x:c t="e">')).toBe('<x:c t="str">')
    expect(errorsAsText('<x-1:c r="A1" t="e">')).toBe('<x-1:c r="A1" t="str">')
    expect(errorsAsText('<col t="e"><c t="s">')).toBe('<col t="e"><c t="s">')
  })

  it.each([
    ['unclosed cells', '<c '.repeat(350_000)],
    ['a long name', `<${'a-'.repeat(500_000)}`],
    ['many names', '<a-b.c'.repeat(200_000)],
    ['one tag of t', `<c ${' t'.repeat(500_000)}`],
    ['one tag of spaces', `<c t${' '.repeat(1_000_000)}`],
  ])('stays fast on %s', (_, xml) => {
    const started = performance.now()
    errorsAsText(xml)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('stores the errors of mapped columns as problems', async () => {
    const bytes = await xlsxFromXml([
      textCell('A1', 'Address') +
        textCell('B1', 'Packages') +
        textCell('C1', 'Extra'),
      textCell('A2', '1 A St') + errorCell('B2', '#N/A'),
      errorCell('A3', '#REF!'),
      textCell('A4', '3 A St') + errorCell('C4', '#DIV/0!'),
    ])
    const [sheet] = (await parseXlsx(bytes)).sheets
    expect(judge(sheet)).toEqual(['Packages is #N/A', 'Address is #REF!', 'ok'])
    expect(sheet.rows[3].cells[2]).toBe('#DIV/0!')
  })

  it('counts rows below the data that hold only an error', async () => {
    const bytes = await xlsxFromXml([
      textCell('A1', 'Address') + textCell('B1', 'Packages'),
      textCell('A2', '1 A St'),
      errorCell('A3', '#REF!'),
      errorCell('B4', '#N/A'),
    ])
    const [sheet] = (await parseXlsx(bytes)).sheets
    expect(sheet.rowCount).toBe(4)
    expect(sourceRows(sheet)).toEqual([1, 2, 3, 4])
    expect(judge(sheet)).toEqual([
      'ok',
      'Address is #REF!',
      'Address is missing',
    ])
  })
})
