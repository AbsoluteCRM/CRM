import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  messagePage,
  publicQuoteSchema,
  quoteMessageBodySchema,
  quoteMessageCursorSchema,
  quoteMessageSchema,
  quoteTokenSchema,
} from '#/integrations/quotes/public.schemas'
import { createSupabaseAdminClient } from './supabase-admin'

// These privileged calls accept only an independently validated bearer token.
function tokenHash(token: string) {
  return createHash('sha256')
    .update(quoteTokenSchema.parse(token))
    .digest('hex')
}

// The definer functions refuse a signed-in active member of the quote's
// company with these messages (42501).
const TEAM_DECISION =
  "team accounts can't accept or decline their own company's quotes"
const TEAM_POST =
  "team accounts can't post as the customer on their own company's quotes"

function check(error: { code?: string; message?: string } | null) {
  if (!error) return
  if (error.code === 'P0002') throw new Error('Quote unavailable')
  if (error.code === '42501' && error.message === TEAM_DECISION)
    throw new Error('Team accounts cannot decide')
  if (error.code === '42501' && error.message === TEAM_POST)
    throw new Error('Team accounts cannot post')
  if (error.code === 'P0001')
    throw new Error('Too many messages. Try again later.')
  throw new Error('Could not complete this request. Please try again.')
}

/** Who is acting on the public quote page, for the approval audit trail. */
export type PublicQuoteAudit = {
  /** The user of a valid Supabase session on /q, or null. */
  sessionUserId: string | null
  ipHash: string | null
  userAgent: string | null
}

const sessionUser = z.uuid().nullable()
const auditHash = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .nullable()

export async function getPublicQuote(
  token: string,
  viewerUserId: string | null,
) {
  const { data, error } = await createSupabaseAdminClient().rpc(
    'portal_token_view_quote',
    {
      p_token_hash: tokenHash(token),
      p_viewer_user_id: sessionUser.parse(viewerUserId),
    },
  )
  check(error)
  return publicQuoteSchema.parse(data)
}

export async function listPublicMessages(
  token: string,
  cursor?: z.infer<typeof quoteMessageCursorSchema>,
) {
  const parsed = cursor && quoteMessageCursorSchema.parse(cursor)
  const { data, error } = await createSupabaseAdminClient().rpc(
    'portal_token_list_messages',
    {
      p_token_hash: tokenHash(token),
      ...(parsed && {
        p_before_created_at: parsed.beforeCreatedAt,
        p_before_id: parsed.beforeId,
      }),
    },
  )
  check(error)
  return messagePage(data)
}

export async function postPublicMessage(
  token: string,
  body: string,
  clientMessageId: string,
  sessionUserId: string | null,
) {
  const { data, error } = await createSupabaseAdminClient().rpc(
    'portal_token_post_customer_message',
    {
      p_token_hash: tokenHash(token),
      p_body: quoteMessageBodySchema.parse(body),
      p_client_message_id: z.uuid().parse(clientMessageId),
      p_session_user_id: sessionUser.parse(sessionUserId),
    },
  )
  check(error)
  return quoteMessageSchema.parse(data?.[0])
}

export async function decidePublicQuote(
  token: string,
  decision: 'approve' | 'decline',
  reason: string | null | undefined,
  audit: PublicQuoteAudit,
) {
  const hash = tokenHash(token)
  const sessionUserId = sessionUser.parse(audit.sessionUserId)
  const client = createSupabaseAdminClient()
  const result =
    decision === 'approve'
      ? await client.rpc('portal_token_accept_quote', {
          p_token_hash: hash,
          p_selected_optional_line_ids: [],
          p_session_user_id: sessionUserId,
          p_ip_hash: auditHash.parse(audit.ipHash),
          p_user_agent: audit.userAgent?.slice(0, 256) || null,
        })
      : await client.rpc('portal_token_decline_quote', {
          p_token_hash: hash,
          p_reason: z.string().trim().max(1000).nullish().parse(reason) ?? null,
          p_session_user_id: sessionUserId,
        })
  check(result.error)
  return getPublicQuote(token, sessionUserId)
}

const issuedLinkSchema = z.object({
  token_id: z.uuid(),
  token: z.string().regex(/^[0-9a-f]{64}$/),
  recipient_email: z.string(),
})

/**
 * Mints a quote link as the acting staff member (ADR 0020). The database
 * makes the token and re-checks the actor's role; the raw token goes only to
 * the email, never back to the staff caller. `recipientEmail` is the address
 * recorded on the link; email that one and no other. Errors are returned, not thrown,
 * so the procedure maps them with dbError.
 *
 * `actorUserId` must be the verified session user (`ctx.user.id`), never a
 * value taken from request input: the service-role client bypasses RLS, so
 * the definer function's role check is only as good as the id it is given.
 */
export async function issueQuoteLink(input: {
  organizationId: string
  quoteId: string
  actorUserId: string
  retry: boolean
  issuedIpHash: string | null
}) {
  const { data, error } = await createSupabaseAdminClient().rpc(
    input.retry ? 'rotate_quote_token_as' : 'send_quote_as',
    {
      p_organization_id: z.uuid().parse(input.organizationId),
      p_quote_id: z.uuid().parse(input.quoteId),
      p_actor_user_id: z.uuid().parse(input.actorUserId),
      p_issued_ip_hash: auditHash.parse(input.issuedIpHash),
    },
  )
  if (error) return { data: null, error }
  const row = issuedLinkSchema.parse(data[0])
  return {
    data: {
      tokenId: row.token_id,
      token: row.token,
      recipientEmail: row.recipient_email,
    },
    error: null,
  }
}

export async function recordQuoteDelivery(
  tokenId: string,
  outcome: { status: 'sent' | 'failed'; messageId: string | null },
) {
  const { error } = await createSupabaseAdminClient().rpc(
    'record_quote_delivery',
    {
      p_token_id: z.uuid().parse(tokenId),
      p_status: outcome.status,
      p_message_id: outcome.messageId,
      p_error:
        outcome.status === 'failed'
          ? 'Delivery was not confirmed. Retry with a new link.'
          : null,
    },
  )
  if (error) throw new Error('Delivery recording failed')
}
