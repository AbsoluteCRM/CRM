import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'

const state = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase-admin', () => ({
  createSupabaseAdminClient: () => ({ rpc: state.rpc }),
}))
const {
  listPublicMessages,
  postPublicMessage,
  getPublicQuote,
  decidePublicQuote,
  issueQuoteLink,
} = await import('./quotes')
const token = 'a'.repeat(64)
const hash = createHash('sha256').update(token).digest('hex')
const id = '0198f0a0-0000-7000-8000-000000000001'
const userId = '0198f0a0-0000-7000-8000-0000000000aa'
const ipHash = 'b'.repeat(64)
const noAudit = { sessionUserId: null, ipHash: null, userAgent: null }
const message = {
  id,
  body: 'Hello',
  sender_kind: 'customer',
  created_at: '2026-10-27T12:00:00Z',
  organization_id: 'private',
  staff_user_id: 'private',
}
const teamDecision = {
  code: '42501',
  message: "team accounts can't accept or decline their own company's quotes",
}
beforeEach(() =>
  state.rpc.mockReset().mockResolvedValue({ data: [message], error: null }),
)

describe('trusted quote token boundary', () => {
  it('independently rejects malformed bearer tokens before privileged access', async () => {
    await expect(getPublicQuote('bad', null)).rejects.toThrow()
    await expect(listPublicMessages('bad')).rejects.toThrow()
    await expect(postPublicMessage('bad', 'Hello', id, null)).rejects.toThrow()
    await expect(
      decidePublicQuote('bad', 'approve', null, noAudit),
    ).rejects.toThrow()
    expect(state.rpc).not.toHaveBeenCalled()
  })
  it('sends only a hash and the session user to the post RPC and returns safe message fields', async () => {
    const result = await postPublicMessage(token, ' Hello ', id, userId)
    expect(state.rpc).toHaveBeenCalledWith(
      'portal_token_post_customer_message',
      {
        p_token_hash: hash,
        p_body: 'Hello',
        p_client_message_id: id,
        p_session_user_id: userId,
      },
    )
    expect(result).toEqual({
      id,
      body: 'Hello',
      sender_kind: 'customer',
      created_at: message.created_at,
    })
    expect(JSON.stringify(result)).not.toContain('private')
  })
  it('maps the staff refusal on posting to a team-account error', async () => {
    state.rpc.mockResolvedValue({
      data: null,
      error: {
        code: '42501',
        message:
          "team accounts can't post as the customer on their own company's quotes",
      },
    })
    await expect(postPublicMessage(token, 'Hi', id, userId)).rejects.toThrow(
      'Team accounts cannot post',
    )
  })
  it('passes the viewer to the view RPC', async () => {
    state.rpc.mockResolvedValue({ data: null, error: { code: 'P0002' } })
    await expect(getPublicQuote(token, userId)).rejects.toThrow(
      'Quote unavailable',
    )
    expect(state.rpc).toHaveBeenCalledWith('portal_token_view_quote', {
      p_token_hash: hash,
      p_viewer_user_id: userId,
    })
  })
  it('returns a paired history cursor with exactly fifty safe rows', async () => {
    state.rpc.mockResolvedValue({
      data: Array.from({ length: 50 }, () => message),
      error: null,
    })
    const page = await listPublicMessages(token)
    expect(page.olderCursor).toEqual({
      beforeCreatedAt: message.created_at,
      beforeId: id,
    })
    expect(page.messages[0]).not.toHaveProperty('organization_id')
  })
  it('hides database errors and makes missing/revoked/expired links indistinguishable', async () => {
    state.rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0002', message: 'secret quote detail' },
    })
    await expect(getPublicQuote(token, null)).rejects.toThrow(
      'Quote unavailable',
    )
    state.rpc.mockResolvedValue({
      data: null,
      error: { code: 'XX000', message: token },
    })
    await expect(getPublicQuote(token, null)).rejects.toThrow(
      'Could not complete this request. Please try again.',
    )
    state.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'permission denied for function' },
    })
    await expect(getPublicQuote(token, null)).rejects.toThrow(
      'Could not complete this request. Please try again.',
    )
  })
  it('accepts with an empty selection and the audit trail, then reloads as the same viewer', async () => {
    state.rpc
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ data: null, error: { code: 'P0002' } })
    await expect(
      decidePublicQuote(token, 'approve', null, {
        sessionUserId: userId,
        ipHash,
        userAgent: 'x'.repeat(300),
      }),
    ).rejects.toThrow('Quote unavailable')
    expect(state.rpc.mock.calls[0]).toEqual([
      'portal_token_accept_quote',
      {
        p_token_hash: hash,
        p_selected_optional_line_ids: [],
        p_session_user_id: userId,
        p_ip_hash: ipHash,
        p_user_agent: 'x'.repeat(256),
      },
    ])
    expect(state.rpc.mock.calls[1]).toEqual([
      'portal_token_view_quote',
      { p_token_hash: hash, p_viewer_user_id: userId },
    ])
  })
  it('declines with the reason and the session user', async () => {
    state.rpc
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ data: null, error: { code: 'P0002' } })
    await expect(
      decidePublicQuote(token, 'decline', ' Too much ', noAudit),
    ).rejects.toThrow('Quote unavailable')
    expect(state.rpc.mock.calls[0]).toEqual([
      'portal_token_decline_quote',
      { p_token_hash: hash, p_reason: 'Too much', p_session_user_id: null },
    ])
  })
  it('maps the staff refusal on deciding to a team-account error', async () => {
    state.rpc.mockResolvedValue({ data: null, error: teamDecision })
    await expect(
      decidePublicQuote(token, 'approve', null, {
        ...noAudit,
        sessionUserId: userId,
      }),
    ).rejects.toThrow('Team accounts cannot decide')
    await expect(
      decidePublicQuote(token, 'decline', null, {
        ...noAudit,
        sessionUserId: userId,
      }),
    ).rejects.toThrow('Team accounts cannot decide')
  })
  it('rejects overlong decline reasons and malformed audit values before mutation', async () => {
    await expect(
      decidePublicQuote(token, 'decline', 'x'.repeat(1001), noAudit),
    ).rejects.toThrow()
    await expect(
      decidePublicQuote(token, 'approve', null, {
        ...noAudit,
        ipHash: 'not-a-hash',
      }),
    ).rejects.toThrow()
    await expect(
      decidePublicQuote(token, 'approve', null, {
        ...noAudit,
        sessionUserId: 'not-a-uuid',
      }),
    ).rejects.toThrow()
    expect(state.rpc).not.toHaveBeenCalled()
  })
})

