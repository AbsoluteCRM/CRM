import { describe, expect, it } from 'vitest'

import { safeRedirectPath } from './safe-redirect'

describe('safeRedirectPath', () => {
  it.each([
    '/requests?org=0198f0a0-0000-7000-8000-000000000001&id=0198f0a0-0000-7000-8000-000000000002',
    '/requests',
    '/route-builder',
    '/clients?id=7&q=a%20b+c',
    `/requests?q=${'a'.repeat(2048 - '/requests?q='.length)}`,
  ])('accepts %s', (path) => {
    expect(safeRedirectPath(path)).toBe(path)
  })

  it.each([
    '//x',
    '/\\x',
    '/.//x',
    '/%2fx',
    'https://x',
    'javascript:x',
    '',
    '/',
    'requests',
    '/requests/1',
    '/requests#x',
    '/requests?next=//x',
    '/requests\n',
    ' /requests',
    `/requests?q=${'a'.repeat(2048)}`,
    undefined,
    null,
    7,
    ['/requests'],
  ])('refuses %j', (value) => {
    expect(safeRedirectPath(value)).toBeNull()
  })
})
