import { useInfiniteQuery, useMutation } from '@tanstack/react-query'
import { useId, useState } from 'react'
import type { inferRouterOutputs } from '@trpc/server'
import { useTRPC } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'
import type { OrgScope } from '#/integrations/routes/routes'
import { useInvalidateSavedRoutes } from '#/integrations/routes/saved-routes'
import { useCrewsFor } from '#/integrations/crews/crews'
import { useCompanySettings } from '#/integrations/settings/settings'
import { localDateTime } from '#/integrations/jobs/model'
import { RouteServiceJobForm } from '#/components/route-builder/RouteServiceJobForm'
import {
  Alert,
  Badge,
  Btn,
  Card,
  Field,
  Modal,
  SelectInput,
  TextInput,
} from './ui'
import { fmtLongDate } from './format'

type Work = inferRouterOutputs<TRPCRouter>['jobs']['backlog']['items'][number]
type Props = {
  startCreating?: boolean
  scope: OrgScope
  onDay: (date: string, visit: string) => void
}

export function JobBacklog(props: Props) {
  const company = useCompanySettings()
  const crews = useCrewsFor(props.scope)
  const error = company.error ?? crews.error
  if (error)
    return (
      <Alert
        tone="danger"
        title="Couldn’t load dispatch settings"
        action={
          <Btn
            onClick={() => {
              void company.refetch()
              void crews.refetch()
            }}
          >
            Retry
          </Btn>
        }
      >
        {error.message}
      </Alert>
    )
  if (!company.data || !crews.data)
    return <p role="status">Loading dispatch settings…</p>
  return (
    <BacklogList
      {...props}
      today={
        localDateTime(new Date().toISOString(), company.data.timezone).date
      }
      crews={crews.data.filter((c) => !c.disabled_at)}
    />
  )
}

