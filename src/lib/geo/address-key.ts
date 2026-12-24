/**
 * Address normalization, shared by the server's geocoding and the browser's
 * bulk route preview, so nothing here may depend on Node.
 */
import type { AddressInput } from '#/server/geo/types'

function clean(value: string | null | undefined) {
  return (value ?? '')
    .toLowerCase()
    .replace(/[.,#;:'"()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// The fields that move the point, normalized. Used for the cache key and for
// "did the address change". `line2` is excluded on purpose.
export function normalizeAddress(address: AddressInput) {
  return [
    clean(address.line1),
    clean(address.city),
    clean(address.region),
    clean(address.postalCode).replace(/\s+/g, ''),
    clean(address.country),
  ].join('|')
}

/** Two units in one building are two stops, so the key keeps the unit. */
export function duplicateKey(
  stop: {
    address_line1: string
    address_line2: string | null
    city: string | null
    region: string | null
    postal_code: string | null
  },
  country: string,
) {
  const address = normalizeAddress({
    line1: stop.address_line1,
    city: stop.city ?? '',
    region: stop.region,
    postalCode: stop.postal_code,
    country,
  })
  return `${address}|${clean(stop.address_line2)}`
}
