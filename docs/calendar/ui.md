See the [design record README](../design/README.md) for the visual system and
screen-spec conventions.

| Screen   | Route       | What it shows                                    |
| -------- | ----------- | ------------------------------------------------ |
| Calendar | `/calendar` | Weekly job schedule and the selected day's route |

## Calendar

**Route**: `/calendar`

**Roles**: Authenticated users. The `_authed` route guard requires sign-in.
Only people who can manage jobs reschedule stops, edit crew notes or see
"New job"; workers see notes read-only (see Updating a stop).

**Layout**: The cream page surface contains a weekly date-range header with
previous-week, Today, and next-week controls. Seven day tiles show the weekday,
date, and job count. Selecting a populated day displays its route map beside a
three-column route-stop grid. The map is the shared OpenLayers `MapView`
([ADR 0014](../database/decisions/0014-map-provider.md)): numbered pins in the
crew colour at each property's location, the yard tile, and straight legs from
the yard through the stops and back. Completed stops are faded. Attribution
(OpenStreetMap contributors plus the tile provider) is always shown. Stop cards show the customer, job type, address,
time, duration, notes when present, and an Update button. CRM leaf, lime, cream,
paper, ink, and line tokens style the controls, tiles, cards, map, and empty
states.

**States**:

- Populated week: job counts appear on each day; populated days can be selected.
- Empty day: the tile is disabled and says "No jobs".
- No selected day: guidance prompts the user to select a day.
- Map loading: a sage skeleton fills the map box until the map chunk loads
  (and always during the server render).
- Stops without a location: they are numbered as usual but listed under the
  map in a "Not on the map" box instead of being placed.
- No basemap configured (production without `VITE_MAP_PROVIDER` and a key):
  pins and legs draw on a plain background with a small "Basemap not
  configured" note.
- Authentication loading or signed-out state: handled by the `_authed` layout,
  not by the Calendar component.

**Interactions**:

- Previous week and next week shift the displayed week and clear day selection.
- Today returns the display to the current week and clears day selection.
- Selecting a populated day shows its route stops and map.
- The map pans and zooms (buttons, drag, wheel); it frames the yard and stops
  whenever the day or crew changes.

**Data**: The route reads the week's visits with `useJobBoard` and hands the
calendar each day's visits (`JobRow`) and the board's crews. The calendar shows
one route per crew, with "Unassigned" for visits on none. Each visit carries its
property's `location` (lon/lat), the map is the same `RouteMap` the Jobs screen
uses, and the yard is the first crew yard on the board. Saving an update reschedules the visit, edits its notes or
starts or completes it through the jobs procedures. Storybook uses
`getMockWeekRoutes(anchor)` from `src/components/calendar/mock-routes.ts`,
whose addresses carry approximate Calgary coordinates.

**Origin**: Built without a mock.

**Code**: `src/routes/_authed/calendar.tsx`,
`src/components/calendar/WeekCalendar.tsx`,
`src/components/calendar/RouteStopsGrid.tsx`,
`src/components/calendar/RouteStopCard.tsx`,
`src/components/calendar/visit.ts`, `src/components/crm/RouteMap.tsx`, and
`src/components/map/`.

**Shots**: pending. They were captured during verification, but Git LFS uploads were blocked from the agent environment, so recapture and commit them as `shots/calendar-desktop-route-map.png`. The capture used a stubbed sign-in with the tile host blocked, so its basemap is blank.

## Updating a stop

A success toast follows a successful save. A failed save shows a warning toast
and keeps the modal open with the typed values. Workers see "Notes for the
crew" read-only, and completing a stop leaves completion notes unchanged
([decision D1](../design/decisions.md#2026-12-10--lost-edit-fixes-agent-defaults-d1-to-d6)). "New job" (also `?new`) is offered to people who can manage jobs
and opens the demo-only form.

**Code**: `src/routes/_authed/calendar.tsx`,
`src/components/calendar/WeekCalendar.tsx`,
`src/components/calendar/StopUpdateModal.tsx`.
