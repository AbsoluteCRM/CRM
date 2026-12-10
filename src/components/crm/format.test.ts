import { expect, test } from 'vitest'
import { fmtPhone, previousMonthToDate } from './format'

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
