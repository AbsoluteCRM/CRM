import { describe, expect, it } from 'vitest'

import { createRaiseMatcher, formatToPattern } from './match'

const matches = createRaiseMatcher([
  { sqlstate: '55000', format: 'only a sent quote can be pulled back' },
  { sqlstate: '55000', format: 'this visit is already %' },
  { sqlstate: '22023', format: 'route has % stops, at most % allowed' },
  { sqlstate: '22023', format: 'stop sequences must be 1..n' },
  { sqlstate: '22023', format: 'bbox must be [west, south, east, north]' },
  { sqlstate: '22023', format: 'discount is over 100%%' },
  { sqlstate: '23505', format: 'that row violates the plan' },
  { sqlstate: '22023', format: 'y'.repeat(1000) },
  { sqlstate: '22023', format: 'y'.repeat(1001) },
])

describe('createRaiseMatcher', () => {
  it('matches a listed message under its SQLSTATE', () => {
    expect(matches('55000', 'only a sent quote can be pulled back')).toBe(true)
  })

  it('needs the same SQLSTATE', () => {
    expect(matches('23505', 'only a sent quote can be pulled back')).toBe(false)
    expect(matches(undefined, 'only a sent quote can be pulled back')).toBe(
      false,
    )
  })

  it('fills one value', () => {
    expect(matches('55000', 'this visit is already completed')).toBe(true)
  })

  it('fills two values', () => {
    expect(matches('22023', 'route has 41 stops, at most 40 allowed')).toBe(
      true,
    )
  })

  it.each([
    ['empty', ''],
    ['201 characters', 'x'.repeat(201)],
    ['a double quote', 'in "clients"'],
    ['a newline', 'done\nreally'],
  ])('rejects a value that is %s', (_, value) => {
    expect(matches('55000', `this visit is already ${value}`)).toBe(false)
  })

  it('accepts a 200-character value', () => {
    expect(matches('55000', `this visit is already ${'x'.repeat(200)}`)).toBe(
      true,
    )
  })

  it('treats regex characters in the format as literal text', () => {
    expect(matches('22023', 'stop sequences must be 1..n')).toBe(true)
    expect(matches('22023', 'stop sequences must be 1xxn')).toBe(false)
    expect(matches('22023', 'bbox must be [west, south, east, north]')).toBe(
      true,
    )
    expect(matches('22023', 'bbox must be w')).toBe(false)
  })

  it('reads %% as a literal percent', () => {
    expect(matches('22023', 'discount is over 100%')).toBe(true)
    expect(matches('22023', 'discount is over 1005')).toBe(false)
  })

  it('anchors the match', () => {
    expect(matches('55000', 'x only a sent quote can be pulled back')).toBe(
      false,
    )
    expect(matches('55000', 'only a sent quote can be pulled back x')).toBe(
      false,
    )
  })

  it('rejects a message over 1,000 characters', () => {
    expect(matches('22023', 'y'.repeat(1000))).toBe(true)
    expect(matches('22023', 'y'.repeat(1001))).toBe(false)
  })

  it('passes one of our messages that contains "violates"', () => {
    expect(matches('23505', 'that row violates the plan')).toBe(true)
  })
})

describe('formatToPattern', () => {
  it('builds an anchored pattern', () => {
    expect(formatToPattern('a % b').source).toBe('^a [^"\\n]{1,200} b$')
  })
})
