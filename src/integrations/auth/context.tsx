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
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const queryClient = useQueryClient()
  const userChanges = useRef(0)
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
      signOut: async () => {
        const supabase = createSupabaseBrowserClient()
        const { error } = await supabase.auth.signOut()
        if (error) throw new Error('Could not sign out. Try again.')
      },
    }),
    [user, isLoading],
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
