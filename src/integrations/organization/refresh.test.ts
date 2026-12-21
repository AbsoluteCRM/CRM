import { describe, expect, it, vi } from 'vitest'

import {
  REFRESH_INTERVAL_MS,
  applyRefreshedMemberships,
  createForbiddenRefresher,
  isForbidden,
} from './refresh'

import type { Organization } from './organizations'

const forbidden = { data: { code: 'FORBIDDEN' } }
const errorEvent = (error: unknown) => ({
  type: 'updated',
  action: { type: 'error', error },
})

describe('createForbiddenRefresher', () => {
  it('refreshes on a FORBIDDEN error event', () => {
    const refresh = vi.fn().mockResolvedValue(undefined)
    createForbiddenRefresher(refresh)(errorEvent(forbidden))
    expect(refresh).toHaveBeenCalledOnce()
  })

  it.each([
    ['other error codes', errorEvent({ data: { code: 'NOT_FOUND' } })],
    ['plain errors', errorEvent(new Error('x'))],
    ['non-error actions', { type: 'updated', action: { type: 'success' } }],
    ['other event types', { type: 'added' }],
  ])('ignores %s', (_n, event) => {
    const refresh = vi.fn().mockResolvedValue(undefined)
    createForbiddenRefresher(refresh)(event)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('throttles to once per interval and not while running', async () => {
    let time = 1_000_000
    let finish!: () => void
    const refresh = vi.fn(() => new Promise<void>((r) => (finish = r)))
    const onEvent = createForbiddenRefresher(refresh, () => time)
    onEvent(errorEvent(forbidden))
    time += REFRESH_INTERVAL_MS + 1
    onEvent(errorEvent(forbidden))
    expect(refresh).toHaveBeenCalledTimes(1)
    finish()
    await Promise.resolve()
    await Promise.resolve()
    // The first run finished and the interval has passed: refresh again,
    // but a second event right after is throttled.
    onEvent(errorEvent(forbidden))
    expect(refresh).toHaveBeenCalledTimes(2)
    time += 1
    onEvent(errorEvent(forbidden))
    expect(refresh).toHaveBeenCalledTimes(2)
  })
})

describe('isForbidden', () => {
  it('reads the tRPC error code', () => {
    expect(isForbidden(forbidden)).toBe(true)
    expect(isForbidden({ data: null })).toBe(false)
    expect(isForbidden(undefined)).toBe(false)
  })
})

describe('applyRefreshedMemberships', () => {
  const org = (id: string): Organization =>
    ({ id, name: id, role: 'admin', permissions: [] }) as never
  const base = {
    userId: 'u1',
    organizations: [org('a'), org('b')],
    activeId: 'a',
    isLoading: false,
    error: null as string | null,
  }

  it('applies new roles without touching isLoading', () => {
    const next = applyRefreshedMemberships(base, 'u1', [org('a')], null)
    expect(next.organizations).toEqual([org('a')])
    expect(next.isLoading).toBe(false)
  })

  it('returns the same state when nothing changed', () => {
    expect(
      applyRefreshedMemberships(base, 'u1', base.organizations, null),
    ).toBe(base)
  })

  it('picks another organization when the active one is gone', () => {
    const next = applyRefreshedMemberships(base, 'u1', [org('b')], null)
    expect(next.activeId).toBe('b')
  })

  it('clears an earlier load error on a successful refresh', () => {
    const failed = { ...base, organizations: [], activeId: null, error: 'boom' }
    const next = applyRefreshedMemberships(failed, 'u1', [org('a')], null)
    expect(next.error).toBeNull()
    expect(next.activeId).toBe('a')
  })

  it('ignores a refresh for another user', () => {
    expect(applyRefreshedMemberships(base, 'u2', [org('a')], null)).toBe(base)
  })
})
