import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, CalendarPlus, PhoneCall } from 'lucide-react'
import type { inferRouterOutputs } from '@trpc/server'

import { money } from '#/components/crm/format'
import { Alert, Btn, btnClass } from '#/components/crm/ui'
import ApprovalSource from '#/components/quotes/ApprovalSource'
import PhoneApprovalDialog from '#/components/quotes/PhoneApprovalDialog'
import QuoteConversation from '#/components/quotes/QuoteConversation'
import QuoteEditor, { QuoteHeaderBadges } from '#/components/quotes/QuoteEditor'
import { useQuoteBuilder, useRequestQuotes } from '#/integrations/quotes/quotes'
import type { TRPCRouter } from '#/integrations/trpc/router'
import { useTRPC } from '#/integrations/trpc/react'
import { useScheduleVisit } from '#/integrations/requests/requests'
import RequestDetail from './RequestDetail'
import type { QuoteSummary } from './RequestDetail'
import ScheduleVisitForm from './ScheduleVisitForm'

type RequestRow = inferRouterOutputs<TRPCRouter>['requests']['list'][number]

/** Quote revisions and the quote builder, shown inside the request drawer. */
export default function RequestWorkspace({
  request,
  organizationId,
  canRecordPhoneApproval = false,
}: {
  request: RequestRow
  organizationId: string
  /** The role may record a phone approval (`recordPhoneApproval`). */
  canRecordPhoneApproval?: boolean
}) {
  const [quoteId, setQuoteId] = useState<string | null>(null)
  const detail = useRequestQuotes(organizationId, request.id)
  const [scheduling, setScheduling] = useState<QuoteSummary | null>(null)
  const converted = detail.quotes.data?.find(
    (quote) => quote.status === 'converted',
  )

  if (scheduling) {
    return (
      <ScheduleVisit
        organizationId={organizationId}
        request={request}
        quote={scheduling}
        onBack={() => setScheduling(null)}
      />
    )
  }

  if (quoteId) {
    return (
      <BuilderView
        key={`${organizationId}:${quoteId}`}
        organizationId={organizationId}
        quoteId={quoteId}
        canRecordPhoneApproval={canRecordPhoneApproval}
        onBack={() => setQuoteId(null)}
        onScheduleVisit={
          request.status === 'approved' ? setScheduling : undefined
        }
      />
    )
  }

  if (detail.quotes.isError) {
    return (
      <Alert
        tone="danger"
        title="Couldn't load quotes"
        action={
          <Btn variant="outline" onClick={() => void detail.quotes.refetch()}>
            Try again
          </Btn>
        }
      >
        Please try again.
      </Alert>
    )
  }
  if (detail.quotes.isPending) {
    return (
      <p className="py-10 text-center text-sm text-(--ink-3)" role="status">
        Loading quotes…
      </p>
    )
  }

  return (
    <div className="space-y-4">
      {converted && (
        <LinkedJob organizationId={organizationId} quoteId={converted.id} />
      )}
      <RequestDetail
        request={request}
        quotes={detail.quotes.data}
        busy={detail.busy}
        error={detail.error}
        onSaveInfoNeeded={detail.saveInfoNeeded}
        onCreateDraft={async (copyFrom) => {
          const id = await detail.createDraft(copyFrom)
          if (id) setQuoteId(id)
          return id !== null
        }}
        onOpenQuote={setQuoteId}
        onScheduleVisit={setScheduling}
      />
    </div>
  )
}

function LinkedJob({
  organizationId,
  quoteId,
}: {
  organizationId: string
  quoteId: string
}) {
  const trpc = useTRPC()
  const job = useQuery(
    trpc.requests.linkedJob.queryOptions({ organizationId, quoteId }),
  )
  if (job.isPending)
    return (
      <p role="status" className="text-sm">
        Loading linked job…
      </p>
    )
  if (job.isError)
    return (
      <Alert
        tone="danger"
        title="Couldn't load the linked job"
        action={
          <Btn variant="outline" onClick={() => void job.refetch()}>
            Try again
          </Btn>
        }
      />
    )
  if (!job.data) return null
  const { number, visitId, date } = job.data
  return (
    <Alert
      tone="info"
      title={`Converted to job ${number}`}
      action={
        visitId && (
          <Link
            to="/jobs"
            search={{ id: visitId }}
            className={btnClass('outline', 'sm')}
          >
            Open job
          </Link>
        )
      }
    >
      {date
        ? null
        : visitId
          ? 'The visit needs a scheduled date before it can be added to a route.'
          : 'The job has no visit. It needs a scheduled visit before it can be added to a route.'}
    </Alert>
  )
}

