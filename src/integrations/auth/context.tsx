/**
 * Authentication context for the application.
 *
 * Fetches the current user authentication context for the application.
 * Provides authentication-related utilities and state.
 * Wraps the application with the authentication context.
 */
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { createContext, use, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { sessionIdOf, signOutOfDevice, wasSignedOut } from './sign-out'
import { createUserChangeTracker } from './user-change'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'

import type { User } from '@supabase/supabase-js'
import type { ReactNode } from 'react'

interface AuthResult {
  error: string | null
}

interface AuthContextValue {
  user: User | null
  isLoading: boolean
  isAuthenticated: boolean
  signInWithPassword: (email: string, password: string) => Promise<AuthResult>
  signUpWithPassword: (
    email: string,
    password: string,
    options?: { emailRedirectTo?: string },
  ) => Promise<AuthResult & { hasSession: boolean }>
  signOut: () => Promise<void>
  /** Set after a sign-out that never reached the server, until a sign-in. */
  signOutWarning: string | null
  /**
   * Whether Sign out, here or in another tab, ended the last session this tab
   * had. Sign-in must then not return to a page from before.
   */
  leftBySignOut: boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [signOutWarning, setSignOutWarning] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const userChanges = useRef(0)
  const lastSession = useRef<string | null>(null)
  const [leftBySignOut, setLeftBySignOut] = useState(false)
  const signingOut = useRef<{
    session: string | null
    done: Promise<void>
  } | null>(null)
  const trackUser = useRef(
    createUserChangeTracker(() => {
      userChanges.current += 1
      queryClient.clear()
    }),
  )

  useEffect(() => {
    const supabase = createSupabaseBrowserClient()

    // Cached query results belong to one user; drop them when it changes.
    function applyUser(next: User | null) {
      trackUser.current(next?.id ?? null)
      setUser(next)
      if (next) setSignOutWarning(null)
      checkSignOut()
      setIsLoading(false)
    }
    function checkSignOut() {
      setLeftBySignOut(wasSignedOut(lastSession.current))
    }

    // Checks the stored session with the server. A sign-out or another sign-in
    // since then is newer than this answer, and an unreachable server says
    // nothing about the session. Any other error means it is not valid.
    const changesBefore = userChanges.current
    supabase.auth.getUser().then(({ data, error }) => {
      if (userChanges.current !== changesBefore) return
      if (isAuthRetryableFetchError(error)) return
      applyUser(data.user)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) lastSession.current = sessionIdOf(session.access_token)
      applyUser(session?.user ?? null)
    })
    // Another tab's SIGNED_OUT can arrive before what it stored.
    window.addEventListener('storage', checkSignOut)

    return () => {
      subscription.unsubscribe()
      window.removeEventListener('storage', checkSignOut)
    }
  }, [queryClient])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: user !== null,
      signInWithPassword: async (email, password) => {
        const supabase = createSupabaseBrowserClient()
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        })
        return { error: error?.message ?? null }
      },
      signUpWithPassword: async (email, password, options) => {
        const supabase = createSupabaseBrowserClient()
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options,
        })
        return {
          error: error?.message ?? null,
          hasSession: data.session !== null,
        }
      },
      // A second click joins the first: on its own it could end after the next
      // person has signed in, and sign them out. A click for another session is
      // a sign-out of its own.
      signOut: () => {
        const session = lastSession.current
        if (signingOut.current?.session === session)
          return signingOut.current.done
        const done = signOutOfDevice(
          createSupabaseBrowserClient(),
          () => lastSession.current,
        )
          .then((reached) => {
            if (!reached)
              setSignOutWarning(
                "Signed out on this device. We couldn't reach the server, so other devices may still be signed in.",
              )
          })
          .finally(() => {
            // By now a newer sign-out may be running.
            if (signingOut.current?.done === done) signingOut.current = null
          })
        signingOut.current = { session, done }
        return done
      },
      signOutWarning: user ? null : signOutWarning,
      leftBySignOut,
    }),
    [user, isLoading, signOutWarning, leftBySignOut],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth() {
  const context = use(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
