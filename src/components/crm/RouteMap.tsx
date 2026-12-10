import { MapView } from '#/components/map/MapView'
import type {
  BasemapChoice,
  MapRouteSummary,
  MapStop,
} from '#/components/map/MapView'
import { UnplacedStops } from '#/components/map/UnplacedStops'
import { cn } from '#/lib/utils'
import type { LonLat } from '#/lib/map/geo'
import { fmtTime } from './format'
import { driveMinutes } from './route'
import type { RouteStop } from './route'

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
  className,
  showLegs = true,
  depot = null,
  basemap,
  otherRoutes,
  onSelectRoute,
  frameBounds,
  notice,
}: {
  stops: Array<RouteStop>
  color?: string
  activeJobId?: string | null
  onSelect?: (jobId: string) => void
  className?: string
  showLegs?: boolean
  /** The crew's yard, drawn as the start and end of the route. */
  depot?: LonLat | null
  basemap?: BasemapChoice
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
    title: `${n}. ${s.job.address}, ETA ${fmtTime(s.eta)}`,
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
    <div className={cn('flex flex-col gap-3', className)}>
      <div className="relative">
        <MapView
          label="Route map"
          className="w-full"
          style={{ aspectRatio: '16 / 10' }}
          stops={mapStops}
          route={{ path, color, legLabels }}
          depot={depot ? { position: depot, title: 'Yard' } : undefined}
          activeStopId={activeJobId}
          onSelectStop={onSelect}
          otherRoutes={otherRoutes}
          onSelectRoute={onSelectRoute}
          frameBounds={frameBounds}
          basemap={basemap}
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
          title: s.job.address,
          detail: `ETA ${fmtTime(s.eta)}`,
        }))}
      />
    </div>
  )
}
