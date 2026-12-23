import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { TRPCClientError, createTRPCClient } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import {
  expect,
  fn,
  mocked,
  screen,
  userEvent,
  waitFor,
  within,
} from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { AuthProvider } from '#/integrations/auth/context'
import { OrganizationProvider } from '#/integrations/organization/context'
import { parseCompanySettings } from '#/integrations/settings/schema'
import { TRPCProvider } from '#/integrations/trpc/react'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import { Toaster } from '#/lib/toast'
import { Route as RequestsRoute } from '#/routes/_authed/requests'
import { Route as SettingsRoute } from '#/routes/_authed/settings'
import {
  createFakeBrowserSupabase,
  fakeUser,
  membership,
} from '#/test/fake-browser-supabase'
import type { TRPCRouter } from '#/integrations/trpc/router'

/** The alert states of the Requests and Settings pages, on the real routes. */
type Args = {
  url: string
  role: string
  companyEnabled: boolean
  enabled: boolean
  sending: boolean
  load: 'ok' | 'fail'
  save: 'ok' | 'hang' | 'fail'
}

const operations = fn()

const request = (org: string, id: string, name: string, minutes: number) => ({
  id,
  organization_id: org,
  client_id: null,
  service_id: 's1',
  contact_name: name,
  contact_email: 'customer@example.com',
  contact_phone: null,
  address: '18 Sample Ridge Way NW',
  notes: null,
  info_needed: null,
  status: 'submitted',
  source: 'web_form',
  submitted_at: new Date(Date.now() - minutes * 60_000).toISOString(),
  created_at: '2026-12-21T12:00:00Z',
  updated_at: '2026-12-21T12:00:00Z',
  services: [{ id: 's1', name: 'Snow clearing', color: '#0ea5e9' }],
})

const REQUESTS: Record<string, Array<ReturnType<typeof request>>> = {
  a: [request('a', 'r1', 'Maya Lindqvist', 12)],
  b: [
    request('b', 'r2', 'Calla Winslow', 30),
    request('b', 'r3', 'Jonas Peverell', 90),
  ],
}

function buildRouter(args: Args, server: Args) {
  const root = createRootRoute({ component: Outlet })
  const requests = createRoute({
    path: '/requests',
    getParentRoute: () => root,
    validateSearch: RequestsRoute.options.validateSearch,
    component: RequestsRoute.options.component,
  })
  const settings = createRoute({
    path: '/settings',
    getParentRoute: () => root,
    component: SettingsRoute.options.component,
  })
  root.addChildren([requests, settings])
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const answer = (
    path: string,
    input: unknown,
  ): { data: unknown } | { error: string } | null => {
    const org = (input as { organizationId: string }).organizationId
    switch (path) {
      case 'requests.list':
        return { data: REQUESTS[org] }
      case 'requests.alertSettings':
        if (server.load === 'fail') return { error: 'nope' }
        return {
          data: {
            companyEnabled: server.companyEnabled,
            enabled: server.enabled,
            sending: server.sending,
          },
        }
      case 'requests.setAlerts':
      case 'settings.updateSettings': {
        if (server.save === 'hang') return null
        if (server.save === 'fail') return { error: 'Something went wrong' }
        const change = input as {
          enabled?: boolean
          request_alerts?: { enabled: boolean }
        }
        if (change.request_alerts)
          server.companyEnabled = change.request_alerts.enabled
        else server.enabled = change.enabled!
        return { data: {} }
      }
      case 'settings.get':
        return {
          data: {
            id: org,
            name: `Org ${org}`,
            slug: `org-${org}`,
            timezone: 'America/Edmonton',
            email: null,
            phone: null,
            address_line1: null,
            city: null,
            region: null,
            postal_code: null,
            logo_path: null,
            logo_url: null,
            settings: parseCompanySettings({
              request_alerts: { enabled: server.companyEnabled },
            }),
          },
        }
      default:
        // Everything else stays loading.
        return null
    }
  }
  const trpc = createTRPCClient<TRPCRouter>({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            operations(op.path, op.input)
            const result = answer(op.path, op.input)
            if (!result) return
            if ('error' in result) {
              observer.error(new TRPCClientError(result.error))
              return
            }
            observer.next({ result: { type: 'data', data: result.data } })
            observer.complete()
          }),
    ],
  })
  return createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: [args.url] }),
    Wrap: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={trpc} queryClient={queryClient}>
          <AuthProvider>
            <OrganizationProvider>
              <Toaster />
              {children}
            </OrganizationProvider>
          </AuthProvider>
        </TRPCProvider>
      </QueryClientProvider>
    ),
  })
}

