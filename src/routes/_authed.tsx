import { useEffect } from 'react'
import {
  Outlet,
  createFileRoute,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'

import { useAuth } from '#/integrations/auth/context'
import SidePanel from '#/components/layout/SidePanel'
import Header from '#/components/layout/Header'
import PageLoading from '#/components/layout/PageLoading'

export const Route = createFileRoute('/_authed')({
  component: AuthedLayout,
})

function AuthedLayout() {
  const { isLoading, isAuthenticated, leftBySignOut } = useAuth()
  const navigate = useNavigate()
  const router = useRouter()

  useEffect(() => {
    if (isLoading || isAuthenticated) return
    // The page asked for, so sign-in can return to it. Effects can run twice,
    // and by then the location may already be the sign-in page.
    const { pathname, href } = router.latestLocation
    if (pathname === '/sign-in') return
    // After Sign out, the next person to sign in may be someone else.
    void navigate({
      to: '/sign-in',
      search: leftBySignOut() ? {} : { redirect: href },
    })
  }, [isLoading, isAuthenticated, leftBySignOut, navigate, router])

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
