import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Camera,
  CheckCircle2,
  Clock,
  MapPin,
  Phone,
  Play,
  Receipt,
  Route as RouteIcon,
  Sparkles,
  XCircle,
} from 'lucide-react'

import { useRole } from '#/integrations/organization/use-role'
import { useTRPC } from '#/integrations/trpc/react'
import {
  detectConflicts,
  isOpen,
  rowEnd,
  useJobBoard,
  useJobMutations,
  useJobVisit,
} from '#/integrations/jobs/jobs'
import type { JobBoard, JobRow } from '#/integrations/jobs/jobs'
import { useTenant } from '#/mocks/crm-store'
import { SampleDataBadge } from '#/mocks/SampleDataBadge'
import {
  Alert,
  Badge,
  Btn,
  Card,
  ColorDot,
  ConfirmDiscard,
  Drawer,
  EmptyState,
  Field,
  KeyValue,
  PhotoTile,
  SelectInput,
  StatusBadge,
  Tabs,
  TextArea,
  TextInput,
} from './ui'
import { toast } from '#/lib/toast'
import RouteMap from './RouteMap'
import { buildRoute, optimizeOrder, totalDrive } from './route'
import { fmtDate, fmtDuration, fmtTime, initials, money, uid } from './format'

const DURATIONS = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480]

/** A row from any board already loaded (workers have no single-visit query). */
function useCachedRow(jobId: string | null) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return useMemo(() => {
    if (!jobId) return undefined
    for (const [, data] of queryClient.getQueriesData<JobBoard>(
      trpc.jobs.board.pathFilter(),
    )) {
      const row = data?.rows.find((r) => r.id === jobId)
      if (row) return row
    }
    return undefined
  }, [jobId, queryClient, trpc])
}

