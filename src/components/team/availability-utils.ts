import { addDays, parseDate } from '#/components/crm/format'
import { WEEKDAYS } from '#/integrations/settings/schema'
import type { BusinessHours } from '#/integrations/settings/schema'
import type { TimeOff } from '#/integrations/teams/availability'
import type { TeamMember } from '#/integrations/teams/teams'

export type DayState =
  | 'available'
  | 'off_day'
  | 'closed'
  | 'sick'
  | 'vacation'
  | 'personal'
  | 'pending'

export const DAY_STATE_LABEL: Record<DayState, string> = {
  available: 'Working',
  off_day: 'Day off',
  closed: 'Business closed',
  sick: 'Sick',
  vacation: 'Vacation',
  personal: 'Personal',
  pending: 'Request pending',
}

export const DAY_STATE_STYLE: Record<DayState, string> = {
  available: 'bg-(--lime-200) text-(--leaf-900)',
  off_day: 'bg-(--cream-2) text-(--ink-3)',
  // Darker than a personal day off, so a shop-wide closure stands out.
  closed: 'bg-(--ink-3) text-white',
  sick: 'bg-(--clay-100) text-(--clay)',
  vacation: 'bg-(--sky-100) text-(--sky)',
  personal: 'bg-(--violet-100) text-(--violet)',
  pending:
    'bg-(--sun-100) text-(--sun) outline-1 outline-dashed outline-(--sun) -outline-offset-2',
}

export const KIND_LABEL: Record<TimeOff['kind'], string> = {
  sick: 'Sick',
  vacation: 'Vacation',
  personal: 'Personal',
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string) {
  return ((parseDate(date).getDay() + 6) % 7) + 1
}

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** Whether the business is open on that date's weekday (Settings → Hours). */
export function businessOpen(hours: BusinessHours | undefined, date: string) {
  if (!hours) return true
  return !hours[WEEKDAYS[isoWeekday(date) - 1]].closed
}

/** Days the business is open, as ISO weekdays. */
export function openWeekdays(hours: BusinessHours | undefined) {
  return [1, 2, 3, 4, 5, 6, 7].filter(
    (d) => !hours || !hours[WEEKDAYS[d - 1]].closed,
  )
}

/**
 * What a member's day looks like. Business closure wins, then approved time
 * off, then their weekly schedule. A pending request shows on a day they'd
 * otherwise work, so managers see what's waiting.
 */
export function dayState(
  member: Pick<TeamMember, 'id' | 'work_days'>,
  date: string,
  hours: BusinessHours | undefined,
  timeOff: Array<TimeOff>,
): DayState {
  if (!businessOpen(hours, date)) return 'closed'
  const mine = timeOff.filter(
    (t) =>
      t.member_id === member.id && t.start_date <= date && t.end_date >= date,
  )
  const approved = mine.find((t) => t.status === 'approved')
  if (approved) return approved.kind
  if (!member.work_days.includes(isoWeekday(date))) return 'off_day'
  if (mine.some((t) => t.status === 'pending')) return 'pending'
  return 'available'
}

export const hhmm = (t: string) => t.slice(0, 5)

/** "11/03" */
export const monthDay = (iso: string) =>
  `${iso.slice(5, 7)}/${iso.slice(8, 10)}`

const DAY_ABBR = ['M', 'T', 'W', 'Th', 'F', 'Sa', 'Su']

/**
 * ISO weekdays as short runs: [1..5] → "M-F", [3..7] → "W-Su",
 * [5,6,7,1] → "F-M" (wrapping past Sunday), [1,3,5] → "M, W, F".
 */
export function compactDays(days: Array<number>) {
  const on = new Set(days)
  if (on.size === 0) return 'No days'
  if (on.size === 7) return 'Every day'
  const prev = (d: number) => (d === 1 ? 7 : d - 1)
  const next = (d: number) => (d === 7 ? 1 : d + 1)
  const runs: Array<string> = []
  for (let d = 1; d <= 7; d++) {
    if (!on.has(d) || on.has(prev(d))) continue
    let end = d
    while (on.has(next(end))) end = next(end)
    runs.push(
      end === d ? DAY_ABBR[d - 1] : `${DAY_ABBR[d - 1]}-${DAY_ABBR[end - 1]}`,
    )
  }
  return runs.join(', ')
}

/**
 * A crew's working days, read from its members (it isn't stored on the
 * crew): the days most of them work. `varies` names anyone on other days.
 */
export function crewDays(
  members: Array<Pick<TeamMember, 'display_name' | 'work_days'>>,
) {
  if (members.length === 0) return null
  const counts = new Map<string, number>()
  for (const m of members) {
    const label = compactDays(m.work_days)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const [label] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
  return {
    label,
    varies: members
      .filter((m) => compactDays(m.work_days) !== label)
      .map((m) => `${m.display_name} (${compactDays(m.work_days)})`),
  }
}

/** Time off that keeps someone off the crew for the day. */
const AWAY_STATES = new Set<DayState>(['sick', 'vacation', 'personal'])

/**
 * Whether a member is out on `date` on approved time off (sick, vacation or
 * personal; a regular day off or a shop-wide closure doesn't count), and the
 * next day they work again.
 */
export function awayOn(
  member: Pick<TeamMember, 'id' | 'work_days'>,
  date: string,
  hours: BusinessHours | undefined,
  timeOff: Array<TimeOff>,
): { state: DayState; returns: string | null } | null {
  const state = dayState(member, date, hours, timeOff)
  if (!AWAY_STATES.has(state)) return null
  for (let i = 1; i <= 120; i++) {
    const d = addDays(date, i)
    const next = dayState(member, d, hours, timeOff)
    if (next === 'available' || next === 'pending') {
      return { state, returns: d }
    }
  }
  return { state, returns: null }
}
