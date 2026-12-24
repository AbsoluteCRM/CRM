import { describe, expect, it } from 'vitest'

import { charLength, cleanText, cutChars } from './limits'

describe('charLength and cutChars', () => {
  it('counts code points', () => {
    expect(charLength('a😀b')).toBe(3)
    expect(cutChars('a😀b', 2)).toBe('a😀')
    expect(cutChars('ab', 2)).toBe('ab')
  })
})

describe('cleanText', () => {
  it('removes NUL', () => {
    expect(cleanText('a\0b\0')).toBe('ab')
  })

  it('replaces half a surrogate pair', () => {
    expect(cleanText('bad\uD83Cend')).toBe('bad\uFFFDend')
    expect(cleanText('\uDC00\uD83C')).toBe('\uFFFD\uFFFD')
  })

  it('leaves a whole pair alone', () => {
    expect(cleanText('ok 😀')).toBe('ok 😀')
  })
})
