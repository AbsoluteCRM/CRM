import { beforeEach, expect, it, vi } from 'vitest'

const env = vi.hoisted((): { PORTAL_IP_HMAC_KEY?: string } => ({
  PORTAL_IP_HMAC_KEY: 'test-key-test-key-test-key',
}))
vi.mock('#/env', () => ({ env }))
vi.mock('./supabase-admin', () => ({ createSupabaseAdminClient: vi.fn() }))
const { auditIpHash, hashClientIp } = await import('./portal')

const headers = (ip?: string) =>
  new Headers(ip === undefined ? {} : { 'x-real-ip': ip })

beforeEach(() => {
  env.PORTAL_IP_HMAC_KEY = 'test-key-test-key-test-key'
})

it('hashes a network as 64 hex characters', () => {
  expect(auditIpHash(headers('203.0.113.7'))).toMatch(/^[0-9a-f]{64}$/)
})

it('gives one IPv6 /64 the same hash, and other networks different ones', () => {
  const a = auditIpHash(headers('2001:db8:1:2::1'))
  expect(auditIpHash(headers('2001:db8:1:2:ffff::9'))).toBe(a)
  expect(auditIpHash(headers('2001:db8:1:3::1'))).not.toBe(a)
  expect(auditIpHash(headers('203.0.113.7'))).not.toBe(
    auditIpHash(headers('203.0.113.8')),
  )
})

it('returns null without the key or the X-Real-IP header', () => {
  expect(auditIpHash(headers())).toBeNull()
  expect(auditIpHash(headers('  '))).toBeNull()
  env.PORTAL_IP_HMAC_KEY = undefined
  expect(auditIpHash(headers('203.0.113.7'))).toBeNull()
})

it('differs from the request-portal rate-limit hash of the same address', () => {
  expect(auditIpHash(headers('203.0.113.7'))).not.toBe(
    hashClientIp(headers('203.0.113.7')),
  )
})
