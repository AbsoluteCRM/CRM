import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { inferRouterInputs } from '@trpc/server'
import { addDays, startOfMonth, fmtDate } from '#/components/crm/format'
import { Btn, TextInput } from '#/components/crm/ui'
import { useTRPC } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'
import type { DeploymentPreview } from '#/integrations/routes/saved-routes'

type Input = Omit<
  inferRouterInputs<TRPCRouter>['routes']['deploymentOutlook'],
  'month'
>
const weekdays = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function frequency(kind: string, rule: string | null) {
  if (kind === 'one_off') return 'One time'
  if (kind === 'as_needed') return 'As needed'
  if (rule?.startsWith('FREQ=MONTHLY;')) return 'Monthly'
  if (rule?.startsWith('FREQ=WEEKLY;'))
    return rule.includes('INTERVAL=2;') ? 'Every two weeks' : 'Weekly'
  return 'Custom recurrence'
}

export function DeploymentOutlook({
  input,
  today,
  review,
}: {
  input: Input
  today: string
  review?: DeploymentPreview
}) {
  const trpc = useTRPC()
  const { schedule: s, occurrenceDate } = input
  const first = startOfMonth(s.startDate)
  const last = s.endDate ? startOfMonth(s.endDate) : '9999-12-01'
  const [page, setPage] = useState('')
  const target = page || startOfMonth(occurrenceDate || today)
  const month = target < first ? first : target > last ? last : target
  const outlook = useQuery({
    ...trpc.routes.deploymentOutlook.queryOptions({ ...input, month }),
    retry: false,
  })
  const cutoff = addDays(today, s.leadDays ?? 0)
  const rolling = s.publishMode === 'rolling'
  const cadence =
    s.cadence === 'monthly'
      ? 'Monthly on day ' + s.monthDay
      : (s.cadence === 'weekly' ? 'Weekly' : 'Every two weeks') +
        ' on ' +
        s.weekdays.map((d) => weekdays[d]).join(', ')
  const mode = rolling
    ? 'Automatic publication up to ' +
      s.leadDays +
      ' days ahead, currently through ' +
      (s.endDate && s.endDate < cutoff ? s.endDate : cutoff)
    : s.publishMode === 'full'
      ? 'Automatic publication for the full schedule'
      : 'Manual deployment for each run'
  const data = outlook.data
  const runs = data?.runs.map((run) => {
    const selected =
      run.occurrenceDate === occurrenceDate &&
      review?.occurrenceDate === occurrenceDate &&
      review.date === run.date
    return {
      ...run,
      selected,
      byJob: new Map(
        (selected ? review.items : run.items).map(
          (item) => [item.jobId, item] as const,
        ),
      ),
    }
  })
  return (
    <section className="space-y-3 rounded-xl border border-(--line) p-4 text-sm">
      <h3 className="font-semibold">Deployment outlook</h3>
      <p>
        {cadence} · {s.startDate} to {s.endDate ?? 'no end date'}
      </p>
      <p>
        {mode}. Each recurring service moves to its nearest run and keeps its
        own frequency. Projected visits are subject to final checks.
      </p>
      {occurrenceDate && (
        <p>
          To change the service day, use Move projected run on the calendar.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Btn
          variant="outline"
          size="sm"
          disabled={month <= first}
          onClick={() => setPage(startOfMonth(addDays(month, -1)))}
        >
          Previous
        </Btn>
        <div className="min-w-0">
          <TextInput
            aria-label="Outlook month"
            type="month"
            min={first.slice(0, 7)}
            max={last.slice(0, 7)}
            value={month.slice(0, 7)}
            onChange={(e) => {
              if (e.target.value) setPage(e.target.value + '-01')
            }}
          />
        </div>
        <Btn
          variant="outline"
          size="sm"
          disabled={month >= last}
          onClick={() => setPage(startOfMonth(addDays(month, 31)))}
        >
          Next
        </Btn>
      </div>
      <p className="text-xs text-(--ink-3)">
        Original runs in {fmtDate(month, { month: 'long', year: 'numeric' })} ·
        Suggested date → service day
      </p>
      {outlook.isError ? (
        <p role="alert">
          Couldn’t load this outlook.{' '}
          <Btn
            variant="outline"
            size="sm"
            onClick={() => void outlook.refetch()}
          >
            Retry
          </Btn>
        </p>
      ) : outlook.isFetching || !data ? (
        <p role="status">Checking dates…</p>
      ) : (
        data.jobs.map((job) => (
          <article
            key={job.jobId}
            className="space-y-1 border-t border-(--line) pt-3 wrap-anywhere"
          >
            <h4 className="font-semibold">
              {job.clientName} · {job.title}
            </h4>
            <p className="text-xs text-(--ink-2)">
              {frequency(job.kind, job.rrule)}
              {job.startDate && ' · From ' + job.startDate}
              {job.endDate && ' through ' + job.endDate}
            </p>
            {job.lines.map((line, i) => (
              <p key={i}>
                {line.name &&
                  line.name !== line.description &&
                  line.name + ' · '}
                {line.description}
              </p>
            ))}
            {!runs?.length && <p>No runs this month.</p>}
            <ul className="space-y-1 text-xs tabular-nums">
              {runs?.map((run) => {
                const item = run.byJob.get(job.jobId)
                const excluded =
                  item?.action === 'excluded' || item?.action === 'blocked'
                const status =
                  run.date === null
                    ? 'Skipped'
                    : item?.action === 'attached'
                      ? run.state === 'published'
                        ? 'Published'
                        : 'On route'
                      : excluded
                        ? item.reason === 'selected_elsewhere'
                          ? 'Selected for another run'
                          : (item.reason?.replaceAll('_', ' ') ?? item.action)
                        : run.state === 'published'
                          ? 'Proposed addition'
                          : run.state === 'projected' &&
                              rolling &&
                              run.date > cutoff
                            ? 'Beyond publication window'
                            : run.state
                const source =
                  job.kind === 'recurring' &&
                  item?.reason !== 'outside_agreement'
                    ? item?.sourceDate
                    : null
                return (
                  <li
                    key={run.occurrenceDate}
                    className={
                      run.selected
                        ? 'font-semibold text-(--ink)'
                        : 'text-(--ink-2)'
                    }
                  >
                    {run.selected && 'Selected · '}
                    {source && source !== run.date && source + ' → '}
                    {run.date ?? run.occurrenceDate}
                    {run.date &&
                      run.date !== run.occurrenceDate &&
                      ' (run from ' + run.occurrenceDate + ')'}{' '}
                    · {excluded ? 'Excluded · ' : ''}
                    {status}
                    {run.reason && ' · ' + run.reason.replaceAll('_', ' ')}
                  </li>
                )
              })}
            </ul>
          </article>
        ))
      )}
    </section>
  )
}
