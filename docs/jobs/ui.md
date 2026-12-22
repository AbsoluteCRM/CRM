See the [design record README](../design/README.md) for the visual system and
screen-spec conventions. This file covers route maps, the backlog and
appointment completion photos.

| Screen                          | Route                | What it shows                                                |
| ------------------------------- | -------------------- | ------------------------------------------------------------ |
| Routes & dispatch               | `/jobs`              | Every crew's day on a map, one in detail, with its stop list |
| Job drawer, Route tab           | overlay on `/jobs`   | The job's crew route, with this job ringed                   |
| Job drawer, Photos & completion | overlay on `/jobs`   | Appointment photos and completion notes                      |
| Backlog                         | `/jobs?view=backlog` | Unscheduled jobs and outstanding visits                      |

## Routes & dispatch

**Route**: `/jobs`, "Routes & dispatch" tab.

**Roles**: Signed-in staff. Owners, admins, and dispatchers can optimize and
reorder; everyone sees the map.

**Layout**: A card with the crew switcher and the date field, then the route
map (16:10), then the Stops, Drive time, On-site work, and Est. finish tiles.
The stop list sits in the right column. The map is the shared OpenLayers
`MapView` ([ADR 0014](../database/decisions/0014-map-provider.md)): numbered
pins in the crew colour at each property's location, completed stops faded,
the yard as a dark tile with a lime warehouse glyph, and straight legs from the
yard through each stop and back, labelled with estimated drive minutes (the
leg back to the yard is unlabelled). The other visible crews' days are drawn
on the same map in their crew colour as thin, faded lines from their yard
through their placed stops and back, with small dots and no numbers, beneath
the selected crew. Attribution is always shown.

<img src="shots/routes-dispatch-desktop-all-crews.png" alt="Routes and dispatch: Truck 3's numbered route with the day's other crews drawn faded in their colours" width="620">

**States**:

- Loading: a sage skeleton fills the map box until the map chunk loads.
- The selected crew has no stops but another crew does: the map stays, with
  the other crews' routes and a "No stops for <crew> on this day" note over
  it; the tiles show 0 and —.
- No visible crew has stops on the day: the existing "No stops on this day"
  empty state, no map.

<img src="shots/routes-dispatch-desktop-empty-crew.png" alt="Routes and dispatch with Enhancements selected on a day it has no stops: a note over the map and the other crews' routes still drawn" width="620">

- Stops without a location (for example a client added in the demo store,
  until phase 2 geocodes addresses): numbered as usual and listed under the
  map in a "Not on the map" box.
- No basemap configured: pins and legs on a plain background, with a small
  "Basemap not configured" note.