function ScheduleVisit({
  organizationId,
  request,
  quote,
  onBack,
}: {
  organizationId: string
  request: RequestRow
  quote: QuoteSummary
  onBack: () => void
}) {
  const trpc = useTRPC()
  const navigate = useNavigate()
  const properties = useQuery(
    trpc.properties.list.queryOptions({ organizationId }),
  )
  const visit = useScheduleVisit(organizationId, request.id, quote.id)
  const result = visit.result
  if (result && (!result.visitId || !result.date))
    return (
      <div className="space-y-3">
        <LinkedJob organizationId={organizationId} quoteId={quote.id} />
        <Btn variant="ghost" size="sm" onClick={onBack}>
          Back to quote workspace
        </Btn>
      </div>
    )
  if (properties.isError)
    return (
      <Alert
        tone="danger"
        title="Couldn't load properties"
        action={
          <Btn variant="outline" onClick={() => void properties.refetch()}>
            Try again
          </Btn>
        }
      >
        <Btn variant="ghost" onClick={onBack}>
          Back to quotes
        </Btn>
      </Alert>
    )
  if (properties.isPending)
    return (
      <p role="status" className="text-sm">
        Loading properties…
      </p>
    )
  return (
    <ScheduleVisitForm
      title={quote.title}
      requestAddress={request.address}
      preferredPropertyId={quote.property_id}
      properties={properties.data.filter(
        (p) => p.client_id === quote.client_id,
      )}
      busy={visit.busy}
      error={visit.error}
      onCancel={onBack}
      onSchedule={async (input) => {
        const scheduled = await visit.schedule(input).catch(() => null)
        if (scheduled?.visitId && scheduled.date) {
          await navigate({
            to: '/route-builder',
            search: { date: scheduled.date, visit: scheduled.visitId },
          })
        }
      }}
    />
  )
}

function BuilderView({
  organizationId,
  quoteId,
  canRecordPhoneApproval,
  onBack,
  onScheduleVisit,
}: {
  organizationId: string
  quoteId: string
  canRecordPhoneApproval: boolean
  onBack: () => void
  onScheduleVisit?: (quote: QuoteSummary) => void
}) {
  const builder = useQuoteBuilder(organizationId, quoteId)
  const [phoneApproval, setPhoneApproval] = useState(false)
  const { quote, taxRates, services, clients } = builder.queries

  const back = (
    <Btn variant="outline" icon={ArrowLeft} onClick={onBack}>
      Back to quotes
    </Btn>
  )

  if (
    quote.isError ||
    taxRates.isError ||
    services.isError ||
    clients.isError
  ) {
    return quote.error?.data?.code === 'NOT_FOUND' ? (
      <Alert tone="info" title="Quote not found" action={back}>
        It may have been removed.
      </Alert>
    ) : (
      <Alert
        tone="danger"
        title="Couldn't load this quote"
        action={
          <Btn
            variant="outline"
            onClick={() => {
              void quote.refetch()
              void taxRates.refetch()
              void services.refetch()
              void clients.refetch()
            }}
          >
            Try again
          </Btn>
        }
      >
        Please try again.
      </Alert>
    )
  }
  if (
    quote.isPending ||
    taxRates.isPending ||
    services.isPending ||
    clients.isPending
  ) {
    return (
      <p className="py-10 text-center text-sm text-(--ink-3)" role="status">
        Loading quote…
      </p>
    )
  }

  const delivery = quote.data.delivery
  const writable =
    ['sent', 'approved', 'declined', 'converted'].includes(
      quote.data.quote.status,
    ) &&
    !!delivery &&
    !delivery.revoked_at &&
    Date.parse(delivery.expires_at) > Date.now()
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-(--ink-2)">
        <QuoteHeaderBadges quote={quote.data.quote} />
        <div className="flex flex-wrap gap-2">
          {quote.data.quote.status === 'sent' && canRecordPhoneApproval && (
            <Btn
              variant="outline"
              icon={PhoneCall}
              onClick={() => {
                builder.phoneApproval.reset()
                setPhoneApproval(true)
              }}
            >
              Mark approved by phone
            </Btn>
          )}
          {quote.data.quote.status === 'approved' && onScheduleVisit && (
            <Btn
              icon={CalendarPlus}
              onClick={() => onScheduleVisit(quote.data.quote)}
            >
              Schedule visit
            </Btn>
          )}
          {back}
        </div>
      </div>
      {quote.data.approval && <ApprovalSource approval={quote.data.approval} />}
      {quote.data.quote.status === 'converted' && (
        <LinkedJob organizationId={organizationId} quoteId={quoteId} />
      )}
      <PhoneApprovalDialog
        open={phoneApproval}
        onOpenChange={setPhoneApproval}
        number={quote.data.quote.number}
        total={money(quote.data.quote.total_cents ?? 0, true)}
        pending={builder.phoneApproval.pending}
        error={builder.phoneApproval.error}
        onConfirm={builder.recordPhoneApproval}
      />
      <QuoteEditor
        key={`${organizationId}:${quoteId}`}
        recipient={quote.data.recipient.email}
        onSend={builder.send}
        data={quote.data}
        taxRates={taxRates.data}
        services={services.data}
        busy={builder.busy}
        error={builder.error}
        onSaveDetails={builder.saveDetails}
        onSaveLine={builder.saveLine}
        onDeleteLine={builder.deleteLine}
        onPullBack={builder.pullBack}
      />
      {!writable && (
        <p className="text-sm text-(--ink-3)">
          Conversation history is read-only while this quote has no active
          customer link.
        </p>
      )}
      <QuoteConversation
        key={`${organizationId}:${quoteId}`}
        messages={builder.history}
        disabled={!writable}
        loading={builder.messages.isPending}
        error={
          builder.messages.error
            ? 'Could not load messages. Please try again.'
            : null
        }
        hasOlder={builder.messages.hasNextPage}
        loadingOlder={builder.messages.isFetchingNextPage}
        onLoadOlder={async () => {
          await builder.messages.fetchNextPage()
        }}
        onRetry={() => void builder.messages.refetch()}
        onSend={builder.postMessage}
      />
    </div>
  )
}
