import {
  clearAuthCookiesAtScopes,
  parseCookieHeader,
  serializeCookieHeader,
  stringFromBase64URL,
} from '@supabase/ssr'
import {
  AuthRetryableFetchError,
  isAuthRetryableFetchError,
} from '@supabase/supabase-js'

import { env } from '#/env'
import type { createSupabaseBrowserClient } from '#/lib/supabase/client'

/** Where supabase-js keeps this project's session unless told otherwise. */
export const SESSION_COOKIE = `sb-${new URL(env.VITE_SUPABASE_URL).hostname.split('.')[0]}-auth-token`

const SERVER_WAIT_MS = 5000

/**
 * Signs out everywhere, or only on this device when the server doesn't answer
 * in time. The session is gone from this device either way. Answers whether
 * the server was reached. `currentSession` is the id of the session this tab
 * last had.
 */
export async function signOutOfDevice(
  { auth }: ReturnType<typeof createSupabaseBrowserClient>,
  currentSession: () => string | null,
): Promise<boolean> {
  const session = currentSession()

  // Not `auth.signOut()`: an answer to that after the wait would remove the
  // session of whoever signed in since. This never touches the stored session.
  async function endSessionsOnServer() {
    // Refreshes an expired token first.
    const { data, error } = await auth.getSession()
    if (error || !data.session) return error
    const token = data.session.access_token
    // The next person may have signed in meanwhile.
    if (session && sessionIdOf(token) !== session) return null
    return (await auth.admin.signOut(token, 'global')).error
  }
  const error = await Promise.race([
    endSessionsOnServer().catch((cause: unknown) => cause),
    new Promise<unknown>((resolve) =>
      setTimeout(
        () => resolve(new AuthRetryableFetchError('No answer', 0)),
        SERVER_WAIT_MS,
      ),
    ),
  ])
  // Another tab finished the sign-out, and someone signed in there since.
  if (currentSession() !== session) return true

  // Without the cookies auth-js finds no session, so `signOut` needs no server:
  // it stops a refresh still running from saving, and tells every tab.
  await clearAuthCookiesAtScopes({
    getAll: () =>
      parseCookieHeader(document.cookie).map(({ name, value = '' }) => ({
        name,
        value,
      })),
    setAll: (cookies) => {
      for (const { name, value, options } of cookies)
        document.cookie = serializeCookieHeader(name, value, options)
    },
    storageKey: SESSION_COOKIE,
    scopes: [{}],
  })
  if (session) markSignedOut(session)
  await auth.signOut()
  // Any other error is the server's answer, such as a session already ended.
  return !isAuthRetryableFetchError(error)
}

/** The id of a token's session. Refreshes keep it; each sign-in gets a new one. */
export function sessionIdOf(accessToken: string): string | null {
  try {
    const claims = JSON.parse(stringFromBase64URL(accessToken.split('.')[1]))
    return typeof claims.session_id === 'string' ? claims.session_id : null
  } catch {
    return null
  }
}

// The last session ended by Sign out, for every tab. Naming the session means
// this can't go stale: no later session matches it. In memory too, for a
// browser whose storage is blocked or full.
export const SIGNED_OUT_KEY = 'absolute-crm:signed-out'
let signedOutInThisTab: string | null = null

export function markSignedOut(session: string) {
  signedOutInThisTab = session
  try {
    window.localStorage.setItem(SIGNED_OUT_KEY, session)
  } catch {
    // Other tabs won't know.
  }
}

export function wasSignedOut(session: string | null) {
  if (!session) return false
  if (session === signedOutInThisTab) return true
  try {
    return session === window.localStorage.getItem(SIGNED_OUT_KEY)
  } catch {
    return false
  }
}
