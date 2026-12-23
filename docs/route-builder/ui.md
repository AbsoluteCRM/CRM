See the [design record README](../design/README.md) for the visual system and screen-spec conventions.

| Screen                               | Route                                                                | What it shows                                                                        |
| ------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Route Builder                        | `/route-builder`                                                     | The day's real routes, the scheduled visits not yet routed, and a map of every route |
| Saved routes                         | `/route-builder?view=saved`                                          | Search and manage saved routes                                                       |
| Saved route management               | `/route-builder/saved/$savedRouteId`                                 | Stops, map, route calendar and settings                                              |
| Saved route value                    | `/route-builder/saved/$savedRouteId?tab=value`                       | Owner and admin revenue estimates and subcontract offers                             |
| Month and deployment review          | `/route-builder?view=month`                                          | All routes and links to deployment review                                            |
| Automatic publication and run review | `/route-builder/saved/$savedRouteId` and `/route-builder?view=month` | Publication windows and individual run actions                                       |

## Route Builder

**Route**: `/route-builder`

**Roles**: Owner, admin, and dispatcher use the builder. Workers receive the existing PageShell access-denied card, including on direct navigation, and the procedures refuse them as well (`can.manageJobs`; RLS on routes, stops and visits is office staff only).

**Layout**: The PageShell cream surface precedes four sections.

- **Create route** pairs the page-level date filter with a crew dropdown and a Create route button. The dropdown lists only crews with no route on that date and preselects the first.
- **Build routes from service areas** is a card with one button for the selected date and, after a run, the result (see Interactions). It is hidden when the viewer cannot manage jobs.
- **Existing routes** is a responsive board of rounded paper cards, beside **Available jobs** on desktop and above it on phone. Each route card has its own selection button, a status badge, a crew dropdown, the date, stop count, on-site duration, and ordered visit cards with drag handles on draft and optimized routes. A draft route with no stops also shows a delete button.
- On wide screens the service area map sits beside the board (the shared editor, see [Service areas](../service-areas/ui.md)), on the OpenLayers map ([ADR 0014](../database/decisions/0014-map-provider.md)). The selected route is drawn over the areas: numbered pins in the crew colour joined by the road line, or straight lines before optimization, with a "<crew> route · N stops" pill. No depot is drawn.
- The day's other routes with placed stops are drawn on the same map in their crew colour as thin (3 px), faded lines with small dots and no numbers. They draw above the area fills and below the selected route. Routes follow the crew colour, which can differ from an area's own colour (in the seed, "SE Calgary" and "Downtown core").

<img src="shots/route-builder-desktop-all-routes.png" alt="Route Builder: Truck 1's numbered route over the service areas, with the day's four other routes drawn faded in their crew colours" width="620">

**Data**: Live, through the `routes` tRPC router ([plan](../plans/archive/route-builder-live-data.md)).

