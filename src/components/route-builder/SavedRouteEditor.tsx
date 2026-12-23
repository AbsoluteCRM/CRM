import { MapView } from '#/components/map/MapView'
import type { MapStop } from '#/components/map/MapView'
import {
  Tabs,
  Alert,
  Btn,
  Field,
  IconBtn,
  SearchInput,
  SelectInput,
  TextInput,
} from '#/components/crm/ui'
import type { ReactNode, FormEvent } from 'react'
import { RoutePanel } from './RoutePanel'
import { DeploymentOutlook } from './DeploymentOutlook'
import {
  useQueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
} from '@tanstack/react-query'
import { startOfMonth, addDays } from '#/components/crm/format'
import { Archive, ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { useId, useState } from 'react'
import type { inferRouterOutputs } from '@trpc/server'

import type { Crew } from '#/integrations/crews/crews'
import type { OrgScope } from '#/integrations/routes/routes'
import { useInvalidateSavedRoutes } from '#/integrations/routes/saved-routes'
import { useTRPC } from '#/integrations/trpc/react'
import type { TRPCRouter } from '#/integrations/trpc/router'
import { RouteServiceJobForm } from './RouteServiceJobForm'
import type { RouteJob } from './RouteServiceJobForm'

export type ManagementTab = 'stops' | 'settings' | 'calendar' | 'value'
type Controls = {
  tab?: ManagementTab
  onTab?: (tab: ManagementTab) => void
  calendar?: ReactNode
  valuePanel?: ((jobs: Definition['jobs']) => ReactNode) | null
  onDeploy?: () => void
  onDirty?: (dirty: boolean) => void
  dirty?: boolean
}

type Definition = inferRouterOutputs<TRPCRouter>['routes']['savedDetail']
type Cadence = 'weekly' | 'biweekly' | 'monthly'
type RouteType = 'as_needed' | Cadence

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const fullWeekdays = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]

export function SavedRouteEditor({
  id,
  scope,
  crews,
  today,
  onClose,
  onSaved,
  ...controls
}: Controls & {
  id?: string
  scope: OrgScope
  crews: Array<Crew>
  today: string
  onClose: () => void
  onSaved: (id?: string) => void
}) {
  const trpc = useTRPC()
  const detail = useQuery({
    ...trpc.routes.savedDetail.queryOptions({
      ...scope.input,
      savedRouteId: id ?? '',
    }),
    enabled: scope.enabled && !!id,
  })
  const [formVersion, setFormVersion] = useState(0)
  if (id && !detail.data) {
    return (
      <RoutePanel
        title="Edit saved route"
        footer={<Btn onClick={onClose}>Back</Btn>}
      >
        {detail.isError ? (
          <Alert
            tone="danger"
            title="Couldn’t load the saved route"
            action={
              <Btn
                size="sm"
                variant="outline"
                onClick={() => void detail.refetch()}
              >
                Retry
              </Btn>
            }
          >
            {detail.error.message}
          </Alert>
        ) : (
          <p role="status">Loading saved route…</p>
        )}
      </RoutePanel>
    )
  }
  return (
    <SavedRouteForm
      {...controls}
      key={formVersion}
      definition={detail.data}
      scope={scope}
      crews={crews}
      today={today}
      onClose={onClose}
      onSaved={onSaved}
      onReload={async () => {
        const result = await detail.refetch()
        if (result.isSuccess) {
          controls.onDirty?.(false)
          setFormVersion((version) => version + 1)
        }
      }}
    />
  )
}

