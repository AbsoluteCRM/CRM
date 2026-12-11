/**
 * Shapes and pure helpers for jobs, shared by the `jobs` tRPC router and the
 * screens. A row on the Jobs page is one **visit** (one trip on one day),
 * labelled with its job's number; see docs/database/tables/jobs-visits.md.
 * Nothing here talks to Supabase, so it is safe to import anywhere.
 */
import type { LonLat } from '#/lib/map/geo'
import type { Database } from '#/types/database'

export type VisitStatus = Database['public']['Enums']['visit_status']
export type InvoiceStatus = Database['public']['Enums']['invoice_status']
export type RouteStatus = Database['public']['Enums']['route_status']

/**
 * What the screens show. `scheduled` is a visit with no crew yet and
 * `assigned` one on a crew's route; the rest are `visit_status` values.
 */
export type JobStatus =
  | 'scheduled'
  | 'assigned'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'skipped'
  | 'no_show'

export interface JobService {
  id: string | null
  name: string
  color: string | null
}

export interface JobInvoice {
  id: string
  number: string
  status: InvoiceStatus
  balanceCents: number
}

export interface JobRow {
  /** The visit's id. */
  id: string
  jobId: string
  /** The job's number, e.g. `J-1004`. Recurring jobs share it across visits. */
  number: string
  title: string
  kind: 'one_off' | 'recurring'
  /** Null for workers, who read through `worker_route_stops`. */
  clientId: string | null
  clientName: string
  clientPhone: string | null
  propertyId: string
  address: string
  city: string
  region: string | null
  location: LonLat | null
  accessNotes: string | null
  lotSizeSqft: number | null
  /** YYYY-MM-DD in the company's timezone. */
  date: string
  /** HH:MM, the start of the arrival window. */
  start: string
  durationMinutes: number
  status: JobStatus
  crewId: string | null
  routeId: string | null
  sequence: number | null
  /** HH:MM planned arrival on the route, when planned. */
  eta: string | null
  services: Array<JobService>
  /** One visit's price; null when the caller may not see revenue. */
  priceCents: number | null
  /** The job's instructions, shown to the crew on every visit. */
  notes: string
  completionNotes: string
  invoice: JobInvoice | null
}

export interface JobCrew {
  id: string
  name: string
  color: string | null
  vehicle: string | null
  /** The crew's yard, when it has one. */
  yard: LonLat | null
  /** The default roster (`crew_members`). */
  memberIds: Array<string>
  leadId: string | null
  /** When the crew was disabled: it takes no new work. */
  disabledAt: string | null
}

export interface JobMember {
  id: string
  name: string
  color: string | null
}

export interface JobRoute {
  id: string
  crewId: string
  date: string
  status: RouteStatus
  /** Who is actually on the truck that day (`route_members`). */
  memberIds: Array<string>
}

export interface JobBoard {
  rows: Array<JobRow>
  crews: Array<JobCrew>
  members: Array<JobMember>
  routes: Array<JobRoute>
  myCrewId: string | null
  /** The signed-in member's rating, when one is recorded. */
  myRating: number | null
}

export function uiStatus(status: VisitStatus, routed: boolean): JobStatus {
  if (status === 'scheduled' || status === 'unscheduled') {
    return routed ? 'assigned' : 'scheduled'
  }
  return status
}

/** Whether a visit can still be started, completed, moved or cancelled. */
export function isOpen(status: JobStatus) {
  return (
    status === 'scheduled' || status === 'assigned' || status === 'in_progress'
  )
}

const pad = (n: number) => String(n).padStart(2, '0')

/** An instant as the date and HH:MM wall-clock time in `timezone`. */
export function localDateTime(iso: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? '00'
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  }
}

/** The instant (ISO, UTC) of a wall-clock date and HH:MM time in `timezone`. */
export function zonedInstant(date: string, time: string, timezone: string) {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const wall = Date.UTC(y, m - 1, d, hh, mm)
  // How far the zone's wall clock is ahead of UTC at instant `t`.
  const offset = (t: number) => {
    const l = localDateTime(new Date(t).toISOString(), timezone)
    const [ly, lm, ld] = l.date.split('-').map(Number)
    const [lh, lmin] = l.time.split(':').map(Number)
    return Date.UTC(ly, lm - 1, ld, lh, lmin) - t
  }
  let t = wall - offset(wall)
  t = wall - offset(t)
  return new Date(t).toISOString()
}

export function addMinutesISO(iso: string, minutes: number) {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString()
}

export function shiftDate(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/**
 * A PostGIS point as PostgREST returns it (hex EWKB, e.g. a crew's
 * `default_start_location`), or null for anything else.
 */
export function parsePoint(value: unknown): LonLat | null {
  if (typeof value !== 'string' || !/^[0-9a-fA-F]+$/.test(value)) return null
  if (value.length < 42) return null
  const bytes = new Uint8Array(value.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16)
  }
  const view = new DataView(bytes.buffer)
  const little = bytes[0] === 1
  const type = view.getUint32(1, little)
  if ((type & 0xff) !== 1) return null
  const offset = type & 0x20000000 ? 9 : 5
  if (bytes.length < offset + 16) return null
  const lon = view.getFloat64(offset, little)
  const lat = view.getFloat64(offset + 8, little)
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  if (Math.abs(lon) > 180 || Math.abs(lat) > 90) return null
  return { lon, lat }
}

/** End time (HH:MM) of a row. */
export function rowEnd(row: Pick<JobRow, 'start' | 'durationMinutes'>) {
  const [h, m] = row.start.split(':').map(Number)
  const end = Math.min(h * 60 + m + row.durationMinutes, 24 * 60 - 1)
  return `${pad(Math.floor(end / 60))}:${pad(end % 60)}`
}

/** Service names, joined for a table cell. */
export function serviceNames(row: Pick<JobRow, 'services' | 'title'>) {
  return row.services.length
    ? row.services.map((s) => s.name).join(', ')
    : row.title
}

/**
 * Crews a visit can be assigned to: crews with members that aren't disabled
 * (they take no new work). The visit's current crew always stays listed so a
 * select showing it never goes blank.
 */
export function pickableCrews(
  crews: Array<JobCrew>,
  currentCrewId: string | null,
) {
  return crews.filter(
    (c) =>
      c.id === currentCrewId ||
      (c.memberIds.length > 0 && c.disabledAt === null),
  )
}

/**
 * Same-crew visits on the same day whose time slots overlap. Keyed by visit
 * id; each message names the other job.
 */
export function detectConflicts(rows: Array<JobRow>, crews: Array<JobCrew>) {
  const out = new Map<string, Array<{ message: string }>>()
  const crewName = (id: string) =>
    crews.find((c) => c.id === id)?.name ?? 'the crew'
  const toMin = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number)
    return h * 60 + m
  }
  const groups = new Map<string, Array<JobRow>>()
  for (const r of rows) {
    if (!r.crewId || !isOpen(r.status)) continue
    const key = `${r.crewId}|${r.date}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  for (const list of groups.values()) {
    for (const a of list) {
      for (const b of list) {
        if (a.id === b.id) continue
        const a0 = toMin(a.start)
        const b0 = toMin(b.start)
        if (a0 < b0 + b.durationMinutes && b0 < a0 + a.durationMinutes) {
          out.set(a.id, [
            ...(out.get(a.id) ?? []),
            {
              message: `Overlaps ${b.number} (${b.clientName}) for ${crewName(a.crewId!)}.`,
            },
          ])
        }
      }
    }
  }
  return out
}
