import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { RouteMap as CalendarRouteMap } from '#/components/calendar/RouteMap'
import type { RouteStop as CalendarStop } from '#/components/calendar/types'
import type { MapViewProps } from '#/components/map/MapView'
import type { JobRow } from '#/integrations/jobs/model'
import JobsRouteMap from './RouteMap'
import type { RouteStop as JobsStop } from './route'

const map = vi.hoisted(() => ({ props: [] as Array<unknown> }))

vi.mock('#/components/map/MapView', () => ({
  MapView: (props: unknown) => {
    map.props.push(props)
    return null
  },
}))

const YARD = { lon: -114.0362, lat: 51.0108 }
const FIRST = { lon: -114.0573, lat: 51.0453 }
const THIRD = { lon: -114.0768, lat: 51.0452 }
const CREW = { id: 'crew_1', name: 'Crew 1', color: '#7d5ba6' }

// The same three visits for both maps: a finished one, one with no location,
// and one still to do.
const VISITS = [
  {
    id: 'v1',
    client: 'Maria Alvarez',
    street: '800 Macleod Trail SE',
    start: '08:00',
    eta: '08:10',
    location: FIRST,
    done: true,
  },
  {
    id: 'v2',
    client: 'Tom Becker',
    street: '125 9 Ave SE',
    start: '09:00',
    eta: '09:15',
    location: null,
    done: false,
  },
  {
    id: 'v3',
    client: 'Dana Whitfield',
    street: '601 9 Ave SW',
    start: '10:30',
    eta: '10:45',
    location: THIRD,
    done: false,
  },
]

function calendarStops(): Array<CalendarStop> {
  return VISITS.map((v) => ({
    id: v.id,
    time: v.start,
    customer: v.client,
    address: `${v.street}, Calgary, AB, Canada`,
    jobType: 'Lawn mowing',
    status: v.done ? 'completed' : 'scheduled',
    durationMinutes: 45,
    location: v.location,
    crew: CREW,
  }))
}

function jobsStops(): Array<JobsStop> {
  return VISITS.map((v) => ({
    job: {
      id: v.id,
      address: v.street,
      location: v.location,
      status: v.done ? 'completed' : 'assigned',
    } as JobRow,
    driveFromPrev: 10,
    eta: v.eta,
  }))
}

/** What one render passes to the map, and draws around it. */
function draw(element: Parameters<typeof renderToStaticMarkup>[0]) {
  const html = renderToStaticMarkup(element)
  expect(map.props).toHaveLength(1)
  return {
    map: map.props[0] as MapViewProps,
    boxClass: /^<div class="([^"]*)"/.exec(html)?.[1],
    unplaced: [...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map(([, li]) =>
      li.split(/<[^>]+>/).filter(Boolean),
    ),
  }
}

beforeEach(() => {
  map.props = []
})

describe('calendar route map', () => {
  test('draws the stops, the path and the unplaced list', () => {
    const drawn = draw(
      createElement(CalendarRouteMap, { stops: calendarStops(), depot: YARD }),
    )
    expect(drawn.map).toEqual({
      label: 'Route map',
      className: 'w-full flex-1 rounded-[22px] border border-(--line)',
      style: { minHeight: 320 },
      stops: [
        {
          id: 'v1',
          position: FIRST,
          label: '1',
          title:
            '1. Maria Alvarez, 8 AM, 800 Macleod Trail SE, Calgary, AB, Canada',
          color: '#7d5ba6',
          muted: true,
        },
        {
          id: 'v3',
          position: THIRD,
          label: '3',
          title:
            '3. Dana Whitfield, 10:30 AM, 601 9 Ave SW, Calgary, AB, Canada',
          color: '#7d5ba6',
          muted: false,
        },
      ],
      route: { path: [YARD, FIRST, THIRD, YARD], color: '#7d5ba6' },
      depot: { position: YARD, title: 'Yard' },
    })
    expect(drawn.map.route?.legLabels).toBeUndefined()
    expect(drawn.boxClass).toBe('flex h-full flex-col gap-3')
    expect(drawn.unplaced).toEqual([
      ['2', 'Tom Becker', '125 9 Ave SE, Calgary, AB, Canada'],
    ])
  })
})

describe('jobs route map', () => {
  test('draws the stops, the path, the leg minutes and the unplaced list', () => {
    const drawn = draw(
      createElement(JobsRouteMap, {
        stops: jobsStops(),
        color: '#3f7fa8',
        depot: YARD,
      }),
    )
    expect(drawn.map).toEqual({
      label: 'Route map',
      className: 'w-full',
      style: { aspectRatio: '16 / 10' },
      stops: [
        {
          id: 'v1',
          position: FIRST,
          label: '1',
          title: '1. 800 Macleod Trail SE, ETA 8:10 AM',
          color: '#3f7fa8',
          muted: true,
        },
        {
          id: 'v3',
          position: THIRD,
          label: '3',
          title: '3. 601 9 Ave SW, ETA 10:45 AM',
          color: '#3f7fa8',
          muted: false,
        },
      ],
      route: {
        path: [YARD, FIRST, THIRD, YARD],
        color: '#3f7fa8',
        // No label on the leg back to the yard.
        legLabels: ['11m', '6m', ''],
      },
      depot: { position: YARD, title: 'Yard' },
    })
    expect(drawn.boxClass).toBe('flex flex-col gap-3')
    expect(drawn.unplaced).toEqual([['2', '125 9 Ave SE', 'ETA 9:15 AM']])
  })

  test('draws no yard and no leg minutes when it has neither', () => {
    const drawn = draw(
      createElement(JobsRouteMap, { stops: jobsStops(), showLegs: false }),
    )
    expect(drawn.map.route).toEqual({ path: [FIRST, THIRD], color: '#2f7350' })
    expect(drawn.map.route?.legLabels).toBeUndefined()
    expect(drawn.map.depot).toBeUndefined()
  })
})
