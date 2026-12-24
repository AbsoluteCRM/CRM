import { useEffect, useRef, useState } from 'react'
import { Link, useBlocker, useNavigate } from '@tanstack/react-router'
import { FileUp, LoaderCircle } from 'lucide-react'

import { COUNTRIES } from '#/components/address/address'
import {
  Alert,
  Btn,
  Card,
  Field,
  Modal,
  Progress,
  SelectInput,
  TextInput,
  btnClass,
} from '#/components/crm/ui'
import { useImport } from '#/integrations/bulk-routes/useImport'
import { useParseFile } from '#/integrations/bulk-routes/useParseFile'
import { localDateTime, shiftDate } from '#/integrations/jobs/model'
import { useOrganization } from '#/integrations/organization/context'
import { useCompanySettings } from '#/integrations/settings/settings'
import { detectMapping, headersOf } from '#/lib/bulk-routes/columns'
import {
  FIELD_LIMITS,
  MAX_NAME_CHARS,
  cutChars,
} from '#/lib/bulk-routes/limits'
import { packRow } from '#/lib/bulk-routes/rows'
import { cn } from '#/lib/utils'
import ColumnPreview, { PAGE_ROWS, isListedSeparator } from './ColumnPreview'
import { preview as previewOf } from './preview'
import type { Details, Loaded } from './preview'

/** Where to go back to when a file or a setting gives new rows. */
const TOP = { filter: 'first', shown: PAGE_ROWS } as const

function detectedRoles(loaded: Pick<Loaded, 'parsed' | 'sheet' | 'header'>) {
  const { rows } = loaded.parsed.sheets[loaded.sheet]
  return detectMapping(headersOf(rows, loaded.header))
}

