/** xlsx files for parsing tests. */
import { strToU8, unzipSync, zipSync } from 'fflate'
import writeXlsxFile from 'write-excel-file/node'

export type Value = string | number | boolean | Date | null

function toCell(value: Value) {
  if (value === null) return null
  if (value instanceof Date)
    return { value, type: Date, format: 'yyyy-mm-dd' as const }
  if (typeof value === 'number') return { value, type: Number }
  if (typeof value === 'boolean') return { value, type: Boolean }
  return { value, type: String }
}

export async function xlsx(
  sheets: Array<{ name: string; rows: Array<Array<Value>> }>,
) {
  const buffer = await writeXlsxFile(
    sheets.map(({ name, rows }) => ({
      sheet: name,
      data: rows.map((row) => row.map(toCell)),
    })),
  ).toBuffer()
  return new Uint8Array(buffer)
}

/** A cell as XML. `rest` is everything from the attributes on. */
export const cell = (ref: string, rest: string) => `<c r="${ref}" ${rest}</c>`
export const textCell = (ref: string, text: string) =>
  cell(ref, `t="inlineStr"><is><t>${text}</t></is>`)
export const errorCell = (ref: string, error: string) =>
  cell(ref, `t="e"><v>${error}</v>`)

/**
 * A one-sheet file with the given rows of cell XML, for cells that
 * `write-excel-file` can't write.
 */
export async function xlsxFromXml(rows: Array<string>) {
  const files = unzipSync(await xlsx([{ name: 'Sheet1', rows: [['x']] }]))
  files['xl/worksheets/sheet1.xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `<sheetData>${rows.map((row, i) => `<row r="${i + 1}">${row}</row>`).join('')}</sheetData>` +
      '</worksheet>',
  )
  return zipSync(files)
}

// Zip record signatures and the offset of the uncompressed size in each.
const LOCAL = { signature: 0x04034b50, size: 22 }
const CENTRAL = { signature: 0x02014b50, size: 24 }
const END_LENGTH = 22

/**
 * A stored (uncompressed) entry that claims to unpack to nothing. With
 * `entries`, the directory lists the same bytes that many times.
 */
export function storedZipDeclaringZero(length: number, entries = 1) {
  const zip = zipSync({ 'a.xml': [new Uint8Array(length), { level: 0 }] })
  const view = new DataView(zip.buffer, zip.byteOffset)
  const end = zip.length - END_LENGTH
  const start = view.getUint32(end + 16, true)
  if (view.getUint32(0, true) !== LOCAL.signature)
    throw new Error('No local header')
  if (view.getUint32(start, true) !== CENTRAL.signature)
    throw new Error('No directory')
  view.setUint32(LOCAL.size, 0, true)
  view.setUint32(start + CENTRAL.size, 0, true)

  const record = zip.subarray(start, end)
  const result = new Uint8Array(start + record.length * entries + END_LENGTH)
  result.set(zip.subarray(0, start))
  for (let i = 0; i < entries; i++)
    result.set(record, start + record.length * i)
  result.set(zip.subarray(end), result.length - END_LENGTH)
  const out = new DataView(result.buffer)
  const newEnd = result.length - END_LENGTH
  out.setUint16(newEnd + 8, entries, true)
  out.setUint16(newEnd + 10, entries, true)
  out.setUint32(newEnd + 12, record.length * entries, true)
  return result
}
