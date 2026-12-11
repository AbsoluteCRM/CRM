import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  isAuthenticated: true,
  isLoading: false,
  error: null as string | null,
  organizations: [] as Array<{ id: string }>,
}))

vi.mock('#/integrations/auth/context', () => ({
  useAuth: () => ({ isAuthenticated: state.isAuthenticated }),
}))
vi.mock('#/integrations/organization/context', () => ({
  useOrganization: () => ({
    isLoading: state.isLoading,
    error: state.error,
    organizations: state.organizations,
  }),
}))
vi.mock('@tanstack/react-router', () => ({
  Navigate: ({ to }: { to: string }) => `redirect:${to}`,
}))
vi.mock('#/components/layout/AppFooter', () => ({ AppFooter: () => null }))

const { default: PageShell } = await import('./PageShell')

const render = (allowed: boolean) =>
  renderToString(
    createElement(PageShell, {
      title: 'Jobs',
      allowed,
      section: 'Jobs',
      children: 'body',
    }),
  )

beforeEach(() => {
  state.isAuthenticated = true
  state.isLoading = false
  state.error = null
  state.organizations = [{ id: 'o1' }]
})

describe('PageShell', () => {
  it('shows a loading state, not "no access", while memberships load', () => {
    state.isLoading = true
    state.organizations = []
    const html = render(false)
    expect(html).toContain('Loading…')
    expect(html).not.toContain('redirect:')
  })

  it('shows no access once the role is known and not allowed', () => {
    const html = render(false)
    expect(html).not.toContain('Loading…')
    expect(html).not.toContain('body')
  })

  it('sends a signed-in user with no memberships to onboarding', () => {
    state.organizations = []
    expect(render(false)).toContain('redirect:/onboarding')
  })

  it('does not redirect when loading failed or the user is signed out', () => {
    state.organizations = []
    state.error = 'boom'
    expect(render(false)).not.toContain('redirect:')
    state.error = null
    state.isAuthenticated = false
    expect(render(false)).not.toContain('redirect:')
  })

  it('renders the page when allowed', () => {
    expect(render(true)).toContain('body')
  })
})
