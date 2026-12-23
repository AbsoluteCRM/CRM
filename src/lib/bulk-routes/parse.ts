/** Reads a CSV or xlsx file into sheets of text cells. */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import Papa from 'papaparse'
import readXlsx from 'read-excel-file/universal-single-thread'

import {
  MAX_CELL_CHARS,
  MAX_COLUMNS,
  MAX_ROWS,
  MAX_UNZIPPED_BYTES,
  cleanText,
  cutChars,
} from './limits'
import { separatorOf, sepLine } from './separator'

export type ParsedRow = {
  /** The row in the user's file, blank rows and header included. */
  sourceRow: number
  cells: Array<string>
}

export type ParsedSheet = {
  name: string
  /** The rows that aren't blank, at most `MAX_ROWS` and a header. */
  rows: Array<ParsedRow>
  /** How many rows of the whole sheet aren't blank. */
  rowCount: number
  /** The last column with content, which may be past `MAX_COLUMNS`. */
  width: number
}

export type ParsedFile = {
  /** The one used, or null for xlsx. */
  separator: string | null
  sheets: Array<ParsedSheet>
}

/** A file that can't be used. The message is for the user. */
export class FileRefused extends Error {}

export const UNREADABLE = "Couldn't read this file"
const EMPTY = 'This file is empty'

function toText(value: unknown) {
  if (value === null || value === undefined) return ''
  let text: string
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    text = value.toISOString().slice(0, 10)
  // As Excel writes it, so the same table reads the same from a CSV.
  else if (typeof value === 'boolean') text = value ? 'TRUE' : 'FALSE'
  else text = String(value)
  return cutChars(cleanText(text).trim(), MAX_CELL_CHARS)
}

/** `firstRow` is the file row that `table` starts at. */
function toSheet(
  name: string,
  table: Array<Array<unknown>>,
  firstRow = 1,
): ParsedSheet {
  const rows: Array<ParsedRow> = []
  let rowCount = 0
  let width = 0
  table.forEach((values, index) => {
    const cells = values.map(toText)
    let last = cells.length
    while (last > 0 && !cells[last - 1]) last--
    if (!last) return
    rowCount++
    width = Math.max(width, last)
    if (rows.length <= MAX_ROWS)
      rows.push({
        sourceRow: firstRow + index,
        cells: cells.slice(0, MAX_COLUMNS),
      })
  })
  const columns = Math.min(width, MAX_COLUMNS)
  for (const row of rows) row.cells = row.cells.slice(0, columns)
  return { name: cleanText(name), rows, rowCount, width }
}

function toFile(
  separator: string | null,
  sheets: Array<ParsedSheet>,
): ParsedFile {
  if (sheets.every((sheet) => sheet.rowCount === 0))
    throw new FileRefused(EMPTY)
  return { separator, sheets }
}

export function parseCsv(bytes: Uint8Array, separator?: string): ParsedFile {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new FileRefused('Save the file as CSV UTF-8')
  }
  const said = sepLine(text)
  const delimiter = separator ?? separatorOf(text)
  const { data } = Papa.parse<Array<string>>(said ? said.rest : text, {
    delimiter,
  })
  return toFile(delimiter, [toSheet('', data, said ? 2 : 1)])
}

/**
 * The reader returns an Excel error cell as empty. As a text formula result it
 * returns what Excel stored, such as "#N/A". `[^<>]` keeps a hostile file fast.
 */
export function errorsAsText(xml: string) {
  return xml.replace(
    /(<(?:[\w.-]+:)?c(?=\s)[^<>]*?\st\s*=\s*)(["'])e\2/g,
    '$1"str"',
  )
}

/** Refuses a file that would unpack to too much, without unpacking it. */
function checkSize(bytes: Uint8Array) {
  let total = 0
  unzipSync(bytes, {
    // A deflated entry unpacks to `originalSize`, a stored one to `size`.
    filter: (file) => {
      total += Math.max(file.size, file.originalSize)
      return false
    },
  })
  if (total > MAX_UNZIPPED_BYTES)
    throw new FileRefused('This file is too large. Save it as CSV.')
}

function withErrorsAsText(bytes: Uint8Array) {
  const files = unzipSync(bytes, {
    filter: (file) => /\.(xml|rels)$/.test(file.name),
  })
  for (const [name, content] of Object.entries(files)) {
    const xml = strFromU8(content)
    const changed = errorsAsText(xml)
    if (changed !== xml) files[name] = strToU8(changed)
  }
  return zipSync(files, { level: 0 })
}

export async function parseXlsx(bytes: Uint8Array): Promise<ParsedFile> {
  if (!bytes.length) throw new FileRefused(EMPTY)
  try {
    checkSize(bytes)
    const sheets = await readXlsx(withErrorsAsText(bytes))
    return toFile(
      null,
      sheets.map(({ sheet, data }) => toSheet(sheet, data)),
    )
  } catch (error) {
    if (error instanceof FileRefused) throw error
    throw new FileRefused(UNREADABLE)
  }
}
