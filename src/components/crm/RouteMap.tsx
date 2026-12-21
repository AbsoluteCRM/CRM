import { MapView } from '#/components/map/MapView'
import type { MapRouteSummary, MapStop } from '#/components/map/MapView'
import { UnplacedStops } from '#/components/map/UnplacedStops'
import type { LonLat } from '#/lib/map/geo'
import { fmtTime } from './format'
import { driveMinutes } from './route'
import type { VisitStop } from './route'

function streetAndEta(stop: VisitStop) {
  const eta = `ETA ${fmtTime(stop.eta)}`
  return {
    pin: `${stop.job.address}, ${eta}`,
    title: stop.job.address,
    detail: eta,
  }
}

/**
 * A crew's day on the map: the yard (when the crew has one), numbered stops
 * at each property's location, and straight legs between them labelled with
 * estimated drive minutes (road routes come with the optimizer, ADR 0006).
 * Stops whose property has no location are listed underneath instead.
 * `otherRoutes` are other crews' days, drawn faded; clicking one calls
 * `onSelectRoute`.
 */
export default function RouteMap({
  stops,
  color = '#2f7350',
  activeJobId,
  onSelect,
  showLegs = true,
  depot = null,
  describe = streetAndEta,
  fill = false,
  otherRoutes,
  onSelectRoute,
  frameBounds,
  notice,
}: {
  stops: Array<VisitStop>
  color?: string
  activeJobId?: string | null
  onSelect?: (jobId: string) => void
  showLegs?: boolean
  /** The crew's yard, drawn as the start and end of the route. */
  depot?: LonLat | null
  /** Text for a stop. The default is the street and its ETA. */
  describe?: (stop: VisitStop) => {
    pin: string
    title: string
    detail: string
  }
  /** Fill the parent's height (min 320px) instead of 16:10. */
  fill?: boolean
  otherRoutes?: Array<MapRouteSummary>
  onSelectRoute?: (id: string) => void
  /** A fixed frame, `[west, south, east, north]`, e.g. every crew's day. */
  frameBounds?: [number, number, number, number]
  /** Shown over the map, e.g. that this crew has no stops. */
  notice?: string
}) {
  const numbered = stops.map((s, i) => ({ s, n: i + 1 }))
  const placed = numbered.filter(({ s }) => s.job.location)
  const unplaced = numbered.filter(({ s }) => !s.job.location)

  const mapStops: Array<MapStop> = placed.map(({ s, n }) => ({
    id: s.job.id,
    position: s.job.location!,
    label: String(n),
    title: `${n}. ${describe(s).pin}`,
    color,
    muted: s.job.status === 'completed',
  }))

  // Legs between consecutive placed points, starting and ending at the yard.
  const path: Array<LonLat> = [
    ...(depot ? [depot] : []),
    ...placed.map(({ s }) => s.job.location!),
    ...(depot ? [depot] : []),
  ]
  const legLabels = showLegs
    ? path.slice(1).map((p, i) => {
        if (depot && i === path.length - 2) return ''
        const m = driveMinutes(path[i], p)
        return m === null ? '' : `${m}m`
      })
    : undefined

  return (
    <div
      className={fill ? 'flex h-full flex-col gap-3' : 'flex flex-col gap-3'}
    >
      <div className={fill ? 'relative flex flex-1 flex-col' : 'relative'}>
        <MapView
          label="Route map"
          className={
            fill
              ? 'w-full flex-1 rounded-[22px] border border-(--line)'
              : 'w-full'
          }
          style={fill ? { minHeight: 320 } : { aspectRatio: '16 / 10' }}
          stops={mapStops}
          route={{ path, color, legLabels }}
          depot={depot ? { position: depot, title: 'Yard' } : undefined}
          activeStopId={activeJobId}
          onSelectStop={onSelect}
          otherRoutes={otherRoutes}
          onSelectRoute={onSelectRoute}
          frameBounds={frameBounds}
        />
        {notice && (
          <p
            role="status"
            className="pointer-events-none absolute top-3 left-12 z-10 rounded-full bg-(--paper)/95 px-3 py-1.5 text-xs font-semibold text-(--ink) shadow-md"
          >
            {notice}
          </p>
        )}
      </div>
      <UnplacedStops
        stops={unplaced.map(({ s, n }) => ({
          id: s.job.id,
          label: String(n),
          title: describe(s).title,
          detail: describe(s).detail,
        }))}
      />
    </div>
  )
}
