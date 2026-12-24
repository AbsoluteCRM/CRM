import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { expect, waitFor } from 'storybook/test'
import type { AuthChangeEvent, User } from '@supabase/supabase-js'

import { SESSION_COOKIE, SIGNED_OUT_KEY } from '#/integrations/auth/sign-out'
import type { createSupabaseBrowserClient } from '#/lib/supabase/client'

type Listener = (event: AuthChangeEvent, session: unknown) => void
// PostgREST and auth failures arrive in `error`; the promises never reject.
// A PostgREST error is a plain object, not an Error.
type Rows = { data: Array<unknown> | null; error: { message: string } | null }
type UserAnswer = {
  data: { user: User | null }
  error: { message: string } | null
}
type SignInAnswer = {
  data: { user: User | null; session: { user: User } | null }
  error: { message: string } | null
}

export function fakeUser(id: string): User {
  return {
    id,
    email: `${id}@example.com`,
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: '2026-01-01T00:00:00Z',
  }
}

export function membership(id: string, role = 'owner') {
  return { role, organizations: { id, name: `Org ${id}` } }
}

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

type Query = {
  calls: Array<[string, ...Array<unknown>]>
  resolve: (rows: Rows) => void
}

/**
 * A browser client whose requests stay pending until the test answers them.
 * Events are sent by the test. On page load with a stored session, the real
 * client emits SIGNED_IN before INITIAL_SESSION.
 */
export function createFakeBrowserSupabase() {
  const listeners = new Set<Listener>()
  const users: Array<{ resolve: (answer: UserAnswer) => void }> = []
  const queries: Array<Query> = []
  let signOutError: AuthRetryableFetchError | null = null
  let signIn: SignInAnswer = {
    data: { user: null, session: null },
    error: null,
  }

  let current: User | null = null
  // Refreshes keep a session's id; every sign-in gets a new one.
  let sessionId = ''
  const session = () => ({
    user: current,
    access_token: `.${btoa(JSON.stringify({ session_id: sessionId }))}.`,
  })

  function emit(event: AuthChangeEvent, user: User | null) {
    if (listeners.size === 0) throw new Error('Nobody listens to auth events')
    if (user && user.id !== current?.id) sessionId = crypto.randomUUID()
    current = user
    for (const listener of [...listeners]) listener(event, user && session())
  }
  // The real client sends its request first, then the event, then the result.
  async function answerSignIn() {
    await Promise.resolve()
    if (signIn.data.session) emit('SIGNED_IN', signIn.data.session.user)
    return signIn
  }

  const expiredOffline = () =>
    document.cookie.includes(`${SESSION_COOKIE}=expired`)
      ? new AuthRetryableFetchError('Failed to fetch', 0)
      : null

  const client = {
    auth: {
      getUser: () => {
        const answer = pending<UserAnswer>()
        users.push(answer)
        return answer.promise
      },
      onAuthStateChange: (listener: Listener) => {
        listeners.add(listener)
        const unsubscribe = () => listeners.delete(listener)
        return { data: { subscription: { unsubscribe } } }
      },
      getSession: async () => {
        await Promise.resolve()
        const error = expiredOffline()
        return { data: { session: !error && current && session() }, error }
      },
      // Ends the sessions on the server only.
      admin: {
        signOut: async () => {
          await Promise.resolve()
          return { error: signOutError }
        },
      },
      // Needs no server once the session cookie is gone (auth-js _signOut).
      signOut: async () => {
        await Promise.resolve()
        const expired = expiredOffline()
        if (expired) return { error: expired }
        emit('SIGNED_OUT', null)
        return { error: null }
      },
      signInWithPassword: answerSignIn,
      signUp: answerSignIn,
    },
    from: (table: string) => {
      const answer = pending<Rows>()
      const calls: Query['calls'] = [['from', table]]
      let sent = false
      const query: Record<string, unknown> = {
        // Like the real builder, nothing is sent until the query is awaited.
        then: (...args: Parameters<Promise<Rows>['then']>) => {
          if (!sent) queries.push({ calls, resolve: answer.resolve })
          sent = true
          return answer.promise.then(...args)
        },
      }
      for (const method of ['select', 'eq', 'order'])
        query[method] = (...args: Array<unknown>) => {
          calls.push([method, ...args])
          return query
        }
      return query
    },
  }

  return {
    client: client as unknown as ReturnType<typeof createSupabaseBrowserClient>,
    listeners,
    users,
    get sessionId() {
      return sessionId
    },
    emit,
    /** Sign out was clicked in another tab. */
    signOutElsewhere() {
      window.localStorage.setItem(SIGNED_OUT_KEY, sessionId)
      emit('SIGNED_OUT', null)
    },
    /** Waits for the provider to subscribe, so `emit` isn't too early. */
    listening: () =>
      waitFor(() => expect(listeners.size).toBe(1), { timeout: 10_000 }),
    /** Membership loads only: `useMyMember` reads the same table by company. */
    get loads() {
      return queries.filter((q) => q.calls.some((c) => c[1] === 'user_id'))
    },
    /** The server can't be reached; the token is still valid. */
    failSignOut() {
      signOutError = new AuthRetryableFetchError('Failed to fetch', 0)
    },
    /**
     * The server can't be reached and the token has expired: signing out fails
     * without an event for as long as the session cookie is there.
     */
    expireOffline() {
      document.cookie = `${SESSION_COOKIE}=expired; Path=/`
    },
    answerSignInWith(answer: SignInAnswer) {
      signIn = answer
    },
  }
}
