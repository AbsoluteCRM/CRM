import { useEffect, useRef, useState } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { ChevronUp } from 'lucide-react'

import { useNewRequests } from '#/integrations/requests/requests'
import { useOrganization } from '#/integrations/organization/context'
import { ROLE_LABEL } from '#/integrations/organization/permissions'
import { useRole } from '#/integrations/organization/use-role'
import { cn } from '#/lib/utils'
import OrgAvatar from './OrgAvatar'
import { MOBILE_MORE, MOBILE_PRIMARY } from './navItems'
import type { NavItem } from './navItems'

/** Keeps page content clear of the fixed phone bar. */
export const PHONE_NAV_CLEARANCE =
  'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0'

/** Movement under this is a tap, so the link under the finger still fires. */
const DRAG_THRESHOLD = 8
const SWIPE_DISTANCE = 40
const FLICK_SPEED = 0.5 // px per ms

const SHEET_ID = 'mobile-nav-sheet'

export interface MobileNavOrg {
  name: string
  roleLabel: string
  avatar?: React.ReactNode
}

/**
 * Phone bottom bar, role-filtered items passed in. Swiping up on the bar, or
 * tapping the handle, opens a sheet with the secondary items. Presentational,
 * so it renders without the organization context.
 */
export function MobileNavView({
  primary,
  more,
  requestBadge = 0,
  org,
  pathname,
}: {
  primary: ReadonlyArray<NavItem>
  more: ReadonlyArray<NavItem>
  requestBadge?: number
  org: MobileNavOrg | null
  pathname: string
}) {
  // The sheet is open for the path it was opened on, so navigating closes it.
  const [openFor, setOpenFor] = useState<string | null>(null)
  const open = openFor === pathname && more.length > 0
  const close = () => setOpenFor(null)

  const handleRef = useRef<HTMLButtonElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(false)
  const drag = useRef<{
    id: number
    x: number
    y: number
    t: number
    active: boolean
  } | null>(null)
  const suppressClick = useRef(false)

  useEffect(() => {
    if (open) {
      sheetRef.current?.querySelector<HTMLElement>('a')?.focus()
    } else if (wasOpen.current) {
      handleRef.current?.focus()
    }
    wasOpen.current = open
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenFor(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (primary.length + more.length === 0) return null

  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      t: e.timeStamp,
      active: false,
    }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId || d.active) return
    const dy = e.clientY - d.y
    const dx = e.clientX - d.x
    if (Math.abs(dy) > DRAG_THRESHOLD && Math.abs(dy) > Math.abs(dx)) {
      d.active = true
      e.currentTarget.setPointerCapture(e.pointerId)
    }
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d || d.id !== e.pointerId || !d.active) return
    // A click follows a drag; swallow it so the link under the finger stays put.
    suppressClick.current = true
    setTimeout(() => (suppressClick.current = false), 0)
    const dy = e.clientY - d.y
    const speed = Math.abs(dy) / Math.max(e.timeStamp - d.t, 1)
    const far = Math.abs(dy) > SWIPE_DISTANCE || speed > FLICK_SPEED
    if (!far) return
    if (dy < 0) {
      if (more.length > 0) setOpenFor(pathname)
    } else {
      close()
    }
  }

  return (
    <>
      {open && (
        <div
          aria-hidden
          className="fixed inset-0 z-50 bg-black/40 md:hidden"
          onClick={close}
        />
      )}
      <nav
        aria-label="Main"
        className="fixed right-0 bottom-0 left-0 z-50 touch-none bg-(--leaf-900) pb-[env(safe-area-inset-bottom)] text-(--cream) shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.5)] md:hidden"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
        onClickCapture={(e) => {
          if (suppressClick.current) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}
        // Any tap on an item closes the sheet, even the current page's.
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a')) close()
        }}
      >
        {open && (
          <div
            ref={sheetRef}
            id={SHEET_ID}
            className="max-h-[min(60dvh,26rem)] overflow-y-auto overscroll-contain border-b border-white/10 p-3"
          >
            <div className="grid grid-cols-2 gap-2">
              {more.map((item) => (
                <SheetLink key={item.to} item={item} />
              ))}
            </div>
            {org && (
              <div className="mt-3 flex items-center gap-3 rounded-2xl bg-white/6 p-2">
                {org.avatar ?? (
                  <span
                    aria-hidden
                    className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-(--leaf-700) text-sm font-bold text-white"
                  >
                    {org.name.charAt(0)}
                  </span>
                )}
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-bold">
                    {org.name}
                  </span>
                  <span className="block text-[11px] text-(--cream)/55 capitalize">
                    {org.roleLabel}
                  </span>
                </span>
              </div>
            )}
          </div>
        )}
        {more.length > 0 && (
          <button
            ref={handleRef}
            type="button"
            aria-expanded={open}
            aria-controls={SHEET_ID}
            aria-label="More"
            onClick={() => (open ? close() : setOpenFor(pathname))}
            className="flex h-5 w-full cursor-pointer items-center justify-center text-(--cream)/50"
          >
            <ChevronUp
              className={cn(
                'size-4 transition-transform',
                open && 'rotate-180',
              )}
              aria-hidden
            />
          </button>
        )}
        <div
          className={cn('flex gap-1 px-2 pb-1', more.length === 0 && 'pt-1')}
        >
          {primary.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="relative flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 text-[11px] font-semibold text-(--cream)/70 no-underline"
              activeProps={{
                className:
                  '!bg-(--lime) !text-(--leaf-950) shadow-[0_8px_20px_-10px_rgba(198,239,106,0.8)]',
              }}
            >
              <item.icon className="size-5 shrink-0" aria-hidden />
              <span className="max-w-full truncate">
                {item.mobileLabel ?? item.label}
              </span>
              {item.section === 'requests' && requestBadge > 0 ? (
                <span className="absolute top-1 left-1/2 ml-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-(--clay) px-1 text-[10px] font-bold text-white">
                  {requestBadge}
                </span>
              ) : null}
            </Link>
          ))}
        </div>
      </nav>
    </>
  )
}

function SheetLink({ item }: { item: NavItem }) {
  return (
    <Link
      to={item.to}
      className="flex min-h-11 items-center gap-3 rounded-2xl bg-white/6 px-3 text-[14px] font-semibold text-(--cream)/85 no-underline"
      activeProps={{
        className: '!bg-(--lime) !text-(--leaf-950)',
      }}
    >
      <item.icon className="size-5 shrink-0" aria-hidden />
      {item.label}
    </Link>
  )
}

/** The phone bottom bar for the signed-in user's role and active organization. */
export default function MobileNav() {
  const access = useRole()
  const { organization, isLoading } = useOrganization()
  const newRequests = useNewRequests().count
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const orgName = organization?.name ?? (isLoading ? 'Loading…' : 'No company')

  return (
    <MobileNavView
      primary={MOBILE_PRIMARY.filter((n) => access.canSee(n.section))}
      more={MOBILE_MORE.filter((n) => access.canSee(n.section))}
      requestBadge={newRequests}
      pathname={pathname}
      org={{
        name: orgName,
        roleLabel: organization ? ROLE_LABEL[organization.role] : 'Workspace',
        avatar: (
          <OrgAvatar name={orgName} className="size-9 rounded-xl text-sm" />
        ),
      }}
    />
  )
}
