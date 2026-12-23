import {
  clearAuthCookiesAtScopes,
  parseCookieHeader,
  serializeCookieHeader,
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
 * Signs out everywhere, or only on this device when the server can't be
 * reached. The session is gone from this device either way. Answers whether
 * the server was reached.
 */
export async function signOutOfDevice({
  auth,
}: ReturnType<typeof createSupabaseBrowserClient>): Promise<boolean> {
  // An expired token is refreshed first, which offline takes up to 30 seconds.
  const { error: sessionError } = await Promise.race([
    auth.getSession(),
    new Promise<{ error: Error }>((resolve) =>
      setTimeout(
        () => resolve({ error: new AuthRetryableFetchError('No answer', 0) }),
        SERVER_WAIT_MS,
      ),
    ),
  ])
  const error = sessionError ?? (await auth.signOut()).error
  if (!error) return true

  // auth-js keeps the session when it can't refresh it. Without the cookies it
  // finds no session, so it needs no server to finish: it stops a refresh
  // still running from saving, and tells this tab and the others.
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
  await auth.signOut()
  return !isAuthRetryableFetchError(error)
}
