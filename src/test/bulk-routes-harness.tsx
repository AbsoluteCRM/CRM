/** The bulk routes pages for stories, on their real route components. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createHashHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useNavigate,
} from '@tanstack/react-router'
import { TRPCClientError, createTRPCClient } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { expect, mocked, screen, userEvent, waitFor } from 'storybook/test'

import ImportFile from '#/components/bulk-routes/ImportFile'
import { AuthProvider } from '#/integrations/auth/context'
import {
  OrganizationProvider,
  useOrganization,
} from '#/integrations/organization/context'
import { parseCompanySettings } from '#/integrations/settings/schema'
import { TRPCProvider } from '#/integrations/trpc/react'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import { Route as PlanRoute } from '#/routes/_authed/bulk-routes.$planId'
import { Route as ListRoute } from '#/routes/_authed/bulk-routes.index'
import { Route as NewRoute } from '#/routes/_authed/bulk-routes.new'
import {
  createFakeBrowserSupabase,
  fakeUser,
  membership,
} from '#/test/fake-browser-supabase'
import type { TRPCRouter } from '#/integrations/trpc/router'

export const PLAN_ID = '0198f0a0-0000-7000-8000-0000000000aa'

/** A request answered when the story says so. */
export function deferred<T = unknown>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

/** What the server says; without a code, the connection failed. */
export function failure(code?: string, message = 'Failed to fetch') {
  return new TRPCClientError(
    message,
    code
      ? {
          result: {
            error: { message, code: -32000, data: { code } },
          } as never,
        }
      : undefined,
  )
}

export const overview = (over: Record<string, unknown> = {}) => ({
  id: PLAN_ID,
  name: 'deliveries',
  plan_date: '2026-12-22',
  country: 'CA',
  row_total: 300,
  stored: 300,
  problems: 0,
  duplicates: 0,
  ...over,
})

type Input = Record<string, any>
type Handler = (input: Input) => unknown

const DEFAULTS: Record<string, Handler> = {
  'settings.get': (input) => ({
    id: input.organizationId,
    name: `Org ${input.organizationId}`,
    slug: `org-${input.organizationId}`,
    timezone: 'America/Edmonton',
    country: 'CA',
    email: null,
    phone: null,
    address_line1: null,
    city: null,
    region: null,
    postal_code: null,
    logo_path: null,
    logo_url: null,
    settings: parseCompanySettings({}),
  }),
  'bulkRoutes.list': () => [overview()],
  'bulkRoutes.get': () => overview(),
  'bulkRoutes.stops': () => ({ rows: [], nextCursor: null }),
  'bulkRoutes.create': () => ({ id: PLAN_ID }),
  'bulkRoutes.appendRows': (input) => ({
    throughRow: input.firstRow + input.rows.length - 1,
  }),
  'bulkRoutes.delete': (input) => ({ id: input.planId }),
}

export let server = {
  handlers: { ...DEFAULTS },
  calls: [] as Array<[string, Input]>,
}
export const sent = (path: string) =>
  server.calls.filter(([p]) => p === path).map(([, input]) => input)

function Layout() {
  const { organization, setActiveOrganization } = useOrganization()
  const navigate = useNavigate()
  // Storybook's `Link` only records the click, so these navigate like one.
  return (
    <>
      <nav className="flex gap-3 p-2">
        <button type="button" onClick={() => void navigate({ to: '/' })}>
          Home
        </button>
        <span data-testid="company">{organization?.id}</span>
        <button type="button" onClick={() => setActiveOrganization('a')}>
          Company a
        </button>
        <button type="button" onClick={() => setActiveOrganization('b')}>
          Company b
        </button>
      </nav>
      <Outlet />
    </>
  )
}

/**
 * Real browser history in the hash: the memory one never asks on Back, and
 * has no before-unload prompt.
 */
function browserHistory(urls: Array<string>) {
  window.history.pushState(null, '', `#${urls[0]}`)
  const history = createHashHistory()
  for (const url of urls.slice(1)) history.push(url)
  return history
}

