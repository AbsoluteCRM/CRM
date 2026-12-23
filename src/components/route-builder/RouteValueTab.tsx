import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import { Alert, Btn } from '#/components/crm/ui'
import { Input } from '#/components/ui/input'
import { useTRPC } from '#/integrations/trpc/react'
import {
  estimate,
  valuePeriod,
  valueSave,
} from '#/integrations/routes/route-value'
import type { Snapshot, ValueSave } from '#/integrations/routes/route-value'

type Period = Pick<ValueSave, 'savedRouteId' | 'startMonth' | 'endMonth'>
type Fields = Partial<Record<string, string | null>>
function dollars(value: string) {
  const padded = value.padStart(3, '0')
  return padded.slice(0, -2) + '.' + padded.slice(-2)
}
function money(n: bigint | null): string {
  if (n === null) return '—'
  if (n < 0n) return '−' + money(-n)
  return (
    '$' +
    (n / 100n).toLocaleString('en-CA') +
    '.' +
    String(n % 100n).padStart(2, '0')
  )
}
function cents(text: string) {
  if (!/^\d{1,17}(\.\d{1,2})?$/.test(text)) return ''
  const [whole, decimal = ''] = text.split('.')
  return BigInt(whole + decimal.padEnd(2, '0')).toString()
}
function preview(data: Snapshot, fields: Fields, period: Period) {
  const patch: ValueSave['patch'] = { rates: [], counts: [] }
  const jobs = data.jobs.map((job) => {
    const basis = fields[job.id] ?? job.rate?.basis ?? 'live'
    const amount =
      fields[job.id + 'price'] ?? dollars(job.rate?.cents ?? job.price ?? '0')
    const rate =
      basis === 'monthly' || basis === 'per_visit'
        ? ({ basis, cents: cents(amount) } as const)
        : null
    if (fields[job.id] !== undefined || fields[job.id + 'price'] !== undefined)
      patch.rates.push({ jobId: job.id, rate })
    const months = job.months.map((m) => {
      const raw = fields[job.id + m.month]
      if (raw === undefined) return m
      const visits = raw === null ? null : /^\d+$/.test(raw) ? Number(raw) : NaN
      patch.counts.push({ jobId: job.id, month: m.month, visits })
      return { ...m, override: visits }
    })
    return { ...job, rate, months, amount }
  })
  const mode = fields.mode ?? data.offer?.mode ?? 'none'
  const amount =
    fields.offer ??
    (data.offer?.mode === 'flat'
      ? dollars(data.offer.value)
      : (data.offer?.value ?? ''))
  const offer =
    mode === 'percent'
      ? ({ mode, value: amount } as const)
      : mode === 'flat'
        ? ({ mode, value: cents(amount) } as const)
        : null
  if (fields.mode !== undefined || fields.offer !== undefined)
    patch.offer = offer
  const save = valueSave.safeParse({
    ...period,
    revision: data.revision,
    version: data.version,
    patch,
  })
  const result =
    save.success || !Object.keys(fields).length
      ? estimate({ jobs, offer })
      : null
  return { save, result, jobs, mode, amount }
}
const confirmDiscard = () =>
  window.confirm('Discard unsaved route value changes?')