export function BacklogList({
  startCreating,
  scope,
  onDay,
  today,
  crews,
}: Props & { today: string; crews: Array<{ id: string; name: string }> }) {
  const trpc = useTRPC()
  const id = useId()
  const invalidate = useInvalidateSavedRoutes(scope.input.organizationId)
  const [selection, setSelection] = useState<Work | 'new' | undefined>(
    startCreating ? 'new' : undefined,
  )
  const [date, setDate] = useState(today)
  const [crew, setCrew] = useState('')
  const [scheduled, setScheduled] = useState<{ date: string; visit: string }>()
  const work = useInfiniteQuery({
    ...trpc.jobs.backlog.infiniteQueryOptions(scope.input, {
      getNextPageParam: (last) => last.nextCursor ?? undefined,
    }),
    enabled: scope.enabled,
  })
  const rows = work.data?.pages.flatMap((page) => page.items)
  const create = useMutation(
    trpc.jobs.createServiceJob.mutationOptions({
      onSuccess: () => invalidate({ date: today, jobOptions: true }),
    }),
  )
  const schedule = useMutation(
    trpc.jobs.scheduleBacklog.mutationOptions({
      onSuccess: async (result, input) => {
        await invalidate({
          date: input.date,
        })
        setSelection(undefined)
        setScheduled({ date: input.date, visit: result.visitId })
      },
    }),
  )
  const pending = create.isPending || schedule.isPending
  function open(item: Work | 'new') {
    setScheduled(undefined)
    setDate(today)
    setCrew('')
    create.reset()
    schedule.reset()
    setSelection(item)
  }
  return (
    <section className="space-y-4" aria-label="Job backlog">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="crm-display text-2xl font-semibold">Backlog</h2>
          <p className="text-sm text-(--ink-3)">
            Unscheduled jobs and unassigned visits due through{' '}
            {fmtLongDate(today)}.
          </p>
        </div>
        <Btn onClick={() => open('new')}>New service job</Btn>
      </div>
      {scheduled && (
        <Alert
          tone="info"
          title={'Scheduled for ' + fmtLongDate(scheduled.date)}
          action={
            <Btn
              size="sm"
              onClick={() => onDay(scheduled.date, scheduled.visit)}
            >
              Open daily board
            </Btn>
          }
        >
          Review the visit in Route Builder.
        </Alert>
      )}
      {work.isPending && <p role="status">Loading backlog…</p>}
      {work.error && (
        <Alert
          tone="danger"
          title="Couldn’t load backlog"
          action={<Btn onClick={() => void work.refetch()}>Retry</Btn>}
        >
          {work.error.message}
        </Alert>
      )}
      {rows?.length === 0 && (
        <Card>
          <p className="p-6 text-sm">No jobs waiting for dispatch.</p>
        </Card>
      )}
      {rows && rows.length > 0 && (
        <Card>
          <ul className="divide-y divide-(--line)">
            {rows.map((row) => (
              <li
                key={row.visit_id ?? row.job_id + row.occurrence_date}
                className="flex flex-wrap items-center justify-between gap-3 p-4"
              >
                <div className="min-w-0 space-y-1 break-words">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{row.title}</strong>
                    <Badge
                      tone={
                        row.due_date && row.due_date < today
                          ? 'warning'
                          : 'gray'
                      }
                    >
                      {row.due_date
                        ? 'Due ' + fmtLongDate(row.due_date)
                        : row.route_frequency
                          ? 'Awaiting assignment'
                          : 'Unscheduled'}
                    </Badge>
                  </div>
                  <p className="text-sm text-(--ink-3)">
                    {row.client_name} ·{' '}
                    {row.route_frequency?.replaceAll('_', ' ') ??
                      (row.kind === 'recurring' ? 'Recurring' : 'One-time')}
                  </p>
                </div>
                {row.route_frequency &&
                row.kind !== 'one_off' &&
                !row.visit_id ? (
                  <span className="text-sm">Assign in Route Builder</span>
                ) : (
                  <Btn variant="outline" size="sm" onClick={() => open(row)}>
                    Schedule
                  </Btn>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {work.hasNextPage && (
        <Btn
          variant="outline"
          disabled={work.isFetching}
          onClick={() => void work.fetchNextPage()}
        >
          Load more jobs
        </Btn>
      )}
      {selection && (
        <Modal
          open
          title={
            selection === 'new'
              ? 'New service job'
              : 'Schedule ' + selection.title
          }
          onClose={() => {
            if (!pending) setSelection(undefined)
          }}
          footer={
            <>
              <Btn
                variant="outline"
                disabled={pending}
                onClick={() => setSelection(undefined)}
              >
                Cancel
              </Btn>
              <Btn type="submit" form={id} disabled={pending}>
                {pending
                  ? 'Saving…'
                  : selection === 'new'
                    ? 'Create job'
                    : 'Schedule visit'}
              </Btn>
            </>
          }
        >
          {selection === 'new' ? (
            <RouteServiceJobForm
              allowStandalone
              formId={id}
              scope={scope}
              today={today}
              pending={create.isPending}
              error={create.error?.message}
              createJob={create.mutateAsync}
              onCreated={() => setSelection(undefined)}
            />
          ) : (
            <form
              id={id}
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (!pending)
                  schedule.mutate({
                    ...scope.input,
                    jobId: selection.job_id,
                    visitId: selection.visit_id,
                    occurrenceDate: selection.occurrence_date,
                    date,
                    crewId: crew || undefined,
                  })
              }}
            >
              <p>
                {selection.client_name} ·{' '}
                {selection.due_date
                  ? 'Due ' + fmtLongDate(selection.due_date)
                  : selection.route_frequency
                    ? 'Awaiting assignment'
                    : 'Unscheduled'}
              </p>
              <Field label="Service date" htmlFor={id + '-date'}>
                <TextInput
                  type="date"
                  id={id + '-date'}
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </Field>
              <Field label="Crew (optional)" htmlFor={id + '-crew'}>
                <SelectInput
                  id={id + '-crew'}
                  value={crew}
                  onChange={(e) => setCrew(e.target.value)}
                >
                  <option value="">Keep unassigned</option>
                  {crews.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              {crew && (
                <p className="text-sm">
                  On a published day the crew will see the visit immediately.
                </p>
              )}
              {schedule.error && (
                <Alert
                  tone="danger"
                  title="Couldn’t schedule visit"
                  action={
                    <Btn
                      onClick={() => {
                        setSelection(undefined)
                        void work.refetch()
                      }}
                    >
                      Refresh backlog
                    </Btn>
                  }
                >
                  {schedule.error.message}
                </Alert>
              )}
            </form>
          )}
        </Modal>
      )}
    </section>
  )
}
