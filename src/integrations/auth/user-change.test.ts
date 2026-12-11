import { describe, expect, it, vi } from 'vitest'

import { createUserChangeTracker } from './user-change'

describe('createUserChangeTracker', () => {
  it('clears on sign-out and on a different user, not on first lookup or same user', () => {
    const clear = vi.fn()
    const track = createUserChangeTracker(clear)
    track('a')
    track('a')
    expect(clear).not.toHaveBeenCalled()
    track(null)
    expect(clear).toHaveBeenCalledTimes(1)
    track('b')
    expect(clear).toHaveBeenCalledTimes(2)
    track('c')
    expect(clear).toHaveBeenCalledTimes(3)
  })

  it('does not clear when the first lookup finds nobody', () => {
    const clear = vi.fn()
    createUserChangeTracker(clear)(null)
    expect(clear).not.toHaveBeenCalled()
  })
})
