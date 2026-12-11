import { AuthSessionMissingError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  headers: vi.fn(),
  cookies: {},
  requestHeaders: new Headers(),
  getUser: vi.fn(),
  capture: vi.fn(),
}))
vi.mock('@tanstack/react-start/server', () => ({
  setResponseHeader: state.headers,
  getCookies: () => state.cookies,
  getRequestHeaders: () => state.requestHeaders,
}))
vi.mock('@sentry/tanstackstart-react', () => ({
  startSpan: (_: unknown, run: () => unknown) => run(),
  captureException: state.capture,
}))
vi.mock('#/lib/supabase/server', () => ({
  createSupabaseServerClient: () => ({ auth: { getUser: state.getUser } }),
}))
vi.mock('#/server/trusted/portal', () => ({
  auditIpHash: (headers: Headers) =>
    headers.get('x-real-ip') ? 'f'.repeat(64) : null,
}))
vi.mock('#/server/trusted/quotes', () => ({
  getPublicQuote: state.get,
  postPublicMessage: state.post,
  listPublicMessages: vi.fn(),
  decidePublicQuote: vi.fn(),
}))
const { publicQuoteRequest, bearer, requestAudit } =
  await import('#/server/quote-public')
const getQuote = ({ data }: { data: unknown }) =>
  publicQuoteRequest('test.get', data, bearer, state.get)
const postMessage = ({ data }: { data: unknown }) =>
  publicQuoteRequest('test.post', data, bearer, state.post)
const token = 'a'.repeat(64)
beforeEach(() => {
  state.get.mockReset()
  state.post.mockReset()
  state.headers.mockReset()
  state.getUser.mockReset()
  state.capture.mockReset()
  state.cookies = {}
  state.requestHeaders = new Headers()
})
describe('public quote wrappers', () => {
  it('rejects malformed tokens independently and sends privacy headers', async () => {
    await expect(
      getQuote({ data: { token: 'invalid' } }),
    ).resolves.toMatchObject({ ok: false, unavailable: true })
    expect(state.get).not.toHaveBeenCalled()
    expect(state.headers.mock.calls).toEqual([
      ['cache-control', 'no-store'],
      ['referrer-policy', 'no-referrer'],
      ['x-robots-tag', 'noindex, nofollow'],
    ])
  })
  it('returns the safe rate limit classification without reflecting other errors', async () => {
    state.post.mockRejectedValue(
      new Error('Too many messages. Try again later.'),
    )
    const input = {
      data: {
        token,
        body: 'Hello',
        clientMessageId: '0198f0a0-0000-7000-8000-000000000001',
      },
    }
    await expect(postMessage(input)).resolves.toMatchObject({
      ok: false,
      unavailable: false,
      message: 'Too many messages. Try again later.',
    })
    state.post.mockRejectedValue(new Error(token))
    const result = await postMessage(input)
    expect(JSON.stringify(result)).not.toContain(token)
  })
  it('maps team-account refusals to guidance without marking the quote unavailable', async () => {
    state.get.mockRejectedValue(new Error('Team accounts cannot decide'))
    await expect(getQuote({ data: { token } })).resolves.toEqual({
      ok: false,
      unavailable: false,
      message:
        "You're signed in to this company's team account. Customers accept or decline from their own link. If the customer approved by phone, an owner, admin or dispatcher can record it on the quote in the CRM.",
    })
    state.post.mockRejectedValue(new Error('Team accounts cannot post'))
    await expect(
      postMessage({
        data: {
          token,
          body: 'Hello',
          clientMessageId: '0198f0a0-0000-7000-8000-000000000001',
        },
      }),
    ).resolves.toEqual({
      ok: false,
      unavailable: false,
      message:
        "You're signed in to this company's team account. Only the customer can post here; reply from the quote in the CRM.",
    })
  })
})

describe('requestAudit', () => {
  it('reads no session without a Supabase auth cookie', async () => {
    state.cookies = { other: 'x' }
    state.requestHeaders = new Headers({
      'user-agent': 'x'.repeat(300),
      'x-real-ip': '203.0.113.7',
    })
    await expect(requestAudit()).resolves.toEqual({
      sessionUserId: null,
      ipHash: 'f'.repeat(64),
      userAgent: 'x'.repeat(256),
    })
    expect(state.getUser).not.toHaveBeenCalled()
  })
  it('does not count the PKCE code-verifier cookie as a session', async () => {
    state.cookies = { 'sb-project-auth-token-code-verifier': 'verifier' }
    await expect(requestAudit()).resolves.toMatchObject({
      sessionUserId: null,
    })
    expect(state.getUser).not.toHaveBeenCalled()
  })
  it('returns the signed-in user when an auth cookie is present', async () => {
    state.cookies = { 'sb-project-auth-token': 'session' }
    state.getUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    })
    await expect(requestAudit()).resolves.toEqual({
      sessionUserId: 'user-1',
      ipHash: null,
      userAgent: null,
    })
  })
  it('treats a failed or invalid session as none and reports it', async () => {
    state.cookies = { 'sb-project-auth-token.0': 'session' }
    const error = new Error('invalid JWT')
    state.getUser.mockResolvedValue({ data: { user: null }, error })
    await expect(requestAudit()).resolves.toMatchObject({
      sessionUserId: null,
    })
    expect(state.capture).toHaveBeenCalledWith(error)
    state.getUser.mockRejectedValue(error)
    await expect(requestAudit()).resolves.toMatchObject({
      sessionUserId: null,
    })
    expect(state.capture).toHaveBeenCalledTimes(2)
  })
  it('treats a missing session as signed out without reporting it', async () => {
    state.cookies = { 'sb-project-auth-token': 'session' }
    const missing = new AuthSessionMissingError()
    state.getUser.mockResolvedValue({ data: { user: null }, error: missing })
    await expect(requestAudit()).resolves.toMatchObject({
      sessionUserId: null,
    })
    state.getUser.mockRejectedValue(missing)
    await expect(requestAudit()).resolves.toMatchObject({
      sessionUserId: null,
    })
    expect(state.capture).not.toHaveBeenCalled()
  })
})
