import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { expect, mocked, screen, userEvent, waitFor } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { AuthProvider } from '#/integrations/auth/context'
import { markSignedOut } from '#/integrations/auth/sign-out'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import { Route as SignInRoute } from '#/routes/sign-in'
import {
  createFakeBrowserSupabase,
  fakeUser,
} from '#/test/fake-browser-supabase'

/** The real sign-in page on a router in memory, opened at `url`. */
function buildRouter(url: string) {
  const root = createRootRoute({ component: Outlet })
  const signIn = createRoute({
    path: '/sign-in',
    getParentRoute: () => root,
    validateSearch: SignInRoute.options.validateSearch,
    component: SignInRoute.options.component,
  })
  const page = (path: string) =>
    createRoute({
      path,
      getParentRoute: () => root,
      component: () => <p>Page {path}</p>,
    })
  root.addChildren([signIn, page('/dashboard'), page('/requests')])
  const queryClient = new QueryClient()
  return createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: [url] }),
    Wrap: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>{children}</AuthProvider>
      </QueryClientProvider>
    ),
  })
}

let fake = createFakeBrowserSupabase()
let router: ReturnType<typeof buildRouter>

const meta = {
  title: 'Session/SignIn',
  render: () => <RouterProvider router={router as never} />,
  args: { url: '/sign-in' },
  tags: ['!dev', '!autodocs'],
  beforeEach: async ({ args }) => {
    fake = createFakeBrowserSupabase()
    window.localStorage.clear()
    router = buildRouter(args.url)
    // Loaded before rendering: a cold first load can outlast a query's wait.
    await router.load()
    mocked(createSupabaseBrowserClient).mockImplementation(() => fake.client)
    return () => {
      mocked(createSupabaseBrowserClient).mockReset()
    }
  },
} satisfies Meta<{ url: string }>
export default meta
type Story = StoryObj<{ url: string }>

const signIn = async (
  event: 'INITIAL_SESSION' | 'SIGNED_OUT' = 'INITIAL_SESSION',
) => {
  await fake.listening()
  fake.emit(event, null)
  await userEvent.type(await screen.findByLabelText('Email'), 'a@example.com')
  await userEvent.type(screen.getByLabelText('Password'), 'password1')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

export const GoesToTheDashboard: Story = {
  play: async () => {
    await signIn()
    await screen.findByText('Page /dashboard')
  },
}

export const ReturnsToTheRequestedPage: Story = {
  args: { url: '/sign-in?redirect=%2Frequests%3Forg%3Do1%26id%3Dr1' },
  play: async () => {
    await signIn()
    await screen.findByText('Page /requests')
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ org: 'o1', id: 'r1' }),
    )
  },
}

export const SignOutForgetsTheRequestedPage: Story = {
  args: { url: '/sign-in?redirect=%2Frequests%3Forg%3Do1%26id%3Dr1' },
  play: async () => {
    await fake.listening()
    fake.emit('INITIAL_SESSION', fakeUser('u1'))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign out' }),
    )
    await screen.findByLabelText('Email')
    await expect(router.state.location.href).toBe('/sign-in')
  },
}

export const SignOutInAnotherTabForgetsThePage: Story = {
  args: { url: '/sign-in?redirect=%2Frequests%3Forg%3Do1%26id%3Dr1' },
  play: async () => {
    await fake.listening()
    fake.emit('INITIAL_SESSION', null)
    await screen.findByLabelText('Email')
    // Another tab signs in, then out.
    fake.emit('SIGNED_IN', fakeUser('u1'))
    await screen.findByRole('button', { name: 'Sign out' })
    markSignedOut(true)
    await signIn('SIGNED_OUT')
    await screen.findByText('Page /dashboard')
  },
}

export const RefusesAnotherSite: Story = {
  args: { url: '/sign-in?redirect=%2F%2Fevil.example' },
  play: async () => {
    await signIn()
    await screen.findByText('Page /dashboard')
  },
}
