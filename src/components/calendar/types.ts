import type { LonLat } from '#/lib/map/geo'

export type StopStatus = 'scheduled' | 'in-progress' | 'completed'

export interface RouteStop {
  id: string
  time: string
  customer: string
  address: string
  jobType: string
  status: StopStatus
  durationMinutes: number
  notes?: string
  /** The property's lon/lat; stops without one are listed under the map. */
  location?: LonLat | null
  /** Set when stops come from real crews; the calendar then shows one route per crew. */
  crew?: { id: string; name: string; color: string }
}

/** What the "Update" dialog can change on a stop. */
export interface StopUpdate {
  status: StopStatus
  date: string // yyyy-MM-dd
  time: string // HH:mm
  durationMinutes: number
  notes: string
}

export interface DayRoute {
  date: string
  stops: Array<RouteStop>
}