export default function JobDrawer({
  jobId,
  onClose,
}: {
  jobId: string | null
  onClose: () => void
}) {
  const access = useRole()
  const office = access.can('manageJobs')
  const cached = useCachedRow(jobId)
  const visit = useJobVisit(jobId, office)
  const date = visit.data?.date ?? cached?.date
  // The visit's day: its crew's route, members, and the other stops.
  const day = useJobBoard({ from: date, to: date }, !!date)
  const job = day.data?.rows.find((r) => r.id === jobId) ?? visit.data ?? cached
  const [tab, setTab] = useState<'overview' | 'route' | 'completion'>(
    'overview',
  )
  const jobs = useJobMutations()
  // Unsaved edits in the mounted tab panels; closing with any asks first.
  const [dirty, setDirty] = useState({ overview: false, completion: false })
  const [confirmingClose, setConfirmingClose] = useState(false)
  const anyDirty = dirty.overview || dirty.completion
  const requestClose = () => {
    if (confirmingClose) return
    if (anyDirty) setConfirmingClose(true)
    else onClose()
  }
  const setOverviewDirty = useCallback(
    (overview: boolean) => setDirty((d) => ({ ...d, overview })),
    [],
  )
  const setCompletionDirty = useCallback(
    (completion: boolean) => setDirty((d) => ({ ...d, completion })),
    [],
  )

  if (!job) {
    const loading = visit.isLoading || day.isLoading
    return (
      <Drawer open onClose={onClose} width={720} title="Job">
        {loading ? (
          <p className="text-sm text-(--ink-3)">Loading job…</p>
        ) : (
          <EmptyState
            icon={RouteIcon}
            title="Job not found"
            body={
              office
                ? 'It may have been removed.'
                : 'It isn’t on one of your crew’s published routes.'
            }
          />
        )}
      </Drawer>
    )
  }

  const board = day.data
  const crew = board?.crews.find((c) => c.id === job.crewId)
  const conflicts = board
    ? (detectConflicts(board.rows, board.crews).get(job.id) ?? [])
    : []
  const open = isOpen(job.status)
  const editable = office && open
  const canWork =
    open && (office || (!!board?.myCrewId && board.myCrewId === job.crewId))

  return (
    <Drawer
      open
      onClose={requestClose}
      width={720}
      title={
        <span className="flex items-center gap-3">
          {job.number}
          <StatusBadge status={job.status} />
        </span>
      }
      subtitle={
        <span>
          {job.clientName} ·{' '}
          {fmtDate(job.date, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}{' '}
          · {fmtTime(job.start)}–{fmtTime(rowEnd(job))}
        </span>
      }
      header={
        <Tabs
          className="mt-4 -mb-4"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'overview', label: 'Overview' },
            { value: 'route', label: 'Route' },
            { value: 'completion', label: 'Photos & completion' },
          ]}
        />
      }
      footer={
        <>
          {editable && (
            <Btn
              variant="danger"
              icon={XCircle}
              disabled={jobs.pending}
              onClick={async () => {
                if (await jobs.cancel(job.id)) {
                  toast(`${job.number} cancelled`, 'info')
                }
              }}
            >
              Cancel job
            </Btn>
          )}
          <span className="flex-1" />
          {canWork && job.status !== 'in_progress' && (
            <Btn
              variant="outline"
              icon={Play}
              disabled={jobs.pending}
              onClick={async () => {
                if (await jobs.start(job.id)) toast(`${job.number} started`)
              }}
            >
              Start job
            </Btn>
          )}
          {canWork && (
            <Btn
              variant="primary"
              icon={CheckCircle2}
              onClick={() => setTab('completion')}
            >
              Complete job
            </Btn>
          )}
          {job.invoice && (
            <Badge tone={job.invoice.status === 'paid' ? 'green' : 'sky'}>
              <Receipt className="size-3" /> {job.invoice.number} ·{' '}
              {job.invoice.status === 'paid'
                ? 'Paid'
                : job.invoice.status === 'draft'
                  ? 'Draft'
                  : `${money(job.invoice.balanceCents)} due`}
            </Badge>
          )}
        </>
      }
    >
      {/* Overview and completion stay mounted so drafts survive tab switches. */}
      <div hidden={tab !== 'overview'}>
        <Overview
          key={`${job.id}|${job.date}|${job.start}|${job.notes}`}
          job={job}
          board={board}
          editable={editable}
          conflicts={conflicts.map((c) => c.message)}
          onDirtyChange={setOverviewDirty}
        />
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Card className="p-4">
            <p className="mb-3 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
              Customer
            </p>
            <p className="font-bold">{job.clientName}</p>
            {job.clientPhone && (
              <p className="mt-1 flex items-center gap-1.5 text-sm text-(--ink-2)">
                <Phone className="size-3.5" /> {job.clientPhone}
              </p>
            )}
            <p className="mt-1 flex items-start gap-1.5 text-sm text-(--ink-2)">
              <MapPin className="mt-0.5 size-3.5 shrink-0" /> {job.address},{' '}
              {job.city}
            </p>
            {access.can('manageClients') && job.clientId && (
              <Link
                to="/clients"
                search={{ id: job.clientId }}
                className="mt-3 inline-block text-[13px] font-semibold text-(--leaf-700)"
              >
                Open client profile →
              </Link>
            )}
          </Card>
          <PropertyNotes propertyId={job.propertyId} />
          <Card className="p-4 sm:col-span-2">
            <p className="mb-3 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
              Services
            </p>
            <ul className="divide-y divide-(--line)">
              {job.services.map((s, i) => (
                <li
                  key={`${s.id ?? s.name}-${i}`}
                  className="flex items-center gap-2 py-2 text-sm"
                >
                  <ColorDot color={s.color ?? '#a3ab9c'} /> {s.name}
                </li>
              ))}
            </ul>
            <p className="mt-3 flex justify-between border-t border-(--line) pt-3 text-sm text-(--ink-2)">
              <span>Time on site</span>
              <span>{fmtDuration(job.durationMinutes)}</span>
            </p>
            {job.priceCents !== null && (
              <p className="mt-2 flex justify-between text-sm font-bold">
                <span>Job price</span>
                <span>{money(job.priceCents)}</span>
              </p>
            )}
          </Card>
          {crew && board && (
            <AssignedCrew job={job} board={board} crewId={crew.id} />
          )}
        </div>
      </div>
      {tab === 'route' && <RouteTab job={job} board={board} />}
      <div hidden={tab !== 'completion'}>
        <CompletionTab
          key={job.id}
          job={job}
          canWork={canWork}
          onDone={() => setTab('overview')}
          onDirtyChange={setCompletionDirty}
        />
      </div>
      <ConfirmDiscard
        open={confirmingClose}
        what="edits on this job"
        onCancel={() => setConfirmingClose(false)}
        onDiscard={() => {
          setConfirmingClose(false)
          onClose()
        }}
      />
    </Drawer>
  )
}

