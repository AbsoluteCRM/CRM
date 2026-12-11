import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createTRPCClient } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/tanstack-react'
import type { inferRouterOutputs } from '@trpc/server'

import RequestWorkspace from './RequestWorkspace'
import { TRPCProvider } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'

type Outputs = inferRouterOutputs<TRPCRouter>
type RequestRow = Outputs['requests']['list'][number]
type QuoteRow = Outputs['quotes']['get']['quote']

const ORG = '0198f0a0-0000-7000-8000-000000000001'
const REQ = '0198f0a0-0000-7000-8000-000000000003'
const QUOTE = '0198f0a0-0000-7000-8000-000000000004'
const created = '2026-12-01T12:00:00.000Z'
const operations = fn()

const request = {
  id: REQ,
  organization_id: ORG,
  client_id: null,
  service_id: '0198f0a0-0000-7000-8000-000000000002',
  services: [
    {
      id: '0198f0a0-0000-7000-8000-000000000002',
      name: 'Spring cleanup',
      color: '#7fb547',
    },
  ],
  contact_name: 'Pat Prospect',
  contact_email: 'pat@example.com',
  contact_phone: null,
  address: '5 Elm St, Calgary',
  notes: null,
  info_needed: null,
  status: 'estimated',
  source: 'web_form',
  submitted_at: created,
  created_at: created,
  updated_at: created,
} satisfies RequestRow

const sentQuote: QuoteRow = {
  id: QUOTE,
  organization_id: ORG,
  number: 'Q-0012',
  client_id: null,
  property_id: null,
  request_id: REQ,
  revision: 1,
  status: 'sent',
  title: 'Spring cleanup',
  message: null,
  conditions: null,
  valid_until: '2099-12-01',
  subtotal_cents: 25000,
  tax_cents: 1250,
  total_cents: 26250,
  sent_at: created,
  approved_at: null,
  approved_by_user_id: null,
  approved_via: null,
  approval_note: null,
  approval_user_agent: null,
  approval_staff_session: null,
  approval_same_network: null,
  declined_reason: null,
  created_at: created,
  updated_at: created,
}

/** A fake API: recordPhoneApproval approves the quote as the server would. */
function Workspace({
  canRecordPhoneApproval,
}: {
  canRecordPhoneApproval: boolean
}) {
  const [queryClient] = useState(() => new QueryClient())
  const [server] = useState(() => ({ quote: sentQuote, note: '' }))
  const [client] = useState(() =>
    createTRPCClient<TRPCRouter>({
      links: [
        () =>
          ({ op }) =>
            observable((observer) => {
              operations(op.path, op.input)
              const input = op.input as { note?: string }
              const approved = server.quote.status === 'approved'
              let data: unknown = []
              if (op.path === 'quotes.listForRequest') data = [server.quote]
              if (op.path === 'quotes.get')
                data = {
                  quote: server.quote,
                  lines: [],
                  delivery: {
                    id: '0198f0a0-0000-7000-8000-000000000030',
                    delivery_status: 'sent',
                    delivery_attempts: 1,
                    last_delivery_error: null,
                    expires_at: '2099-12-02T00:00:00.000Z',
                    revoked_at: null,
                    viewed_at: null,
                    recipient_email: 'pat@example.com',
                    created_at: created,
                  },
                  approval: approved
                    ? {
                        via: 'staff_phone',
                        at: server.quote.approved_at,
                        by: 'Dana Ruiz',
                        note: server.note,
                        userAgent: null,
                        staffSession: null,
                        sameNetwork: null,
                      }
                    : null,
                  recipient: {
                    email: 'pat@example.com',
                    name: 'Pat Prospect',
                    isClient: false,
                  },
                }
              if (op.path === 'quotes.listMessages')
                data = { messages: [], olderCursor: null }
              if (op.path === 'requests.linkedJob') data = null
              if (op.path === 'quotes.recordPhoneApproval') {
                server.note = input.note ?? ''
                server.quote = {
                  ...server.quote,
                  status: 'approved',
                  approved_at: '2026-12-11T18:00:00.000Z',
                  approved_via: 'staff_phone',
                  approval_note: server.note,
                }
                data = { id: QUOTE }
              }
              observer.next({ result: { type: 'data', data } })
              observer.complete()
            }),
      ],
    }),
  )
  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <RequestWorkspace
          request={request}
          organizationId={ORG}
          canRecordPhoneApproval={canRecordPhoneApproval}
        />
      </TRPCProvider>
    </QueryClientProvider>
  )
}

const meta = {
  title: 'Requests/RequestWorkspace',
  component: Workspace,
  args: { canRecordPhoneApproval: true },
} satisfies Meta<typeof Workspace>
export default meta
type Story = StoryObj<typeof meta>

const openQuote = async (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement)
  await userEvent.click(
    await canvas.findByRole('button', { name: /Revision 1 · Spring cleanup/ }),
  )
  await canvas.findByText('Link emailed to pat@example.com')
  return canvas
}

export const SentRecordPhoneApproval: Story = {
  play: async ({ canvasElement }) => {
    operations.mockClear()
    const canvas = await openQuote(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Mark approved by phone' }),
    )
    const dialog = within(document.body)
    await expect(
      dialog.getByText(/approved quote Q-0012 \(\$262\.50\) by phone/),
    ).toBeVisible()
    await userEvent.type(
      dialog.getByLabelText('Who approved, and when'),
      'Pat Prospect, call on Dec 11 at 11 am',
    )
    await userEvent.click(
      dialog.getByRole('button', { name: 'Record approval' }),
    )
    await expect(operations).toHaveBeenCalledWith(
      'quotes.recordPhoneApproval',
      {
        organizationId: ORG,
        quoteId: QUOTE,
        note: 'Pat Prospect, call on Dec 11 at 11 am',
      },
    )
    await expect(await canvas.findByText('Staff-recorded')).toBeVisible()
    await expect(
      canvas.getByText('Pat Prospect, call on Dec 11 at 11 am'),
    ).toBeVisible()
    await expect(
      canvas.queryByRole('button', { name: 'Mark approved by phone' }),
    ).toBeNull()
    // The re-render after approval must not leave a stale editor or
    // conversation beside the live one.
    await expect(
      canvas.getAllByRole('heading', { name: 'Totals' }),
    ).toHaveLength(1)
    await expect(canvas.getAllByLabelText('Quote messages')).toHaveLength(1)
  },
}

export const SentWithoutPermission: Story = {
  args: { canRecordPhoneApproval: false },
  play: async ({ canvasElement }) => {
    const canvas = await openQuote(canvasElement)
    await expect(
      canvas.queryByRole('button', { name: 'Mark approved by phone' }),
    ).toBeNull()
  },
}
