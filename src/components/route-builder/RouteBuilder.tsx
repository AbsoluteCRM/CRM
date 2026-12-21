import { useEffect, useRef, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Lock,
  Navigation,
  Plus,
  Route,
  TriangleAlert,
  Trash2,
  Truck,
  X,
} from 'lucide-react'
import {
  Alert,
  Badge,
  Btn,
  Card,
  EmptyState,
  IconBtn,
  Modal,
  SearchInput,
  SelectInput,
  TextInput,
} from '#/components/crm/ui'
import { fmtDate, fmtDuration } from '#/components/crm/format'
import { DraftRoutesPanel } from '#/components/route-builder/DraftRoutesPanel'
import { OptimizePanel } from '#/components/route-builder/OptimizePanel'
import {
  fmtClock,
  fmtKm,
  fmtSeconds,
} from '#/components/route-builder/optimize-format'
import type { DraftRun } from '#/components/route-builder/DraftRoutesPanel'
import { isPendingStop } from '#/integrations/routes/routes'
import type {
  AvailableVisit,
  DayRoute,
  DraftResult,
  OptimizationControl,
  RouteStop,
} from '#/integrations/routes/routes'
import { cn } from '#/lib/utils'
import { decodePolyline } from '#/lib/map/polyline'
import type { LonLat } from '#/lib/map/geo'
import type { MapRouteSummary, MapStop } from '#/components/map/MapView'

const DRAG_MIME = {
  visit: 'application/x-crm-route-visit',
  stop: 'application/x-crm-route-stop',
}
const DEFAULT_COLOR = '#2f7350'

/** A pooled visit or a stop on a route, carried by a drag. */
type DragItem = { kind: 'visit' | 'stop'; id: string }

export type CrewOption = {
  id: string
  name: string
  color: string | null
  vehicle: string | null
  /** Set when the crew is disabled: it can't take new routes. */
  disabled_at?: string | null
}

/** What the service area map draws: the selected route and the day's others. */
type RouteBuilderMap = {
  route: RouteOverlay | null
  /** The other routes with placed stops, drawn faded. */
  others: Array<MapRouteSummary>
  /** Selects a route, as its chip does. */
  onSelectRoute: (id: string) => void
}

/** The selected route, drawn on the service area map. */
export type RouteOverlay = {
  name: string
  color: string
  stops: Array<MapStop>
  /** Road line from the optimizer, or straight legs between stops. */
  path: Array<LonLat>
}

type RouteBuilderActions = {
  /** Resolves with the new route's id. */
  createRoute: (crewId: string) => Promise<string>
  /** Resolves with the id of the route that replaces this one. */
  assignCrew: (routeId: string, crewId: string) => Promise<string>
  deleteRoute: (routeId: string) => Promise<void>
  publishRoute: (routeId: string) => Promise<void>
  /** Builds draft routes from service areas; rejects with the server's message. */
  generateDrafts: () => Promise<DraftResult>
  addStop: (routeId: string, visitId: string, position?: number) => void
  moveStop: (stopId: string, toRouteId: string, position: number) => void
  removeStop: (stopId: string) => void
  reorderStops: (routeId: string, stopIds: Array<string>) => void
}

export type RouteBuilderProps = {
  date: string
  onDateChange: (date: string) => void
  routes: Array<DayRoute>
  available: Array<AvailableVisit>
  crews: Array<CrewOption>
  status: 'loading' | 'error' | 'ready'
  errorMessage?: string
  focusVisitId?: string
  focusRouteId?: string
  onRetry?: () => void
  /** False for roles that cannot manage jobs: the build button is not shown. */
  canBuild?: boolean
  /**
   * Road-network optimization for the date. Leave out and the Optimize routes
   * card is not shown (it needs the server).
   */
  optimization?: OptimizationControl
  actions: RouteBuilderActions
  /**
   * Shown beside the routes on wide screens (the service area map), given
   * the selected route and the day's other routes to draw on it.
   */
  areas?: (map: RouteBuilderMap) => ReactNode
}

const STATUS_LABEL: Record<DayRoute['status'], string> = {
  draft: 'Draft',
  optimized: 'Optimized',
  published: 'Published',
  in_progress: 'In progress',
  completed: 'Completed',
}