/**
 * Who is on the truck that day (`route_members`), or the crew's usual
 * roster when the day's route has no one listed.
 */
function AssignedCrew({
  job,
  board,
  crewId,
}: {
  job: JobRow
  board: JobBoard
  crewId: string
}) {
  const crew = board.crews.find((c) => c.id === crewId)!
  const route = board.routes.find((r) => r.id === job.routeId)
  const onRoute = !!route && route.memberIds.length > 0
  const ids = onRoute ? route.memberIds : crew.memberIds
  const color = crew.color ?? '#2f7350'
  return (
    <Card className="p-4 sm:col-span-2">
      <p className="mb-3 flex items-center gap-2 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
        <ColorDot color={color} /> {crew.name}
        <span className="font-normal tracking-normal normal-case">
          · {onRoute ? 'on the truck this day' : 'usual crew'}
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        {ids.map((id) => {
          const m = board.members.find((x) => x.id === id)
          if (!m) return null
          return (
            <span
              key={id}
              className="inline-flex items-center gap-2 rounded-full bg-(--sage) py-1 pr-3 pl-1 text-[13px] font-semibold"
            >
              <span
                className="flex size-6 items-center justify-center rounded-full text-[10px] font-bold text-white"
                style={{ background: m.color ?? color }}
              >
                {initials(m.name)}
              </span>
              {m.name}
              {crew.leadId === id && <Badge tone="dark">Lead</Badge>}
            </span>
          )
        })}
        {ids.length === 0 && (
          <p className="text-sm text-(--ink-3)">No one is on this crew yet.</p>
        )}
      </div>
      {crew.vehicle && (
        <p className="mt-3 text-[13px] text-(--ink-3)">
          Vehicle: {crew.vehicle}
        </p>
      )}
    </Card>
  )
}

