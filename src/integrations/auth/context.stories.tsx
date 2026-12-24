import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { expect, mocked, userEvent, waitFor } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { AuthProvider, useAuth } from './context'
import { SIGNED_OUT_KEY } from './sign-out'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import {
  createFakeBrowserSupabase,
  fakeUser,
} from '#/test/fake-browser-supabase'

let fake = createFakeBrowserSupabase()
let client: QueryClient
let seen: Array<ReturnType<typeof useAuth>> = []
const now = () => seen.at(-1)!

function Probe() {
  const auth = useAuth()
  seen.push(auth)
  return <output>{auth.user?.email ?? 'none'}</output>
}

function Fixture() {
  const [qc] = useState(() => (client = new QueryClient()))
  const [mounted, setMounted] = useState(true)
  return (
    <QueryClientProvider client={qc}>
      {mounted && (
        <AuthProvider>
          <Probe />
        </AuthProvider>
      )}
      <button type="button" onClick={() => setMounted(false)}>
        Unmount
      </button>
    </QueryClientProvider>
  )
}

const meta = {
  title: 'Session/useAuth',
  component: Fixture,
  tags: ['!dev', '!autodocs'],
  beforeEach: () => {
    fake = createFakeBrowserSupabase()
    seen = []
    window.localStorage.clear()
    mocked(createSupabaseBrowserClient).mockImplementation(() => fake.client)
    return () => {
      mocked(createSupabaseBrowserClient).mockReset()
    }
  },
} satisfies Meta<typeof Fixture>
export default meta
type Story = StoryObj<typeof meta>

const signedIn = async (id: string) => {
  await fake.listening()
  fake.emit('INITIAL_SESSION', fakeUser(id))
  await waitFor(() => expect(now().user?.id).toBe(id))
}

export const StartsLoading: Story = {
  play: async () => {
    await fake.listening()
    await expect(seen.every((v) => v.isLoading && !v.isAuthenticated)).toBe(
      true,
    )
  },
}

export const SessionFound: Story = {
  play: async () => {
    await signedIn('u1')
    await expect(now()).toMatchObject({
      isLoading: false,
      isAuthenticated: true,
    })
  },
}

export const NoSession: Story = {
  play: async () => {
    await fake.listening()
    fake.emit('INITIAL_SESSION', null)
    await waitFor(() => expect(now().isLoading).toBe(false))
    await expect(now()).toMatchObject({ user: null, isAuthenticated: false })
  },
}

export const SignInThenOut: Story = {
  play: async () => {
    await fake.listening()
    fake.emit('INITIAL_SESSION', null)
    await waitFor(() => expect(now().isLoading).toBe(false))
    await expect(now().user).toBeNull()
    fake.emit('SIGNED_IN', fakeUser('u1'))
    await waitFor(() => expect(now().user?.id).toBe('u1'))
    fake.emit('SIGNED_OUT', null)
    await waitFor(() => expect(now().user).toBeNull())
    await expect(now().isAuthenticated).toBe(false)
  },
}

export const SessionRefresh: Story = {
  play: async () => {
    await signedIn('u1')
    client.setQueryData(['cached'], 'kept')
    fake.emit('TOKEN_REFRESHED', { ...fakeUser('u1'), email: 'a@example.com' })
    await waitFor(() => expect(now().user?.email).toBe('a@example.com'))
    await expect(client.getQueryData(['cached'])).toBe('kept')
    // Sent again when the tab regains focus.
    fake.emit('SIGNED_IN', { ...fakeUser('u1'), email: 'b@example.com' })
    await waitFor(() => expect(now().user?.email).toBe('b@example.com'))
    await expect(client.getQueryData(['cached'])).toBe('kept')
  },
}

export const SwitchUserClearsCache: Story = {
  play: async () => {
    await signedIn('u1')
    client.setQueryData(['cached'], 'u1 data')
    fake.emit('SIGNED_IN', fakeUser('u2'))
    await waitFor(() => expect(now().user?.id).toBe('u2'))
    await expect(client.getQueryData(['cached'])).toBeUndefined()
  },
}

const warning =
  "Signed out on this device. We couldn't reach the server, so other devices may still be signed in."

export const SignOutFails: Story = {
  play: async () => {
    await signedIn('u1')
    fake.failSignOut()
    await now().signOut()
    await waitFor(() => expect(now().signOutWarning).toBe(warning))
    await expect(now().user).toBeNull()
    fake.emit('SIGNED_IN', fakeUser('u1'))
    await waitFor(() => expect(now().user?.id).toBe('u1'))
    fake.emit('SIGNED_OUT', null)
    await waitFor(() => expect(now().user).toBeNull())
    await expect(now().signOutWarning).toBeNull()
  },
}