/** New from a file: choose it, check its columns, save its rows. */
export default function ImportFile({
  organizationId,
  createWorker,
}: {
  organizationId: string
  /** For stories; the app parses in the real Worker. */
  createWorker?: () => Worker
}) {
  const navigate = useNavigate()
  const { holdSwitch } = useOrganization()
  const company = useCompanySettings()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [details, setDetails] = useState<Details>({
    name: '',
    named: false,
    date: '',
    country: '',
    city: '',
    region: '',
  })
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const parse = useParseFile(
    {
      onFile: (parsed, fileName, format) => {
        const separator = parsed.separator
        const next = { parsed, sheet: 0, header: true }
        setLoaded({
          ...next,
          ...TOP,
          fileName,
          isCsv: format === 'csv',
          other:
            separator !== null && !isListedSeparator(separator)
              ? separator
              : null,
          roles: detectedRoles(next),
        })
        setDetails((d) => ({
          ...d,
          name: d.named
            ? d.name
            : cutChars(fileName.replace(/\.[^.]+$/, ''), MAX_NAME_CHARS),
          // Set once, from the company when it has loaded.
          country: d.country || company.data?.country || 'CA',
          date:
            d.date ||
            shiftDate(
              localDateTime(
                new Date().toISOString(),
                company.data?.timezone ??
                  Intl.DateTimeFormat().resolvedOptions().timeZone,
              ).date,
              1,
            ),
        }))
      },
      // The columns no longer line up, so their roles are found again.
      onSeparator: (parsed) =>
        setLoaded((l) => {
          if (!l) return l
          const next = { ...l, ...TOP, parsed, sheet: 0 }
          return { ...next, roles: detectedRoles(next) }
        }),
    },
    createWorker,
  )

  const job = useImport(organizationId)
  const [held, setHeld] = useState<{ proceed: () => void } | null>(null)
  const blocker = useBlocker({
    shouldBlockFn: () => job.isSaving(),
    enableBeforeUnload: () => job.isSaving(),
    withResolver: true,
  })
  // It reads a ref, so the first one stays right.
  const isSaving = useRef(job.isSaving)
  useEffect(
    () =>
      holdSwitch((proceed) => {
        if (isSaving.current()) setHeld({ proceed })
        else proceed()
      }),
    [holdSwitch],
  )

  const { phase, planId } = job
  const { reset } = blocker
  useEffect(() => {
    if (phase !== 'stopped' && phase !== 'deleted') return
    // Stay, so the failure is seen.
    reset?.()
    setHeld(null)
  }, [phase, reset])
  useEffect(() => {
    if (phase !== 'done' || !planId) return
    setHeld(null)
    // Without `reset()`: after Back it would race with this navigation.
    void navigate({ to: '/bulk-routes/$planId', params: { planId } })
  }, [phase, planId, navigate])

  function stay() {
    setHeld(null)
    blocker.reset?.()
  }
  function leave() {
    const kept = held
    setHeld(null)
    job.stop()
    if (blocker.status === 'blocked') return blocker.proceed()
    // Seen only if the company has gone and this page stays.
    job.showStopped()
    kept?.proceed()
  }

  function choose(file: File | undefined) {
    if (!file) return
    setLoaded(null)
    void parse.choose(file)
  }
  const openPicker = () => input.current?.click()
  const picker = (
    <input
      ref={input}
      type="file"
      accept=".csv,.xlsx"
      hidden
      aria-label="Choose file"
      onChange={(e) => {
        choose(e.target.files?.[0])
        // So the same file can be chosen again.
        e.target.value = ''
      }}
    />
  )

  if (phase !== 'idle' && phase !== 'starting') {
    const saved = job.saved.toLocaleString('en-CA')
    const total = job.total.toLocaleString('en-CA')
    return (
      <>
        {phase === 'deleted' ? (
          <Alert
            tone="danger"
            className="flex-wrap"
            title="This list was deleted"
            action={
              <Link to="/bulk-routes" className={btnClass('outline', 'sm')}>
                Go to bulk routes
              </Link>
            }
          />
        ) : phase === 'stopped' ? (
          <Alert
            tone="danger"
            className="flex-wrap"
            title={`Saving stopped at ${saved} of ${total}`}
            action={
              <div className="flex flex-wrap gap-2">
                <Btn variant="outline" size="sm" onClick={() => job.retry()}>
                  Retry
                </Btn>
                <Link
                  to="/bulk-routes/$planId"
                  params={{ planId: planId! }}
                  className={btnClass('outline', 'sm')}
                >
                  Open list
                </Link>
              </div>
            }
          />
        ) : (
          <Card className="p-6">
            <h2 className="truncate text-[15px] font-bold">{details.name}</h2>
            <div
              role="progressbar"
              aria-label="Saving"
              aria-valuemin={0}
              aria-valuemax={job.total}
              aria-valuenow={job.saved}
              className="mt-4"
            >
              <Progress value={(job.saved / job.total) * 100} />
            </div>
            <p role="status" className="mt-2 text-sm text-(--ink-2)">
              Saved {saved} of {total}
            </p>
          </Card>
        )}
        <Modal
          open={phase === 'saving' && (blocker.status === 'blocked' || !!held)}
          onClose={stay}
          title="Leave now?"
          width={440}
          footer={
            <>
              <Btn variant="ghost" onClick={stay}>
                Stay
              </Btn>
              <Btn variant="danger" onClick={leave}>
                Leave
              </Btn>
            </>
          }
        >
          <p className="text-sm text-(--ink-2)">
            {saved} of {total} rows are saved.
          </p>
        </Modal>
      </>
    )
  }

  if (parse.reading !== null)
    return (
      <>
        {/* First in every state, so an open file dialog keeps its input. */}
        {picker}
        <Card className="flex flex-col items-center gap-5 px-6 py-16">
          <p
            role="status"
            className="flex items-center gap-2 text-sm font-semibold text-(--ink-2)"
          >
            <LoaderCircle className="size-4 animate-spin" />
            Reading {parse.reading}…
          </p>
          <Btn variant="outline" onClick={openPicker}>
            Change file
          </Btn>
        </Card>
      </>
    )

  if (!loaded)
    return (
      <>
        {picker}
        {parse.refused !== null && (
          <Alert tone="danger" className="mb-4" title={parse.refused} />
        )}
        <div
          data-testid="drop-area"
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              setOver(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            choose(e.dataTransfer.files[0])
          }}
          className={cn(
            'flex flex-col items-center justify-center rounded-[22px] border-2 border-dashed px-6 py-16 text-center transition-colors',
            over
              ? 'border-(--leaf-500) bg-(--lime-100)'
              : 'border-(--line-2) bg-(--paper)',
          )}
        >
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-(--lime-100) text-(--leaf-700)">
            <FileUp className="size-6" />
          </div>
          <Btn onClick={openPicker}>Choose file</Btn>
          <p className="mt-3 text-sm text-(--ink-3)">
            CSV or Excel, up to 1,000 rows
          </p>
        </div>
      </>
    )

  const preview = previewOf(loaded, details)
  const rereading = parse.rereading
  const starting = phase === 'starting'
  const reason =
    preview.limit ??
    (!preview.judged
      ? 'Pick the Address column'
      : preview.ready === 0
        ? 'No rows can be used'
        : details.name.trim() === ''
          ? 'Enter a name'
          : !details.date
            ? 'Pick a date'
            : null)
  const importOff = starting || rereading !== null || reason !== null
  const countries = [...COUNTRIES]
  const own = company.data?.country
  if (own && !countries.some((c) => c.code === own))
    countries.push({
      code: own,
      name: new Intl.DisplayNames('en', { type: 'region' }).of(own) ?? own,
    })
  const set = (change: Partial<Details>) =>
    setDetails((d) => ({ ...d, ...change }))
  const update = (change: Partial<Loaded>) =>
    setLoaded((l) => l && { ...l, ...change })

  function startImport() {
    void job.start(
      {
        name: details.name,
        planDate: details.date,
        country: details.country,
        headers: preview.headers,
        mapping: preview.mapping,
      },
      preview.stops.map(({ sourceRow, cells }) => ({
        sourceRow,
        cells: packRow(cells, preview.mapping),
      })),
    )
  }

  return (
    <>
      {picker}
      <fieldset disabled={starting} className="m-0 min-w-0 border-0 p-0">
        <Card className="p-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
            <Field
              label="Name"
              htmlFor="plan-name"
              className="sm:col-span-2 xl:col-span-1"
            >
              <TextInput
                id="plan-name"
                value={details.name}
                maxLength={MAX_NAME_CHARS}
                onChange={(e) => set({ name: e.target.value, named: true })}
              />
            </Field>
            <Field label="Date" htmlFor="plan-date">
              <TextInput
                id="plan-date"
                type="date"
                value={details.date}
                onChange={(e) => set({ date: e.target.value })}
              />
            </Field>
            <Field label="Country" htmlFor="plan-country">
              <SelectInput
                id="plan-country"
                value={details.country}
                onChange={(e) => set({ country: e.target.value })}
              >
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Default city" htmlFor="plan-city">
              <TextInput
                id="plan-city"
                value={details.city}
                maxLength={FIELD_LIMITS.city}
                onChange={(e) => set({ city: e.target.value })}
              />
            </Field>
            <Field label="Default province" htmlFor="plan-region">
              <TextInput
                id="plan-region"
                value={details.region}
                maxLength={FIELD_LIMITS.region}
                onChange={(e) => set({ region: e.target.value })}
              />
            </Field>
          </div>
          {preview.judged &&
            rereading === null &&
            !preview.mapping.roles.includes('city') &&
            details.city.trim() === '' && (
              <Alert
                className="mt-4"
                title="No city column. Set a default city unless the addresses have one."
              />
            )}
        </Card>
        <ColumnPreview
          loaded={loaded}
          preview={preview}
          rereading={rereading}
          separatorFailed={parse.separatorFailed}
          onChooseFile={openPicker}
          onSeparator={parse.reparse}
          onSheet={(sheet) =>
            update({
              ...TOP,
              sheet,
              roles: detectedRoles({ ...loaded, sheet }),
            })
          }
          onHeader={(header) => update({ header })}
          onRole={(column, role) => {
            const roles = preview.mapping.roles.map((current, i) =>
              i !== column && current === role ? 'ignore' : current,
            )
            roles[column] = role
            update({ roles })
          }}
          onFilter={(filter) => update({ filter, shown: PAGE_ROWS })}
          onMore={() => update({ shown: loaded.shown + PAGE_ROWS })}
        />
      </fieldset>
      <Card className="sticky bottom-0 z-10 mt-5 rounded-b-none p-4 shadow-xl">
        {job.startError && (
          <Alert
            tone="danger"
            className="mb-3 flex-wrap"
            title={job.startError.message ?? 'Couldn’t start the import'}
            action={
              <Btn
                variant="outline"
                size="sm"
                disabled={importOff}
                onClick={startImport}
              >
                Retry
              </Btn>
            }
          >
            {job.startError.message === null &&
              'Check your connection and try again.'}
          </Alert>
        )}
        {starting && (
          <div
            role="progressbar"
            aria-label="Starting the import"
            className="mb-3 h-2 overflow-hidden rounded-full bg-(--sage)"
          >
            <div className="h-full w-1/3 animate-pulse rounded-full bg-(--leaf-600)" />
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {reason !== null && rereading === null && (
            <p
              id="import-reason"
              className="text-sm font-semibold text-(--clay)"
            >
              {reason}
            </p>
          )}
          <Btn
            disabled={importOff}
            aria-describedby={
              reason !== null && rereading === null
                ? 'import-reason'
                : undefined
            }
            onClick={startImport}
          >
            {starting
              ? 'Starting…'
              : preview.limit || rereading !== null
                ? 'Import'
                : `Import ${preview.rowCount.toLocaleString('en-CA')} ${preview.rowCount === 1 ? 'row' : 'rows'}`}
          </Btn>
        </div>
      </Card>
    </>
  )
}
