import { describe, expect, it } from 'vitest'

import { awayOn, compactDays, crewDays } from './availability-utils'
import type { TimeOff } from '#/integrations/teams/availability'

describe('compactDays', () => {
  it('writes runs of days, wrapping past Sunday', () => {
    expect(compactDays([1, 2, 3, 4, 5])).toBe('M-F')
    expect(compactDays([3, 4, 5, 6, 7])).toBe('W-Su')
    expect(compactDays([6, 7, 1])).toBe('Sa-M')
    expect(compactDays([1, 3, 5])).toBe('M, W, F')
    expect(compactDays([])).toBe('No days')
    expect(compactDays([1, 2, 3, 4, 5, 6, 7])).toBe('Every day')
  })
})

describe('crewDays', () => {
  it('uses the days most of the crew works, and names the rest', () => {
    const wsu = [3, 4, 5, 6, 7]
    expect(
      crewDays([
        { display_name: 'A', work_days: wsu },
        { display_name: 'B', work_days: wsu },
        { display_name: 'C', work_days: [1, 2, 3, 4, 5] },
      ]),
    ).toEqual({ label: 'W-Su', varies: ['C (M-F)'] })
    expect(crewDays([])).toBeNull()
  })
})

describe('awayOn', () => {
  const member = { id: 'm1', work_days: [1, 2, 3, 4, 5] }
  const off = (start: string, end: string): TimeOff =>
    ({
      member_id: 'm1',
      start_date: start,
      end_date: end,
      status: 'approved',
      kind: 'vacation',
    }) as TimeOff

  it('is null on a normal work day', () => {
    // 2026-12-02 is a Wednesday.
    expect(awayOn(member, '2026-12-02', undefined, [])).toBeNull()
  })

  it('gives the next work day after time off, skipping days off', () => {
    // Off Wed to Fri; the weekend isn't worked, so back Monday 12/07.
    expect(
      awayOn(member, '2026-12-02', undefined, [
        off('2026-12-02', '2026-12-04'),
      ]),
    ).toEqual({ state: 'vacation', returns: '2026-12-07' })
  })

  it('ignores a regular day off and a business closure', () => {
    // Saturday 12/05 isn't one of their work days.
    expect(awayOn(member, '2026-12-05', undefined, [])).toBeNull()
    const closedWednesdays = {
      wed: { closed: true, open: '08:00', close: '17:00' },
    } as unknown as Parameters<typeof awayOn>[2]
    expect(awayOn(member, '2026-12-02', closedWednesdays, [])).toBeNull()
  })
})