/** Property notes are still demo values (kept as they were). */
function PropertyNotes({ propertyId }: { propertyId: string }) {
  const t = useTenant()
  let hash = 0
  for (const ch of propertyId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  const property = t.properties.length
    ? t.properties[hash % t.properties.length]
    : undefined
  return (
    <Card className="p-4">
      <p className="mb-3 flex items-center justify-between gap-2 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
        Property notes <SampleDataBadge />
      </p>
      <dl className="grid grid-cols-2 gap-3">
        <KeyValue label="Gate code">{property?.gateCode}</KeyValue>
        <KeyValue label="Pets">{property?.pets}</KeyValue>
        <KeyValue label="Lawn size">
          {property?.lawnSqft
            ? `${property.lawnSqft.toLocaleString()} sq ft`
            : ''}
        </KeyValue>
        <KeyValue label="Access">{property?.accessNotes}</KeyValue>
      </dl>
      {property?.instructions && (
        <p className="mt-3 rounded-xl bg-(--sun-100) px-3 py-2 text-[13px] text-(--ink)">
          {property.instructions}
        </p>
      )}
    </Card>
  )
}

function Overview({
  job,
  board,
  editable,
  conflicts,
  onDirtyChange,
}: {
  job: JobRow
  board: JobBoard | undefined
  editable: boolean
  conflicts: Array<string>
  onDirtyChange: (dirty: boolean) => void
}) {
  const access = useRole()
  const jobs = useJobMutations()
  const [date, setDate] = useState(job.date)
  const [start, setStart] = useState(job.start)
  const dirty = date !== job.date || start !== job.start
  useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])
  // Disabled crews take no new work, so they aren't offered. The visit's
  // current crew stays listed so the select never goes blank.
  const crews = (board?.crews ?? []).filter(
    (c) =>
      (c.memberIds.length > 0 && c.disabledAt === null) || c.id === job.crewId,
  )

  const saveDate = async () => {
    if (!date || date === job.date) return
    if (await jobs.reschedule(job.id, { date })) {
      toast(`${job.number} moved to ${fmtDate(date)}`)
    } else setDate(job.date)
  }
  const saveStart = async () => {
    if (!start || start === job.start) return
    if (await jobs.reschedule(job.id, { start })) {
      toast(`${job.number} now starts at ${fmtTime(start)}`)
    } else setStart(job.start)
  }

  return (
    <div className="space-y-4">
      {conflicts.length > 0 && (
        <Alert tone="danger" title="Scheduling conflict">
          <ul className="list-disc pl-4">
            {conflicts.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Alert>
      )}
      <Card className="grid gap-4 p-4 sm:grid-cols-2">
        <Field label="Date">
          <TextInput
            type="date"
            value={date}
            disabled={!editable || jobs.pending}
            onChange={(e) => setDate(e.target.value)}
            onBlur={saveDate}
            onKeyDown={(e) => e.key === 'Enter' && saveDate()}
          />
        </Field>
        <Field label="Start time">
          <TextInput
            type="time"
            step={900}
            value={start}
            disabled={!editable || jobs.pending}
            onChange={(e) => setStart(e.target.value)}
            onBlur={saveStart}
            onKeyDown={(e) => e.key === 'Enter' && saveStart()}
          />
        </Field>
        <Field label="Crew">
          <SelectInput
            value={job.crewId ?? ''}
            disabled={!editable || jobs.pending}
            onChange={async (e) => {
              const crewId = e.target.value || null
              if (await jobs.assignCrew(job.id, crewId)) {
                toast(
                  crewId
                    ? `Assigned to ${crews.find((c) => c.id === crewId)?.name ?? 'crew'}`
                    : 'Crew removed',
                  'info',
                )
              }
            }}
          >
            <option value="">Unassigned</option>
            {crews.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectInput>
        </Field>
        <Field label="Duration">
          <SelectInput
            value={String(job.durationMinutes)}
            disabled={!editable || jobs.pending}
            onChange={(e) =>
              jobs.reschedule(job.id, {
                durationMinutes: Number(e.target.value),
              })
            }
          >
            {[...new Set([...DURATIONS, job.durationMinutes])]
              .sort((a, b) => a - b)
              .map((d) => (
                <option key={d} value={d}>
                  {fmtDuration(d)}
                </option>
              ))}
          </SelectInput>
        </Field>
        <Field
          label="Job notes"
          hint={
            job.kind === 'recurring'
              ? 'Shown to the crew on every visit of this recurring job.'
              : 'Shown to the crew on the day.'
          }
          className="sm:col-span-2"
        >
          <TextArea
            defaultValue={job.notes}
            disabled={!access.can('manageJobs') || jobs.pending}
            placeholder="Anything the crew should know"
            onBlur={async (e) => {
              const notes = e.target.value
              if (notes === job.notes) return
              if (await jobs.updateNotes(job.jobId, notes)) {
                toast('Job notes saved')
              }
            }}
          />
        </Field>
      </Card>
    </div>
  )
}

function RouteTab({
  job,
  board,
}: {
  job: JobRow
  board: JobBoard | undefined
}) {
  const access = useRole()
  const jobs = useJobMutations()
  const crew = board?.crews.find((c) => c.id === job.crewId)
  if (!board) {
    return <p className="text-sm text-(--ink-3)">Loading route…</p>
  }
  if (!crew) {
    return (
      <EmptyState
        icon={RouteIcon}
        title="No crew assigned"
        body="Assign a crew to see this job on their route."
      />
    )
  }
  const yard = crew.yard
  const dayRows = board.rows.filter(
    (r) =>
      r.date === job.date &&
      r.crewId === crew.id &&
      r.status !== 'cancelled' &&
      r.status !== 'skipped',
  )
  const stops = buildRoute(dayRows, yard)
  const idx = stops.findIndex((s) => s.job.id === job.id)
  const routeId = job.routeId
  const canOptimize =
    access.can('manageJobs') &&
    !!routeId &&
    dayRows.length > 1 &&
    dayRows.every((r) => r.status === 'assigned')
  const color = crew.color ?? '#2f7350'

  return (
    <div className="space-y-4">
      <RouteMap stops={stops} color={color} activeJobId={job.id} depot={yard} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-(--ink-2)">
          <b className="text-(--ink)">{crew.name}</b> · {stops.length} stops · ~
          {fmtDuration(totalDrive(stops, yard))} driving (est.) · this job is
          stop {idx + 1}
        </p>
        {canOptimize && (
          <Btn
            variant="accent"
            size="sm"
            icon={Sparkles}
            disabled={jobs.pending}
            onClick={async () => {
              if (!routeId) return
              const before = totalDrive(stops, yard)
              const order = optimizeOrder(dayRows, yard)
              const after = totalDrive(
                buildRoute(
                  order.map((o, i) => ({
                    ...dayRows.find((r) => r.id === o.id)!,
                    sequence: i + 1,
                  })),
                  yard,
                ),
                yard,
              )
              const saved = await jobs.reorderRoute(
                routeId,
                job.date,
                order.map((o) => ({ visitId: o.id, eta: o.eta })),
              )
              if (saved) {
                toast(
                  `Route optimized${before > after ? `, saves ~${before - after} min of driving` : ''}`,
                )
              }
            }}
          >
            Optimize route
          </Btn>
        )}
      </div>
      <ol className="space-y-2">
        {stops.map((s, i) => (
          <li
            key={s.job.id}
            className={`flex items-center gap-3 rounded-2xl border px-3 py-2.5 text-sm ${s.job.id === job.id ? 'border-(--leaf-500) bg-(--lime-100)' : 'border-(--line) bg-(--paper)'}`}
          >
            <span
              className="flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
              style={{ background: color }}
            >
              {i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">
                {s.job.clientName}
              </span>
              <span className="block truncate text-xs text-(--ink-3)">
                {s.job.address}
              </span>
            </span>
            <span className="text-right text-xs text-(--ink-3)">
              <span className="flex items-center justify-end gap-1 font-semibold text-(--ink)">
                <Clock className="size-3" /> ETA {fmtTime(s.eta)}
              </span>
              {s.driveFromPrev === null
                ? 'drive time unknown'
                : `${s.driveFromPrev} min drive`}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

interface LocalPhoto {
  id: string
  label: string
  url: string | null
  hue: number
  kind: 'before' | 'after'
}

function CompletionTab({
  job,
  canWork,
  onDone,
  onDirtyChange,
}: {
  job: JobRow
  canWork: boolean
  onDone: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const jobs = useJobMutations()
  const [notes, setNotes] = useState(job.completionNotes)
  // Photos aren't saved yet: they stay in this drawer until it closes.
  const [photos, setPhotos] = useState<Array<LocalPhoto>>([])
  const dirty = notes !== job.completionNotes || photos.length > 0
  useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])
  const before = photos.filter((p) => p.kind === 'before')
  const after = photos.filter((p) => p.kind === 'after')

  const addPhotos = (kind: 'before' | 'after', files: FileList | null) => {
    if (!files?.length) return
    const added: Array<LocalPhoto> = [...files].map((f, i) => ({
      id: uid('ph'),
      label: `${kind === 'before' ? 'Before' : 'After'} ${photos.filter((p) => p.kind === kind).length + i + 1}`,
      url: URL.createObjectURL(f),
      hue: kind === 'before' ? 60 : 120,
      kind,
    }))
    setPhotos((p) => [...p, ...added])
  }
  const remove = (id: string) => {
    const gone = photos.find((x) => x.id === id)
    if (gone?.url) URL.revokeObjectURL(gone.url)
    setPhotos((p) => p.filter((x) => x.id !== id))
  }
  // Release every remaining object URL when the drawer closes.
  const photosRef = useRef(photos)
  photosRef.current = photos
  useEffect(
    () => () => {
      photosRef.current.forEach((p) => p.url && URL.revokeObjectURL(p.url))
    },
    [],
  )

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 flex items-center gap-2 text-xs text-(--ink-3)">
          <SampleDataBadge /> Photos aren’t saved yet; they’re cleared when you
          close this job.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <PhotoColumn
            title="Before photos"
            photos={before}
            onAdd={canWork ? (f) => addPhotos('before', f) : undefined}
            onRemove={canWork ? remove : undefined}
          />
          <PhotoColumn
            title="After photos"
            photos={after}
            onAdd={canWork ? (f) => addPhotos('after', f) : undefined}
            onRemove={canWork ? remove : undefined}
          />
        </div>
      </div>
      <Field
        label="Completion notes"
        hint="Visible to the office and on the client’s service history."
      >
        <TextArea
          value={notes}
          disabled={!canWork}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="What was done, anything to follow up on…"
        />
      </Field>
      {canWork ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-(--leaf-900) p-4 text-(--cream)">
          <p className="text-sm">
            Marking complete records the finish time and your notes. Invoicing
            is done separately.
          </p>
          <Btn
            variant="accent"
            icon={CheckCircle2}
            disabled={jobs.pending}
            onClick={async () => {
              if (await jobs.complete(job.id, notes)) {
                toast(`${job.number} completed`)
                onDone()
              }
            }}
          >
            Mark job complete
          </Btn>
        </div>
      ) : (
        !isOpen(job.status) && (
          <Alert
            tone="info"
            title={
              job.status === 'completed'
                ? 'Job completed'
                : job.status === 'cancelled'
                  ? 'Job cancelled'
                  : job.status === 'skipped'
                    ? 'Visit skipped'
                    : 'No-show'
            }
          >
            {job.completionNotes || 'No notes.'}
          </Alert>
        )
      )}
    </div>
  )
}

function PhotoColumn({
  title,
  photos,
  onAdd,
  onRemove,
}: {
  title: string
  photos: Array<LocalPhoto>
  onAdd?: (files: FileList | null) => void
  onRemove?: (id: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div>
      <p className="mb-2 text-xs font-bold tracking-wider text-(--ink-3) uppercase">
        {title}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {photos.map((p) => (
          <PhotoTile
            key={p.id}
            url={p.url}
            label={p.label}
            hue={p.hue}
            onRemove={onRemove ? () => onRemove(p.id) : undefined}
          />
        ))}
        {onAdd && (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-(--line-2) text-xs font-semibold text-(--ink-3) hover:border-(--leaf-500) hover:text-(--leaf-700)"
          >
            <Camera className="size-5" />
            Add photo
          </button>
        )}
      </div>
      {photos.length === 0 && !onAdd && (
        <p className="text-sm text-(--ink-3)">No photos.</p>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          onAdd?.(e.target.files)
          // Clear it so picking the same photo again fires another change.
          e.target.value = ''
        }}
      />
    </div>
  )
}
