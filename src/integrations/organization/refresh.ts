import { pickActiveOrganizationId } from './organizations'

import type { Organization } from './organizations'

export const REFRESH_INTERVAL_MS = 30_000

export function isForbidden(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'data' in error &&
    typeof error.data === 'object' &&
    error.data !== null &&
    'code' in error.data &&
    error.data.code === 'FORBIDDEN'
  )
}

/**
 * Query and mutation cache listener: runs `refresh` on a FORBIDDEN error,
 * not while one is running and at most once per interval.
 */
export function createForbiddenRefresher(
  refresh: () => Promise<void>,
  now: () => number = Date.now,
) {
  let lastRefresh = 0
  let inFlight = false
  return (event: {
    type: string
    action?: { type?: string; error?: unknown }
  }) => {
    if (event.type !== 'updated' || event.action?.type !== 'error') return
    if (!isForbidden(event.action.error)) return
    const at = now()
    if (inFlight || at - lastRefresh < REFRESH_INTERVAL_MS) return
    lastRefresh = at
    inFlight = true
    refresh()
      .catch(() => {})
      .finally(() => {
        inFlight = false
      })
  }
}

interface MembershipState {
  userId: string | null
  organizations: Array<Organization>
  activeId: string | null
  error: string | null
}

/**
 * State after a background membership refresh: new organizations, a valid
 * active one, and any earlier load error cleared. Returns the same object
 * when nothing changed. Never touches `isLoading`.
 */
export function applyRefreshedMemberships<TState extends MembershipState>(
  current: TState,
  userId: string,
  organizations: Array<Organization>,
  savedId: string | null,
): TState {
  if (current.userId !== userId) return current
  if (
    current.error === null &&
    JSON.stringify(current.organizations) === JSON.stringify(organizations)
  )
    return current
  const keep = organizations.some((org) => org.id === current.activeId)
  return {
    ...current,
    organizations,
    activeId: keep
      ? current.activeId
      : pickActiveOrganizationId(organizations, savedId),
    error: null,
  }
}
