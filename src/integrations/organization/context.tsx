/**
 * Organization context for the application.
 *
 * Fetches the current organization context for the application.
 * Fetches the user permissions within the current organization context.
 * Wraps the application with the organization context.
 */
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { useAuth } from '#/integrations/auth/context'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import { applyRefreshedMemberships, createForbiddenRefresher } from './refresh'
import {
  membershipOrganizations,
  pickActiveOrganizationId,
} from './organizations'

import type { ReactNode } from 'react'
import type { Organization } from './organizations'

export type { Organization } from './organizations'

/** Is asked to run `proceed` when, and if, the switch should happen. */
type SwitchHold = (proceed: () => void) => void

interface OrganizationContextValue {
  organizations: Array<Organization>
  organization: Organization | null
  permissions: Array<string>
  isLoading: boolean
  error: string | null
  setActiveOrganization: (id: string) => void
  reloadAndSelectOrganization: (id: string) => Promise<void>
  /** Puts `hold` in front of `setActiveOrganization`. Returns the release. */
  holdSwitch: (hold: SwitchHold) => () => void
}

interface OrganizationState {
  userId: string | null
  organizations: Array<Organization>
  activeId: string | null
  isLoading: boolean
  error: string | null
}

function emptyState(userId: string | null = null): OrganizationState {
  return {
    userId,
    organizations: [],
    activeId: null,
    isLoading: userId !== null,
    error: null,
  }
}

function storageKey(userId: string) {
  return `crm:active-organization:${userId}`
}

function savedOrganization(userId: string) {
  try {
    return window.localStorage.getItem(storageKey(userId))
  } catch {
    return null
  }
}

function saveOrganization(userId: string, id: string) {
  try {
    window.localStorage.setItem(storageKey(userId), id)
  } catch {
    // Selection still works in memory when browser storage is unavailable.
  }
}

/** A user's active memberships, oldest first. Each caller handles the error. */
function fetchMemberships(
  supabase: ReturnType<typeof createSupabaseBrowserClient>,
  userId: string,
) {
  return supabase
    .from('organization_members')
    .select(
      'role, organizations!organization_members_organization_id_fkey(id, name)',
    )
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
}

// Create a context for managing the current organization and its related state.
const OrganizationContext = createContext<OrganizationContextValue | null>(null)

