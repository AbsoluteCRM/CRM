import type { ClientRow } from '#/integrations/clients/clients'

type RequestSearchRow = {
  id: string
  contact_name: string
  address: string
  services: Array<{ name: string }>
}

export type SearchResult = {
  kind: 'client' | 'request'
  id: string
  title: string
  sub: string
}

/** Up to five clients then five requests matching the text (two characters or more). */
export function searchResults(
  query: string,
  clients: Array<
    Pick<
      ClientRow,
      'id' | 'display_name' | 'phone' | 'email' | 'billing_address_line1'
    >
  >,
  requests: Array<RequestSearchRow>,
): Array<SearchResult> {
  const needle = query.trim().toLowerCase()
  if (needle.length < 2) return []
  const clientHits: Array<SearchResult> = []
  for (const c of clients) {
    const addr = c.billing_address_line1 ?? ''
    if (
      `${c.display_name} ${c.phone ?? ''} ${c.email ?? ''} ${addr}`
        .toLowerCase()
        .includes(needle)
    ) {
      clientHits.push({
        kind: 'client',
        id: c.id,
        title: c.display_name,
        sub: addr || (c.email ?? ''),
      })
    }
  }
  const requestHits: Array<SearchResult> = []
  for (const r of requests) {
    if (
      `${r.contact_name} ${r.address}`.toLowerCase().includes(needle) ||
      r.services.some((s) => s.name.toLowerCase().includes(needle))
    ) {
      requestHits.push({
        kind: 'request',
        id: r.id,
        title: r.contact_name,
        sub: r.services.map((s) => s.name).join(', ') || r.address,
      })
    }
  }
  return [...clientHits.slice(0, 5), ...requestHits.slice(0, 5)]
}