export function RouteValueTab({
  organizationId,
  savedRouteId,
  initialMonth,
  jobs,
}: {
  organizationId: string
  savedRouteId: string
  initialMonth: string
  jobs: Array<{ id: string; clientName: string | null; number: string }>
}) {
  const trpc = useTRPC()
  const client = useQueryClient()
  const [period, setPeriod] = useState({
    savedRouteId,
    startMonth: initialMonth,
    endMonth: initialMonth,
  })
  const [draft, setDraft] = useState<{ base: Snapshot; fields: Fields } | null>(
    null,
  )
  const valid = valuePeriod.safeParse(period).success
  const query = useQuery(
    trpc.routes.savedValue.queryOptions(
      { organizationId, ...period },
      { enabled: valid, gcTime: 0, refetchOnMount: 'always', retry: 1 },
    ),
  )
  const mutation = useMutation(
    trpc.routes.saveValue.mutationOptions({
      gcTime: 0,
      onSuccess: async () => {
        await client.invalidateQueries(
          trpc.routes.savedValue.queryFilter({ organizationId, savedRouteId }),
        )
        setDraft(null)
      },
    }),
  )
  const denied = [query.error, mutation.error].some(
    (e) => e?.data?.code === 'FORBIDDEN' || e?.data?.code === 'UNAUTHORIZED',
  )
  const pending = mutation.isPending
  useBlocker({
    enableBeforeUnload: !!draft && !denied,
    shouldBlockFn: () => !denied && !!draft && (pending || !confirmDiscard()),
  })
  function discard() {
    setDraft(null)
    mutation.reset()
  }
  if (denied) return <Alert title="Route value unavailable" tone="danger" />
  return (
    <section className="space-y-4 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        {(['startMonth', 'endMonth'] as const).map((key) => (
          <label key={key} className="min-w-0">
            {key === 'startMonth' ? 'From' : 'Through'}
            <Input
              type="month"
              disabled={pending}
              value={period[key].slice(0, 7)}
              onChange={(e) => {
                if (draft && !confirmDiscard()) return
                discard()
                const date = e.target.value + '-01'
                setPeriod({
                  ...period,
                  [key]: date,
                  ...(key === 'startMonth' && date > period.endMonth
                    ? { endMonth: date }
                    : {}),
                })
              }}
            />
          </label>
        ))}
      </div>
      {!valid ? (
        <Alert
          title="Choose a valid start and end month in order."
          tone="danger"
        />
      ) : query.error ? (
        <Alert
          title="Unable to load route value"
          tone="danger"
          action={<Btn onClick={() => void query.refetch()}>Retry</Btn>}
        />
      ) : !query.data ? (
        <p role="status">Loading estimate…</p>
      ) : !query.data.jobs.length ? (
        <p>Add jobs to this route to estimate revenue.</p>
      ) : (
        <>
          {mutation.error && (
            <Alert title="Couldn’t save route value" tone="danger">
              {mutation.error.message}
            </Alert>
          )}
          <ValueEditor
            labels={
              new Map(
                jobs.map((job) => [
                  job.id,
                  [job.clientName, job.number].filter(Boolean).join(' · '),
                ]),
              )
            }
            data={draft?.base ?? query.data}
            period={period}
            fields={draft?.fields ?? {}}
            change={(edit) =>
              setDraft({
                base: draft?.base ?? query.data,
                fields: { ...draft?.fields, ...edit },
              })
            }
            pending={pending}
            stale={
              !!draft &&
              (mutation.error?.data?.code === 'CONFLICT' ||
                draft.base.version !== query.data.version ||
                draft.base.revision !== query.data.revision ||
                draft.base.fingerprint !== query.data.fingerprint)
            }
            discard={discard}
            reload={() => {
              if (confirmDiscard()) {
                discard()
                void query.refetch()
              }
            }}
            save={(input) => mutation.mutate({ organizationId, ...input })}
          />
        </>
      )}
    </section>
  )
}

