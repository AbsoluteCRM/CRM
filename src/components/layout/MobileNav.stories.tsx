import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'

import { MobileNavView } from './MobileNav'
import { MOBILE_MORE, MOBILE_PRIMARY } from './navItems'
import '#/styles.css'

type Props = React.ComponentProps<typeof MobileNavView>

function Preview(props: Props) {
  const root = createRootRoute({
    component: () => (
      <div className="crm-app h-dvh bg-(--cream) p-4 text-(--ink)">
        <p>Page content</p>
        <MobileNavView {...props} />
      </div>
    ),
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return <RouterProvider router={router} />
}

const org = { name: 'Green Yard', roleLabel: 'owner' }

const meta = {
  title: 'Layout/MobileNav',
  component: Preview,
  parameters: {
    layout: 'fullscreen',
    viewport: {
      options: {
        phone: {
          name: 'Phone 390x844',
          styles: { width: '390px', height: '844px' },
          type: 'mobile',
        },
      },
    },
  },
  globals: { viewport: { value: 'phone', isRotated: false } },
  args: {
    primary: MOBILE_PRIMARY,
    more: MOBILE_MORE,
    requestBadge: 3,
    org,
    pathname: '/',
  },
} satisfies Meta<typeof Preview>

export default meta
type Story = StoryObj<typeof meta>

export const Collapsed: Story = {
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation'))
    for (const name of ['Home', 'Calendar', 'Jobs', 'Clients']) {
      await expect(nav.getByRole('link', { name })).toBeInTheDocument()
    }
    await expect(
      nav.getByRole('link', { name: /^Requests/ }),
    ).toHaveTextContent('3')
    await expect(nav.queryByRole('link', { name: 'Settings' })).toBeNull()
    await expect(nav.getByRole('button', { name: 'More' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  },
}

export const Expanded: Story = {
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation'))
    await userEvent.click(nav.getByRole('button', { name: 'More' }))
    for (const name of ['Route Builder', 'Team', 'Services', 'Settings']) {
      await expect(nav.getByRole('link', { name })).toBeInTheDocument()
    }
    await expect(nav.getByText('Green Yard')).toBeInTheDocument()
    await expect(nav.getByText('owner')).toBeInTheDocument()
  },
}

export const EscapeCloses: Story = {
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation'))
    const handle = nav.getByRole('button', { name: 'More' })
    await userEvent.click(handle)
    await expect(nav.getByRole('link', { name: 'Settings' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect(nav.queryByRole('link', { name: 'Settings' })).toBeNull()
    await expect(handle).toHaveAttribute('aria-expanded', 'false')
  },
}

export const TapOnItemCloses: Story = {
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation'))
    await userEvent.click(nav.getByRole('button', { name: 'More' }))
    await userEvent.click(nav.getByRole('link', { name: 'Settings' }))
    // The tap navigates, which can remount the bar: query from the canvas.
    await waitFor(() =>
      expect(
        within(canvasElement).queryByRole('link', { name: 'Settings' }),
      ).toBeNull(),
    )
  },
}

export const Worker: Story = {
  args: {
    primary: MOBILE_PRIMARY.filter((n) =>
      ['dashboard', 'calendar', 'jobs'].includes(n.section),
    ),
    more: [],
    requestBadge: 0,
  },
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation'))
    await expect(nav.getAllByRole('link')).toHaveLength(3)
    await expect(nav.queryByRole('button', { name: 'More' })).toBeNull()
  },
}

export const SwipeUpOpensAndDragDownCloses: Story = {
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation'))
    const jobs = nav.getByRole('link', { name: 'Jobs' })
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: jobs, coords: { clientY: 800 } },
      { coords: { clientY: 700 } },
      { keys: '[/MouseLeft]' },
    ])
    await expect(nav.getByRole('link', { name: 'Settings' })).toBeVisible()
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: jobs, coords: { clientY: 700 } },
      { coords: { clientY: 800 } },
      { keys: '[/MouseLeft]' },
    ])
    await expect(nav.queryByRole('link', { name: 'Settings' })).toBeNull()
  },
}

export const Empty: Story = {
  args: { primary: [], more: [] },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('Page content')
    await expect(within(canvasElement).queryByRole('navigation')).toBeNull()
  },
}
