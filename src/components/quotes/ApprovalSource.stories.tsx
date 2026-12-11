import { expect, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'
import ApprovalSource from './ApprovalSource'
import type { Approval } from './ApprovalSource'

const base: Approval = {
  via: 'customer_link',
  at: '2026-12-11T21:05:00Z',
  by: null,
  note: null,
  userAgent: 'Mozilla/5.0',
  staffSession: false,
  sameNetwork: false,
}

const meta = {
  title: 'Quotes/ApprovalSource',
  component: ApprovalSource,
  args: { approval: base },
} satisfies Meta<typeof ApprovalSource>
export default meta
type Story = StoryObj<typeof meta>

const SAME_NETWORK = /same network this quote was sent from/
const STAFF_SESSION =
  'This browser was signed in to a former or invited team account.'

export const CustomerLink: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(/Approved by the customer from their emailed link/),
    ).toBeVisible()
    await expect(canvas.queryByText(SAME_NETWORK)).toBeNull()
    await expect(canvas.queryByText(STAFF_SESSION)).toBeNull()
  },
}

export const CustomerLinkWorthChecking: Story = {
  args: { approval: { ...base, sameNetwork: true, staffSession: true } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(SAME_NETWORK)).toBeVisible()
    await expect(canvas.getByText(STAFF_SESSION)).toBeVisible()
  },
}

export const CustomerAccount: Story = {
  args: { approval: { ...base, via: 'customer_account', userAgent: null } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(
        /Approved by the customer in their portal account/,
      ),
    ).toBeVisible()
  },
}

export const StaffPhone: Story = {
  args: {
    approval: {
      ...base,
      via: 'staff_phone',
      by: 'Dana Ruiz',
      note: 'Jane Doe, call on Dec 11 at 2 pm',
      userAgent: null,
      staffSession: null,
      sameNetwork: null,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Staff-recorded')).toBeVisible()
    await expect(
      canvas.getByText(/Recorded by phone by Dana Ruiz/),
    ).toBeVisible()
    await expect(
      canvas.getByText('Jane Doe, call on Dec 11 at 2 pm'),
    ).toBeVisible()
  },
}

export const StaffPhoneFormerMember: Story = {
  args: {
    approval: {
      ...base,
      via: 'staff_phone',
      note: 'Jane Doe by phone',
      userAgent: null,
      staffSession: null,
      sameNetwork: null,
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(
        /Recorded by phone by a former team member/,
      ),
    ).toBeVisible()
  },
}

export const Legacy: Story = {
  args: {
    approval: {
      ...base,
      via: null,
      userAgent: null,
      staffSession: null,
      sameNetwork: null,
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(/Approval source not recorded/),
    ).toBeVisible()
  },
}
