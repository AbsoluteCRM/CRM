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
import { expect, mocked, screen, userEvent, waitFor } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { AuthProvider } from '#/integrations/auth/context'
import { OrganizationProvider } from '#/integrations/organization/context'
import { TRPCProvider } from '#/integrations/trpc/react'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import { Route as AcceptInviteRoute } from '#/routes/accept-invite'
import {
  createFakeBrowserSupabase,
  fakeUser,
} from '#/test/fake-browser-supabase'
import type { TRPCRouter } from '#/integrations/trpc/router'

let fake = createFakeBrowserSupabase()

/** The real page on a router in memory. Requests never answer. */
function buildRouter() {
  const root = createRootRoute({ component: Outlet })
  root.addChildren([
    createRoute({
      path: '/accept-invite',
      getParentRoute: () => root,
      validateSearch: AcceptInviteRoute.options.validateSearch,
      component: AcceptInviteRoute.options.component,
    }),
  ])
  const queryClient = new QueryClient()
  const trpc = createTRPCClient<TRPCRouter>({
    links: [() => () => observable(() => {})],
  })
  return createRouter({
    routeTree: root,
    history: createMemoryHistory({
      initialEntries: [`/accept-invite?token=${'a'.repeat(64)}`],
    }),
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
  title: 'Session/AcceptInvitePage',
  render: () => <RouterProvider router={router as never} />,
  tags: ['!dev', '!autodocs'],
  beforeEach: async () => {
    fake = createFakeBrowserSupabase()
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

export const SignOutFailureStays: Story = {
  play: async () => {
    await fake.listening()
    fake.emit('INITIAL_SESSION', fakeUser('u1'))
    fake.failSignOut()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use another account' }),
    )
    await screen.findByLabelText('Email')
    await new Promise((r) => setTimeout(r, 50))
    await expect(screen.getByRole('alert')).toHaveTextContent(
      "Signed out on this device. We couldn't reach the server, so other devices may still be signed in.",
    )
    fake.emit('SIGNED_IN', fakeUser('u2'))
    await screen.findByText('u2@example.com')
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  },
}