const selectStyle = 'block h-9 w-full rounded-md border bg-background px-2'
export function ValueEditor({
  data,
  labels,
  period,
  fields,
  change,
  pending,
  stale,
  discard,
  reload,
  save,
}: {
  data: Snapshot
  labels?: Map<string, string>
  period: Period
  fields: Fields
  change: (edit: Fields) => void
  pending: boolean
  stale: boolean
  discard: () => void
  reload: () => void
  save: (input: ValueSave) => void
}) {
  const view = preview(data, fields, period)
  const { result, jobs, mode, amount } = view
  const share =
    result && result.revenue > 0n && result.payout !== null
      ? (Number(result.payout) / Number(result.revenue)) * 100
      : null
  const over = result?.retained != null && result.retained < 0n
  const pct = (n: number) =>
    n.toLocaleString('en-CA', { maximumFractionDigits: 2 }) + '%'
  return (
    <fieldset disabled={pending} className="min-w-0 space-y-4 text-sm">
      <div className="space-y-4 rounded-xl border p-4">
        <div className="grid gap-3 sm:grid-cols-3" aria-live="polite">
          {[
            ['Pre-tax revenue', money(result?.revenue ?? null)],
            ['Subcontract offer', money(result?.payout ?? null)],
            ['Before other costs', money(result?.retained ?? null)],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <p className="text-muted-foreground">{label}</p>
              <strong className="text-xl wrap-anywhere tabular-nums">
                {value}
              </strong>
            </div>
          ))}
        </div>
        {share !== null ? (
          <div>
            {!over && (
              <div
                role="img"
                aria-label={
                  pct(share) +
                  ' subcontracted, ' +
                  pct(100 - share) +
                  ' retained'
                }
                className="h-3 overflow-hidden rounded-full bg-emerald-600"
              >
                <div
                  className="h-full bg-indigo-600"
                  style={{ width: share + '%' }}
                />
              </div>
            )}
            <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs">
              <span>Offer {pct(share)}</span>
              <span>Retained {pct(100 - share)}</span>
            </div>
          </div>
        ) : (
          <p>Shares unavailable until there’s revenue and an offer.</p>
        )}
        {over && <Alert tone="danger" title="Offer exceeds route revenue" />}
        {result?.incomplete && (
          <Alert
            tone="info"
            title="Incomplete estimate. Unpriced jobs are excluded."
          />
        )}
        {data.missing && (
          <Alert
            tone="info"
            title="Some published stops lack visits. Check counts below."
          />
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            Offer for this period
            <select
              className={selectStyle}
              value={mode}
              onChange={(e) => change({ mode: e.target.value, offer: '' })}
            >
              <option value="none">No offer</option>
              <option value="percent">Percentage</option>
              <option value="flat">Flat amount</option>
            </select>
          </label>
          {mode !== 'none' && (
            <label>
              {mode === 'flat' ? 'Amount ($)' : 'Revenue share (%)'}
              <Input
                inputMode="decimal"
                value={amount}
                onChange={(e) => change({ offer: e.target.value })}
              />
            </label>
          )}
        </div>
        {result && result.months.size > 1 && (
          <details open>
            <summary>Monthly revenue</summary>
            <div className="max-h-44 overflow-auto">
              {[...result.months].map(([month, total]) => (
                <div key={month} className="flex justify-between border-b py-1">
                  <span>{month.slice(0, 7)}</span>
                  {money(total)}
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
      <div>
        <h3 className="font-semibold">Job estimates</h3>
        <p className="text-muted-foreground">
          Rates apply across all periods on this route. Visit changes apply
          wherever that month appears. Billing stays unchanged.
        </p>
      </div>
      {jobs.map((job, i) => (
        <div
          key={job.id}
          className="grid gap-3 rounded-xl border p-4 xl:grid-cols-[1fr_1.5fr_1.5fr] xl:items-center"
        >
          <div className="flex justify-between gap-2 xl:flex-col">
            <div className="wrap-anywhere">
              <strong>{job.title}</strong>
              <p className="text-muted-foreground">
                {labels?.get(job.id) ?? job.id}
              </p>
            </div>
            <strong>
              {job.rate || job.price !== null
                ? money(result?.rows[i].subtotal ?? null)
                : 'Unpriced'}
            </strong>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Rate source
              <select
                className={selectStyle}
                value={job.rate?.basis ?? 'live'}
                onChange={(e) =>
                  change({
                    [job.id]: e.target.value,
                    [job.id + 'price']:
                      e.target.value === 'live' ? undefined : job.amount,
                  })
                }
              >
                <option value="live">
                  Job price ·{' '}
                  {job.price === null
                    ? 'Unpriced'
                    : money(BigInt(job.price)) + ' / visit'}
                </option>
                <option value="per_visit">Per visit override</option>
                <option value="monthly">Fixed monthly</option>
              </select>
            </label>
            {job.rate && (
              <label>
                Rate ($)
                <Input
                  inputMode="decimal"
                  value={job.amount}
                  onChange={(e) =>
                    change({ [job.id + 'price']: e.target.value })
                  }
                />
              </label>
            )}
          </div>
          <div>
            {job.frequency === 'as_needed' && (
              <p>
                As needed · enter expected visits beyond known runs in the
                total.
              </p>
            )}
            {job.rate?.basis === 'monthly' && (
              <p>Full fee in each active month regardless of visits.</p>
            )}
            <div className="max-h-64 overflow-auto">
              {job.months.map((m) => {
                const key = job.id + m.month
                return (
                  <div
                    key={key}
                    className="flex flex-wrap items-center gap-2 border-t py-2"
                  >
                    <label className="flex flex-1 items-center justify-between gap-2">
                      {m.month.slice(0, 7)} visits
                      <Input
                        className="w-20"
                        inputMode="numeric"
                        value={
                          m.override === null
                            ? m.scheduled
                            : (fields[key] ?? m.override)
                        }
                        onChange={(e) => change({ [key]: e.target.value })}
                      />
                    </label>
                    <span>
                      {m.scheduled} scheduled
                      {job.rate?.basis === 'monthly' &&
                        (m.active ? ' · active' : ' · inactive')}
                    </span>
                    {m.override !== null && (
                      <Btn
                        variant="outline"
                        size="sm"
                        onClick={() => change({ [key]: null })}
                      >
                        Reset
                      </Btn>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      ))}
      {!result && (
        <Alert
          title="Use nonnegative amounts with up to two decimals, percentages up to 999.9999 and whole visits."
          tone="danger"
        />
      )}
      {stale && (
        <Alert
          title="Route changed. Reload to review the latest estimate."
          tone="danger"
          action={<Btn onClick={reload}>Reload</Btn>}
        />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Btn
          variant="outline"
          disabled={!Object.keys(fields).length}
          onClick={discard}
        >
          Discard
        </Btn>
        <Btn
          disabled={!view.save.success || stale}
          onClick={() => {
            if (view.save.success) save(view.save.data)
          }}
        >
          {pending ? 'Saving…' : 'Save value'}
        </Btn>
      </div>
    </fieldset>
  )
}