describe('issueQuoteLink', () => {
  const orgId = '0198f0a0-0000-7000-8000-0000000000b1'
  const quoteId = '0198f0a0-0000-7000-8000-0000000000c1'
  const link = {
    token_id: id,
    token: 'c'.repeat(64),
    recipient_email: 'pat@example.com',
  }
  const input = {
    organizationId: orgId,
    quoteId,
    actorUserId: userId,
    retry: false,
    issuedIpHash: ipHash,
  }

  it('mints through send_quote_as as the acting staff member', async () => {
    state.rpc.mockResolvedValue({ data: [link], error: null })
    await expect(issueQuoteLink(input)).resolves.toEqual({
      data: {
        tokenId: id,
        token: link.token,
        recipientEmail: 'pat@example.com',
      },
      error: null,
    })
    expect(state.rpc).toHaveBeenCalledWith('send_quote_as', {
      p_organization_id: orgId,
      p_quote_id: quoteId,
      p_actor_user_id: userId,
      p_issued_ip_hash: ipHash,
    })
  })
  it('rotates through rotate_quote_token_as on a retry', async () => {
    state.rpc.mockResolvedValue({ data: [link], error: null })
    await issueQuoteLink({ ...input, retry: true, issuedIpHash: null })
    expect(state.rpc).toHaveBeenCalledWith('rotate_quote_token_as', {
      p_organization_id: orgId,
      p_quote_id: quoteId,
      p_actor_user_id: userId,
      p_issued_ip_hash: null,
    })
  })
  it('returns database errors for the procedure to map', async () => {
    const error = { code: '55000', message: 'add at least one line' }
    state.rpc.mockResolvedValue({ data: null, error })
    await expect(issueQuoteLink(input)).resolves.toEqual({ data: null, error })
  })
  it('rejects a malformed token row', async () => {
    state.rpc.mockResolvedValue({
      data: [{ token_id: id, token: 'short' }],
      error: null,
    })
    await expect(issueQuoteLink(input)).rejects.toThrow()
  })
})
