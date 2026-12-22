import { Alert, Badge } from '#/components/crm/ui'
import type { QuoteData } from './QuoteEditor'

export type Approval = NonNullable<QuoteData['approval']>

/** A timestamp as "Dec 11, 2:05 p.m." in the viewer's time zone. */
export function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-CA', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/** How an approved quote was approved, under the quote's header badges. */
export default function ApprovalSource({ approval }: { approval: Approval }) {
  const at = fmtDateTime(approval.at)
  return (
    <section
      aria-label="Approval source"
      className="flex flex-col gap-2 rounded-2xl border border-(--line) bg-(--cream-2) px-4 py-3 text-sm text-(--ink-2)"
    >
      {approval.via === 'customer_link' && (
        <>
          <p>Approved by the customer from their emailed link · {at}</p>
          {approval.sameNetwork && (
            <Alert tone="warning" title="Same network as the sender">
              Approved from the same network this quote was sent from. Worth
              checking with the customer if that's unexpected.
            </Alert>
          )}
          {approval.staffSession && (
            <Alert tone="warning" title="Team account browser">
              This browser was signed in to a former or invited team account.
            </Alert>
          )}
        </>
      )}
      {approval.via === 'customer_account' && (
        <p>Approved by the customer in their portal account · {at}</p>
      )}
      {approval.via === 'staff_phone' && (
        <>
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone="warning">Staff-recorded</Badge>
            <span>
              Recorded by phone by {approval.by ?? 'a former team member'} ·{' '}
              {at}
            </span>
          </p>
          {approval.note && (
            <p className="whitespace-pre-wrap text-(--ink)">{approval.note}</p>
          )}
        </>
      )}
      {approval.via === null && (
        <p>
          Approval source not recorded (approved before approval tracking
          began).
        </p>
      )}
    </section>
  )
}
