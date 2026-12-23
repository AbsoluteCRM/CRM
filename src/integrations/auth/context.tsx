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

import { markSignedOut, signOutOfDevice, wasSignedOut } from './sign-out'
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
   * Whether this tab was signed in until someone clicked Sign out, here or in
   * another tab. Sign-in must then not return to a page from before.
   */
  leftBySignOut: () => boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [signOutWarning, setSignOutWarning] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const userChanges = useRef(0)
  const wasSignedIn = useRef(false)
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
      if (next) {
        wasSignedIn.current = true
        setSignOutWarning(null)
      }
      setIsLoading(false)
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
      applyUser(session?.user ?? null)
    })

    return () => subscription.unsubscribe()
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
        if (!error) markSignedOut(false)
        return { error: error?.message ?? null }
      },
      signUpWithPassword: async (email, password, options) => {
        const supabase = createSupabaseBrowserClient()
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options,
        })
        if (data.session) markSignedOut(false)
        return {
          error: error?.message ?? null,
          hasSession: data.session !== null,
        }
      },
      signOut: async () => {
        markSignedOut(true)
        const reached = await signOutOfDevice(createSupabaseBrowserClient())
        if (!reached)
          setSignOutWarning(
            "Signed out on this device. We couldn't reach the server, so other devices may still be signed in.",
          )
      },
      signOutWarning: user ? null : signOutWarning,
      leftBySignOut: () => wasSignedIn.current && wasSignedOut(),
    }),
    [user, isLoading, signOutWarning],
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
