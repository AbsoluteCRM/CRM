/** What the chosen file would import, as the preview shows it. */
import { headersOf } from '#/lib/bulk-routes/columns'
import { MAX_COLUMNS, MAX_ROWS } from '#/lib/bulk-routes/limits'
import { mapRow } from '#/lib/bulk-routes/rows'
import type { Mapping, Role } from '#/lib/bulk-routes/columns'
import type { ParsedFile } from '#/lib/bulk-routes/parse'

export type PreviewFilter = 'first' | 'problems' | 'duplicates'

export type Loaded = {
  fileName: string
  isCsv: boolean
  parsed: ParsedFile
  /** A separator from a `sep=` line that the menu wouldn't otherwise list. */
  other: string | null
  sheet: number
  header: boolean
  roles: Array<Role>
  filter: PreviewFilter
  shown: number
}

export type Details = {
  name: string
  /** A typed name stays when another file is chosen. */
  named: boolean
  date: string
  country: string
  city: string
  region: string
}

export function preview(loaded: Loaded, details: Details) {
  const sheet = loaded.parsed.sheets[loaded.sheet]
  const headers = headersOf(sheet.rows, loaded.header)
  const mapping: Mapping = {
    roles: headers.map((_, i) => loaded.roles[i] ?? 'ignore'),
    defaultCity: details.city,
    defaultRegion: details.region,
  }
  const rows = sheet.rows.slice(loaded.header ? 1 : 0)
  // Parsing keeps only some rows of a long sheet, but counts them all.
  const rowCount = Math.max(0, sheet.rowCount - (loaded.header ? 1 : 0))

  const first = new Map<string, number>()
  const stops = rows.map((row) => {
    const result = mapRow(row.cells, headers, mapping, details.country)
    if (!result.ok) return { ...row, reason: result.reason, duplicateOf: null }
    const duplicateOf = first.get(result.stop.address_key) ?? null
    if (duplicateOf === null) first.set(result.stop.address_key, row.sourceRow)
    return { ...row, reason: null, duplicateOf }
  })
  const problems = stops.filter((stop) => stop.reason !== null)
  const duplicates = stops.filter((stop) => stop.duplicateOf !== null)

  const limit =
    rowCount > MAX_ROWS
      ? `${rowCount.toLocaleString('en-CA')} rows. The limit is ${MAX_ROWS.toLocaleString('en-CA')}.`
      : sheet.width > MAX_COLUMNS
        ? `${sheet.width.toLocaleString('en-CA')} columns. The limit is ${MAX_COLUMNS}.`
        : null
  // Rows are only judged when all of them can be, with an address to find.
  const judged = !limit && mapping.roles.includes('address')

  return {
    headers,
    mapping,
    rowCount,
    stops,
    problems,
    duplicates,
    ready: stops.length - problems.length,
    limit,
    judged,
  }
}

export type Preview = ReturnType<typeof preview>
