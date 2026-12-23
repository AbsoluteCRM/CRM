import { useEffect, useRef } from 'react'
import {
  Outlet,
  createFileRoute,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'

import { useAuth } from '#/integrations/auth/context'
import { wasSignedOut } from '#/integrations/auth/sign-out'
import SidePanel from '#/components/layout/SidePanel'
import Header from '#/components/layout/Header'
import PageLoading from '#/components/layout/PageLoading'

export const Route = createFileRoute('/_authed')({
  component: AuthedLayout,
})

function AuthedLayout() {
  const { isLoading, isAuthenticated } = useAuth()
  const navigate = useNavigate()
  const router = useRouter()
  const wasSignedIn = useRef(false)

  useEffect(() => {
    if (isAuthenticated) wasSignedIn.current = true
    if (isLoading || isAuthenticated) return
    // The page asked for, so sign-in can return to it. Effects can run twice,
    // and by then the location may already be the sign-in page.
    const { pathname, href } = router.latestLocation
    if (pathname === '/sign-in') return
    // After Sign out, the next person to sign in may be someone else.
    const signedOut = wasSignedIn.current && wasSignedOut()
    void navigate({
      to: '/sign-in',
      search: signedOut ? {} : { redirect: href },
    })
  }, [isLoading, isAuthenticated, navigate, router])

  if (isLoading || !isAuthenticated) {
    return <PageLoading />
  }

  return (
    <div className="h-screen">
      <Header />

      <main className="flex h-screen">
        <SidePanel />
        <Outlet />
      </main>
    </div>
  )
}