let fake = createFakeBrowserSupabase()
let router: ReturnType<typeof buildRouter>
let server: Args

const meta = {
  title: 'Requests/EmailAlerts',
  render: () => <RouterProvider router={router as never} />,
  args: {
    url: '/requests',
    role: 'owner',
    companyEnabled: true,
    enabled: false,
    sending: true,
    load: 'ok',
    save: 'ok',
  },
  tags: ['!dev', '!autodocs'],
  beforeEach: async ({ args }) => {
    fake = createFakeBrowserSupabase()
    operations.mockClear()
    window.localStorage.clear()
    server = { ...args }
    router = buildRouter(args, server)
    await router.load()
    mocked(createSupabaseBrowserClient).mockImplementation(() => fake.client)
    return () => {
      mocked(createSupabaseBrowserClient).mockReset()
    }
  },
} satisfies Meta<Args>
export default meta
type Story = StoryObj<Args>

/** Signs in as a member of companies `a` (in `args.role`) and `b`. */
const signIn = async (role: string) => {
  await fake.listening()
  fake.emit('INITIAL_SESSION', fakeUser('u1'))
  await waitFor(() => expect(fake.loads).toHaveLength(1))
  fake.loads[0].resolve({
    data: [membership('a', role), membership('b')],
    error: null,
  })
}

const NAME = 'Email me new requests'
const alertSwitch = () => screen.findByRole('switch', { name: NAME })
const list = (name: string) =>
  screen.findByRole('button', { name: `Open request from ${name}` })

export const Off: Story = {
  play: async ({ args }) => {
    await signIn(args.role)
    const toggle = await alertSwitch()
    await expect(toggle).not.toBeChecked()
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).toBeEnabled())
    await expect(toggle).toBeChecked()
    await expect(operations).toHaveBeenCalledWith('requests.setAlerts', {
      organizationId: 'a',
      enabled: true,
    })
    // The switch shows the result, so there is no toast.
    await expect(screen.queryByText(/email alerts/i)).toBeNull()
  },
}

export const On: Story = {
  args: { enabled: true },
  play: async ({ args }) => {
    await signIn(args.role)
    const toggle = await alertSwitch()
    await expect(toggle).toBeChecked()
    // A click anywhere on the pill works the switch.
    await userEvent.click(screen.getByText(NAME))
    await waitFor(() => expect(toggle).not.toBeChecked())
    await expect(operations).toHaveBeenCalledWith('requests.setAlerts', {
      organizationId: 'a',
      enabled: false,
    })
  },
}

export const Saving: Story = {
  args: { save: 'hang' },
  play: async ({ args }) => {
    await signIn(args.role)
    const toggle = await alertSwitch()
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).toBeDisabled())
    await expect(toggle).toBeChecked()
  },
}

export const SaveFailed: Story = {
  args: { save: 'fail' },
  play: async ({ args }) => {
    await signIn(args.role)
    const toggle = await alertSwitch()
    await userEvent.click(toggle)
    await screen.findByText("Couldn't change your email alerts")
    await waitFor(() => expect(toggle).toBeEnabled())
    await expect(toggle).not.toBeChecked()
  },
}

export const LoadFailed: Story = {
  args: { load: 'fail' },
  play: async ({ args }) => {
    await signIn(args.role)
    const pill = await screen.findByRole('alert')
    await expect(pill).toHaveTextContent('Couldn’t load email alerts')
    await list('Maya Lindqvist')
    server.load = 'ok'
    await userEvent.click(
      within(pill).getByRole('button', { name: 'Try again' }),
    )
    await expect(await alertSwitch()).not.toBeChecked()
    await expect(screen.queryByRole('alert')).toBeNull()
  },
}

export const CompanyOff: Story = {
  args: { companyEnabled: false, enabled: true },
  play: async ({ args }) => {
    await signIn(args.role)
    await list('Maya Lindqvist')
    await waitFor(() =>
      expect(operations).toHaveBeenCalledWith('requests.alertSettings', {
        organizationId: 'a',
      }),
    )
    await expect(screen.queryByRole('switch', { name: NAME })).toBeNull()
    await expect(screen.queryByRole('alert')).toBeNull()
  },
}