function build(
  urls: Array<string>,
  createWorker?: () => Worker,
  browser?: boolean,
) {
  const root = createRootRoute({ component: Layout })
  // The same ids as the app, which `Route.useParams` looks for.
  const authed = createRoute({ id: '_authed', getParentRoute: () => root })
  const page = (path: string, component: any) =>
    createRoute({ path, getParentRoute: () => authed, component })
  function NewWithWorker() {
    const { organization } = useOrganization()
    return organization ? (
      <ImportFile
        key={organization.id}
        organizationId={organization.id}
        createWorker={createWorker}
      />
    ) : null
  }
  const home = createRoute({
    path: '/',
    getParentRoute: () => root,
    component: () => <h1>Home page</h1>,
  })
  const tree = root.addChildren([
    home,
    authed.addChildren([
      page('/bulk-routes', ListRoute.options.component),
      page(
        '/bulk-routes/new',
        createWorker ? NewWithWorker : NewRoute.options.component,
      ),
      page('/bulk-routes/$planId', PlanRoute.options.component),
    ]),
  ])
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const trpc = createTRPCClient<TRPCRouter>({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            const input = op.input as Input
            server.calls.push([op.path, input])
            const handler = (
              server.handlers as Partial<typeof server.handlers>
            )[op.path]
            // Anything else stays loading.
            if (!handler) return
            new Promise((resolve) => resolve(handler(input))).then(
              (data) => {
                observer.next({ result: { type: 'data', data } })
                observer.complete()
              },
              (error: TRPCClientError<TRPCRouter>) => observer.error(error),
            )
          }),
    ],
  })
  const router = createRouter({
    routeTree: tree,
    // The memory history pushes into the array it is given.
    history: browser
      ? browserHistory(urls)
      : createMemoryHistory({ initialEntries: [...urls] }),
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
  return { router, queryClient }
}

export let fake = createFakeBrowserSupabase()
export let app: ReturnType<typeof build>

export type HarnessArgs = {
  /** History entries; the last is where the story starts. */
  urls: Array<string>
  role: string
  createWorker?: () => Worker
  browser?: boolean
  handlers: Record<string, Handler>
}

export const harness = {
  args: {
    urls: ['/bulk-routes'],
    role: 'dispatcher',
    handlers: {},
  } as HarnessArgs,
  render: () => <RouterProvider router={app.router as never} />,
  beforeEach: async ({ args }: { args: HarnessArgs }) => {
    fake = createFakeBrowserSupabase()
    server = { handlers: { ...DEFAULTS, ...args.handlers }, calls: [] }
    window.localStorage.clear()
    const address = window.location.pathname + window.location.search
    app = build(args.urls, args.createWorker, args.browser)
    await app.router.load()
    mocked(createSupabaseBrowserClient).mockImplementation(() => fake.client)
    return () => {
      if (args.browser) {
        app.router.history.destroy()
        window.history.replaceState(null, '', address)
      }
      mocked(createSupabaseBrowserClient).mockReset()
    }
  },
}

/** Signs in as a member of companies `a` (in `role`) and `b`. */
export async function signIn(role = 'dispatcher') {
  await fake.listening()
  fake.emit('INITIAL_SESSION', fakeUser('u1'))
  await waitFor(() => expect(fake.loads).toHaveLength(1))
  fake.loads[0].resolve({
    data: [membership('a', role), membership('b', role)],
    error: null,
  })
}

/** Puts a file in the page's hidden file input. */
export async function upload(content: BlobPart, name = 'deliveries.csv') {
  await userEvent.upload(
    // The first page of a run can take a while to compile.
    await screen.findByLabelText(
      'Choose file',
      { selector: 'input' },
      { timeout: 10_000 },
    ),
    new File([content], name),
  )
}

/** A story at phone width. It needs `#/styles.css` in its file. */
export const PHONE = {
  parameters: {
    viewport: {
      options: {
        phone: {
          name: 'Phone',
          styles: { width: '390px', height: '844px' },
        },
      },
    },
  },
  globals: { viewport: { value: 'phone' } },
}

/** Nothing may make the whole page swipe sideways. */
export async function expectNoSidewaysScroll() {
  await expect(window.innerWidth).toBe(390)
  await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
}

/** For what shows after parsing: the Worker is slow to start when busy. */
export const PARSED = { timeout: 10_000 }

/** An address list with `count` good rows. */
export const csv = (count: number) =>
  [
    'Address,City,Packages',
    ...Array.from({ length: count }, (_, i) => `${i + 1} Elm St,Calgary,1`),
  ].join('\n')
