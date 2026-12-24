/** What each column of an address file is, guessed from its header. */
import { MAX_HEADER_CHARS, cutChars } from './limits'

export const ROLES = [
  'address',
  'unit',
  'city',
  'region',
  'postal_code',
  'quantity',
  'service_minutes',
  'notes',
  'ignore',
] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABELS: Record<Role, string> = {
  address: 'Address',
  unit: 'Unit',
  city: 'City',
  region: 'Province',
  postal_code: 'Postal code',
  quantity: 'Packages',
  service_minutes: 'Minutes',
  notes: 'Notes',
  ignore: 'Ignore',
}

export type Mapping = {
  /** One per column. Each role but `ignore` is used at most once. */
  roles: Array<Role>
  defaultCity: string
  defaultRegion: string
}

// Compared with case, spaces and punctuation removed.
const STREET_HEADERS = ['street', 'address1', 'addressline1', 'line1']
const FULL_ADDRESS_HEADERS = [
  'address',
  'addresses',
  'fulladdress',
  'streetaddress',
  'deliveryaddress',
  'mailingaddress',
  'siteaddress',
  'addr',
]
const HEADERS: Record<Exclude<Role, 'address' | 'ignore'>, Array<string>> = {
  unit: ['unit', 'apt', 'apartment', 'suite', 'address2', 'addressline2'],
  city: ['city', 'town', 'municipality'],
  region: ['province', 'prov', 'state', 'region'],
  postal_code: ['postalcode', 'postal', 'postcode', 'zip', 'zipcode'],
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
    'serviceminutes',
    'minutes',
    'servicetime',
    'stopminutes',
    'duration',
    'timeonsite',
  ],
  notes: ['notes', 'note', 'comments', 'instructions', 'deliverynotes'],
}

const normalized = (header: string) =>
  header.toLowerCase().replace(/[^a-z0-9]/g, '')

export function isAddressHeader(header: string) {
  const name = normalized(header)
  return STREET_HEADERS.includes(name) || FULL_ADDRESS_HEADERS.includes(name)
}

export function detectMapping(headers: Array<string>): Array<Role> {
  const names = headers.map(normalized)
  const roles: Array<Role> = headers.map(() => 'ignore')
  const firstOf = (synonyms: Array<string>) =>
    names.findIndex((name) => synonyms.includes(name))

  for (const [role, synonyms] of Object.entries(HEADERS)) {
    const column = firstOf(synonyms)
    if (column >= 0) roles[column] = role as Role
  }
  // Beside a City column the address is a street; without one, the whole thing.
  const preferred = roles.includes('city')
    ? [STREET_HEADERS, FULL_ADDRESS_HEADERS]
    : [FULL_ADDRESS_HEADERS, STREET_HEADERS]
  const address = preferred.map(firstOf).find((column) => column >= 0)
  if (address !== undefined) roles[address] = 'address'
  return roles
}

/** The column's letter, as Excel shows it: A, B, ... Z, AA. */
function columnLetter(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26))
  return index < 26 ? letter : columnLetter(Math.floor(index / 26) - 1) + letter
}

export function headersOf(
  rows: Array<{ cells: Array<string> }>,
  firstRowIsHeader: boolean,
) {
  // A CSV's heading keeps its own length, so a longer row is noticed.
  const named = firstRowIsHeader ? (rows[0]?.cells ?? []) : []
  const width = firstRowIsHeader
    ? named.length
    : rows.reduce((max, row) => Math.max(max, row.cells.length), 0)
  return Array.from(
    { length: width },
    (_, i) =>
      cutChars(named[i] ?? '', MAX_HEADER_CHARS) || `Column ${columnLetter(i)}`,
  )
}
