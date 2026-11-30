/**
 * Route helpers for a crew's day. Positions are the properties' real lon/lat;
 * drive time is estimated from straight-line distance until the external
 * route optimizer (ADR 0006) gives road times. `optimizeOrder` is a
 * nearest-neighbour stand-in for that optimizer.
 */
import { fromMinutes, toMinutes } from './format'
import type { LonLat } from '#/lib/map/geo'
import type { JobRow } from '#/integrations/jobs/model'

/** Demo-only bounding boxes that map the mock store's 0-100 grid onto a city. */
const CITY_FRAMES: Record<
  string,
  { west: number; east: number; north: number; south: number } | undefined
> = {
  Calgary: { west: -114.25, east: -113.94, north: 51.16, south: 50.92 },
  Edmonton: { west: -113.64, east: -113.36, north: 53.62, south: 53.45 },
}

/** Lon/lat for a demo grid position in `city` (mock data only). */
export function demoLonLat(
  city: string,
  p: { x: number; y: number },
): LonLat | null {
  const f = CITY_FRAMES[city]
  if (!f) return null
  const round = (n: number) => Math.round(n * 1e5) / 1e5
  return {
    lon: round(f.west + (p.x / 100) * (f.east - f.west)),
    lat: round(f.north - (p.y / 100) * (f.north - f.south)),
  }
}

/** The mock store's demo yard, at grid position (48, 56). */
export const DEPOT = { x: 48, y: 56 }

/** The demo yard for an org in `city` (mock data only). */
export function depotLonLat(city: string): LonLat | null {
  return demoLonLat(city, DEPOT)
}

/** Kilometres between two points (haversine). */
export function distanceKm(a: LonLat, b: LonLat) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

/**
 * Estimated minutes of driving between two points: city streets wind about
 * 30% longer than a straight line, at about 40 km/h, plus a few minutes to
 * park and unload. Null when either point is unknown.
 */
export function driveMinutes(a: LonLat | null, b: LonLat | null) {
  if (!a || !b) return null
  return Math.round(3 + ((distanceKm(a, b) * 1.3) / 40) * 60)
}

export interface RouteStop {
  job: JobRow
  /** Minutes from the previous stop (or the yard); null when unknown. */
  driveFromPrev: number | null
  /** HH:MM planned arrival. */
  eta: string
}

/** A crew's stops in route order: by stop sequence, then by start time. */
export function buildRoute(
  rows: Array<JobRow>,
  yard: LonLat | null,
): Array<RouteStop> {
  const ordered = [...rows].sort(
    (a, b) =>
      (a.sequence ?? Infinity) - (b.sequence ?? Infinity) ||
      a.start.localeCompare(b.start),
  )
  let prev = yard
  return ordered.map((job) => {
    const stop = {
      job,
      driveFromPrev: driveMinutes(prev, job.location),
      eta: job.eta ?? job.start,
    }
    prev = job.location ?? prev
    return stop
  })
}

/**
 * Nearest-neighbour order from the yard (or the earliest stop when there is
 * no yard), with arrival times packed back to back but never before a
 * stop's arrival window opens. Stops without a location go last.
 */
export function optimizeOrder(
  rows: Array<JobRow>,
  yard: LonLat | null,
  dayStart = '08:00',
): Array<{ id: string; eta: string }> {
  const placed = rows.filter((r) => r.location)
  const unplaced = rows.filter((r) => !r.location)
  const earliest = [...rows]
    .sort((a, b) => a.start.localeCompare(b.start))
    .at(0)
  let pos: LonLat | null = yard ?? earliest?.location ?? null
  let cursor = Math.min(
    toMinutes(dayStart),
    earliest ? toMinutes(earliest.start) : Infinity,
  )
  const out: Array<{ id: string; eta: string }> = []
  const visit = (row: JobRow, drive: number) => {
    cursor = Math.max(cursor + drive, toMinutes(row.start))
    cursor = Math.ceil(cursor / 5) * 5
    out.push({ id: row.id, eta: fromMinutes(cursor) })
    cursor += row.durationMinutes
  }
  while (placed.length) {
    let best = 0
    let bestD = Infinity
    placed.forEach((r, i) => {
      const d = driveMinutes(pos, r.location) ?? 0
      if (d < bestD) {
        bestD = d
        best = i
      }
    })
    const [row] = placed.splice(best, 1)
    visit(row, out.length || yard ? bestD : 0)
    pos = row.location
  }
  for (const row of unplaced) visit(row, 15)
  return out
}

/** Total estimated driving, including the trip back to the yard. */
export function totalDrive(stops: Array<RouteStop>, yard: LonLat | null) {
  if (!stops.length) return 0
  const last = [...stops].reverse().find((s) => s.job.location)
  const back = driveMinutes(last?.job.location ?? null, yard) ?? 0
  return stops.reduce((s, x) => s + (x.driveFromPrev ?? 0), 0) + back
}
