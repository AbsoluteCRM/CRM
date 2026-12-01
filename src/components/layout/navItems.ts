import {
  Calendar,
  HardHat,
  Handshake,
  HomeIcon,
  MessageSquareDiff,
  Settings,
  Toolbox,
  Users,
  Route,
} from 'lucide-react'

import type { Section } from '#/integrations/organization/permissions'

export const NAV = [
  {
    label: 'Dashboard',
    mobileLabel: 'Home',
    icon: HomeIcon,
    to: '/dashboard',
    section: 'dashboard',
  },
  {
    label: 'Requests',
    icon: MessageSquareDiff,
    to: '/requests',
    section: 'requests',
  },
  {
    label: 'Route Builder',
    icon: Route,
    to: '/route-builder',
    section: 'route-builder',
  },
  { label: 'Calendar', icon: Calendar, to: '/calendar', section: 'calendar' },
  { label: 'Jobs', icon: HardHat, to: '/jobs', section: 'jobs' },
  { label: 'Clients', icon: Handshake, to: '/clients', section: 'clients' },
  { label: 'Team', icon: Users, to: '/teams', section: 'teams' },
  { label: 'Services', icon: Toolbox, to: '/services', section: 'services' },
] as const satisfies ReadonlyArray<{
  label: string
  mobileLabel?: string
  icon: React.ElementType
  to: string
  section: Section
}>

export type NavTarget = (typeof NAV)[number]['to'] | '/settings'

export interface NavItem {
  label: string
  /** Short label for the phone bottom bar. */
  mobileLabel?: string
  icon: React.ElementType
  to: NavTarget
  section: Section
}

const PRIMARY: ReadonlyArray<Section> = [
  'dashboard',
  'requests',
  'calendar',
  'jobs',
  'clients',
]

/** The five sections kept on the phone bottom bar. */
export const MOBILE_PRIMARY: ReadonlyArray<NavItem> = NAV.filter((n) =>
  PRIMARY.includes(n.section),
)

/**
 * Revealed by swiping the phone bar up. Settings lives here only: the desktop
 * rail renders it separately from `NAV`.
 */
export const MOBILE_MORE: ReadonlyArray<NavItem> = [
  ...NAV.filter((n) => !PRIMARY.includes(n.section)),
  { label: 'Settings', icon: Settings, to: '/settings', section: 'settings' },
]
