import {
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from '@supabase/supabase-js'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { createTRPCClient } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import {
  expect,
  fn,
  mocked,
  screen,
  spyOn,
  userEvent,
  waitFor,
} from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { AuthProvider } from '#/integrations/auth/context'
import { markSignedOut } from '#/integrations/auth/sign-out'
import { OrganizationProvider } from '#/integrations/organization/context'
import { Route as SignInRoute } from '#/routes/sign-in'
import { TRPCProvider } from '#/integrations/trpc/react'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import { Route as AuthedRoute } from '#/routes/_authed'
import {
  createFakeBrowserSupabase,
  fakeUser,
  membership,
} from '#/test/fake-browser-supabase'
import type { TRPCRouter } from '#/integrations/trpc/router'

let fake = createFakeBrowserSupabase()
const operations = fn()
const privatePage = fn()

/** The real guard around one private page, on a router in memory. */
function buildRouter() {
  const root = createRootRoute({ component: Outlet })
  const authed = createRoute({
    id: '_authed',
    getParentRoute: () => root,
    component: AuthedRoute.options.component,
  })
  const clients = createRoute({
    path: '/clients',
    getParentRoute: () => authed,
    component: () => {
      privatePage()
      return <p>Private clients</p>
    },
  })
  const publicPage = (path: string) =>
    createRoute({
      path,
      getParentRoute: () => root,
      component: () => <p>Public page {path}</p>,
    })
  authed.addChildren([clients])
  // The real page, under a layout that names it like the other public pages.
  const signInLayout = createRoute({
    id: 'sign-in-layout',
    getParentRoute: () => root,
    component: () => (
      <>
        <p>Public page /sign-in</p>
        <Outlet />
      </>
    ),
  })
  signInLayout.addChildren([
    createRoute({
      path: '/sign-in',
      getParentRoute: () => signInLayout,
      component: SignInRoute.options.component,
    }),
  ])
  root.addChildren([authed, signInLayout, publicPage('/')])
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // Records each call and never answers.
  const trpc = createTRPCClient<TRPCRouter>({
    links: [
      () =>
        ({ op }) =>
          observable(() => {
            operations(op.path)
          }),
    ],
  })
  return createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/clients?id=7'] }),
    Wrap: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={trpc} queryClient={queryClient}>
          <AuthProvider>
            <OrganizationProvider>{children}</OrganizationProvider>
          </AuthProvider>
        </TRPCProvider>
      </QueryClientProvider>
    ),
  })
}
let router: ReturnType<typeof buildRouter>

