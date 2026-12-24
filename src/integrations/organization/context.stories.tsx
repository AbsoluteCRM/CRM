import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { expect, fn, mocked, waitFor } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { OrganizationProvider, useOrganization } from './context'
import { AuthProvider } from '#/integrations/auth/context'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'
import {
  createFakeBrowserSupabase,
  fakeUser,
  membership,
} from '#/test/fake-browser-supabase'

let fake = createFakeBrowserSupabase()
let client: QueryClient
let seen: Array<ReturnType<typeof useOrganization>> = []
const now = () => seen.at(-1)!
let setMark: (mark: number) => void
let marks = 0
// getUser calls made before the reload under test.
let checks = 0

function Probe({ mark }: { mark: number }) {
  const org = useOrganization()
  seen.push(org)
  return (
    <output data-mark={mark}>
      {org.isLoading
        ? 'loading'
        : (org.organization?.name ?? org.error ?? 'none')}
    </output>
  )
}

function Fixture() {
  const [qc] = useState(() => (client = new QueryClient()))
  const [mark, set] = useState(0)
  setMark = set
  return (
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <OrganizationProvider>
          <Probe mark={mark} />
        </OrganizationProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}

const meta = {
  title: 'Session/OrganizationProvider',
  component: Fixture,
  tags: ['!dev', '!autodocs'],
  beforeEach: () => {
    fake = createFakeBrowserSupabase()
    seen = []
    checks = 0
    window.localStorage.clear()
    mocked(createSupabaseBrowserClient).mockImplementation(() => fake.client)
    return () => {
      mocked(createSupabaseBrowserClient).mockReset()
    }
  },
} satisfies Meta<typeof Fixture>
export default meta
type Story = StoryObj<typeof meta>

const SAVED = 'crm:active-organization:u1'

const loads = (n: number) => waitFor(() => expect(fake.loads).toHaveLength(n))
const rows = (...ids: Array<string>) => ({
  data: ids.map((id) => membership(id)),
  error: null,
})
const failure = { data: null, error: { message: 'boom' } }

/** Resolves once every state change queued by an earlier answer has rendered. */
async function settled(canvasElement: HTMLElement) {
  await new Promise((r) => setTimeout(r, 0))
  const mark = ++marks
  setMark(mark)
  await waitFor(() =>
    expect(canvasElement.querySelector(`[data-mark="${mark}"]`)).not.toBeNull(),
  )
}

const signIn = async (id: string) => {
  await fake.listening()
  fake.emit('SIGNED_IN', fakeUser(id))
}
/** Signs u1 in and leaves the first load unanswered. */
const loading = async () => {
  await signIn('u1')
  await loads(1)
  checks = fake.users.length
}
const ready = async (...ids: Array<string>) => {
  await loading()
  fake.loads[0].resolve(rows(...ids))
  await waitFor(() => expect(now().isLoading).toBe(false))
}
// The reload's own check is the newest unanswered getUser. AuthProvider's
// first one stays unanswered, so no index is assumed.
async function answerUserCheck(id: string) {
  await waitFor(() => expect(fake.users.length).toBeGreaterThan(checks))
  checks = fake.users.length
  fake.users.at(-1)!.resolve({ data: { user: fakeUser(id) }, error: null })
}
const forbidden = () =>
  client
    .fetchQuery({
      queryKey: ['forbidden'],
      retry: false,
      queryFn: () => Promise.reject({ data: { code: 'FORBIDDEN' } }),
    })
    .catch(() => {})

export const LoadsMemberships: Story = {
  play: async () => {
    await ready('a', 'b')
    await expect(fake.loads[0].calls).toEqual([
      ['from', 'organization_members'],
      [
        'select',
        'role, organizations!organization_members_organization_id_fkey(id, name)',
      ],
      ['eq', 'user_id', 'u1'],
      ['eq', 'status', 'active'],
      ['order', 'created_at', { ascending: true }],
      ['order', 'id', { ascending: true }],
    ])
    await expect(now().organization?.id).toBe('a')
  },
}

export const LoadFails: Story = {
  play: async () => {
    await loading()
    fake.loads[0].resolve(failure)
    await waitFor(() =>
      expect(now()).toMatchObject({
        isLoading: false,
        error: 'boom',
        organization: null,
      }),
    )
  },
}

export const NoMemberships: Story = {
  play: async () => {
    await ready()
    await expect(now()).toMatchObject({
      organization: null,
      permissions: [],
      error: null,
      isLoading: false,
    })
  },
}

export const RemembersCompany: Story = {
  play: async () => {
    window.localStorage.setItem(SAVED, 'b')
    await ready('a', 'b')
    await expect(now().organization?.id).toBe('b')
  },
}

export const RememberedCompanyGone: Story = {
  play: async () => {
    window.localStorage.setItem(SAVED, 'gone')
    await ready('a', 'b')
    await expect(now().organization?.id).toBe('a')
  },
}

export const SwitchUser: Story = {
  play: async ({ canvasElement }) => {
    await loading()
    await signIn('u2')
    await loads(2)
    await expect(fake.loads[1].calls).toContainEqual(['eq', 'user_id', 'u2'])
    fake.loads[1].resolve(rows('b'))
    await waitFor(() => expect(now().organization?.id).toBe('b'))
    await settled(canvasElement)
    const before = seen.length
    fake.loads[0].resolve(rows('a'))
    await settled(canvasElement)
    await expect(
      seen.flatMap((v) => v.organizations.map((o) => o.id)),
    ).not.toContain('a')
    await expect(
      seen.slice(before).every((v) => v.organization?.id === 'b'),
    ).toBe(true)
  },
}

export const SignOutClears: Story = {
  play: async ({ canvasElement }) => {
    await loading()
    fake.emit('SIGNED_OUT', null)
    await waitFor(() => expect(now().isLoading).toBe(false))
    await settled(canvasElement)
    fake.loads[0].resolve(rows('a'))
    await settled(canvasElement)
    await signIn('u1')
    await loads(2)
    await settled(canvasElement)
    await expect(
      seen.every(
        (v) => v.organizations.length === 0 && v.permissions.length === 0,
      ),
    ).toBe(true)
    await expect(now().isLoading).toBe(true)
  },
}

export const ReloadBeatsFirstLoad: Story = {
  play: async ({ canvasElement }) => {
    await loading()
    const reload = now().reloadAndSelectOrganization('b')
    await loads(2)
    fake.loads[1].resolve(rows('a', 'b'))
    await answerUserCheck('u1')
    await reload
    await waitFor(() => expect(now().organization?.id).toBe('b'))
    await settled(canvasElement)
    const before = seen.length
    fake.loads[0].resolve(rows('a'))
    await settled(canvasElement)
    await expect(
      seen
        .slice(before)
        .every(
          (v) => v.organization?.id === 'b' && v.organizations.length === 2,
        ),
    ).toBe(true)
  },
}

export const NewerReloadWins: Story = {
  play: async ({ canvasElement }) => {
    await ready('a')
    const older = expect(
      now().reloadAndSelectOrganization('b'),
    ).rejects.toThrow()
    await loads(2)
    const newer = now().reloadAndSelectOrganization('c')
    await loads(3)
    fake.loads[2].resolve(rows('a', 'b', 'c'))
    await answerUserCheck('u1')
    await newer
    await waitFor(() => expect(now().organization?.id).toBe('c'))
    await settled(canvasElement)
    const before = seen.length
    fake.loads[1].resolve(rows('a', 'b', 'c'))
    await answerUserCheck('u1')
    await older
    await settled(canvasElement)
    await expect(
      seen.slice(before).every((v) => v.organization?.id === 'c'),
    ).toBe(true)
    await expect(window.localStorage.getItem(SAVED)).toBe('c')
  },
}

export const ReloadFails: Story = {
  play: async ({ canvasElement }) => {
    await ready('a')
    const before = seen.length
    const failed = expect(
      now().reloadAndSelectOrganization('b'),
    ).rejects.toThrow('Could not load your teams')
    await loads(2)
    fake.loads[1].resolve(failure)
    await failed
    await settled(canvasElement)
    await expect(
      seen.slice(before).every((v) => v.organization?.id === 'a'),
    ).toBe(true)
  },
}

export const ReloadCompanyMissing: Story = {
  play: async () => {
    await ready('a')
    const failed = expect(
      now().reloadAndSelectOrganization('b'),
    ).rejects.toThrow('Your team is not available yet')
    await loads(2)
    fake.loads[1].resolve(rows('a'))
    await answerUserCheck('u1')
    await failed
    await expect(window.localStorage.getItem(SAVED)).toBeNull()
  },
}

export const ReloadUserChanged: Story = {
  play: async () => {
    await ready('a')
    const failed = expect(
      now().reloadAndSelectOrganization('b'),
    ).rejects.toThrow('Your account changed')
    await loads(2)
    fake.loads[1].resolve(rows('a', 'b'))
    await answerUserCheck('u2')
    await failed
  },
}

export const ReloadSignedOut: Story = {
  play: async () => {
    await fake.listening()
    fake.emit('INITIAL_SESSION', null)
    await waitFor(() => expect(now().isLoading).toBe(false))
    await expect(now().reloadAndSelectOrganization('a')).rejects.toThrow(
      'Sign in to open your team.',
    )
    await expect(fake.loads).toHaveLength(0)
  },
}

export const ForbiddenRefresh: Story = {
  play: async () => {
    await ready('a')
    const before = seen.length
    await forbidden()
    await loads(2)
    fake.loads[1].resolve({ data: [membership('a', 'worker')], error: null })
    await waitFor(() => expect(now().organization?.role).toBe('worker'))
    await expect(seen.slice(before).some((v) => v.isLoading)).toBe(false)
  },
}

export const ForbiddenRefreshFails: Story = {
  play: async ({ canvasElement }) => {
    await ready('a')
    const before = seen.length
    await forbidden()
    await loads(2)
    fake.loads[1].resolve(failure)
    await settled(canvasElement)
    await expect(
      seen
        .slice(before)
        .every(
          (v) =>
            v.organization?.id === 'a' &&
            v.organization.role === 'owner' &&
            v.error === null &&
            !v.isLoading,
        ),
    ).toBe(true)
  },
}

export const ReloadBeatsRefresh: Story = {
  play: async ({ canvasElement }) => {
    await ready('a')
    await forbidden()
    await loads(2)
    const reload = now().reloadAndSelectOrganization('b')
    await loads(3)
    fake.loads[2].resolve(rows('a', 'b'))
    await answerUserCheck('u1')
    await reload
    await waitFor(() => expect(now().organization?.id).toBe('b'))
    await settled(canvasElement)
    const before = seen.length
    fake.loads[1].resolve(rows('a'))
    await settled(canvasElement)
    await expect(
      seen
        .slice(before)
        .every(
          (v) => v.organization?.id === 'b' && v.organizations.length === 2,
        ),
    ).toBe(true)
  },
}

export const SetActiveIgnoresUnknown: Story = {
  play: async ({ canvasElement }) => {
    await ready('a', 'b')
    now().setActiveOrganization('b')
    await waitFor(() => expect(now().organization?.id).toBe('b'))
    await expect(window.localStorage.getItem(SAVED)).toBe('b')
    now().setActiveOrganization('unknown')
    await settled(canvasElement)
    await expect(now().organization?.id).toBe('b')
    await expect(window.localStorage.getItem(SAVED)).toBe('b')
  },
}

/** A failed reload during the first load leaves that load's answer in charge. */
const reloadFailsWhileLoading = (
  message: string,
  answer: () => Promise<void> | void,
): Story => ({
  play: async () => {
    await loading()
    const failed = expect(
      now().reloadAndSelectOrganization('b'),
    ).rejects.toThrow(message)
    await loads(2)
    await answer()
    await failed
    await expect(now().isLoading).toBe(true)
    fake.loads[0].resolve(rows('a'))
    await waitFor(() => expect(now().organization?.id).toBe('a'))
    await expect(now().isLoading).toBe(false)
  },
})
export const LoadSurvivesFailedReload = reloadFailsWhileLoading(
  'Could not load your teams',
  () => fake.loads[1].resolve(failure),
)
export const LoadSurvivesUserCheck = reloadFailsWhileLoading(
  'Your account changed',
  async () => {
    fake.loads[1].resolve(rows('a', 'b'))
    await answerUserCheck('u2')
  },
)
export const LoadSurvivesMissingCompany = reloadFailsWhileLoading(
  'Your team is not available yet',
  async () => {
    fake.loads[1].resolve(rows('a'))
    await answerUserCheck('u1')
  },
)

export const OlderReloadFirstLoses: Story = {
  play: async () => {
    await ready('a')
    const older = expect(
      now().reloadAndSelectOrganization('b'),
    ).rejects.toThrow()
    await loads(2)
    const newer = now().reloadAndSelectOrganization('c')
    await loads(3)
    fake.loads[1].resolve(rows('a', 'b', 'c'))
    await answerUserCheck('u1')
    await older
    fake.loads[2].resolve(rows('a', 'b', 'c'))
    await answerUserCheck('u1')
    await newer
    await waitFor(() => expect(now().organization?.id).toBe('c'))
    await expect(window.localStorage.getItem(SAVED)).toBe('c')
  },
}

const companyHidden = (change: () => void): Story => ({
  play: async ({ canvasElement }) => {
    await ready('a')
    const before = seen.length
    change()
    await settled(canvasElement)
    await expect(seen.length).toBeGreaterThan(before)
    await expect(
      seen
        .slice(before)
        .every((v) => v.organizations.length === 0 && !v.organization),
    ).toBe(true)
  },
})
export const SwitchUserHidesCompany = companyHidden(() =>
  fake.emit('SIGNED_IN', fakeUser('u2')),
)
export const SignOutHidesCompany = companyHidden(() =>
  fake.emit('SIGNED_OUT', null),
)

export const SignOutDuringReload: Story = {
  play: async ({ canvasElement }) => {
    await ready('a')
    const failed = expect(
      now().reloadAndSelectOrganization('b'),
    ).rejects.toThrow('Your account changed')
    await loads(2)
    fake.loads[1].resolve(rows('a', 'b'))
    await waitFor(() => expect(fake.users.length).toBeGreaterThan(checks))
    fake.emit('SIGNED_OUT', null)
    await settled(canvasElement)
    await answerUserCheck('u1').catch(() => {})
    await failed
    await expect(window.localStorage.getItem(SAVED)).toBeNull()
  },
}

/** Signs u1 into companies a and b, then asks for b with a hold set. */
async function holding() {
  await ready('a', 'b')
  const hold = fn<(proceed: () => void) => void>()
  const release = now().holdSwitch(hold)
  now().setActiveOrganization('b')
  await expect(hold).toHaveBeenCalledOnce()
  return { hold, release, proceed: hold.mock.calls[0][0] }
}

export const HeldSwitchWaits: Story = {
  play: async ({ canvasElement }) => {
    const { proceed } = await holding()
    await settled(canvasElement)
    await expect(now().organization?.id).toBe('a')
    await expect(window.localStorage.getItem(SAVED)).toBeNull()
    proceed()
    await waitFor(() => expect(now().organization?.id).toBe('b'))
    await expect(window.localStorage.getItem(SAVED)).toBe('b')
  },
}

export const HoldSkipsCurrentAndUnknown: Story = {
  play: async () => {
    await ready('a', 'b')
    const hold = fn()
    now().holdSwitch(hold)
    now().setActiveOrganization('a')
    now().setActiveOrganization('unknown')
    await expect(hold).not.toHaveBeenCalled()
    await expect(now().organization?.id).toBe('a')
    await expect(window.localStorage.getItem(SAVED)).toBe('a')
  },
}

export const ReleasedHold: Story = {
  play: async () => {
    await ready('a', 'b')
    const hold = fn()
    now().holdSwitch(hold)()
    now().setActiveOrganization('b')
    await waitFor(() => expect(now().organization?.id).toBe('b'))
    await expect(hold).not.toHaveBeenCalled()
  },
}

export const StaleReleaseKeepsNewerHold: Story = {
  play: async () => {
    await ready('a', 'b')
    const older = fn()
    const newer = fn()
    const releaseOlder = now().holdSwitch(older)
    now().holdSwitch(newer)
    releaseOlder()
    now().setActiveOrganization('b')
    await expect(older).not.toHaveBeenCalled()
    await expect(newer).toHaveBeenCalledOnce()
    await expect(now().organization?.id).toBe('a')
  },
}

export const ProceedAfterSignOut: Story = {
  play: async ({ canvasElement }) => {
    const { proceed } = await holding()
    fake.emit('SIGNED_OUT', null)
    await waitFor(() => expect(now().organization).toBeNull())
    proceed()
    await settled(canvasElement)
    await expect(now().organization).toBeNull()
    await expect(window.localStorage.getItem(SAVED)).toBeNull()
  },
}

export const ProceedAfterUserChange: Story = {
  play: async ({ canvasElement }) => {
    const { proceed } = await holding()
    await signIn('u2')
    await loads(2)
    fake.loads[1].resolve(rows('a', 'b'))
    await waitFor(() => expect(now().organization?.id).toBe('a'))
    proceed()
    await settled(canvasElement)
    await expect(now().organization?.id).toBe('a')
    await expect(window.localStorage.getItem(SAVED)).toBeNull()
  },
}

export const ProceedForCompanyGone: Story = {
  play: async ({ canvasElement }) => {
    const { proceed } = await holding()
    await forbidden()
    await loads(2)
    fake.loads[1].resolve(rows('a'))
    await waitFor(() => expect(now().organizations).toHaveLength(1))
    proceed()
    await settled(canvasElement)
    await expect(now().organization?.id).toBe('a')
    await expect(window.localStorage.getItem(SAVED)).toBeNull()
  },
}

export const HoldDoesNotStopSignOut: Story = {
  play: async () => {
    await ready('a', 'b')
    const hold = fn()
    now().holdSwitch(hold)
    fake.emit('SIGNED_OUT', null)
    await waitFor(() => expect(now().organization).toBeNull())
    await expect(hold).not.toHaveBeenCalled()
  },
}

export const HoldDoesNotStopLostMembership: Story = {
  play: async () => {
    await ready('a', 'b')
    const hold = fn()
    now().holdSwitch(hold)
    await forbidden()
    await loads(2)
    fake.loads[1].resolve(rows('b'))
    await waitFor(() => expect(now().organization?.id).toBe('b'))
    await expect(hold).not.toHaveBeenCalled()
  },
}

export const HoldDoesNotStopReloadAndSelect: Story = {
  play: async () => {
    await ready('a')
    const hold = fn()
    now().holdSwitch(hold)
    const reload = now().reloadAndSelectOrganization('b')
    await loads(2)
    fake.loads[1].resolve(rows('a', 'b'))
    await answerUserCheck('u1')
    await reload
    await waitFor(() => expect(now().organization?.id).toBe('b'))
    await expect(window.localStorage.getItem(SAVED)).toBe('b')
    await expect(hold).not.toHaveBeenCalled()
  },
}