**Interactions**: Clicking a pin of the selected crew opens that job's
drawer. Clicking another crew's faded line or dot switches the crew switcher,
tiles and stop list to that crew (it doesn't open a job); a click on the
selected crew's own line does nothing. The pointer turns into a hand over pins
and other routes. Pan and zoom with the buttons, drag, or wheel. The view
frames every visible crew's yard and placed stops, so it re-frames when the
date changes but not when the crew does. Workers see only their own crew, so
no other routes are drawn for them. The crew switcher stays the keyboard path.

**Decisions**: All crews on one map, others faded (2026-12-10); see
[decisions](../design/decisions.md) and the
[plan](../plans/archive/route-map-all-routes.md).

**Data**: Live, through `useJobBoard` for the date (the jobs board rows and
crews, with each crew's yard). Stop positions are the properties' lon/lat.
Drive minutes are straight-line estimates (`src/components/crm/route.ts`).

**Origin**: Built without a mock; the pins and yard copy the earlier schematic
map.

**Code**: `src/routes/_authed/jobs.tsx`, `src/components/crm/RouteMap.tsx`,
`src/components/map/`.

## Job drawer, Route tab

**Route**: overlay on `/jobs` (and anywhere the job drawer opens).

**Roles**: As the drawer.

**Layout**: The same route map as Routes & dispatch, for the job's crew and
date, above the crew summary and stop list. The current job's pin is larger
with a lime ring.

**States**: Loading, stops without a location and no basemap are as Routes &
dispatch. Only the job's own crew is drawn (no other routes), and "No crew
assigned" shows the existing empty state instead of a map.

**Interactions**: Pan and zoom; pins are not clickable here (the drawer is
already on the job).

**Data**: The job's crew and date from the same jobs board.

**Origin**: Built without a mock.

**Code**: `src/components/crm/JobDrawer.tsx` (`RouteTab`),
`src/components/crm/RouteMap.tsx`.

**Shots** (drawer and the original single-route map): pending. They were captured during verification, but Git LFS uploads were blocked from the agent environment, so recapture and commit them as `shots/jobs-desktop-routes.png` and `shots/jobs-desktop-drawer-route.png`. The capture used a stubbed sign-in with the tile host blocked, so its basemap is blank.

## Job drawer, Photos & completion tab

<img src="shots/job-completion-photos-desktop.png" alt="Desktop job drawer showing side-by-side before and after galleries, upload and camera buttons, and completion notes" width="720">
<img src="shots/job-completion-photos-phone.png" alt="Phone job drawer showing stacked before and after galleries and their upload and camera controls" width="390">

Open an appointment in `/jobs` and select **Photos & completion**. Office staff
can view photos for appointments visible to them. Workers can view photos for
rostered visits. Upload controls follow the eligibility returned for that visit
and can appear on completed appointments.

Before and after galleries sit side by side on wider screens and stack on a
phone. Saved thumbnails open the full image in a new tab. Each gallery shows an
empty state or a placeholder for a saved image that fails to load. If loading
the gallery fails, use **Retry loading photos**.

Use **Upload from device** to select a JPEG, PNG, or WebP of up to 10 MiB. **Take
photo** opens the device camera where native capture is supported or starts a
camera preview on supported browsers. If camera access fails, device upload is
still available. Use **Add photo** to save a preview or **Discard photo** to clear
it. A failed save keeps the preview and lets staff retry the same request.
**Mark job complete** prompts staff to return to or discard an unsaved photo.
Photos are optional. Completion continues to record notes and finish time.

Photos are linked to the selected appointment, so visits in a recurring job
have separate galleries. Saved image URLs are public R2 URLs. The gallery
metadata is scoped to staff with access to the visit.

**Code** `src/components/crm/JobDrawer.tsx`,
`src/components/crm/CompletionPhotos.tsx`, and
`src/integrations/jobs/completion-photos.ts`.

## Drawer drafts and crew picker

- Overview and "Photos & completion" keep drafts across tab switches. Closing
  with an unsaved completion note or photo asks "Discard unsaved
  changes?" ([decision D2](../design/decisions.md#2026-12-10--lost-edit-fixes-agent-defaults-d1-to-d6)). Date and start time save on blur, and Escape blurs
  the focused field first.
- The crew select lists enabled crews that have members, plus the visit's
  current crew
  ([decision D6](../design/decisions.md#2026-12-10--lost-edit-fixes-agent-defaults-d1-to-d6)).
- Photo previews are released on discard or close, and the same file can be
  picked again. Leaving the completion tab stops a running camera.
- Completing a job sends the typed completion notes; an untouched box keeps
  the existing ones.

**Code**: `src/components/crm/JobDrawer.tsx`, `src/integrations/trpc/jobs.ts`
(`JobCrew.disabledAt`, optional `notes` on `jobs.complete`).

## Standing service visits

A deployed snow visit appears on the Jobs board like other scheduled visits.
The visit drawer describes the standing job's instructions as applying to
each visit. Completing one visit keeps the underlying agreement available
for future deployments.

## Schedule a job

Jobs **New job** opens the service form in Backlog. The Dashboard’s **Schedule job** and Calendar **New job** buttons open
the same modal. Office users can select an active client and one of that
client’s service addresses. **New client** opens an inline form with name, type,
and optional phone and email. **Add address** opens the shared address fields
for the selected client. Each successful save selects the new record and keeps
the scheduling draft open. Failed saves retain the entered values for retry.

Client and address saves use the active organization’s existing client and
property procedures. Services and crews are labeled as sample data. The
**Schedule job** button is disabled while appointment saving is unavailable.

## Backlog

<img src="shots/backlog-desktop.png" alt="Jobs backlog listing work awaiting dispatch with Schedule actions" width="620">
<img src="shots/backlog-phone.png" alt="Backlog with job details and actions on a phone" width="240">

- **Route** `/jobs?view=backlog`.
- **Roles** Owners, admins and dispatchers. Workers retain their published work views.
- **Layout** The date at the top uses company time. Each row shows the service, client, frequency, due date or unscheduled badge, and a Schedule action.
- **States** Loading, empty, paginated results, failed requests and assignment conflicts. An unassigned visit due today or earlier stays in the backlog until routed or rescheduled into the future.
- **Interactions** New service job defaults to Awaiting assignment. Agreement dates are optional. A recurring job waits for a saved route to create visits. Standalone scheduling requires a start date. Schedule accepts a date and optional crew. Open daily board takes the dispatcher to that visit in Route Builder. Unassigned standing jobs appear here until added to a route. One-time jobs can be scheduled for a single day.
- **Data** `jobs.backlog`, `jobs.createServiceJob`, `jobs.scheduleBacklog`, company settings, active crews, clients, properties and services.
- **Origin** Built without a mock from the [approved plan](../plans/archive/saved-route-automation.md).
- **Code** `src/routes/_authed/jobs.tsx`, `src/components/crm/JobBacklog.tsx` and `src/components/route-builder/RouteServiceJobForm.tsx`.

<img src="shots/awaiting-desktop.png" alt="New snow clearing job awaiting route assignment with optional agreement dates" width="620">
<img src="shots/awaiting-phone.png" alt="Mobile job creation with the scheduling mode and price per visit" width="230">