const meta = {
  title: 'Session/AuthedLayout',
  render: () => <RouterProvider router={router as never} />,
  tags: ['!dev', '!autodocs'],
  beforeEach: async () => {
    fake = createFakeBrowserSupabase()
    operations.mockClear()
    privatePage.mockClear()
    window.localStorage.clear()
    router = buildRouter()
    await router.load()
    mocked(createSupabaseBrowserClient).mockImplementation(() => fake.client)
    return () => {
      mocked(createSupabaseBrowserClient).mockReset()
    }
  },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const navigation = () => screen.queryByRole('navigation', { name: 'Main' })

const signedIn = async () => {
  await fake.listening()
  fake.emit('INITIAL_SESSION', fakeUser('u1'))
  await screen.findByText('Private clients')
  await waitFor(() => expect(fake.loads).toHaveLength(1))
  fake.loads[0].resolve({ data: [membership('a')], error: null })
  await waitFor(() =>
    expect(screen.getByRole('banner')).toHaveTextContent('Org a'),
  )
}

export const LoadingShowsNothingPrivate: Story = {
  play: async () => {
    await fake.listening()
    await expect(await screen.findByRole('status')).toHaveTextContent(
      'Loading…',
    )
    await expect(screen.queryByRole('banner')).toBeNull()
    await expect(navigation()).toBeNull()
    await expect(privatePage).not.toHaveBeenCalled()
    await expect(operations).not.toHaveBeenCalled()
    await expect(router.state.location.pathname).toBe('/clients')
  },
}

export const SignedOutRedirects: Story = {
  play: async () => {
    await fake.listening()
    fake.emit('INITIAL_SESSION', null)
    await screen.findByText('Public page /sign-in')
    await expect(router.state.location.pathname).toBe('/sign-in')
    await expect(router.state.location.search).toEqual({
      redirect: '/clients?id=7',
    })
    await expect(privatePage).not.toHaveBeenCalled()
    await expect(operations).not.toHaveBeenCalled()
  },
}

export const SignedInRenders: Story = {
  play: async () => {
    await signedIn()
    await expect(screen.getByRole('banner')).toBeInTheDocument()
    await expect(navigation()).toBeInTheDocument()
    await expect(screen.getByText('Private clients')).toBeInTheDocument()
    await expect(router.state.location.href).toBe('/clients?id=7')
  },
}

export const SessionEndsWhileMounted: Story = {
  play: async () => {
    await signedIn()
    // As sent when the server ended the session.
    fake.emit('SIGNED_OUT', null)
    await screen.findByText('Public page /sign-in')
    await expect(screen.queryByText('Private clients')).toBeNull()
    await expect(router.state.location.pathname).toBe('/sign-in')
    await expect(router.state.location.search).toEqual({
      redirect: '/clients?id=7',
    })
  },
}

export const SignOutInAnotherTab: Story = {
  play: async () => {
    await signedIn()
    fake.signOutElsewhere()
    await screen.findByText('Public page /sign-in')
    await expect(router.state.location.href).toBe('/sign-in')
  },
}

async function signOutFromMenu() {
  await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
  await userEvent.click(
    await screen.findByRole('button', { name: /sign out/i }),
  )
  await screen.findByText('Public page /sign-in')
}

export const BackAfterSignOutForgetsThePage: Story = {
  play: async () => {
    await signedIn()
    await router.navigate({ href: '/clients?id=8' })
    await signOutFromMenu()
    fake.answerSignInWith({
      data: { user: null, session: null },
      error: { message: 'Invalid login credentials' },
    })
    await userEvent.type(screen.getByLabelText('Email'), 'b@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'password1')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByText('Invalid login credentials')
    // Back to the last page, then to the one before it.
    for (const steps of [-1, -2]) {
      const visited: Array<string> = []
      const stop = router.history.subscribe(({ location }) =>
        visited.push(location.href),
      )
      router.history.go(steps)
      await waitFor(() => expect(visited).toHaveLength(2))
      stop()
      await expect(visited[0]).toMatch(/^\/clients/)
      await expect(visited[1]).toBe('/sign-in')
    }
  },
}

// `getItem` still works when storage is full.
export const SignOutWithFullStorageForgetsThePage: Story = {
  play: async () => {
    await signedIn()
    markSignedOut('earlier-session')
    const set = spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
    try {
      await signOutFromMenu()
      await expect(router.state.location.href).toBe('/sign-in')
    } finally {
      set.mockRestore()
    }
  },
}

export const SignOutWithoutStorageForgetsThePage: Story = {
  play: async () => {
    await signedIn()
    const blocked = () => {
      throw new DOMException('Blocked', 'SecurityError')
    }
    const get = spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    const set = spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    try {
      await signOutFromMenu()
      await expect(router.state.location.href).toBe('/sign-in')
    } finally {
      get.mockRestore()
      set.mockRestore()
    }
  },
}

// The server ended a session that began after someone else signed out.
export const EndedSessionAfterSignOutReturns: Story = {
  play: async () => {
    markSignedOut('earlier-session')
    await fake.listening()
    fake.emit('INITIAL_SESSION', fakeUser('u1'))
    await screen.findByText('Private clients')
    fake.users[0].resolve({
      data: { user: null },
      error: new AuthSessionMissingError(),
    })
    await screen.findByText('Public page /sign-in')
    await expect(router.state.location.search).toEqual({
      redirect: '/clients?id=7',
    })
  },
}

// Opening a link later still returns to it.
export const LinkAfterSignOutReturns: Story = {
  play: async () => {
    markSignedOut('earlier-session')
    await fake.listening()
    fake.emit('INITIAL_SESSION', null)
    await screen.findByText('Public page /sign-in')
    await expect(router.state.location.search).toEqual({
      redirect: '/clients?id=7',
    })
  },
}

export const SignOutFromMenu: Story = {
  play: async () => {
    await signedIn()
    const visited: Array<string> = []
    router.history.subscribe(({ location }) => visited.push(location.pathname))
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(
      await screen.findByRole('button', { name: /sign out/i }),
    )
    await waitFor(() =>
      expect(screen.queryByText('Private clients')).toBeNull(),
    )
    await screen.findByText('Public page /sign-in')
    await expect(visited).toEqual(['/sign-in'])
    await expect(router.state.location.href).toBe('/sign-in')
    await expect(screen.queryByRole('banner')).toBeNull()
    await expect(navigation()).toBeNull()
  },
}

export const SignOutFailureShows: Story = {
  play: async () => {
    await signedIn()
    fake.expireOffline()
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(
      await screen.findByRole('button', { name: /sign out/i }),
    )
    await expect(await screen.findByRole('alert')).toHaveTextContent(
      "Signed out on this device. We couldn't reach the server, so other devices may still be signed in.",
    )
    await expect(router.state.location.pathname).toBe('/sign-in')
  },
}

export const NetworkFailureKeepsPage: Story = {
  play: async () => {
    await signedIn()
    fake.users[0].resolve({
      data: { user: null },
      error: new AuthRetryableFetchError('Failed to fetch', 0),
    })
    await new Promise((r) => setTimeout(r, 100))
    await expect(screen.getByText('Private clients')).toBeInTheDocument()
    await expect(router.state.location.href).toBe('/clients?id=7')
  },
}

export const SessionRefreshKeepsPage: Story = {
  play: async () => {
    await signedIn()
    const page = screen.getByText('Private clients')
    fake.emit('TOKEN_REFRESHED', {
      ...fakeUser('u1'),
      email: 'new@example.com',
    })
    // The menu shows the new email once the refresh has rendered.
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await screen.findAllByText('new@example.com')
    await expect(screen.getByText('Private clients')).toBe(page)
    await expect(fake.loads).toHaveLength(1)
    await expect(router.state.location.href).toBe('/clients?id=7')
  },
}