export function OrganizationProvider({ children }: { children: ReactNode }) {
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth()
  const userId = isAuthenticated ? (user?.id ?? null) : null
  const [state, setState] = useState<OrganizationState>(() => emptyState())

  const currentUserId = useRef(userId)
  currentUserId.current = userId
  const latestState = useRef(state)
  latestState.current = state
  const switchHold = useRef<SwitchHold | null>(null)
  const holdSwitch = useCallback((hold: SwitchHold) => {
    switchHold.current = hold
    return () => {
      if (switchHold.current === hold) switchHold.current = null
    }
  }, [])
  const loadVersion = useRef(0)
  const latestReload = useRef(0)
  const queryClient = useQueryClient()

  // A FORBIDDEN from any request may mean this user's role changed. Reload
  // the memberships in the background (no loading flip, so open drafts stay),
  // at most once every 30 seconds.
  useEffect(() => {
    if (!userId) return
    const activeUserId = userId

    async function refresh() {
      const version = loadVersion.current
      const supabase = createSupabaseBrowserClient()
      const { data, error } = await fetchMemberships(supabase, activeUserId)
      if (error || version !== loadVersion.current) return
      if (currentUserId.current !== activeUserId) return
      const organizations = membershipOrganizations(data)
      setState((current) =>
        applyRefreshedMemberships(
          current,
          activeUserId,
          organizations,
          savedOrganization(activeUserId),
        ),
      )
    }

    const onEvent = createForbiddenRefresher(refresh)
    const stopQueries = queryClient.getQueryCache().subscribe(onEvent)
    const stopMutations = queryClient.getMutationCache().subscribe(onEvent)
    return () => {
      stopQueries()
      stopMutations()
    }
  }, [userId, queryClient])

  // Fetch context on user authentication change
  useEffect(() => {
    if (isAuthLoading || !userId) {
      setState(emptyState())
      return
    }

    let cancelled = false
    const version = ++loadVersion.current
    setState(emptyState(userId))

    async function loadOrganizations() {
      try {
        const supabase = createSupabaseBrowserClient()
        const { data, error } = await fetchMemberships(supabase, userId!)

        if (cancelled || version !== loadVersion.current) return
        if (error) throw error

        const organizations = membershipOrganizations(data)
        const activeId = pickActiveOrganizationId(
          organizations,
          savedOrganization(userId!),
        )
        setState({
          userId,
          organizations,
          activeId,
          isLoading: false,
          error: null,
        })
      } catch (error) {
        if (cancelled || version !== loadVersion.current) return
        setState({
          ...emptyState(userId),
          isLoading: false,
          error:
            typeof error === 'object' &&
            error !== null &&
            'message' in error &&
            typeof error.message === 'string'
              ? error.message
              : 'Failed to load organizations',
        })
      }
    }

    void loadOrganizations()
    return () => {
      cancelled = true
    }
  }, [userId, isAuthLoading])

  const value = useMemo<OrganizationContextValue>(() => {
    const isCurrentUser =
      !isAuthLoading && userId !== null && state.userId === userId
    const organizations = isCurrentUser ? state.organizations : []
    const organization =
      organizations.find((org) => org.id === state.activeId) ?? null

    return {
      organizations,
      organization,
      permissions: organization?.permissions ?? [],
      isLoading:
        isAuthLoading ||
        (userId !== null && (!isCurrentUser || state.isLoading)),
      error: isCurrentUser ? state.error : null,
      reloadAndSelectOrganization: async (id) => {
        const requestedUser = userId
        if (!requestedUser) throw new Error('Sign in to open your team.')
        const reload = ++latestReload.current
        const version = loadVersion.current
        const supabase = createSupabaseBrowserClient()
        const { data, error } = await fetchMemberships(supabase, requestedUser)
        if (error)
          throw new Error('Could not load your teams. Retry opening the team.')
        const { data: auth } = await supabase.auth.getUser()
        if (
          auth.user?.id !== requestedUser ||
          currentUserId.current !== requestedUser ||
          version !== loadVersion.current ||
          reload !== latestReload.current
        ) {
          throw new Error(
            'Your account changed. Sign in and open your team from the dashboard.',
          )
        }
        const loaded = membershipOrganizations(data)
        if (!loaded.some((org) => org.id === id))
          throw new Error(
            'Your team is not available yet. Retry opening the team.',
          )
        // Drop any load or refresh still running: its answer is older.
        loadVersion.current += 1
        setState({
          userId: requestedUser,
          organizations: loaded,
          activeId: id,
          isLoading: false,
          error: null,
        })
        saveOrganization(requestedUser, id)
      },
      setActiveOrganization: (id) => {
        if (!userId || !organizations.some((org) => org.id === id)) return
        const select = () => {
          setState((current) =>
            current.userId === userId ? { ...current, activeId: id } : current,
          )
          saveOrganization(userId, id)
        }
        const hold = switchHold.current
        if (!hold || id === organization?.id) return select()
        hold(() => {
          // Time has passed: the account or its companies may have changed.
          const latest = latestState.current
          if (currentUserId.current !== userId || latest.userId !== userId)
            return
          if (latest.organizations.some((org) => org.id === id)) select()
        })
      },
      holdSwitch,
    }
  }, [userId, isAuthLoading, state, holdSwitch])

  return <OrganizationContext value={value}>{children}</OrganizationContext>
}

export function useOrganization() {
  const context = use(OrganizationContext)
  if (!context) {
    throw new Error(
      'useOrganization must be used within an OrganizationProvider',
    )
  }
  return context
}
