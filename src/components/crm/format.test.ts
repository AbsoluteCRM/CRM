import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  addDays,
  diffDays,
  fmtDate,
  fmtLongDate,
  fmtPhone,
  fmtWeekday,
  parseDate,
  previousMonthToDate,
  relativeTime,
  startOfMonth,
  startOfWeek,
  todayISO,
  toISODate,
} from './format'

/** Runs the rest of the test in `zone`, checked by its offset on 1 January. */
function inZone(zone: string, januaryOffset: number) {
  vi.stubEnv('TZ', zone)
  expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(januaryOffset)
}

// Denver rather than Edmonton: Alberta stops changing its clocks in 2026, and
// whether a runtime knows that depends on its time zone data.
const denver = () => inZone('America/Denver', 420)

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

test('fmtPhone adds brackets to North American numbers', () => {
  expect(fmtPhone('403-555-0142')).toBe('(403) 555-0142')
  expect(fmtPhone('4035550142')).toBe('(403) 555-0142')
  expect(fmtPhone('+1 403.555.0142')).toBe('+1 (403) 555-0142')
  expect(fmtPhone('555-0142')).toBe('555-0142')
  expect(fmtPhone('+44 20 7946 0958')).toBe('+44 20 7946 0958')
})

test('previousMonthToDate stays inside the previous month', () => {
  expect(previousMonthToDate('2026-12-10')).toEqual({
    from: '2026-11-01',
    to: '2026-11-10',
  })
  // 31 December against a 30-day November: the whole of November.
  expect(previousMonthToDate('2026-12-31')).toEqual({
    from: '2026-11-01',
    to: '2026-11-30',
  })
  // 30 March against a 28-day February.
  expect(previousMonthToDate('2026-03-30')).toEqual({
    from: '2026-02-01',
    to: '2026-02-28',
  })
  expect(previousMonthToDate('2026-01-15')).toEqual({
    from: '2025-12-01',
    to: '2025-12-15',
  })
})

test('previousMonthToDate clamps to the end of a shorter month', () => {
  expect(previousMonthToDate('2026-03-31')).toEqual({
    from: '2026-02-01',
    to: '2026-02-28',
  })
  expect(previousMonthToDate('2028-03-29')).toEqual({
    from: '2028-02-01',
    to: '2028-02-29',
  })
})

describe('date helpers', () => {
  test('an invalid date stays NaN-NaN-NaN instead of throwing', () => {
    expect(addDays('2026-12-21', 999_999_999)).toBe('NaN-NaN-NaN')
    expect(addDays('', 1)).toBe('NaN-NaN-NaN')
  })

  test('a timestamp is read as its first ten characters, a local day', () => {
    denver()
    expect(toISODate(parseDate('2026-12-21T05:00:00Z'))).toBe('2026-12-21')
  })

  test('loose input rolls over, and a month alone is invalid', () => {
    expect(toISODate(parseDate('2026-02-30'))).toBe('2026-03-02')
    expect(toISODate(parseDate('2026-1-5'))).toBe('2026-01-05')
    expect(toISODate(parseDate('2026-02'))).toBe('NaN-NaN-NaN')
  })

  test('a year under 100 is read as 1900 plus the year', () => {
    expect(addDays('0002-12-21', 0)).toBe('1902-12-21')
  })

  test('startOfMonth is a text slice', () => {
    expect(startOfMonth('2026-12-21')).toBe('2026-12-01')
    expect(startOfMonth('2026-02')).toBe('2026-02-01')
    expect(startOfMonth('')).toBe('-01')
  })

  test('startOfWeek goes back to Monday', () => {
    // Sunday, Monday, and a Friday in the week that spans New Year.
    expect(startOfWeek('2026-12-20')).toBe('2026-12-14')
    expect(startOfWeek('2026-12-21')).toBe('2026-12-21')
    expect(startOfWeek('2027-01-01')).toBe('2026-12-28')
  })

  test('days are calendar days across daylight saving changes', () => {
    denver()
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08')
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09')
    expect(diffDays('2026-03-09', '2026-03-07')).toBe(2)
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02')
    expect(diffDays('2026-11-02', '2026-10-31')).toBe(2)
    expect(diffDays('2026-10-31', '2026-11-02')).toBe(-2)
  })

  test('a day with no midnight still counts as one day', () => {
    inZone('Africa/Cairo', -120)
    // Clocks jump from 00:00 to 01:00 on 24 April 2026.
    expect(new Date(2026, 3, 24).getHours()).toBe(1)
    expect(addDays('2026-04-23', 1)).toBe('2026-04-24')
    expect(addDays('2026-04-24', 1)).toBe('2026-04-25')
    expect(diffDays('2026-04-25', '2026-04-23')).toBe(2)
    expect(startOfWeek('2026-04-24')).toBe('2026-04-20')
  })

  test("todayISO is the browser's local day", () => {
    denver()
    vi.useFakeTimers()
    // 23:30 on 21 December in Denver, already the 22nd in UTC.
    vi.setSystemTime(new Date('2026-12-22T06:30:00Z'))
    expect(todayISO()).toBe('2026-12-21')
  })
})

describe('date text', () => {
  test('dates are written in en-CA', () => {
    expect(fmtDate('2026-12-21')).toBe('Dec 21')
    expect(fmtLongDate('2026-12-21')).toBe('Monday, December 21')
    expect(fmtWeekday('2026-12-21')).toBe('Mon')
    expect(fmtWeekday('2026-12-21', 'long')).toBe('Monday')
  })

  test('an invalid date reads Invalid Date', () => {
    expect(fmtDate('')).toBe('Invalid Date')
    expect(fmtLongDate('')).toBe('Invalid Date')
    expect(fmtWeekday('')).toBe('Invalid Date')
  })

  test('relativeTime steps from minutes to hours, days and a date', () => {
    denver()
    vi.useFakeTimers()
    const now = Date.parse('2026-12-21T19:00:00Z')
    vi.setSystemTime(now)
    const ago = (seconds: number) =>
      relativeTime(new Date(now - seconds * 1000).toISOString())
    expect(ago(29)).toBe('just now')
    expect(ago(30)).toBe('1m ago')
    expect(ago(59 * 60)).toBe('59m ago')
    expect(ago(60 * 60)).toBe('1h ago')
    expect(ago(23 * 3600)).toBe('23h ago')
    expect(ago(24 * 3600)).toBe('1d ago')
    expect(ago(6 * 86_400)).toBe('6d ago')
    expect(ago(7 * 86_400)).toBe('Dec 14')
  })
})
