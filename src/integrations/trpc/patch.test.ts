import { describe, expect, it } from 'vitest'

import { blankToNull, hasChanges } from './patch'

describe('hasChanges', () => {
  const check = hasChanges('id')
  it('ignores the id and undefined fields', () => {
    expect(check({ id: 'x' })).toBe(false)
    expect(check({ id: 'x', name: undefined })).toBe(false)
  })
  it('counts null and blank as changes', () => {
    expect(check({ id: 'x', name: null })).toBe(true)
    expect(check({ id: 'x', name: '' })).toBe(true)
  })
})

describe('blankToNull', () => {
  it.each([
    [undefined, undefined],
    ['', null],
    [null, null],
    ['Van 2', 'Van 2'],
  ])('%j becomes %j', (input, expected) => {
    expect(blankToNull(input)).toBe(expected)
  })
})
