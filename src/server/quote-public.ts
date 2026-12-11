import '@tanstack/react-start/server-only'
import * as Sentry from '@sentry/tanstackstart-react'
import {
  getCookies,
  getRequestHeaders,
  setResponseHeader,
} from '@tanstack/react-start/server'
import { z } from 'zod'
import { quoteTokenSchema } from '#/integrations/quotes/public.schemas'
import { createSupabaseServerClient } from '#/lib/supabase/server'
import { auditIpHash } from '#/server/trusted/portal'
import type { PublicQuoteAudit } from '#/server/trusted/quotes'

export const bearer = z.object({ token: quoteTokenSchema })

const TEAM_DECISION_MESSAGE =
  "You're signed in to this company's team account. Customers accept or decline from their own link. To record a phone approval, open the quote and choose Mark approved by phone."
const TEAM_POST_MESSAGE =
  "You're signed in to this company's team account. Only the customer can post here; reply from the quote in the CRM."

// The signed-in user on /q, if any. getUser() runs only when a Supabase auth
// cookie is present; a failed or invalid session counts as none (like a
// private window, and still audited) and is reported.
async function sessionUserId() {
  const hasSession = Object.keys(getCookies()).some(
    (name) => name.startsWith('sb-') && name.includes('-auth-token'),
  )
  if (!hasSession) return null
  try {
    const { data, error } = await createSupabaseServerClient().auth.getUser()
    if (error) {
      Sentry.captureException(error)
      return null
    }
    return data.user.id
  } catch (error) {
    Sentry.captureException(error)
    return null
  }
}

/** Who is acting on the public quote page, for the approval audit trail. */
export async function requestAudit(): Promise<PublicQuoteAudit> {
  const headers = getRequestHeaders()
  return {
    sessionUserId: await sessionUserId(),
    ipHash: auditIpHash(headers),
    userAgent: headers.get('user-agent')?.slice(0, 256) || null,
  }
}

export async function publicQuoteRequest<T, TResult>(
  name: string,
  input: unknown,
  schema: z.ZodType<T>,
  run: (data: T) => Promise<TResult>,
) {
  setResponseHeader('cache-control', 'no-store')
  setResponseHeader('referrer-policy', 'no-referrer')
  setResponseHeader('x-robots-tag', 'noindex, nofollow')
  const parsed = schema.safeParse(input)
  if (!parsed.success)
    return {
      ok: false as const,
      unavailable: !bearer.safeParse(input).success,
      message: 'Check the link and request, then try again.',
    }
  return Sentry.startSpan({ name }, async () => {
    try {
      return { ok: true as const, data: await run(parsed.data) }
    } catch (error) {
      const unavailable =
        error instanceof Error && error.message === 'Quote unavailable'
      const known: Record<string, string> = {
        'Quote unavailable': 'Quote unavailable',
        'Too many messages. Try again later.':
          'Too many messages. Try again later.',
        'Team accounts cannot decide': TEAM_DECISION_MESSAGE,
        'Team accounts cannot post': TEAM_POST_MESSAGE,
      }
      return {
        ok: false as const,
        unavailable,
        message:
          (error instanceof Error && Object.hasOwn(known, error.message)
            ? known[error.message]
            : undefined) ??
          'Could not complete this request. Please try again.',
      }
    }
  })
}
