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
 * Signs out everywhere, or only on this device when the server doesn't answer
 * in time. The session is gone from this device either way. Answers whether
 * the server was reached.
 */
export async function signOutOfDevice({
  auth,
}: ReturnType<typeof createSupabaseBrowserClient>): Promise<boolean> {
  let waiting = true

  // Not `auth.signOut()`: an answer to that after the wait would remove the
  // session of whoever signed in since. This never touches the stored session.
  async function endSessionsOnServer() {
    // Refreshes an expired token first.
    const { data, error } = await auth.getSession()
    // After the wait, the session may be the next person's.
    if (error || !data.session || !waiting) return error
    return (await auth.admin.signOut(data.session.access_token, 'global')).error
  }
  const error = await Promise.race([
    endSessionsOnServer(),
    new Promise<Error>((resolve) =>
      setTimeout(
        () => resolve(new AuthRetryableFetchError('No answer', 0)),
        SERVER_WAIT_MS,
      ),
    ),
  ])
  waiting = false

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
  await auth.signOut()
  // Any other error is the server's answer, such as a session already ended.
  return !isAuthRetryableFetchError(error)
}

// Every tab reads this, so the next person to sign in isn't sent to a page
// this one had open. In memory too, for a browser that blocks storage.
const SIGNED_OUT_KEY = 'absolute-crm:signed-out'
let signedOutInThisTab = false

export function markSignedOut(signedOut: boolean) {
  signedOutInThisTab = signedOut
  try {
    if (signedOut) window.localStorage.setItem(SIGNED_OUT_KEY, '1')
    else window.localStorage.removeItem(SIGNED_OUT_KEY)
  } catch {
    // Other tabs won't know.
  }
}

export function wasSignedOut() {
  try {
    return window.localStorage.getItem(SIGNED_OUT_KEY) !== null
  } catch {
    return signedOutInThisTab
  }
}