function SavedRouteForm({
  definition: loadedDefinition,
  scope,
  crews,
  today,
  onClose,
  onSaved,
  onReload,
  tab: controlledTab,
  onTab,
  calendar,
  valuePanel,
  onDeploy,
  onDirty,
  dirty,
}: Controls & {
  definition?: Definition
  scope: OrgScope
  crews: Array<Crew>
  today: string
  onClose: () => void
  onSaved: (id?: string) => void
  onReload: () => Promise<void>
}) {
  const [localTab, setLocalTab] = useState<ManagementTab>('stops')
  const tab = controlledTab ?? localTab
  const setTab = onTab ?? setLocalTab
  const [active, setActive] = useState<string>()
  const formId = useId()
  const trpc = useTRPC()
  // The revision belongs to the draft's initial fields until an explicit reload.
  const [definition] = useState(loadedDefinition)
  const [name, setName] = useState(definition?.name ?? '')
  const [crewId, setCrewId] = useState(definition?.defaultCrewId ?? '')
  const [cadence, setCadence] = useState<RouteType>(
    definition?.schedule?.cadence ?? 'as_needed',
  )
  const schedule = definition?.schedule
  const [publishMode, setPublishMode] = useState(
    schedule?.publishMode ?? 'manual',
  )
  const [lead, setLead] = useState(String(schedule?.leadDays ?? 7))
  const automatic = cadence !== 'as_needed' && publishMode !== 'manual'
  const publication = {
    publishMode,
    leadDays: publishMode === 'rolling' ? Number(lead) : null,
  }
  const [days, setDays] = useState(
    schedule && schedule.cadence !== 'monthly' ? schedule.weekdays : [],
  )
  const [monthDay, setMonthDay] = useState(
    String(schedule?.cadence === 'monthly' ? schedule.monthDay : 1),
  )
  const [startDate, setStartDate] = useState(
    definition?.schedule?.startDate ?? today,
  )
  const [endDate, setEndDate] = useState(definition?.schedule?.endDate ?? '')
  const [jobs, setJobs] = useState<Array<RouteJob>>(definition?.jobs ?? [])
  function updateJobs(next: Parameters<typeof setJobs>[0]) {
    onDirty?.(true)
    setJobs(next)
  }
  const [search, setSearch] = useState('')
  const [formMode, setFormMode] = useState<'edit' | 'job' | 'archive'>('edit')
  const [validationError, setValidationError] = useState('')
  const [orderFeedback, setOrderFeedback] = useState('')
  const jobOptions = useInfiniteQuery({
    ...trpc.routes.savedJobOptions.infiniteQueryOptions(
      { ...scope.input, search: search.trim().slice(0, 120) },
      { getNextPageParam: (last) => last.nextCursor ?? undefined },
    ),
    enabled: scope.enabled && formMode === 'edit',
  })
  const save = useMutation(
    trpc.routes.saveDefinition.mutationOptions({
      onSuccess: ({ id }) => onSaved(id),
    }),
  )
  const invalidate = useInvalidateSavedRoutes(scope.input.organizationId)
  const createJob = useMutation(
    trpc.jobs.createServiceJob.mutationOptions({
      onSuccess: () => invalidate({ jobOptions: true }),
    }),
  )
  const archive = useMutation(
    trpc.routes.archiveDefinition.mutationOptions({
      onSuccess: () => onSaved(),
    }),
  )
  const error = save.error ?? archive.error

  const activeCrews = crews.filter((crew) => !crew.disabled_at)
  const activeCrewId = activeCrews.some((crew) => crew.id === crewId)
    ? crewId
    : ''
  const horizon = addDays(today, Number(lead))
  const through =
    publishMode === 'rolling' && (!endDate || horizon < endDate)
      ? horizon
      : endDate
  const from = startDate > today ? startDate : today
  const chosen = new Set(jobs.map((job) => job.id))
  const options = jobOptions.data?.pages.flatMap((page) => page.items) ?? []
  const availableJobs = [
    ...(definition?.jobs ?? []).filter(
      (job) =>
        !chosen.has(job.id) &&
        !options.some((option) => option.id === job.id) &&
        [job.title, job.number, job.clientName, job.address]
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    ),
    ...options,
  ]

  const alternates = Object.fromEntries(
    jobs
      .filter((j) => j.frequency === 'biweekly')
      .map((j) => [j.id, cadence === 'weekly' && !!j.alternate]),
  )
  function unavailable(job: RouteJob) {
    if (job.frequency === null) return 'Keep this custom schedule standalone.'
    if (
      job.frequency === 'one_time' &&
      !definition?.jobs.some((old) => old.id === job.id)
    )
      return 'Add once in Jobs for a specific day.'
    if (job.frequency === 'weekly' && cadence !== 'weekly')
      return 'Requires a weekly route.'
    if (
      job.frequency === 'biweekly' &&
      cadence !== 'weekly' &&
      cadence !== 'biweekly'
    )
      return 'Requires a weekly or biweekly route.'
    if (job.frequency === 'monthly' && cadence === 'as_needed')
      return 'Choose a recurring route.'
    return ''
  }
  const draft =
    cadence === 'as_needed'
      ? null
      : cadence === 'monthly'
        ? {
            ...publication,
            alternates,
            cadence: 'monthly' as const,
            startDate,
            endDate: endDate || null,
            monthDay: Number(monthDay),
          }
        : {
            ...publication,
            alternates,
            cadence: cadence,
            startDate,
            endDate: endDate || null,
            weekdays: days,
          }
  const client = useQueryClient()
  const conversionJobs = jobs.filter((j) => j.needsConversion)
  const jobIds = jobs.map((j) => j.id)
  const reviewKey = JSON.stringify([draft, jobIds, activeCrewId, through])
  const review = useMutation({
    mutationFn: async () => {
      if (!draft) throw new Error('Choose a schedule.')
      const conversions: Record<
        string,
        inferRouterOutputs<TRPCRouter>['routes']['conversionPreview']
      > = {}
      for (const job of conversionJobs) {
        conversions[job.id] = await client.fetchQuery({
          ...trpc.routes.conversionPreview.queryOptions({
            ...scope.input,
            savedRouteId: definition?.id,
            jobId: job.id,
            schedule: draft,
            alternate: !!alternates[job.id],
          }),
          staleTime: 0,
        })
      }
      const approvals: Record<string, Record<string, string>> = {}
      const dates: Array<string> = []
      if (automatic)
        for (
          let month = startOfMonth(from);
          month <= through;
          month = startOfMonth(addDays(month, 32))
        ) {
          const page = await client.fetchQuery({
            ...trpc.routes.deploymentOutlook.queryOptions({
              ...scope.input,
              savedRouteId: definition?.id,
              revision: definition?.revision,
              crewId: activeCrewId,
              jobIds,
              schedule: draft,
              month,
            }),
            staleTime: 0,
          })
          for (const run of page.runs) {
            if (
              !run.date ||
              run.occurrenceDate < from ||
              run.occurrenceDate > through
            )
              continue
            dates.push(run.date + ' · ' + run.state)
            for (const item of run.items) {
              if (item.reason !== 'outside_agreement') continue
              approvals[item.jobId] ??= {}
              approvals[item.jobId][run.occurrenceDate] = run.date
            }
          }
        }
      return { key: reviewKey, dates, conversions, approvals }
    },
  })
  const checked = review.data?.key === reviewKey ? review.data : undefined
  const needsReview = (automatic || conversionJobs.length > 0) && !checked
  const pending =
    save.isPending ||
    archive.isPending ||
    createJob.isPending ||
    review.isPending
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (!name.trim()) {
      setTab('settings')
      setValidationError('Enter a route name.')
      return
    }
    if (cadence !== 'as_needed' && cadence !== 'monthly' && days.length === 0) {
      setTab('settings')
      setValidationError('Select at least one weekday for the schedule.')
      return
    }
    if (cadence !== 'as_needed' && endDate && endDate < startDate) {
      setTab('settings')
      setValidationError('The end date must fall on or after the start date.')
      return
    }
    const incompatible = jobs.find((j) => unavailable(j))
    if (incompatible) {
      setValidationError(incompatible.title + ' · ' + unavailable(incompatible))
      return
    }
    setValidationError('')
    if (needsReview) {
      setTab('settings')
      review.mutate()
      return
    }
    save.mutate({
      ...scope.input,
      ...(definition && {
        savedRouteId: definition.id,
        revision: definition.revision,
      }),
      name: name.trim(),
      defaultCrewId: activeCrewId || null,
      jobIds: jobs.map((job) => job.id),
      schedule:
        draft && checked
          ? {
              ...draft,
              conversions: checked.conversions,
              approvals: checked.approvals,
            }
          : draft,
    })
  }

  function reorder(index: number, offset: number) {
    const destination = index + offset
    const job = jobs[index]
    if (destination < 0 || destination >= jobs.length) return
    updateJobs((current) => {
      const next = [...current]
      next.splice(index, 1)
      next.splice(destination, 0, job)
      return next
    })
    setOrderFeedback(
      `${job.title} moved to stop ${destination + 1} of ${jobs.length}.`,
    )
  }

  const pins: Array<MapStop> = jobs.flatMap((job, i) =>
    job.longitude == null || job.latitude == null
      ? []
      : [
          {
            id: job.id,
            title: i + 1 + '. ' + job.title,
            label: String(i + 1),
            position: { lon: job.longitude, lat: job.latitude },
          },
        ],
  )
  const editingJob = formMode === 'job'
  const archiving = formMode === 'archive'
  const editing = formMode === 'edit'
  return (
    <RoutePanel
      title={
        editingJob
          ? 'Create a service job'
          : archiving
            ? 'Archive saved route'
            : definition
              ? name || 'Edit saved route'
              : 'Create saved route'
      }
      footer={
        tab === 'value' ? (
          <Btn variant="outline" onClick={onClose}>
            Close
          </Btn>
        ) : (
          <>
            <Btn
              variant="outline"
              disabled={pending}
              onClick={editing ? onClose : () => setFormMode('edit')}
            >
              {editing ? 'Cancel' : 'Back'}
            </Btn>
            {editing && definition && onDeploy && (
              <Btn
                variant="outline"
                disabled={dirty || pending}
                onClick={onDeploy}
              >
                Deploy
              </Btn>
            )}
            {archiving && definition ? (
              <Btn
                variant="danger"
                disabled={pending}
                onClick={() =>
                  archive.mutate({
                    ...scope.input,
                    savedRouteId: definition.id,
                    revision: definition.revision,
                  })
                }
              >
                {pending ? 'Archiving…' : 'Archive route'}
              </Btn>
            ) : (
              <Btn
                type="submit"
                form={formId}
                disabled={
                  pending ||
                  (!editingJob &&
                    ((tab === 'settings' && !name.trim()) ||
                      (!!checked &&
                        Object.values(checked.conversions).some((visits) =>
                          visits.some((v) => v.action === 'protected'),
                        ))))
                }
              >
                {pending
                  ? review.isPending
                    ? 'Checking dates…'
                    : 'Saving…'
                  : editingJob
                    ? 'Create and add job'
                    : needsReview
                      ? 'Review schedule'
                      : automatic
                        ? 'Save and auto-publish'
                        : 'Save route'}
              </Btn>
            )}
          </>
        )
      }
    >
      {error && !editingJob && (
        <Alert
          tone="danger"
          title="Couldn’t update the saved route"
          className="mb-4"
          action={
            error.data?.code === 'CONFLICT' && definition ? (
              <Btn size="sm" variant="outline" onClick={() => void onReload()}>
                Reload saved version
              </Btn>
            ) : undefined
          }
        >
          {error.message}
        </Alert>
      )}
      {archiving && (
        <p className="text-sm text-(--ink-2)">
          Archive {definition?.name}? Future projections will be removed. Daily
          routes and deployment history remain available.
        </p>
      )}
      {editingJob && (
        <RouteServiceJobForm
          formId={formId}
          scope={scope}
          today={today}
          createJob={createJob.mutateAsync}
          pending={createJob.isPending}
          error={createJob.error?.message}
          onCreated={(job) => {
            updateJobs((current) => [...current, job])
            setFormMode('edit')
          }}
        />
      )}
      {editing && (
        <>
          <Tabs<ManagementTab>
            className="max-sm:gap-0 max-sm:[&>button]:flex-1 max-sm:[&>button]:px-1 max-sm:[&>button]:text-xs"
            tabs={[
              { value: 'stops', label: 'Stops', count: jobs.length },
              { value: 'calendar', label: 'Calendar' },
              ...(valuePanel
                ? [{ value: 'value' as const, label: 'Route Value' }]
                : []),
              { value: 'settings', label: 'Settings' },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'value' &&
            (dirty ? (
              <Alert
                title="Save or discard route changes before estimating value."
                tone="info"
                action={
                  <Btn onClick={() => setTab('settings')}>Review settings</Btn>
                }
              />
            ) : (
              valuePanel?.(loadedDefinition?.jobs ?? [])
            ))}
          {tab === 'calendar' &&
            (definition ? (
              calendar
            ) : (
              <p>Save the route to view its calendar.</p>
            ))}
          <form
            hidden={tab === 'value'}
            onInvalid={() => setTab('settings')}
            id={formId}
            onSubmit={submit}
            className="space-y-5"
          >
            {validationError && <Alert tone="danger" title={validationError} />}
            <div
              onChange={() => onDirty?.(true)}
              hidden={tab !== 'settings'}
              className="space-y-5"
            >
              {' '}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Route name" htmlFor={`${formId}-name`}>
                  <TextInput
                    id={`${formId}-name`}
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
                <Field label="Default crew" htmlFor={`${formId}-crew`}>
                  <SelectInput
                    id={`${formId}-crew`}
                    required={automatic}
                    value={activeCrewId}
                    onChange={(e) => setCrewId(e.target.value)}
                  >
                    <option value="">No default crew</option>
                    {activeCrews.map((crew) => (
                      <option key={crew.id} value={crew.id}>
                        {crew.name}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
              </div>
              <Field label="Schedule" htmlFor={`${formId}-schedule`}>
                <SelectInput
                  id={`${formId}-schedule`}
                  value={cadence}
                  onChange={(e) => setCadence(e.target.value as RouteType)}
                >
                  <option value="as_needed">As needed</option>
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Every other week</option>
                  <option value="monthly">Monthly</option>
                </SelectInput>
              </Field>
              {cadence !== 'as_needed' && (
                <div className="space-y-3 rounded-2xl border border-(--line) p-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Schedule start" htmlFor={`${formId}-start`}>
                      <TextInput
                        id={`${formId}-start`}
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        required
                      />
                    </Field>
                    <Field
                      label={
                        publishMode === 'full'
                          ? 'Schedule end'
                          : 'Schedule end (optional)'
                      }
                      htmlFor={`${formId}-end`}
                    >
                      <TextInput
                        id={`${formId}-end`}
                        required={publishMode === 'full'}
                        type="date"
                        min={startDate || undefined}
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                      />
                    </Field>
                  </div>
                  {cadence === 'monthly' ? (
                    <Field
                      label="Day of the month"
                      htmlFor={`${formId}-monthday`}
                    >
                      <TextInput
                        id={`${formId}-monthday`}
                        type="number"
                        min={1}
                        max={31}
                        step={1}
                        value={monthDay}
                        onChange={(e) => setMonthDay(e.target.value)}
                        required
                      />
                    </Field>
                  ) : (
                    <fieldset>
                      <legend className="mb-2 text-[13px] font-semibold text-(--ink-2)">
                        Weekdays
                      </legend>
                      <div className="flex flex-wrap gap-2">
                        {weekdays.map((day, index) => (
                          <Btn
                            key={day}
                            size="sm"
                            aria-label={fullWeekdays[index]}
                            aria-pressed={days.includes(index + 1)}
                            variant={
                              days.includes(index + 1) ? 'primary' : 'outline'
                            }
                            onClick={() => {
                              onDirty?.(true)
                              const weekday = index + 1
                              setDays((current) =>
                                current.includes(weekday)
                                  ? current.filter((n) => n !== weekday)
                                  : [...current, weekday].sort((a, b) => a - b),
                              )
                            }}
                          >
                            {day}
                          </Btn>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  <Field label="Publication" htmlFor={formId + '-publication'}>
                    <SelectInput
                      id={formId + '-publication'}
                      value={publishMode}
                      onChange={(e) =>
                        setPublishMode(e.target.value as typeof publishMode)
                      }
                    >
                      <option value="manual">Manual deployment</option>
                      <option value="full">Publish entire date range</option>
                      <option value="rolling">
                        Publish on a rolling schedule
                      </option>
                    </SelectInput>
                  </Field>
                  {publishMode === 'rolling' && (
                    <Field label="Days ahead" htmlFor={formId + '-lead'}>
                      <TextInput
                        id={formId + '-lead'}
                        type="number"
                        min={0}
                        max={365}
                        required
                        value={lead}
                        onChange={(e) => setLead(e.target.value)}
                      />
                    </Field>
                  )}
                  {automatic && (
                    <Alert
                      tone="info"
                      title={
                        activeCrewId
                          ? 'Automatic publication for ' +
                            activeCrews.find((c) => c.id === activeCrewId)?.name
                          : 'Select a default crew above'
                      }
                    >
                      {!through
                        ? 'Choose an end date.'
                        : through < from
                          ? 'No runs in the current window.'
                          : 'Saving queues eligible runs from ' +
                            from +
                            ' through ' +
                            through +
                            ' inclusive.'}{' '}
                      {publishMode === 'rolling' &&
                        'The window advances daily.'}{' '}
                      Crews see published stops immediately. Existing drafts
                      wait for review in Month. Changes apply only to undeployed
                      runs.
                    </Alert>
                  )}
                </div>
              )}
            </div>
            {tab === 'stops' && (
              <div className="grid items-start gap-5 lg:grid-cols-[minmax(21rem,2fr)_minmax(0,3fr)]">
                <aside className="space-y-2 lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1">
                  {pins.length ? (
                    <MapView
                      stops={pins}
                      route={{ path: pins.map((p) => p.position) }}
                      label="Saved route map"
                      activeStopId={active}
                      onSelectStop={(id) => {
                        setActive(id)
                        document
                          .getElementById('stop-' + id)
                          ?.focus({ preventScroll: false })
                      }}
                      style={{ height: 'clamp(230px,50vh,620px)' }}
                    />
                  ) : (
                    <div className="rounded-xl bg-(--sage) p-10 text-center text-sm">
                      Add jobs with property locations to see the route.
                    </div>
                  )}
                  <p className="text-xs text-(--ink-3)">
                    {pins.length} of {jobs.length} stops mapped · Straight lines
                    show stop order.
                  </p>
                </aside>
                <section className="min-w-0 space-y-3" aria-label="Route stops">
                  <p className="text-sm">
                    Each job belongs to one active route. Removing it or
                    archiving releases the job. Published days stay unchanged.
                    Edit those stops in Month.
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="font-semibold">Route stops</h3>
                    <Btn
                      variant="outline"
                      size="sm"
                      icon={Plus}
                      disabled={jobs.length >= 500}
                      onClick={() => {
                        save.reset()
                        createJob.reset()
                        setFormMode('job')
                      }}
                    >
                      Create a service job
                    </Btn>
                  </div>
                  {jobs.length === 0 && (
                    <p className="text-sm text-(--ink-3)">
                      Add service jobs below to set the stop order.
                    </p>
                  )}
                  <ol className="space-y-1.5">
                    {jobs.map((job, index) => (
                      <li
                        key={job.id}
                        className="flex items-center gap-2 rounded-xl border border-(--line) px-3 py-2"
                      >
                        <button
                          type="button"
                          id={'stop-' + job.id}
                          aria-label={
                            'Select stop ' + (index + 1) + ' ' + job.title
                          }
                          aria-pressed={active === job.id}
                          className="size-7 shrink-0 rounded-full bg-(--sage) text-xs font-semibold aria-pressed:bg-(--leaf-700) aria-pressed:text-white"
                          onClick={() => setActive(job.id)}
                        >
                          {index + 1}
                        </button>
                        <div className="min-w-0 flex-1">
                          {(job.latitude == null || job.longitude == null) && (
                            <p className="text-xs text-amber-800">
                              No map location
                            </p>
                          )}
                          <p className="text-sm font-semibold">{job.title}</p>
                          <p className="text-xs text-(--ink-3)">
                            {[
                              job.clientName,
                              job.address,
                              job.frequency?.replaceAll('_', ' '),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          {job.frequency === 'biweekly' &&
                            cadence === 'weekly' && (
                              <label className="text-xs">
                                <input
                                  type="checkbox"
                                  checked={!!job.alternate}
                                  onChange={(e) =>
                                    updateJobs(
                                      jobs.map((j) =>
                                        j.id === job.id
                                          ? {
                                              ...j,
                                              alternate: e.target.checked,
                                            }
                                          : j,
                                      ),
                                    )
                                  }
                                />{' '}
                                Start on alternate week
                              </label>
                            )}
                          {unavailable(job) && (
                            <p className="text-xs">{unavailable(job)}</p>
                          )}
                        </div>
                        <div className="flex shrink-0">
                          <IconBtn
                            label={`Move ${job.title} up`}
                            icon={ArrowUp}
                            disabled={index === 0}
                            onClick={() => reorder(index, -1)}
                          />
                          <IconBtn
                            label={`Move ${job.title} down`}
                            icon={ArrowDown}
                            disabled={index === jobs.length - 1}
                            onClick={() => reorder(index, 1)}
                          />
                          <IconBtn
                            label={`Remove ${job.title}`}
                            icon={X}
                            onClick={() =>
                              updateJobs((current) =>
                                current.filter((item) => item.id !== job.id),
                              )
                            }
                          />
                        </div>
                      </li>
                    ))}
                  </ol>
                  <p className="sr-only" aria-live="polite">
                    {orderFeedback}
                  </p>
                  <SearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search service jobs"
                  />
                  {jobOptions.isPending && (
                    <p role="status" className="text-sm text-(--ink-3)">
                      Loading service jobs…
                    </p>
                  )}
                  {jobOptions.isError && (
                    <Alert
                      tone="danger"
                      title="Couldn’t load service jobs"
                      action={
                        <Btn
                          variant="outline"
                          size="sm"
                          onClick={() => void jobOptions.refetch()}
                        >
                          Retry
                        </Btn>
                      }
                    >
                      {jobOptions.error.message}
                    </Alert>
                  )}
                  {availableJobs.length > 0 ? (
                    <ul className="crm-scroll max-h-48 divide-y divide-(--line) overflow-y-auto rounded-xl border border-(--line)">
                      {availableJobs.map((job) => (
                        <li
                          key={job.id}
                          className="flex items-center justify-between gap-3 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold">{job.title}</p>
                            <p className="text-xs text-(--ink-3)">
                              {[
                                job.clientName,
                                job.address,
                                job.frequency?.replaceAll('_', ' '),
                              ]
                                .filter(Boolean)
                                .join(' · ')}{' '}
                              · {job.number} {unavailable(job)}
                            </p>
                          </div>
                          <Btn
                            size="sm"
                            variant="outline"
                            aria-label={`Add ${job.title}`}
                            disabled={
                              !!unavailable(job) ||
                              chosen.has(job.id) ||
                              jobs.length >= 500
                            }
                            onClick={() =>
                              updateJobs((current) => [...current, job])
                            }
                          >
                            {chosen.has(job.id) ? 'Added' : 'Add'}
                          </Btn>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    jobOptions.isSuccess && (
                      <p className="text-sm text-(--ink-3)">
                        No matching service jobs.
                      </p>
                    )
                  )}
                  {jobOptions.hasNextPage && (
                    <Btn
                      size="sm"
                      variant="outline"
                      disabled={jobOptions.isFetchingNextPage}
                      onClick={() => void jobOptions.fetchNextPage()}
                    >
                      {jobOptions.isFetchingNextPage
                        ? 'Loading…'
                        : 'Show more jobs'}
                    </Btn>
                  )}
                </section>
              </div>
            )}
            <div hidden={tab !== 'settings'} className="space-y-4">
              {draft &&
                scope.enabled &&
                jobs.length > 0 &&
                startDate &&
                (!endDate || endDate >= startDate) &&
                (publishMode !== 'full' || endDate) &&
                (draft.cadence === 'monthly'
                  ? draft.monthDay >= 1 && draft.monthDay <= 31
                  : days.length > 0) && (
                  <DeploymentOutlook
                    today={today}
                    input={{
                      ...scope.input,
                      savedRouteId: definition?.id,
                      revision: definition?.revision,
                      schedule: draft,
                      crewId: activeCrewId || undefined,
                      jobIds: jobs.map((j) => j.id),
                    }}
                  />
                )}
              {review.error && (
                <Alert tone="danger" title="Couldn’t review schedule">
                  {review.error.message}
                </Alert>
              )}
              {checked && (
                <section className="space-y-3 text-sm" key={reviewKey}>
                  {automatic && (
                    <>
                      <h3 className="font-semibold">Publication review</h3>
                      <p>
                        {checked.dates.length} runs ·{' '}
                        {activeCrews.find((c) => c.id === activeCrewId)?.name}
                      </p>
                      <p className="max-h-40 overflow-y-auto">
                        {checked.dates.join(', ') || 'No runs in this window.'}
                      </p>
                    </>
                  )}
                  {jobs.map((job) => {
                    const visits = job.needsConversion
                      ? checked.conversions[job.id]
                      : undefined
                    const dates = Object.values(checked.approvals[job.id] ?? {})
                    return (
                      <div key={job.id}>
                        {visits && (
                          <>
                            <p>
                              {job.title} · {job.clientName}
                            </p>
                            {visits.map((v) => (
                              <p key={v.id}>
                                {v.date ?? 'Undated'} · {v.action}
                              </p>
                            ))}
                            {visits.some((v) => v.action === 'protected') ? (
                              <Alert
                                tone="danger"
                                title="Resolve protected visits before conversion"
                              />
                            ) : (
                              <label>
                                <input type="checkbox" required /> Convert{' '}
                                {job.title} to route scheduling and retire the
                                listed surplus visits
                              </label>
                            )}
                          </>
                        )}
                        {!!dates.length && (
                          <label>
                            <input type="checkbox" required /> Allow {job.title}{' '}
                            for {job.clientName} outside agreement on{' '}
                            {dates.join(', ')}
                          </label>
                        )}
                      </div>
                    )
                  })}
                  <Btn
                    variant="outline"
                    size="sm"
                    onClick={() => review.reset()}
                  >
                    Review again
                  </Btn>
                </section>
              )}
              {definition && (
                <Btn
                  variant="ghost"
                  size="sm"
                  icon={Archive}
                  onClick={() => {
                    save.reset()
                    setFormMode('archive')
                  }}
                >
                  Archive route
                </Btn>
              )}
            </div>
          </form>
        </>
      )}
    </RoutePanel>
  )
}
