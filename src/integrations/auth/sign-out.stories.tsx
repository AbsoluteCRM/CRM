import { DEFAULT_COOKIE_OPTIONS, createBrowserClient } from '@supabase/ssr'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { expect, mocked, spyOn, waitFor } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { AuthProvider, useAuth } from './context'
import { env } from '#/env'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import { fakeUser } from '#/test/fake-browser-supabase'

/**
 * Sign-out against the real auth-js and @supabase/ssr clients, with real
 * cookies. Only `fetch` is a stand-in: no request leaves the browser.
 */
type Answer = () => Response | Promise<Response>
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status })
const offline: Answer = () => Promise.reject(new TypeError('Failed to fetch'))

let requests: Array<string> = []
let signInFor = 3600
let signInAs = 'u1'
let sessionId: string | undefined
let tokensNameSession = true
let answers: { token: Answer; logout: Answer; user: Answer }
let clients: Array<ReturnType<typeof createSupabaseBrowserClient>> = []
let seen: Array<ReturnType<typeof useAuth>> = []
const now = () => seen.at(-1)!

/** Tokens the server hands out. The long name splits the cookie in parts. */
function session(refreshToken: string, secondsLeft: number) {
  const expiresAt = Math.floor(Date.now() / 1000) + secondsLeft
  const part = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/=+$/, '')
  return {
    access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ exp: expiresAt, sub: signInAs, session_id: sessionId })}.c2ln`,
    refresh_token: refreshToken,
    token_type: 'bearer',
    expires_in: secondsLeft,
    expires_at: expiresAt,
    user: { ...fakeUser(signInAs), user_metadata: { name: 'x'.repeat(4000) } },
  }
}

/** One browser tab, or the same tab after a reload. */
function newClient() {
  const client: ReturnType<typeof createSupabaseBrowserClient> =
    createBrowserClient(
      env.VITE_SUPABASE_URL,
      env.VITE_SUPABASE_PUBLISHABLE_KEY,
      {
        isSingleton: false,
        global: {
          fetch: async (input) => {
            const url = new URL(input instanceof Request ? input.url : input)
            const path = url.pathname.replace('/auth/v1/', '') + url.search
            requests.push(path)
            if (path === 'token?grant_type=password') {
              sessionId = tokensNameSession ? crypto.randomUUID() : undefined
              return json(200, session(`first-${signInAs}`, signInFor))
            }
            if (path.startsWith('token')) return answers.token()
            if (path.startsWith('logout')) return answers.logout()
            return answers.user()
          },
        },
      },
    )
  clients.push(client)
  return client
}

const cookies = () => document.cookie.split('; ').map((c) => c.split('=')[0])
const authCookies = () =>
  cookies().filter((name) => name.includes('-auth-token') && !isOther(name))
const isOther = (name: string) => name.startsWith('sb-other-')

function Probe() {
  const auth = useAuth()
  seen.push(auth)
  return <output>{auth.user?.email ?? 'none'}</output>
}

let reload: () => void
function Fixture() {
  const [qc] = useState(() => new QueryClient())
  const [page, setPage] = useState(0)
  reload = () => {
    const client = newClient()
    mocked(createSupabaseBrowserClient).mockImplementation(() => client)
    seen = []
    setPage(page + 1)
  }
  return (
    <QueryClientProvider client={qc}>
      <AuthProvider key={page}>
        <Probe />
      </AuthProvider>
    </QueryClientProvider>
  )
}

const forget = () =>
  cookies().forEach((name) => {
    document.cookie = `${name}=; Max-Age=0; Path=${DEFAULT_COOKIE_OPTIONS.path}`
  })

const meta = {
  title: 'Session/signOut',
  component: Fixture,
  tags: ['!dev', '!autodocs'],
  beforeEach: () => {
    forget()
    window.localStorage.clear()
    requests = []
    clients = []
    seen = []
    signInFor = 3600
    signInAs = 'u1'
    tokensNameSession = true
    answers = {
      token: () => json(200, session('second', 3600)),
      logout: () => new Response(null, { status: 204 }),
      user: () => json(200, session('', 0).user),
    }
    const client = newClient()
    mocked(createSupabaseBrowserClient).mockImplementation(() => client)
    return async () => {
      mocked(createSupabaseBrowserClient).mockReset()
      await Promise.all(clients.map((c) => c.auth.dispose()))
      forget()
    }
  },
} satisfies Meta<typeof Fixture>
export default meta
type Story = StoryObj<typeof meta>

/** Signs in with a token that has `secondsLeft`, below zero for expired. */
async function signedIn(secondsLeft: number) {
  await waitFor(() => expect(now().isLoading).toBe(false))
  signInFor = secondsLeft
  await expect(await now().signInWithPassword('a', 'b')).toEqual({
    error: null,
  })
  await waitFor(() => expect(now().user?.id).toBe(signInAs))
  await expect(authCookies()).toHaveLength(2)
}

/** What a tab does when it is shown again: refresh the session if it can. */
async function wakeAllTabs() {
  for (const { auth } of clients) await auth.startAutoRefresh()
  await new Promise((r) => setTimeout(r, 100))
}

async function staysSignedOut() {
  await wakeAllTabs()
  await expect(authCookies()).toEqual([])
  await expect(now().user).toBeNull()
  for (const { auth } of clients)
    await expect((await auth.getSession()).data.session).toBeNull()
}

export const OfflineWithExpiredToken: Story = {
  play: async () => {
    document.cookie = 'sb-other-auth-token=kept; Path=/'
    document.cookie = 'theme=kept; Path=/'
    const otherTab = newClient()
    const otherTabEvents: Array<string> = []
    otherTab.auth.onAuthStateChange((event) => {
      otherTabEvents.push(event)
    })
    await signedIn(-60)
    const online = { ...answers }
    answers = { token: offline, logout: offline, user: offline }

    await now().signOut()
    await expect(authCookies()).toEqual([])
    await waitFor(() => expect(now().user).toBeNull())
    await expect(now().signOutWarning).toMatch(/^Signed out on this device\./)
    await waitFor(() => expect(otherTabEvents.at(-1)).toBe('SIGNED_OUT'))

    reload()
    await waitFor(() => expect(now().isLoading).toBe(false))
    await staysSignedOut()
    answers = online
    requests = []
    await staysSignedOut()
    await expect(requests).toEqual([])
    await expect(cookies()).toEqual(['sb-other-auth-token', 'theme'])
  },
}

export const RefreshAnswersAfterSignOut: Story = {
  play: async () => {
    await signedIn(-60)
    let answer!: (response: Response) => void
    answers.token = () => new Promise((r) => (answer = r))
    await now().signOut()
    await expect(authCookies()).toEqual([])
    await waitFor(() => expect(now().user).toBeNull())
    answer(json(200, session('late', 3600)))
    await new Promise((r) => setTimeout(r, 100))
    await staysSignedOut()
  },
}

export const LogoutNeverAnswers: Story = {
  play: async () => {
    await signedIn(3600)
    answers.logout = () => new Promise(() => {})
    await now().signOut()
    await staysSignedOut()
    await expect(now().signOutWarning).toMatch(/^Signed out on this device\./)
  },
}

/** Signs out, then in as someone else, then lets the late answer arrive. */
async function nextPersonStaysSignedIn(answerLate: () => void) {
  await waitFor(() => expect(now().user).toBeNull(), { timeout: 8000 })
  signInAs = 'u2'
  await signedIn(3600)
  requests = []
  answerLate()
  await new Promise((r) => setTimeout(r, 200))
  await expect(now().user?.id).toBe('u2')
  await expect(authCookies()).toHaveLength(2)
  await expect(requests.filter((r) => r.startsWith('logout'))).toEqual([])
}

export const LogoutAnswersAfterNextSignIn: Story = {
  play: async () => {
    await signedIn(3600)
    let answer!: (response: Response) => void
    answers.logout = () => new Promise((r) => (answer = r))
    void now().signOut()
    await nextPersonStaysSignedIn(() =>
      answer(new Response(null, { status: 204 })),
    )
  },
}

export const RefreshAnswersAfterNextSignIn: Story = {
  play: async () => {
    await signedIn(-60)
    const late = json(200, session('late', 3600))
    let answer!: (response: Response) => void
    answers.token = () => new Promise((r) => (answer = r))
    void now().signOut()
    await nextPersonStaysSignedIn(() => answer(late))
  },
}

/** Opens a page after the server ended the stored session. */
async function opensWithEndedSession() {
  answers.user = () =>
    json(403, { error_code: 'session_not_found', message: 'Not found' })
  reload()
  await waitFor(() => expect(now().isLoading).toBe(false))
  await waitFor(() => expect(now().user).toBeNull())
  await waitFor(() => expect(authCookies()).toEqual([]))
}

export const ReloadDuringWait: Story = {
  play: async () => {
    await signedIn(3600)
    answers.logout = () => new Promise(() => {})
    void now().signOut()
    await new Promise((r) => setTimeout(r, 100))
    reload()
    await waitFor(() => expect(now().user?.id).toBe('u1'))
    await opensWithEndedSession()
    await expect(now().leftBySignOut).toBe(false)
  },
}

// As `/auth/callback` does: the client stores the session by itself.
export const ConfirmationLinkAfterSignOut: Story = {
  play: async () => {
    await signedIn(3600)
    await now().signOut()
    await waitFor(() => expect(now().user).toBeNull())
    signInAs = 'u2'
    sessionId = crypto.randomUUID()
    await clients[0].auth.setSession(session('confirmed', 3600))
    await waitFor(() => expect(now().user?.id).toBe('u2'))
    await opensWithEndedSession()
    await expect(now().leftBySignOut).toBe(false)
  },
}

/** The refresh a sign-out starts with is refused, which ends the session. */
export const RefusedRefreshIsStillSignOut: Story = {
  play: async () => {
    await signedIn(-60)
    answers.token = () =>
      json(400, { code: 'refresh_token_not_found', message: 'Not found' })
    await now().signOut()
    await waitFor(() => expect(now().leftBySignOut).toBe(true))
    // Only the session's id is kept.
    await expect({ ...window.localStorage }).toEqual({
      'absolute-crm:signed-out': sessionId,
    })
  },
}

export const SecondClickJoinsFirst: Story = {
  play: async () => {
    await signedIn(3600)
    answers.logout = () => new Promise(() => {})
    void now().signOut()
    await new Promise((r) => setTimeout(r, 3000))
    void now().signOut()
    await waitFor(() => expect(now().user).toBeNull(), { timeout: 4000 })
    await expect(requests.filter((r) => r.startsWith('logout'))).toHaveLength(1)
    signInAs = 'u2'
    await signedIn(3600)
    await new Promise((r) => setTimeout(r, 3500))
    await expect(now().user?.id).toBe('u2')
    await expect(authCookies()).toHaveLength(2)
  },
}

// Another tab ended the session first, and someone signed in there since.
export const NextSignInDuringWait: Story = {
  play: async () => {
    await signedIn(3600)
    answers.logout = () => new Promise(() => {})
    const signingOut = now().signOut()
    const otherTab = newClient()
    signInAs = 'u2'
    await otherTab.auth.signInWithPassword({ email: 'a', password: 'b' })
    await waitFor(() => expect(now().user?.id).toBe('u2'))
    await signingOut
    await new Promise((r) => setTimeout(r, 100))
    await expect(now().user?.id).toBe('u2')
    await expect(authCookies()).toHaveLength(2)
  },
}

/** Signs in on another tab while this tab's sign-out waits, then clicks here. */
async function clicksAgainDuringWait(nextPerson: string) {
  await signedIn(3600)
  const first = sessionId
  answers.logout = () => new Promise(() => {})
  const older = now().signOut()
  const otherTab = newClient()
  signInAs = nextPerson
  await otherTab.auth.signInWithPassword({ email: 'a', password: 'b' })
  await waitFor(async () =>
    expect((await clients[0].auth.getSession()).data.session?.user.id).toBe(
      nextPerson,
    ),
  )
  await expect(sessionId).not.toBe(first)
  // The older sign-out gives up between the newer one's two clicks.
  await new Promise((r) => setTimeout(r, 2000))
  const newer = now().signOut()
  const logouts = () => requests.filter((r) => r.startsWith('logout'))
  await waitFor(() => expect(logouts()).toHaveLength(2))
  await older
  await expect(now().user?.id).toBe(nextPerson)
  const again = now().signOut()
  await Promise.all([newer, again])
  await expect(logouts()).toHaveLength(2)
  await staysSignedOut()
  await expect(now().signOutWarning).toMatch(/^Signed out on this device\./)
}

export const NextPersonClicksDuringWait: Story = {
  play: () => clicksAgainDuringWait('u2'),
}

export const SamePersonClicksAfterSigningInAgain: Story = {
  play: () => clicksAgainDuringWait('u1'),
}

export const NextSignInDuringRefresh: Story = {
  play: async () => {
    const otherTab = newClient()
    await signedIn(-60)
    const late = json(200, session('late', 3600))
    let answer!: (response: Response) => void
    answers.token = () => new Promise((r) => (answer = r))
    const signingOut = now().signOut()
    signInAs = 'u2'
    signInFor = 3600
    await otherTab.auth.signInWithPassword({ email: 'a', password: 'b' })
    await waitFor(() => expect(now().user?.id).toBe('u2'))
    answer(late)
    await signingOut
    await expect(requests.filter((r) => r.startsWith('logout'))).toEqual([])
    await expect(now().user?.id).toBe('u2')
    await expect(authCookies()).toHaveLength(2)
  },
}

export const TokensWithoutSessionId: Story = {
  play: async () => {
    tokensNameSession = false
    for (const person of ['u1', 'u2']) {
      signInAs = person
      await signedIn(3600)
      await now().signOut()
      await staysSignedOut()
    }
  },
}

export const UnexpectedErrorStillSignsOut: Story = {
  play: async () => {
    await signedIn(3600)
    spyOn(clients[0].auth, 'getSession').mockRejectedValueOnce(new Error('x'))
    await now().signOut()
    await staysSignedOut()
  },
}

export const OfflineWithValidToken: Story = {
  play: async () => {
    await signedIn(3600)
    answers = { token: offline, logout: offline, user: offline }
    await now().signOut()
    await waitFor(() => expect(now().signOutWarning).not.toBeNull())
    await staysSignedOut()
  },
}

export const ServerAnswers: Story = {
  play: async () => {
    await signedIn(-60)
    await now().signOut()
    await expect(requests.slice(-2)).toEqual([
      'token?grant_type=refresh_token',
      'logout?scope=global',
    ])
    await staysSignedOut()
    await expect(now().signOutWarning).toBeNull()
  },
}

// The server was reached, so the warning would be untrue.
export const ServerRefusesRefresh: Story = {
  play: async () => {
    await signedIn(-60)
    answers.token = () =>
      json(400, { code: 'refresh_token_not_found', message: 'Not found' })
    await now().signOut()
    await staysSignedOut()
    await expect(now().signOutWarning).toBeNull()
  },
}

export const ServerRefusesSignOut: Story = {
  play: async () => {
    await signedIn(3600)
    answers.logout = () => json(429, { message: 'Too many requests' })
    await now().signOut()
    await staysSignedOut()
    await expect(now().signOutWarning).toBeNull()
  },
}

export const SignInEndsWarning: Story = {
  play: async () => {
    await signedIn(3600)
    const online = answers.logout
    answers.logout = offline
    await now().signOut()
    await waitFor(() => expect(now().signOutWarning).not.toBeNull())
    await signedIn(3600)
    await expect(now().signOutWarning).toBeNull()
    answers.logout = online
    await now().signOut()
    await staysSignedOut()
    await expect(now().signOutWarning).toBeNull()
  },
}