const routeName = (route: DayRoute) => route.crew?.name ?? 'Route'
const canAddJobs = (route: DayRoute) =>
  route.editable || route.status === 'published'
const customer = (v: { clientName: string | null }) =>
  v.clientName ?? 'Customer unavailable'

function readDrag(
  e: DragEvent<HTMLElement>,
  kind: DragItem['kind'],
): DragItem | null {
  try {
    const raw = JSON.parse(
      e.dataTransfer.getData(DRAG_MIME[kind]),
    ) as Partial<DragItem>
    return raw.kind === kind && typeof raw.id === 'string'
      ? { kind: raw.kind, id: raw.id }
      : null
  } catch {
    return null
  }
}

export function RouteBuilder({
  date,
  onDateChange,
  routes,
  available,
  crews,
  status,
  errorMessage,
  focusVisitId,
  focusRouteId,
  onRetry,
  canBuild = true,
  optimization,
  actions,
  areas,
}: RouteBuilderProps) {
  const [selectedId, setSelectedId] = useState<string | null>(
    focusRouteId ?? null,
  )
  const [query, setQuery] = useState('')
  const [over, setOver] = useState<string | null>(null)
  const [feedback, setFeedback] = useState('')
  const [newCrewId, setNewCrewId] = useState('')
  const [busy, setBusy] = useState(false)
  const [publishingRoute, setPublishingRoute] = useState<DayRoute | null>(null)
  const [publishPending, setPublishPending] = useState(false)
  const [publishError, setPublishError] = useState<string | null>(null)
  const [draftRun, setDraftRun] = useState<DraftRun>({ state: 'idle' })

  const selected =
    routes.find((r) => r.id === selectedId) ??
    routes.find((r) => r.editable) ??
    routes.at(0)
  const selectedAcceptsJobs = !!selected && canAddJobs(selected)
  const overlay = selected ? routeOverlay(selected) : null
  const others = routes
    .filter((r) => r.id !== selected?.id)
    .map(routeSummary)
    .filter((r) => r.points.length > 0)
  // Keep showing the same crew's route when it changes (e.g. once it's
  // published it's no longer the first editable one).
  const shownId = selected?.id ?? null
  useEffect(() => {
    if (shownId && selectedId === null) setSelectedId(shownId)
  }, [shownId, selectedId])
  const editableRoutes = routes.filter((r) => r.editable)
  const usedCrewIds = new Set(routes.map((r) => r.crew?.id))
  const freeCrews = crews.filter(
    (c) => !usedCrewIds.has(c.id) && !c.disabled_at,
  )
  const newCrew = freeCrews.find((c) => c.id === newCrewId) ?? freeCrews.at(0)
  const needle = query.trim().toLowerCase()
  const filtered = available.filter(
    (v) =>
      !needle ||
      `${v.jobNumber ?? ''} ${v.jobTitle ?? ''} ${v.clientName ?? ''} ${v.address ?? ''} ${v.city ?? ''}`
        .toLowerCase()
        .includes(needle),
  )

  function say(message: string) {
    setFeedback(message)
  }

  function addToRoute(visit: AvailableVisit, route: DayRoute) {
    if (!canAddJobs(route)) return say(`${routeName(route)} is locked.`)
    actions.addStop(route.id, visit.visitId)
    say(`${customer(visit)} added to ${routeName(route)}.`)
  }

  function moveToRoute(stop: RouteStop, from: DayRoute, to: DayRoute) {
    if (!to.editable || !from.editable)
      return say('A locked route cannot be changed.')
    if (from.id === to.id) return
    actions.moveStop(stop.id, to.id, to.stops.length + 1)
    say(`${customer(stop)} moved to ${routeName(to)}.`)
  }

  function returnToPool(stop: RouteStop, from: DayRoute) {
    if (!from.editable) return say('A locked route cannot be changed.')
    actions.removeStop(stop.id)
    say(`${customer(stop)} returned to Available jobs.`)
  }

  function nudge(route: DayRoute, stop: RouteStop, direction: -1 | 1) {
    const ids = route.stops.map((s) => s.id)
    const index = ids.indexOf(stop.id)
    const next = index + direction
    if (index < 0 || next < 0 || next >= ids.length) return
    ;[ids[index], ids[next]] = [ids[next], ids[index]]
    actions.reorderStops(route.id, ids)
    say('Stop order updated.')
  }

  // Resolves a drag against the current board, so a stale or foreign payload
  // changes nothing.
  function drop(item: DragItem, destination: DayRoute | null) {
    if (item.kind === 'visit') {
      const visit = available.find((v) => v.visitId === item.id)
      if (!visit || !destination) return
      return addToRoute(visit, destination)
    }
    const from = routes.find((r) => r.stops.some((s) => s.id === item.id))
    const stop = from?.stops.find((s) => s.id === item.id)
    if (!from || !stop) return say('That stop is no longer on a route.')
    if (destination) moveToRoute(stop, from, destination)
    else returnToPool(stop, from)
  }

  function dragStart(e: DragEvent<HTMLElement>, item: DragItem) {
    e.dataTransfer.setData(DRAG_MIME[item.kind], JSON.stringify(item))
    e.dataTransfer.effectAllowed = 'move'
  }

  function dropProps(route: DayRoute | null) {
    const key = route?.id ?? 'pool'
    function acceptedKind(types: ReadonlyArray<string>) {
      if (route && canAddJobs(route) && types.includes(DRAG_MIME.visit))
        return 'visit'
      if ((!route || route.editable) && types.includes(DRAG_MIME.stop))
        return 'stop'
      return null
    }
    return {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!acceptedKind(e.dataTransfer.types)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(key)
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setOver(null)
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        setOver(null)
        const kind = acceptedKind(e.dataTransfer.types)
        if (!kind) return
        e.preventDefault()
        const item = readDrag(e, kind)
        if (item) drop(item, route)
      },
    }
  }

  async function createRoute() {
    if (!newCrew || busy) return
    setBusy(true)
    try {
      const id = await actions.createRoute(newCrew.id)
      setSelectedId(id)
      setNewCrewId('')
      say(`${newCrew.name} route created for ${fmtDate(date)}.`)
    } catch {
      say('The route could not be created.')
    } finally {
      setBusy(false)
    }
  }

  async function buildDrafts() {
    if (draftRun.state === 'building') return
    setDraftRun({ state: 'building' })
    try {
      const result = await actions.generateDrafts()
      setDraftRun({ state: 'done', result })
      say(
        result.assigned
          ? `${result.assigned} ${result.assigned === 1 ? 'visit' : 'visits'} placed on routes.`
          : 'No visits were placed.',
      )
    } catch (e) {
      setDraftRun({
        state: 'error',
        message:
          e instanceof Error && e.message ? e.message : 'Something went wrong',
      })
      say('The routes could not be built.')
    }
  }

  async function changeCrew(route: DayRoute, crewId: string) {
    const crew = crews.find((c) => c.id === crewId)
    if (!crew || crew.id === route.crew?.id) return
    try {
      const id = await actions.assignCrew(route.id, crew.id)
      setSelectedId(id)
      say(`${crew.name} now runs this route. Stops stay on it.`)
    } catch {
      say('The crew could not be changed.')
    }
  }

  async function deleteRoute(route: DayRoute) {
    try {
      await actions.deleteRoute(route.id)
      say(`${routeName(route)} route deleted.`)
    } catch {
      say('The route could not be deleted.')
    }
  }

  async function publishRoute(route: DayRoute) {
    setPublishPending(true)
    setPublishError(null)
    try {
      await actions.publishRoute(route.id)
      setPublishingRoute(null)
      say(`${routeName(route)} published.`)
    } catch (error) {
      setPublishError(
        error instanceof Error ? error.message : 'Please try again.',
      )
    } finally {
      setPublishPending(false)
    }
  }

  function closePublish() {
    if (!publishPending) setPublishingRoute(null)
  }

  return (
    <div className="space-y-5" onDragEnd={() => setOver(null)}>
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <section aria-label="Create route" className="lg:col-span-2">
          <Card className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 p-5">
            <h2 className="crm-display self-center text-lg font-semibold">
              Create route
            </h2>
            <div className="flex flex-wrap items-end gap-3">
              <label className="w-44 min-w-0 text-xs font-bold text-(--ink-2)">
                Route date
                <TextInput
                  aria-label="Route date"
                  type="date"
                  value={date}
                  className="mt-1.5"
                  onChange={(e) => {
                    if (e.target.value) {
                      onDateChange(e.target.value)
                      setOver(null)
                      setFeedback('')
                      setDraftRun({ state: 'idle' })
                    }
                  }}
                />
              </label>
              <label className="w-52 min-w-0 text-xs font-bold text-(--ink-2)">
                Crew for new route
                <SelectInput
                  aria-label="Crew for new route"
                  className="mt-1.5"
                  value={newCrew?.id ?? ''}
                  disabled={!freeCrews.length}
                  onChange={(e) => setNewCrewId(e.target.value)}
                >
                  {!freeCrews.length && <option value="">No free crew</option>}
                  {freeCrews.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </SelectInput>
              </label>
              <Btn
                icon={Plus}
                disabled={!newCrew || busy || status !== 'ready'}
                onClick={createRoute}
              >
                Create route
              </Btn>
            </div>
            {status === 'ready' && !freeCrews.length && (
              <p className="w-full text-xs text-(--ink-3)">
                {crews.length
                  ? 'Every crew already has a route on this date.'
                  : 'There are no crews yet. Add one in Teams to build routes.'}
              </p>
            )}
          </Card>
        </section>
        {canBuild && (
          <DraftRoutesPanel
            date={date}
            run={draftRun}
            visits={available}
            disabled={status !== 'ready'}
            onBuild={buildDrafts}
            onDismiss={() => setDraftRun({ state: 'idle' })}
          />
        )}
        {canBuild && optimization && (
          <OptimizePanel
            date={date}
            routes={routes}
            control={optimization}
            disabled={status !== 'ready'}
          />
        )}
      </div>
      {status === 'ready' && (
        <section
          aria-label="Available jobs"
          {...dropProps(null)}
          className={cn(
            'min-w-0 rounded-[22px] border bg-(--paper) transition-colors',
            over === 'pool'
              ? 'border-(--leaf-500) bg-(--lime-100)'
              : 'border-(--line)',
          )}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-(--line) px-5 py-4">
            <h2 className="crm-display flex items-center gap-2 text-lg font-semibold">
              Available jobs <Badge>{available.length}</Badge>
            </h2>
            <p className="text-[11px] font-semibold text-(--leaf-700)">
              {selected && selectedAcceptsJobs
                ? `Adding to ${routeName(selected)}`
                : selected
                  ? `${routeName(selected)} is locked. Select a draft, optimized, or published route to add jobs.`
                  : 'Create or select a route to add jobs.'}
            </p>
            <SearchInput
              className="w-full sm:ml-auto sm:w-72"
              value={query}
              onChange={setQuery}
              placeholder="Search jobs, customers, addresses"
            />
          </div>
          <div className="crm-scroll grid max-h-[26rem] min-h-24 items-start gap-3 overflow-y-auto p-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {filtered.map((visit) => (
              <VisitCard
                key={visit.visitId}
                visit={visit}
                showOwner
                focused={visit.visitId === focusVisitId}
                onDragStart={(e) =>
                  dragStart(e, { kind: 'visit', id: visit.visitId })
                }
              >
                <Btn
                  variant="outline"
                  size="sm"
                  icon={Plus}
                  className="w-full"
                  aria-label={`Add ${customer(visit)} to route`}
                  disabled={!selectedAcceptsJobs}
                  onClick={() => selected && addToRoute(visit, selected)}
                >
                  Add to {selected ? routeName(selected) : 'route'}
                </Btn>
              </VisitCard>
            ))}
            {!filtered.length && (
              <div className="col-span-full">
                <EmptyState
                  icon={available.length ? Route : Check}
                  title={
                    needle && available.length
                      ? 'No matching visits'
                      : 'Everything is routed'
                  }
                  body={
                    needle && available.length
                      ? 'Try another customer, address, job number, or service.'
                      : 'No scheduled visits are waiting on this date. Remove a stop or drag it here to make it available again.'
                  }
                />
              </div>
            )}
          </div>
        </section>
      )}
      <div
        className={cn(
          'grid min-w-0 items-start gap-5',
          areas && 'xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]',
        )}
      >
        {areas && (
          <div className="min-w-0">
            {areas({
              route: overlay,
              others,
              onSelectRoute: setSelectedId,
            })}
          </div>
        )}
        <div className="min-w-0">
          {status === 'loading' && <BoardSkeleton />}
          {status === 'error' && (
            <Card role="alert" className="p-2">
              <EmptyState
                icon={TriangleAlert}
                title="Routes didn’t load"
                body={errorMessage ?? 'Something went wrong. Try again.'}
                action={
                  onRetry && (
                    <Btn variant="outline" size="sm" onClick={onRetry}>
                      Try again
                    </Btn>
                  )
                }
              />
            </Card>
          )}
          {status === 'ready' && (
            <section
              aria-label="Existing routes"
              className="min-w-0 space-y-3 rounded-[22px] border border-(--line) bg-(--paper) p-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
                <h2 className="crm-display text-lg font-semibold">
                  Existing routes{' '}
                  <span className="text-sm text-(--ink-3)">
                    ({routes.length})
                  </span>
                </h2>
                <p className="text-xs text-(--ink-3)">{fmtDate(date)}</p>
              </div>
              {!routes.length && (
                <EmptyState
                  icon={Route}
                  title="A fresh start"
                  body="No routes for this date. Choose a crew above and create the first one."
                />
              )}
              {routes.length > 0 && (
                <div
                  role="group"
                  aria-label="Crew routes"
                  className="flex flex-wrap gap-2"
                >
                  {routes.map((route) => {
                    const active = selected?.id === route.id
                    return (
                      <button
                        key={route.id}
                        type="button"
                        aria-label={`Select ${routeName(route)}`}
                        aria-pressed={active}
                        onClick={() => setSelectedId(route.id)}
                        {...dropProps(route)}
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-(--leaf-500)',
                          active
                            ? 'border-(--leaf-900) bg-(--leaf-900) text-(--cream)'
                            : 'border-(--line) bg-(--paper) text-(--ink-2) hover:border-(--leaf-500)',
                          over === route.id &&
                            'border-(--leaf-500) bg-(--lime-100) text-(--ink)',
                        )}
                      >
                        <span
                          aria-hidden
                          className="size-2.5 shrink-0 rounded-full"
                          style={{
                            background: route.crew?.color ?? DEFAULT_COLOR,
                          }}
                        />
                        {routeName(route)}
                        <span
                          className={cn(
                            'rounded-full px-1.5 text-[11px]',
                            active
                              ? 'bg-white/15'
                              : 'bg-(--cream-2) text-(--ink-3)',
                          )}
                        >
                          {route.stops.length}
                        </span>
                        {!canAddJobs(route) && (
                          <Lock className="size-3" aria-hidden />
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
              {selected && (
                <RouteCard
                  key={selected.id}
                  route={selected}
                  crews={crews}
                  routes={routes}
                  editableRoutes={editableRoutes}
                  highlighted={over === selected.id}
                  dropProps={dropProps(selected)}
                  onChangeCrew={(crewId) => changeCrew(selected, crewId)}
                  onDelete={() => deleteRoute(selected)}
                  onPublish={
                    canBuild
                      ? () => {
                          setPublishError(null)
                          setPublishingRoute(selected)
                        }
                      : undefined
                  }
                  onNudge={(stop, direction) =>
                    nudge(selected, stop, direction)
                  }
                  onReturn={(stop) => returnToPool(stop, selected)}
                  onMove={(stop, to) => moveToRoute(stop, selected, to)}
                  onDragStart={dragStart}
                />
              )}
            </section>
          )}
        </div>
      </div>
      <p
        role="status"
        aria-live="polite"
        className="min-h-4 text-xs text-(--leaf-700)"
      >
        {feedback}
      </p>
      {publishingRoute && (
        <Modal
          open
          onClose={closePublish}
          title={`Publish ${routeName(publishingRoute)}?`}
          footer={
            <>
              <Btn
                variant="ghost"
                disabled={publishPending}
                onClick={closePublish}
              >
                Cancel
              </Btn>
              <Btn
                disabled={publishPending}
                onClick={() => void publishRoute(publishingRoute)}
              >
                {publishPending ? 'Publishing…' : 'Publish route'}
              </Btn>
            </>
          }
        >
          <p className="text-sm text-(--ink-2)">
            Publishing shares this route with its crew. You can still add jobs
            to the end of the route. Crew assignment and existing stops are
            locked.
          </p>
          {publishError && (
            <div className="mt-3">
              <Alert tone="danger" title="Couldn't publish the route">
                {publishError}
              </Alert>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}

function BoardSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading routes"
      className="grid min-w-0 gap-5"
    >
      <div className="grid gap-4">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="h-72 animate-pulse rounded-[22px] border border-(--line) bg-(--sage)"
          />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-[22px] border border-(--line) bg-(--sage)" />
    </div>
  )
}

function RouteCard({
  route,
  crews,
  routes,
  editableRoutes,
  highlighted,
  dropProps,
  onChangeCrew,
  onDelete,
  onPublish,
  onNudge,
  onReturn,
  onMove,
  onDragStart,
}: {
  route: DayRoute
  crews: Array<CrewOption>
  routes: Array<DayRoute>
  editableRoutes: Array<DayRoute>
  highlighted: boolean
  dropProps: object
  onChangeCrew: (crewId: string) => void
  onDelete: () => void
  onPublish?: () => void
  onNudge: (stop: RouteStop, direction: -1 | 1) => void
  onReturn: (stop: RouteStop) => void
  onMove: (stop: RouteStop, to: DayRoute) => void
  onDragStart: (e: DragEvent<HTMLElement>, item: DragItem) => void
}) {
  const name = routeName(route)
  const taken = new Set(
    routes.filter((r) => r.id !== route.id).map((r) => r.crew?.id),
  )
  const canDelete = route.status === 'draft' && route.stops.length === 0
  return (
    <section
      aria-label={name}
      {...dropProps}
      className={cn(
        'min-w-0 rounded-2xl border border-transparent transition-colors',
        highlighted && 'border-(--leaf-500) bg-(--lime-100)',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 p-2">
          <span
            style={{ background: route.crew?.color ?? undefined }}
            className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-(--leaf-900) text-(--lime)"
          >
            <Route className="size-4" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold">{name}</span>
          </span>
        </div>
        {!canAddJobs(route) && (
          <Lock className="size-3.5 text-(--ink-3)" aria-hidden />
        )}
        <Badge tone={route.editable ? 'gray' : 'green'}>
          {STATUS_LABEL[route.status]}
        </Badge>
        {canDelete && (
          <IconBtn
            icon={Trash2}
            label={`Delete ${name} route`}
            onClick={onDelete}
          />
        )}
      </div>
      <div className="mt-2 rounded-xl bg-(--cream) p-3">
        <label className="block text-[11px] font-bold text-(--ink-3)">
          Crew
          <SelectInput
            className="mt-1"
            aria-label={`Crew for ${name}`}
            value={route.crew?.id ?? ''}
            disabled={!route.editable}
            onChange={(e) => onChangeCrew(e.target.value)}
          >
            {crews.map((c) => (
              <option
                key={c.id}
                value={c.id}
                disabled={taken.has(c.id) || !!c.disabled_at}
              >
                {c.name}
                {taken.has(c.id)
                  ? ' · already has a route'
                  : c.disabled_at
                    ? ' · inactive'
                    : ''}
              </option>
            ))}
          </SelectInput>
        </label>
        <p className="mt-2 flex items-center gap-1 text-[11px] text-(--ink-3)">
          <Truck className="size-3" aria-hidden />
          {route.crew?.vehicle ?? 'No vehicle recorded'}
        </p>
      </div>
      <div className="flex flex-wrap justify-between gap-1 px-1 py-3 text-[11px] text-(--ink-3)">
        <span>{fmtDate(route.date)}</span>
        <span
          aria-label={`${name}: ${route.totals.stops} stops, ${fmtDuration(route.totals.onSiteMinutes)} on site`}
        >
          {route.totals.stops} stops · {fmtDuration(route.totals.onSiteMinutes)}{' '}
          on site
        </span>
      </div>
      {route.road && (
        <p
          aria-label={`${name}: road figures`}
          className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 pb-3 text-[11px] text-(--ink-2)"
        >
          <Navigation className="size-3" aria-hidden />
          {route.road.distanceM != null && (
            <span>{fmtKm(route.road.distanceM)}</span>
          )}
          <span>{fmtSeconds(route.road.durationS)} with driving</span>
          {route.road.stale && <Badge tone="sun">Out of date</Badge>}
        </p>
      )}
      {onPublish && route.editable && route.stops.length > 0 && (
        <div className="mb-3 flex justify-end">
          <Btn size="sm" variant="outline" onClick={onPublish}>
            Publish route
          </Btn>
        </div>
      )}
      <ol aria-label={`Ordered stops for ${name}`} className="space-y-2">
        {route.stops.map((stop, index) => {
          const pending = isPendingStop(stop.id)
          const frozen = !route.editable || pending
          const who = customer(stop)
          return (
            <li key={stop.id}>
              <VisitCard
                visit={stop}
                sequence={stop.sequence}
                timing={route.road ? stopTiming(stop) : null}
                draggable={!frozen}
                onDragStart={(e) =>
                  onDragStart(e, { kind: 'stop', id: stop.id })
                }
              >
                <div className="flex items-center justify-between border-t border-(--line) pt-2">
                  <span className="text-[10px] text-(--ink-3)">
                    {route.editable
                      ? 'Arrange stops'
                      : route.status === 'published'
                        ? 'Stop order locked'
                        : 'Route is locked'}
                  </span>
                  <div className="flex gap-0.5">
                    <IconBtn
                      icon={ArrowUp}
                      label={`Move ${who} up`}
                      disabled={frozen || index === 0}
                      onClick={() => onNudge(stop, -1)}
                    />
                    <IconBtn
                      icon={ArrowDown}
                      label={`Move ${who} down`}
                      disabled={frozen || index === route.stops.length - 1}
                      onClick={() => onNudge(stop, 1)}
                    />
                    <IconBtn
                      icon={X}
                      label={`Remove ${who} from route`}
                      disabled={frozen}
                      onClick={() => onReturn(stop)}
                    />
                  </div>
                </div>
                <MoveControl
                  who={who}
                  disabled={frozen}
                  routes={editableRoutes.filter((r) => r.id !== route.id)}
                  onMove={(to) => onMove(stop, to)}
                />
              </VisitCard>
            </li>
          )
        })}
      </ol>
      {!route.stops.length && (
        <div className="rounded-xl border border-dashed border-(--line-2) px-3 py-8 text-center">
          <p className="text-sm font-bold">Empty route</p>
          <p className="mt-1 text-xs text-(--ink-3)">
            {canAddJobs(route)
              ? 'Drop visits here or select this route and add available jobs.'
              : 'This route has no stops.'}
          </p>
        </div>
      )}
      {canAddJobs(route) && (
        <p className="mt-3 text-center text-[10px] text-(--ink-3)">
          Drop an available job to add it to the end of this route
        </p>
      )}
    </section>
  )
}

function VisitCard({
  visit,
  sequence,
  draggable = true,
  showOwner = false,
  focused = false,
  timing = null,
  onDragStart,
  children,
}: {
  visit: AvailableVisit
  sequence?: number
  /** Planned arrival and drive time from the last optimization. */
  timing?: string | null
  draggable?: boolean
  /** Show the service area and crew that would own this visit. */
  showOwner?: boolean
  focused?: boolean
  onDragStart: (e: DragEvent<HTMLElement>) => void
  children: ReactNode
}) {
  const name = customer(visit)
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focused) card.current?.focus()
  }, [focused])
  return (
    <article
      ref={card}
      tabIndex={focused ? -1 : undefined}
      draggable={draggable}
      aria-label={`Visit ${name}`}
      onDragStart={onDragStart}
      className={cn(
        'space-y-2 rounded-xl border border-(--line) bg-(--paper) p-3',
        draggable && 'cursor-grab active:cursor-grabbing',
        focused &&
          'border-(--leaf-600) ring-2 ring-(--leaf-600)/20 outline-none',
      )}
    >
      <div className="flex items-center gap-2 text-[10px] font-bold tracking-wide text-(--ink-3)">
        {draggable && <GripVertical className="size-3.5" aria-hidden />}
        {sequence !== undefined && (
          <span
            aria-label={`Stop ${sequence}`}
            className="flex size-5 items-center justify-center rounded-full bg-(--leaf-900) text-white"
          >
            {sequence}
          </span>
        )}
        <span>{visit.jobNumber ?? 'Job'}</span>
        <span className="ml-auto">{fmtDuration(visit.durationMinutes)}</span>
      </div>
      <h3 className="text-[13px] font-bold">{name}</h3>
      <p className="text-xs text-(--ink-3)">
        {visit.address
          ? `${visit.address}${visit.city ? `, ${visit.city}` : ''}`
          : 'Address unavailable'}
      </p>
      <p className="text-xs font-semibold text-(--ink-2)">
        {visit.jobTitle ?? 'Scheduled service'}
      </p>
      {showOwner && <OwnerLine visit={visit} />}
      <p className="text-[10px] text-(--ink-3)">
        {visit.windowStart && visit.windowEnd
          ? `${formatTime(visit.windowStart)}–${formatTime(visit.windowEnd)}`
          : 'Flexible arrival'}
      </p>
      {timing && (
        <p className="text-[10px] font-semibold text-(--leaf-700)">{timing}</p>
      )}
      {children}
    </article>
  )
}

/** "Arrive 9:12 a.m. · 6 min drive", or null when the stop has no planned time. */
function stopTiming(stop: RouteStop): string | null {
  if (!stop.plannedArrival) return null
  const drive =
    stop.travelDurationS !== null
      ? ` · ${fmtSeconds(stop.travelDurationS)} drive`
      : ''
  return `Arrive ${fmtClock(stop.plannedArrival)}${drive}`
}

/**
 * Who is likely to own a visit: the job's preferred crew, else the service
 * area and its crew. The server settles it (including the weekday rotation)
 * when routes are built; this is the browser's hint.
 */
function OwnerLine({ visit }: { visit: AvailableVisit }) {
  const located = visit.latitude !== null && visit.longitude !== null
  return (
    <div className="space-y-0.5 text-[10px] text-(--ink-3)">
      {visit.preferredCrewName && (
        <p>
          Prefers{' '}
          <span className="font-semibold">{visit.preferredCrewName}</span>
        </p>
      )}
      {visit.areaName ? (
        <p className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full"
            style={{ background: visit.areaColor ?? DEFAULT_COLOR }}
          />
          <span>
            Area <span className="font-semibold">{visit.areaName}</span>
            {' · '}
            {visit.areaCrewName ? `crew ${visit.areaCrewName}` : 'no crew'}
          </span>
        </p>
      ) : located ? (
        <p>Outside every service area</p>
      ) : (
        <p>No map location</p>
      )}
    </div>
  )
}

function MoveControl({
  who,
  routes,
  disabled,
  onMove,
}: {
  who: string
  routes: Array<DayRoute>
  disabled: boolean
  onMove: (to: DayRoute) => void
}) {
  const [target, setTarget] = useState('')
  const to = routes.find((r) => r.id === target)
  return (
    <div className="flex min-w-0 items-center gap-2">
      <SelectInput
        className="min-w-0 flex-1"
        aria-label={`Move ${who} to route`}
        value={to?.id ?? ''}
        disabled={disabled || !routes.length}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value="">
          {routes.length ? 'Choose route…' : 'No other open route'}
        </option>
        {routes.map((r) => (
          <option key={r.id} value={r.id}>
            {routeName(r)}
          </option>
        ))}
      </SelectInput>
      <Btn
        size="sm"
        variant="ghost"
        disabled={disabled || !to}
        aria-label={`Move ${who} to selected route`}
        onClick={() => {
          if (to) {
            onMove(to)
            setTarget('')
          }
        }}
      >
        Move
      </Btn>
    </div>
  )
}

function routeOverlay(route: DayRoute): RouteOverlay {
  const color = route.crew?.color ?? DEFAULT_COLOR
  const stops: Array<MapStop> = route.stops
    .filter((s) => s.latitude !== null && s.longitude !== null)
    .map((s) => ({
      id: s.id,
      position: { lon: s.longitude!, lat: s.latitude! },
      label: String(s.sequence),
      title: `${s.sequence}. ${customer(s)}, ${s.address ?? 'no address'}`,
      color,
    }))
  const road = route.road?.polyline ? decodePolyline(route.road.polyline) : null
  return {
    name: routeName(route),
    color,
    stops,
    path: road && road.length >= 2 ? road : stops.map((s) => s.position),
  }
}

/** Another route on the map: drawn faded, selected by a click. */
function routeSummary(route: DayRoute): MapRouteSummary {
  const { name, color, stops, path } = routeOverlay(route)
  return {
    id: route.id,
    name,
    color,
    path,
    points: stops.map((s) => s.position),
  }
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('en-CA', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
}
