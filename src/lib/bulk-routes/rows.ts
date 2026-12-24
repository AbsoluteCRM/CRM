/**
 * Turns one row of a file into a stop, or the reason it can't be one. The
 * preview and the server both call `mapRow`; the server's answer is stored.
 */
import { duplicateKey } from '#/lib/geo/address-key'
import { ROLE_LABELS } from './columns'
import {
  FIELD_LIMITS,
  MAX_IGNORED_CHARS,
  MAX_ROW_CHARS,
  charLength,
  cutChars,
} from './limits'
import type { Mapping, Role } from './columns'

export type Stop = {
  address_line1: string
  address_line2: string | null
  city: string | null
  region: string | null
  postal_code: string | null
  quantity: number
  service_minutes: number | null
  notes: string | null
  address_key: string
}

export type MappedRow = { ok: true; stop: Stop } | { ok: false; reason: string }

// The length keeps the reason within the 200 characters the database takes.
const EXCEL_ERROR = /^#(N\/A|GETTING_DATA|[A-Z][A-Z0-9_]{0,40}(\/0)?[!?])$/

class Problem extends Error {}

export function mapRow(
  cells: Array<string>,
  headers: Array<string>,
  mapping: Mapping,
  country: string,
): MappedRow {
  if (cells.slice(headers.length).some((cell) => cell.trim()))
    return { ok: false, reason: 'More columns than the header' }

  // The cell as received, and trimmed.
  function read(role: Role) {
    const column = mapping.roles.indexOf(role)
    const raw = column < 0 ? '' : (cells[column] ?? '')
    const value = raw.trim()
    if (EXCEL_ERROR.test(value))
      throw new Problem(`${ROLE_LABELS[role]} is ${value}`)
    return { raw, value }
  }

  function text(role: keyof typeof FIELD_LIMITS, fallback = '') {
    const { raw, value } = read(role)
    const result = value || fallback.trim()
    const max = FIELD_LIMITS[role]
    // The raw cell too: parsing may have cut it just after a space.
    if (charLength(raw) > max || charLength(result) > max) {
      const field = role === 'address' ? 'Street' : ROLE_LABELS[role]
      throw new Problem(
        `${field} is longer than ${max.toLocaleString('en-CA')} characters`,
      )
    }
    return result || null
  }

  try {
    const address = text('address')
    if (!address) throw new Problem('Address is missing')
    const unit = text('unit')
    const city = text('city', mapping.defaultCity)
    if (!city && mapping.roles.includes('city'))
      throw new Problem('City is missing')
    const region = text('region', mapping.defaultRegion)
    const postalCode = text('postal_code')

    const packages = read('quantity').value
    const quantity = packages === '' ? 1 : Number(packages)
    // "2.00" is a whole number too, as a spreadsheet may write it.
    if (!/^(\d+(\.0+)?)?$/.test(packages) || quantity > 10_000)
      throw new Problem('Packages must be a whole number from 0 to 10,000')

    const minutes = read('service_minutes').value
    if (
      minutes !== '' &&
      !(/^(\d+(\.\d*)?|\.\d+)$/.test(minutes) && Number(minutes) <= 480)
    )
      throw new Problem('Minutes must be a number from 0 to 480')

    const stop = {
      address_line1: address,
      address_line2: unit,
      city,
      region,
      postal_code: postalCode,
      quantity,
      service_minutes: minutes === '' ? null : Math.round(Number(minutes)),
      notes: text('notes'),
    }
    return {
      ok: true,
      stop: { ...stop, address_key: duplicateKey(stop, country) },
    }
  } catch (error) {
    if (error instanceof Problem) return { ok: false, reason: error.message }
    throw error
  }
}

/** The cells to send: an oversized row loses the tail of its ignored ones. */
export function packRow(cells: Array<string>, mapping: Mapping) {
  const total = cells.reduce((sum, cell) => sum + charLength(cell), 0)
  if (total <= MAX_ROW_CHARS) return cells
  return cells.map((cell, i) =>
    (mapping.roles[i] ?? 'ignore') === 'ignore'
      ? cutChars(cell, MAX_IGNORED_CHARS)
      : cell,
  )
}
