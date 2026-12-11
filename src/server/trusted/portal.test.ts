import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  logo: null as string | null,
  sign: vi.fn(async (path: string) => ({
    data: { signedUrl: `signed:${path}` },
    error: null,
  })),
}))
vi.mock('./supabase-admin', () => ({
  createSupabaseAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              id: 'org',
              name: 'Acme',
              timezone: 'UTC',
              logo_path: state.logo,
              settings: { online_requests: { enabled: false } },
            },
            error: null,
          }),
        }),
      }),
    }),
    storage: { from: () => ({ createSignedUrl: state.sign }) },
  }),
}))
const { getPortal, rateLimitSubject } = await import('./portal')
beforeEach(() => {
  state.sign.mockClear()
})
it('returns the full public company logo URL without signing it', async () => {
  state.logo = 'https://images.test/company_logos/org/logo.png?v=keep%2Fwhole'
  expect((await getPortal('acme')).logo_url).toBe(state.logo)
  expect(state.sign).not.toHaveBeenCalled()
})
it('continues signing legacy company logos for the public portal', async () => {
  state.logo = 'org/branding/logo.png'
  expect((await getPortal('acme')).logo_url).toBe(`signed:${state.logo}`)
  expect(state.sign).toHaveBeenCalledWith(state.logo, 6 * 60 * 60)
})
it('returns the initial fallback for a missing reference', async () => {
  state.logo = null
  expect((await getPortal('acme')).logo_url).toBeNull()
  expect(state.sign).not.toHaveBeenCalled()
})
it('does not sign a logo path outside the organization', async () => {
  state.logo = 'other-org/branding/x.png'
  expect((await getPortal('acme')).logo_url).toBeNull()
  state.logo = 'org/private/secret.png'
  expect((await getPortal('acme')).logo_url).toBeNull()
  expect(state.sign).not.toHaveBeenCalled()
})
it('signs the organization own branding path', async () => {
  state.logo = 'org/branding/x.png'
  expect((await getPortal('acme')).logo_url).toBe('signed:org/branding/x.png')
})

it('counts an IPv6 /64 as one rate-limit subject', () => {
  expect(rateLimitSubject('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64')
  expect(rateLimitSubject('2001:DB8:1:2:ffff:ffff:ffff:ffff')).toBe(
    '2001:db8:1:2::/64',
  )
  expect(rateLimitSubject('2001:db8::1')).toBe('2001:db8:0:0::/64')
  expect(rateLimitSubject('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
})

it('keeps IPv4 and IPv4-mapped addresses whole', () => {
  expect(rateLimitSubject('203.0.113.7')).toBe('203.0.113.7')
  expect(rateLimitSubject('::ffff:203.0.113.7')).toBe('203.0.113.7')
  expect(rateLimitSubject('::ffff:cb00:7107')).toBe('::ffff:cb00:7107')
})