- A route is a `routes` row for one crew and date; a stop is a `route_stops` row, which is the visit's crew assignment. Display fields come from the visit, its job, client and property.
- Available jobs are the date's `scheduled` visits with no stop.
- A route's label is its crew's name, since a crew has one route a day.
- Arrival windows show in the browser's local time.
- Writes are the `security invoker` functions in [crews-routing.md](../database/tables/crews-routing.md#route-builder-functions).

**States**:

- Loading: a skeleton board; Create route is disabled.
- Error: an alert with the message and Try again; the date filter stays usable.
- No routes for the date: "A fresh start". No free crew: the crew dropdown is disabled with a note ("Every crew already has a route on this date", or "no crews yet" with a pointer to Teams).
- An empty route shows "Empty route". The pool shows "No matching visits" for a search with no hits and "Everything is routed" when nothing is waiting.
- Published: the route shows its Published badge and accepts Available jobs. Its crew dropdown, existing stop controls and stop dragging are locked.
- Locked: an `in_progress` or `completed` route shows a lock and its status. The crew dropdown, stop controls and stop dragging are disabled, and the route accepts no drops.
- Pending: a stop added a moment ago, before the server has given it an id, cannot be dragged or edited until the refetch lands.

**Interactions**:

- Create route makes a draft for the chosen crew and date and selects it. A crew is required because `routes.crew_id` is not null (see Decisions).
- Changing a route's crew builds a route for the new crew, keeps the stops, and removes the old route, so the route's id changes and the selection follows. A crew with a route that day is disabled in the dropdown.
- Drag a visit card from Available jobs onto a draft, optimized, or published route to append it. Drag existing stops between draft and optimized routes, or drag them back to Available jobs. A route card or crew tab highlights when it accepts the drag. Separate drag types identify available visits and routed stops, and the drop is checked against the current board.
- Add, remove, Move to route (dropdown plus Move), and up/down controls are the keyboard and touch equivalents; they call the same procedures. A live status announces each change and each refused action.
- Search matches customer, address, job number and service title in the pool.
- Clicking another route's faded line or dot on the map selects that route, exactly as its chip does: the chip, the route card and the numbered route on the map all switch. The pointer is a hand over a route. The map frames every route of the day together, so selecting one never moves the view; with no placed stops it frames the city. A click on the selected route, or on one of its pins, does nothing; a click on a route never selects the area under it, and a click on empty area space still selects the area. While an area or city is being drawn, edited or picked, route clicks do nothing. Keyboard and screen-reader users keep the route chips.

<img src="shots/route-builder-desktop-route-selected-from-map.png" alt="Route Builder after clicking Truck 4's faded route on the map: Truck 4's chip, card and numbered route are selected, and the view hasn't moved" width="620">

- Moves, adds, removes and reorders update the board first. If the server refuses, the board is restored to the snapshot and a toast reports the error; after every mutation the board refetches. Mutations run one at a time, in the order made. Create, crew change and delete wait for the server.

- Build routes from service areas calls `routes.generateDrafts` for the date. While it runs the button reads "Building routes…" and is disabled. On success a result panel (`role=status`) states how many visits were placed on how many new routes, says when visits went onto routes that already existed, and says how many eligible visits remain when the per-call cap (500) was hit. Each visit it could not place is listed with its customer and address, the reason, and a way to fix it:

  | Reason             | Shown as                          | Fix offered                                                        |
  | ------------------ | --------------------------------- | ------------------------------------------------------------------ |
  | `no_location`      | No map location                   | Link to the client, to set the location                            |
  | `no_area`          | Outside every service area        | Link to Settings (service areas); or give the job a preferred crew |
  | `area_has_no_crew` | Area has no crew                  | Link to Settings, to assign a crew to the area                     |
  | `crew_archived`    | Crew is archived                  | Link to Teams                                                      |
  | `route_locked`     | Crew's route is already published | Add the visit by hand to a draft, optimized, or published route    |

  The panel is dismissable and clears when the date changes. After a run the board refetches routes and the pool. A failure shows an alert with the server's message and "Nothing was changed"; the button works again. Running it twice places nothing new. Pool cards show the job's preferred crew, the service area with its crew, or "Outside every service area" / "No map location". The card shows the area's default crew; the weekday rotation is applied only by the server when it builds.
  **Decisions**:

- **Crew at creation.** The earlier prototype made crew-less templates, which have no database row. A route now needs a crew when it is created, and changing the crew replaces the route inside one transaction. Making `crew_id` nullable would have changed the routes contract and is left for Eric to decide.
- **Editable statuses.** Draft and optimized routes allow stop changes. Published routes accept additions at the end and retain the order and sequence numbers of existing stops. In-progress and completed routes are locked.
- **Build is a button, not automatic** (roadmap Q6). Stops are ordered by straight-line distance only (nearest neighbour, then 2-opt) and carry a distance but no travel time or arrival; road-based ordering and ETAs arrive with the optimizer.
- **Every route on the map** (2026-12-10). The user asked to see all of the day's routes in their colours and to pick one by clicking it. Others fade and the selection pops, and the map frames all routes so a selection doesn't jump. See [decisions](../design/decisions.md) and the [plan](../plans/archive/route-map-all-routes.md).
- **Reorder.** Up/down send the route's whole new order (`reorderStops`); drag between routes sends one move (`moveStop`).

**Origin**: Built from the approved [Route Builder template plan](../plans/archive/route-builder-template.md) (PR #63) and the [live data plan](../plans/archive/route-builder-live-data.md), following the maps roadmap (PR #89).

**Optimize routes** (phase 5): a card under Build routes, shown when the viewer can manage jobs.

- It explains that it orders open routes by real road travel time, using the crew's start and shift, visit durations and arrival windows. Stops stay with their crew, locked stops keep their position, published routes are untouched.
- The button reads "Optimize routes", or "Optimizing…" (disabled, `aria-busy`) while a run is queued or running. It is disabled, with a note giving the reason, when the server has no optimizer ("No route optimizer is set up…"), while the info loads, when the board has not loaded, or when no draft or optimized route has stops.
- Run state (`role=status` / `alert`, polled every two seconds): waiting to start, working, done (time, a note when routes were skipped, and how many visits could not be fit), or failed (the plain reason and "Routes were not changed"). A refused start (for example a run already active for the date) shows "The optimization did not start". The board refetches when a run ends.
- A list of optimized routes shows each route's distance, total time and an "Up to date" or "Out of date" badge. A route is out of date once a stop is added, removed, moved or reordered, or the route changes after the run. A note says to optimize again.
- Route cards show distance and total time, and each stop "Arrive 9:12 a.m. · 6 min drive". Stops the solver could not fit, or with no map location, have no time.
- The selected route's map draws the decoded road polyline instead of straight lines (`MapRoute.path` takes any vertices; no change to `MapView`). The caption says when the line is out of date.
- Decisions: the optimizer reorders within a route and never moves a visit between crews; the straight-line order is the fallback and default; polylines are encoded at precision 5 and stored in `routes.polyline`. Setup is in the [ops guide](../ops/optimizer.md); data in [ADR 0016](../database/decisions/0016-optimizer-integration.md).
- Code: `OptimizePanel.tsx`, `optimize-format.ts`, `useOptimization` in `src/integrations/routes/routes.ts`; server in `src/server/optimizer/` and `src/server/trusted/optimization-runner.ts`.
- Verification: `routes.optimize.test.ts` (role gating, cross-tenant, multi-org, provider failure, malformed solver response, locked stops, double press, stale flag), `src/server/optimizer/*.test.ts`, `optimization-runner.test.ts`, `supabase/tests/optimizer_apply_results_test.sql` (run on a local Postgres shim, not on Supabase), and stories for every panel state plus a live optimize. Not exercised against a real VROOM/OSRM.
- **Shots**: none yet for the optimize panel.

**Plan**: [Auto-assign routes](../plans/archive/auto-assign-routes.md) (stacked on the live data plan).

**Code**: `src/routes/_authed/route-builder.tsx`, `src/components/route-builder/RouteBuilder.tsx` (props-driven view; `areas` receives the selected route, the others and `onSelectRoute`), `src/components/service-areas/AreaMap.tsx` and `AreaMapLayers.tsx` (route clicks versus area clicks), `src/components/map/` (`otherRoutes`, `onSelectRoute`), `DraftRoutesPanel.tsx` (build button and result), `RouteBuilderLive.tsx` (wiring), `RouteBuilder.stories.tsx`, `src/integrations/routes/routes.ts` (queries, optimistic mutations), `src/integrations/trpc/routes.ts`.

**Verification**: Procedure tests (`routes.test.ts`, `routes.mutations.test.ts`) cover the org filter, role gating, cross-tenant and multi-org callers, validation and error mapping. `src/integrations/routes/routes.test.ts` covers the optimistic patches. The pgTAP file `supabase/tests/route_builder_rpcs_test.sql` covers the functions. Stories cover loading, error, empty, locked and populated states and button and drag actions. Against an in-memory tRPC link with the real hooks they cover load, move, add, reorder, remove, failed-move rollback, create, delete, crew change, date change and retry. Build routes: `routes.generate.test.ts` (access, org scoping, errors, result shape), `supabase/tests/generate_draft_routes_test.sql` (assignment, rotation, preferred crew, each reason, overlap priority, idempotency, locked and published routes, the cap, cross-org, roles), and stories for the result, each reason, progress, failure, hidden button and the live refresh. Not yet exercised against a live Supabase project: the migration is unapplied there.

**Shots**: the all-routes map shots above, and the schedule and publication shots below. The build-routes and optimize panels have none yet.

## Schedule links and publication

- **Route** `/route-builder`, with optional `date` and `visit` search parameters.
- **Roles** Owner, admin, and dispatcher.
- **Layout and states** A newly scheduled visit is highlighted and focused in Available jobs when it appears on the selected date. Changing the date clears the highlight. Missing and already-routed visits leave the board available.
- **Interactions** Nonempty draft and optimized route cards offer Publish route. Confirmation shares the route with its crew and locks crew assignment and existing stops. Select a published route and use Add in Available jobs, or drag a visit from Available jobs onto its card or crew tab. The route stays published, and its crew sees the added visit when their schedule reloads. A failure keeps the confirmation open for retry or cancellation. Publication refreshes the board and keeps the optimizer’s road distance, duration, and map line. Road results remain marked out of date if stops changed since optimization.
- **Data** `routes.list`, `routes.availableVisits`, `routes.publish`, and `routes.addStop`.
- **Origin** Built without a mock from the [approved request dispatch plan](../plans/archive/approved-request-dispatch.md) and the [published route additions plan](../plans/archive/published-route-additions.md).
- **Code** `src/routes/_authed/route-builder.tsx`, `src/components/route-builder/RouteBuilderLive.tsx`, and `RouteBuilder.tsx`.
<img src="shots/scheduled-visit-desktop-available.png" alt="Route Builder on the scheduled date with the new visit highlighted in Available jobs" width="620">

<img src="shots/published-crew-route-desktop.png" alt="Published crew route with the scheduled visit and locked stop controls" width="620">

<img src="shots/published-crew-route-phone.png" alt="Published crew route and its scheduled visit on a phone" width="300">

<img src="shots/published-route-add-job-desktop.png" alt="Available job with its Add button enabled after selecting a published crew route" width="620">

## Saved routes

<img src="shots/saved-routes-desktop.png" alt="Saved routes with recurring and as-needed work and links to Manage and Deploy" width="690">
<img src="shots/saved-routes-phone.png" alt="Saved routes on a phone" width="300">

- **Route** `/route-builder?view=saved`.
- **Roles** Owners, admins, and dispatchers.
- **Layout** The view tabs switch between Day, Saved routes, and Month. Saved routes lists named definitions with All, As needed, and Recurring filters. Manage opens the route page. The editor holds the route name, optional crew hint, optional schedule, and ordered service jobs. Dispatch can create a standing or recurring service job from an existing customer, property, and catalog service while editing.
- **Interactions** Reorder or remove selected jobs in the editor, then save. An as-needed route can be deployed from the list. Recurring definitions also appear as projections in Month. Archiving removes the definition from the active list and keeps past deployments.
- **States** Loading, no definitions, no matching job, validation error, stale edit, and pending save.
- **Data** Office-scoped saved-route queries and mutations on `routes`, plus `jobs.createServiceJob`.
- **Origin** [Reusable route deployment plan](../plans/archive/reusable-route-deployments.md).

## Saved route management

<img src="shots/manage-stops-desktop.png" alt="Ordered stops beside the route map" width="690">
<img src="shots/manage-stops-phone.png" alt="Route stops on a phone" width="300">
<img src="shots/manage-calendar-desktop.png" alt="One route's December calendar with populated and projected dates" width="690">
<img src="shots/manage-calendar-phone.png" alt="Single route calendar and day selection on a phone" width="300">

- **Route** `/route-builder/saved/$savedRouteId`. Use `new` to start a route.
- **Roles** Owners, admins and dispatchers can manage routes.
- **Layout** Stops pairs an ordered job list with a numbered map. Calendar shows one route at a time. Settings holds the route name, default crew, schedule and publication options.
- **States** The draft survives tab changes. A new route needs a first save before it can have runs. Stops without coordinates keep their numbers in the list. Loading, unavailable routes, failed reads and conflicting updates have separate feedback.
- **Interactions** Select a stop to find it on the map. Reordering updates the numbers before save. In Calendar, select a day to inspect runs and available actions. A moved run appears on its service day with its original date. Review deployment on the page before opening the daily board.
- **Data** `routes.savedDetail` and `routes.savedJobOptions` include property coordinates. The editor uses `routes.saveDefinition`, `routes.archiveDefinition`, `jobs.createServiceJob`, `routes.conversionPreview` and `routes.deploymentOutlook`. Calendar and deployment use the procedures below.
- **Origin** Built without a mock. Populated examples use browser fixtures in the signed-in app because the seeded workspace had no saved routes.
- **Code** `src/routes/_authed/route-builder_.saved.$savedRouteId.tsx` and `src/components/route-builder/`.

## Saved route value

<img src="shots/route-value-desktop.png" alt="Revenue and a percentage offer for a saved route" width="690">
<img src="shots/route-value-phone.png" alt="Offer comparison on a phone" width="300">

- **Route** `/route-builder/saved/$savedRouteId?tab=value` for a saved definition.
- **Roles** Owners and admins can view and edit. Other route managers retain access to Stops, Calendar and Settings.
- **Layout** From and Through select whole months. Revenue, offer and remaining revenue before other costs sit above a split bar. Each job shows the price source and estimated visits. Multi-month views include a monthly breakdown.
- **States** Unpriced work flags an incomplete estimate. Zero revenue has no percentage split. Above-value offers show a warning. Loading, missing coverage, stale edits and rejected saves have separate feedback.
- **Interactions** Enter a flat offer or a percentage for this exact period. Preview changes immediately and save or discard together. Selecting the job price restores live pricing. Resetting a monthly visit count restores the scheduled count. Rate overrides affect every period for this route job.
- **Data** `routes.savedValue` and `routes.saveValue`. Calendar skips and moves affect visits. A fixed monthly rate applies for any agreement overlap, even with no visits.
- **Origin** Built from the [approved plan](../plans/archive/saved-route-value.md). Screenshots use browser fixtures in the signed-in workspace.
- **Code** `src/components/route-builder/RouteValueTab.tsx` and `src/integrations/routes/route-value.ts`.

## Month and deployment review

<img src="shots/route-month-desktop.png" alt="Route Builder month view with projected and published runs" width="690">

<img src="shots/route-month-phone.png" alt="Route calendar and selected day agenda on a phone" width="300">

<img src="shots/deploy-saved-route-desktop.png" alt="Deployment preview for a snow route showing the date, crew and visits to create" width="690">
<img src="shots/deploy-saved-route-phone.png" alt="Deployment review on a phone" width="300">

- **Route** `/route-builder?view=month`. The daily board still opens from date and visit links.
- **Roles** Owners, admins, and dispatchers.
- **Layout** Month navigation opens calendar cells with projected runs and existing daily routes. A projected run can be deployed, skipped, or moved once. Deployment review opens on the management page and shows the date, crew, regional coverage, and the status of each stop.
- **Interactions** Choose a suggested crew or select another one. Review which visits will be created, moved, reused, or already attached. Deploy adds the reviewed stops to the crew's daily route. If the route is already published, confirm that the crew will see the additions immediately. New daily routes open as drafts for review and publication.
- **States** Projections, skipped, already covered, draft, published, in progress, completed, changed assignments, unresolved stops, and stale previews.
- **Data** `routes.deploymentMonth`, `routes.setOccurrenceOverride`, `routes.previewDeployment`, and `routes.deployDefinition`.
- **Origin** [Reusable route deployment plan](../plans/archive/reusable-route-deployments.md).

## Automatic publication and run review

<img src="shots/automatic-publication-desktop.png" alt="Saved route schedule showing the publication options and affected dates" width="620">
<img src="shots/automatic-publication-phone.png" alt="Saved route settings on a phone" width="240">

- **Route** `/route-builder/saved/$savedRouteId` and `/route-builder?view=month`.
- **Roles** Owners, admins and dispatchers.
- **Layout** Saved route cards show the publication mode. Recurring schedules add a Publication selector below the cadence controls. Settings shows the assigned crew and publication window.
- **States** Manual by default. Full publication requires an end date. Rolling publication accepts 0–365 days ahead. Both automatic options require an active default crew. Month refreshes while open and shows queued, held, failed, empty and published runs. A failed progress request has its own retry action.
- **Interactions** Saving queues eligible runs. Crews see published stops immediately. The agenda flags days that need review. Resolve a conflict on the daily board and retry publication, or deploy manually. Select a scheduled run for recurring service. Use Move projected run to change the service day. Add one-time work through the Jobs backlog. For a future published run, confirm a move, skip or removal of selected stops. Removed visits are skipped. Shared or edited stops require review.
- **Data** `routes.savedDetail`, `routes.saveDefinition`, `routes.runOutcomes`, `routes.retryRun`, `routes.publishedStops`, `routes.editPublishedRun`, `routes.previewDeployment`, `routes.deployDefinition` and `jobs.createServiceJob`.
- **Origin** Built without a mock from the [approved plan](../plans/archive/saved-route-automation.md).
- **Code** `src/components/route-builder/` contains SavedRouteEditor, SavedRoutesList, RouteServiceJobForm, RouteDeploymentMonth and RouteDeploymentDialog.

### Recurring deployment outlook

The saved route editor and linked deployment review show the route cadence,
publication window, customer, service description, individual frequency and
dates. Previous, Next and the month picker navigate original run months. A
moved visit shows its original run date and actual service day. Draft projections
remain subject to deployment checks. Loading, retry and empty states apply
to each month independently.

Unassigned jobs show frequency and compatibility. Biweekly jobs on weekly routes can start on the alternate week. Removing a job or archiving releases its assignment and leaves published days intact.

Review schedule lists automatic runs and dates outside each agreement. Confirm each job’s listed exceptions before saving. A manual deployment requests consent for that day only. For a standalone recurring job the review lists visits to reuse or retire. Resolve protected visits before confirming conversion.

Earlier editor examples for reference

[Editor](shots/recurring-editor.png) · [Deployment outlook](shots/recurring-outlook.png) · [Agreement warning](shots/recurring-warning.png) · [Phone](shots/recurring-outlook-phone.png)

<img src="shots/assignment-desktop.png" alt="Ordered jobs on a Wednesday route with the alternate week selected for Aspen Heights" width="620">
<img src="shots/assignment-phone.png" alt="Phone view of weekly and alternating jobs on the same route" width="230">

<img src="shots/season-desktop.png" alt="Four May runs with dispatcher approval for the May 5 service outside the agreement" width="620">
<img src="shots/season-phone.png" alt="Reviewing the service dates and approval before automatic publication on mobile" width="230">