export const SignInEndsLeftBySignOut: Story = {
  play: async () => {
    await signedIn('u1')
    await expect(now().leftBySignOut).toBe(false)
    await now().signOut()
    await waitFor(() => expect(now().user).toBeNull())
    await expect(now().leftBySignOut).toBe(true)
    fake.answerSignInWith({
      data: { user: fakeUser('u2'), session: { user: fakeUser('u2') } },
      error: null,
    })
    await now().signInWithPassword('a', 'b')
    await waitFor(() => expect(now().leftBySignOut).toBe(false))
    // The server ends this session.
    fake.emit('SIGNED_OUT', null)
    await waitFor(() => expect(now().user).toBeNull())
    await expect(now().leftBySignOut).toBe(false)
  },
}

export const SignOutElsewhereStoredLate: Story = {
  play: async () => {
    await signedIn('u1')
    const { sessionId } = fake
    fake.emit('SIGNED_OUT', null)
    await waitFor(() => expect(now().user).toBeNull())
    await expect(now().leftBySignOut).toBe(false)
    window.localStorage.setItem(SIGNED_OUT_KEY, sessionId)
    window.dispatchEvent(new StorageEvent('storage'))
    await waitFor(() => expect(now().leftBySignOut).toBe(true))
  },
}

export const SignOutFailsWithoutEvent: Story = {
  play: async () => {
    await signedIn('u1')
    fake.expireOffline()
    await now().signOut()
    await waitFor(() => expect(now().signOutWarning).toBe(warning))
    await expect(now().user).toBeNull()
  },
}

const offline = {
  data: { user: null },
  error: new AuthRetryableFetchError('Failed to fetch', 0),
}
/** Lets an answer that must be ignored take effect if it isn't. */
const passed = () => new Promise((r) => setTimeout(r, 50))

export const NetworkFailureKeepsUser: Story = {
  play: async () => {
    await signedIn('u1')
    client.setQueryData(['cached'], 'kept')
    const before = seen.length
    fake.users[0].resolve(offline)
    await passed()
    await expect(now().user?.id).toBe('u1')
    await expect(seen.slice(before).every((v) => v.isAuthenticated)).toBe(true)
    await expect(client.getQueryData(['cached'])).toBe('kept')
  },
}

export const NetworkFailureFirst: Story = {
  play: async () => {
    await fake.listening()
    fake.users[0].resolve(offline)
    await passed()
    await expect(now().isLoading).toBe(true)
    fake.emit('INITIAL_SESSION', fakeUser('u1'))
    await waitFor(() => expect(now().user?.id).toBe('u1'))
  },
}

export const InvalidSessionSignsOut: Story = {
  play: async () => {
    await signedIn('u1')
    fake.users[0].resolve({
      data: { user: null },
      error: new AuthApiError('User not found', 403, 'user_not_found'),
    })
    await waitFor(() => expect(now().isAuthenticated).toBe(false))
  },
}

export const LateCheckAfterSignOut: Story = {
  play: async () => {
    await signedIn('u1')
    fake.emit('SIGNED_OUT', null)
    await waitFor(() => expect(now().user).toBeNull())
    const before = seen.length
    fake.users[0].resolve({ data: { user: fakeUser('u1') }, error: null })
    await passed()
    await expect(now().user).toBeNull()
    await expect(seen.slice(before).some((v) => v.user)).toBe(false)
  },
}

export const LateCheckAfterSwitch: Story = {
  play: async () => {
    await signedIn('u1')
    fake.emit('SIGNED_IN', fakeUser('u2'))
    await waitFor(() => expect(now().user?.id).toBe('u2'))
    fake.users[0].resolve({
      data: { user: null },
      error: new AuthApiError('User not found', 403, 'user_not_found'),
    })
    await passed()
    await expect(now().user?.id).toBe('u2')
  },
}

export const SignInAndUpResults: Story = {
  play: async () => {
    await fake.listening()
    fake.emit('INITIAL_SESSION', null)
    await waitFor(() => expect(now().isLoading).toBe(false))
    fake.answerSignInWith({
      data: { user: null, session: null },
      error: { message: 'Invalid login credentials' },
    })
    await expect(await now().signInWithPassword('a', 'b')).toEqual({
      error: 'Invalid login credentials',
    })
    await expect(await now().signUpWithPassword('a', 'b')).toEqual({
      error: 'Invalid login credentials',
      hasSession: false,
    })
    fake.answerSignInWith({
      data: { user: fakeUser('u3'), session: null },
      error: null,
    })
    await expect(await now().signUpWithPassword('a', 'b')).toEqual({
      error: null,
      hasSession: false,
    })
    await expect(now().isAuthenticated).toBe(false)
    fake.answerSignInWith({
      data: { user: fakeUser('u3'), session: { user: fakeUser('u3') } },
      error: null,
    })
    await expect(await now().signUpWithPassword('a', 'b')).toEqual({
      error: null,
      hasSession: true,
    })
    await waitFor(() => expect(now().user?.id).toBe('u3'))
  },
}

export const Unmount: Story = {
  play: async ({ canvas }) => {
    await fake.listening()
    await userEvent.click(canvas.getByRole('button', { name: 'Unmount' }))
    await waitFor(() => expect(fake.listeners.size).toBe(0))
  },
}