export const Contractor: Story = {
  args: { role: 'worker' },
  play: async ({ args }) => {
    await signIn(args.role)
    await screen.findByText('Requests is limited to managers')
    await expect(screen.queryByRole('switch', { name: NAME })).toBeNull()
    await expect(operations).not.toHaveBeenCalled()
  },
}

export const LinkOpensTheRequest: Story = {
  args: { url: '/requests?org=a&id=r1' },
  play: async ({ args }) => {
    await signIn(args.role)
    const drawer = await screen.findByRole('dialog')
    await expect(drawer).toHaveTextContent('Maya Lindqvist')
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ id: 'r1' }),
    )
  },
}

export const LinkToAnotherOfYourCompanies: Story = {
  // A contractor in company `a`, the one that opens first, and owner of `b`.
  args: { url: '/requests?org=b&id=r2', role: 'worker' },
  play: async ({ args }) => {
    await signIn(args.role)
    const drawer = await screen.findByRole('dialog')
    await expect(drawer).toHaveTextContent('Calla Winslow')
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ id: 'r2' }),
    )
    await expect(operations).not.toHaveBeenCalledWith('requests.list', {
      organizationId: 'a',
    })
    await expect(screen.queryByText(/limited to managers/)).toBeNull()
  },
}

export const LinkNotAMember: Story = {
  args: { url: '/requests?org=elsewhere&id=r9' },
  play: async ({ args }) => {
    await signIn(args.role)
    await screen.findByText('You’re not a member of this company')
    await expect(screen.queryByRole('switch', { name: NAME })).toBeNull()
    await expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(
      screen.getByRole('button', { name: 'Go to your requests' }),
    )
    await list('Maya Lindqvist')
    await alertSwitch()
    await expect(router.state.location.search).toEqual({})
  },
}

const companySwitch = async (role: string) => {
  await signIn(role)
  await userEvent.click(
    await screen.findByRole('tab', { name: 'Online requests' }),
  )
  return screen.findByRole('switch', { name: 'Staff email alerts' })
}
const LINE = /Owners, managers and dispatchers turn on their own emails/
const NOT_SENDING = 'Alerts aren’t being sent from this server.'

export const SettingsTurnsOn: Story = {
  args: { url: '/settings', companyEnabled: false },
  play: async ({ args }) => {
    const toggle = await companySwitch(args.role)
    await expect(toggle).not.toBeChecked()
    await expect(screen.queryByText(LINE)).toBeNull()
    await userEvent.click(toggle)
    await screen.findByText('Staff email alerts turned on')
    await expect(toggle).toBeChecked()
    await expect(operations).toHaveBeenCalledWith('settings.updateSettings', {
      organizationId: 'a',
      request_alerts: { enabled: true },
    })
    await expect(
      screen.getByRole('link', { name: 'Requests page' }),
    ).toHaveAttribute('href', '/requests')
    // The Requests page's switch depends on this one.
    await waitFor(() =>
      expect(
        operations.mock.calls.filter(([p]) => p === 'requests.alertSettings'),
      ).toHaveLength(2),
    )
  },
}

export const SettingsTurnsOff: Story = {
  args: { url: '/settings' },
  play: async ({ args }) => {
    const toggle = await companySwitch(args.role)
    await expect(toggle).toBeChecked()
    await expect(screen.getByText(LINE)).toBeVisible()
    await expect(screen.queryByText(NOT_SENDING)).toBeNull()
    await userEvent.click(toggle)
    await screen.findByText('Staff email alerts turned off')
    await expect(toggle).not.toBeChecked()
  },
}

export const SettingsSaving: Story = {
  args: { url: '/settings', companyEnabled: false, save: 'hang' },
  play: async ({ args }) => {
    const toggle = await companySwitch(args.role)
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).toBeDisabled())
    await expect(toggle).not.toBeChecked()
    await expect(
      screen.getByRole('switch', { name: 'Accept online requests' }),
    ).toBeDisabled()
  },
}

export const SettingsSaveFailed: Story = {
  args: { url: '/settings', companyEnabled: false, save: 'fail' },
  play: async ({ args }) => {
    const toggle = await companySwitch(args.role)
    await userEvent.click(toggle)
    await screen.findByText("Couldn't save your settings: Something went wrong")
    await waitFor(() => expect(toggle).toBeEnabled())
    await expect(toggle).not.toBeChecked()
  },
}

export const SettingsServerNotSending: Story = {
  args: { url: '/settings', sending: false },
  play: async ({ args }) => {
    await companySwitch(args.role)
    await expect(await screen.findByText(NOT_SENDING)).toBeVisible()
  },
}
