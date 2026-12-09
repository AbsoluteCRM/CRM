const SERVICE_COLUMNS = 'id, name, color'

export const REQUEST_SERVICES =
  `lead_service:services!requests_organization_id_service_id_fkey(${SERVICE_COLUMNS}), request_items!request_items_organization_id_request_id_fkey(service_id, position, service:services!request_items_organization_id_service_id_fkey(${SERVICE_COLUMNS}))` as const

type Service = { id: string; name: string; color: string | null }

export function requestedServices(request: {
  service_id: string
  lead_service: Service | null
  request_items: Array<{
    service_id: string
    position: number
    service: Service | null
  }>
}): Array<Service> {
  const unavailable = (id: string) => ({
    id,
    name: 'Service unavailable',
    color: null,
  })
  if (request.request_items.length === 0) {
    return [request.lead_service ?? unavailable(request.service_id)]
  }
  return [...request.request_items]
    .sort((a, b) => a.position - b.position)
    .map((item) => item.service ?? unavailable(item.service_id))
}
