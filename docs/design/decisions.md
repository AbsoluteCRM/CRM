# Design decisions

Every user decision that shaped the design, dated, with its reason, newest
last.

- A decision here overrides issue text, older memory, and mocks where they
  disagree.
- To change one, add a new dated entry that supersedes it, naming the entry
  it replaces. Never edit an old entry's substance.
- Then update the `ui.md` sections the change touches.

"User" is the product owner. Product and data-model decisions belong in
[docs/database/decisions/](../database/decisions/README.md) or the feature's
plan instead.

| #   | Date       | Decision                                                                                                                                                          | Reason                                                                                                                                           | Where it lives                                             |
| --- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| 1   | 2026-10-07 | Style the Calendar with the current CRM brand system across week navigation, day tiles, route stops, and map states.                                              | Keep the Calendar visually consistent with the rest of the signed-in CRM while retaining its existing layout and behavior.                       | [Calendar UI](../calendar/ui.md)                           |
| 2   | 2026-10-08 | Invite a team member by creating (or resending) an invitation row and showing a copyable link. No email is sent and there is no accept-invite page yet.           | No email provider is integrated and the acceptance page is a later PR. Re-inviting a pending email replaces its token instead of only failing.   | [Invite a team member](../team/ui.md#invite-a-team-member) |
| 3   | 2026-10-08 | Drop the Name field from the invite modal.                                                                                                                        | `organization_invitations` has no name column; the invitee's profile name is used when they accept, so a name entered here would never be saved. | [Invite a team member](../team/ui.md#invite-a-team-member) |
| 4   | 2026-10-16 | The public request portal does not ask for a preferred frequency, and its service cards copy the internal Services page (season bar, duration, frequency badges). | Each service already defines its frequencies; matching the Services page keeps the public and internal views consistent.                         | [Request portal](../requests/ui.md#request-portal)         |

## 2026-10-21 — Email team invitations and explicit acceptance

Team invitations use requests@terraformaflow.com with a fixed terraformaflow.com origin (localhost:3000 for development), a seven-day expiry, and the existing admin/dispatcher/worker role picker. Recipients must authenticate with the invited email and explicitly choose Accept invitation before joining. Signup confirmation stays Supabase-managed. Copy links remain available when sending cannot be confirmed; retry generates a replacement and visibly warns that earlier links expire. Successful acceptance selects the invited team, with a separate retry for opening it if navigation fails. No mock was supplied; use the existing modal and auth styles.

## 2026-10-21 — Match invitation acceptance to the application

The user requested the acceptance page match the rest of the application. Reuse the existing AbsoluteCRM logo, cream/paper surfaces, forest/lime palette, display typography, and rounded CRM form controls across every acceptance state. Keep the current form labels and explicit acceptance behavior, with responsive spacing and wrapping for long emails.

## 2026-10-28 — Live Calgary dashboard weather

The user confirmed that the dashboard card and header badge should both use live Calgary weather, retain their layout, show metric units (°C and km/h), and render only the forecast days available from WeatherAPI. Calgary coordinates remain fixed until geocoding is connected. See [Dashboard weather](../dashboard/ui.md).

## 2026-10-28: Monthly service pricing unit

Replace the service pricing unit displayed as “per job” (stored as `each`)
with `monthly`, displayed as “per month” in Services and the public portal
(including the request modal). The user confirmed migrating all existing
`each` services. Keep `visit` pricing available. Monthly pricing does not
change visit frequency or introduce automatic subscription billing.

## 2026-10-29 — Interactive Route Builder prototype

The user requested a Route Builder template matching the existing CRM styling, using mock data shaped like the database. They chose local add/remove/reorder and crew selection interactions, with edits resetting on refresh, and access for owner, admin, and dispatcher. The approved plan includes date-specific crew drafts, search, and reset. Use a clearly labeled schematic preview and demo notice; live assignment, publication, and optimization remain outside this prototype. See [Route Builder UI](../route-builder/ui.md).

## 2026-10-29 — Route templates and a drag-and-drop board

The user revised Route Builder to three explicit sections: Existing routes, Create route and Available jobs, using Teams CrewBuilder as the reference. Create a genuinely empty template before assigning a crew or adding jobs. Selectable route cards show crew/date/status/count/duration; a dropdown includes No crew. Native drag moves visits from the pool to any route, between routes and back to the pool, with equivalent keyboard/touch controls. Keep all edits local until refresh. Unassigned templates use a separate UI model because database routes require a crew; assigned crews remain unique per date. See [Route Builder UI](../route-builder/ui.md).

## 2026-11-02 — Route maps on OpenLayers

Eric chose OpenLayers instead of Google Maps, with a hosted free-tier basemap
(MapTiler or Stadia; OpenStreetMap tiles in development only) and attribution
always visible. The Calendar's Google Maps iframe and the Jobs page's
schematic SVG map both become the shared OpenLayers map, keeping the earlier
look of the stops: numbered pins in the crew colour, a lime ring on the active
job, faded completed stops, and the dark yard tile with the lime warehouse
glyph. Legs stay straight until road routing lands. Stops without a location
are listed under the map instead of placed. See
[ADR 0014](../database/decisions/0014-map-provider.md),
[Calendar UI](../calendar/ui.md), and [Jobs UI](../jobs/ui.md).

## 2026-11-03 — Route Builder reads live data

Eric approved the roadmap and told us to build Route Builder on live data
before auto-assignment. The mock state is replaced by the day's real routes,
stops and scheduled visits, with every write atomic in the database. Because
`routes.crew_id` is required, a route is now created with a crew (the
prototype's crew-less templates are gone) and a crew change builds a new
route for the new crew in one transaction. Only draft and optimized routes
are editable. Drag moves update the board first and roll back with a toast
when the server refuses. The selected route is drawn on the OpenLayers map
instead of the schematic. Screenshots are pending. See
[Route Builder UI](../route-builder/ui.md) and the
[plan](../plans/archive/route-builder-live-data.md).

## 2026-11-02 — Service area editor in Settings

Eric approved the service area editor in the roadmap: owners and admins draw
crew service areas on a map in Settings → "Hours & service areas". The existing
free-text list stays as a separate "Public request areas" card, because the
public request page reads it. Each save shows the impact first (properties that would
move, from and to) and warns on overlaps without blocking, because overlaps
are allowed and priority decides. The area list is the keyboard equivalent of
the map. Cities are added by typing or picking a centre, or by framing the
current view; no provider is called. Drawing is for desktop and tablet; phones
and non-managers see the map and list read-only. See
[Service area editor](../service-areas/ui.md) and
[the plan](../plans/archive/service-areas-editor.md).

## 2026-11-04 — Initial route follows authentication

The user chose the dashboard as the destination for signed-in visitors to `/`
and kept the existing landing page for guests. Wait for authentication to
resolve using the existing loading screen, then replace the initial route's
history entry when redirecting to `/dashboard`. See
[Initial route](../initial-route/ui.md).

## 2026-11-06 — Company logos in Settings

The user chose owner/admin-only logo uploads, enforced at the backend, and a
10 MiB limit for JPEG, PNG and WebP images. Reuse Company profile's existing
upload, preview and Remove controls with immediate saves and busy/error states.
Show the saved logo in company avatars and on the public request page; preserve
legacy logos until replaced or removed. Read existing R2 Edge Function secrets
instead of duplicating credentials in Vault. See [Settings](../settings/ui.md)
and [the plan](../plans/archive/company-logo-upload.md).

## 2026-11-03 — Build routes from service areas

Eric approved auto-assignment as a per-day button in Route Builder, not an
automatic or nightly run. It sits in its own card under "Create route" and is
hidden for roles that cannot manage jobs. One press places every scheduled,
unrouted visit on that date on a draft route for its owning crew, then shows
what happened: visits placed, routes created, and each visit left out with the
reason in words and a link to fix it (open the client to set a location, edit
service areas, assign a crew to the area, open Teams). A published route is
never changed, so a visit whose crew already has one is reported rather than
dropped. The result stays until dismissed or the date changes, and the board
refetches behind it. Pool cards show the area and its crew (or "Outside every
service area" / "No map location") so a dispatcher can see the problem before
pressing. The button is safe to press again. Ordering is straight-line only;
no times are estimated. Screenshots are pending. See
[Route Builder UI](../route-builder/ui.md) and the
[plan](../plans/archive/auto-assign-routes.md).

## 2026-11-03 — Optimize routes on real roads

Eric chose a self-hosted VROOM + OSRM pair for road-based ordering and travel
times, with the straight-line order from "Build routes" kept as the fallback
and the default. "Optimize routes" is its own card under "Build routes",
hidden for roles that cannot manage jobs. It says in words what it does: real
road travel time, the crew's start and shift, visit durations and arrival
windows; stops stay with their crew, locked stops keep their place, published
routes are untouched. Without an optimizer the button is disabled and the card
says why. A run shows waiting, working, done or failed (with the reason and
"Routes were not changed"). Done lists each route's distance and total time,
with an "Out of date" badge once a route is edited, and route cards show
arrival and drive time per stop. The map draws the road line instead of
straight lines. Visits the solver cannot fit stay at the end of their route
with no arrival time. See [Route Builder UI](../route-builder/ui.md), the
[ops guide](../ops/optimizer.md) and the [plan](../plans/archive/route-optimizer.md).
Screenshots are pending.

## 2026-11-30 — Schedule and publish approved request work

The user approved using Requests → Approved as the dispatch queue. Staff confirm the property and schedule a one-time visit from the accepted quote. The visit opens on its scheduled date in Route Builder, where staff can place it manually or build by service area. Publishing shares the finished route with the crew. The original quote link and conversation stay available until the link expires or is revoked. See [Requests](../requests/ui.md#schedule-an-approved-visit), [Quotes](../quotes/ui.md#approved-quote-after-dispatch), and [Route Builder](../route-builder/ui.md#schedule-links-and-publication).

## 2026-12-08 — Request portal cart

Customers can select one of each service and review their selections in a
single checkout with one service address. Staff review the request and create
an editable draft quote prefilled with every requested service.
[Request portal](../requests/ui.md#request-portal)

## 2026-12-10 — Every route on the map, click to select

The user asked for all of the day's routes on the Route Builder and Routes &
dispatch maps, in their colours, with a click on one opening it in the side
panel. Their answers: routes use the crew colour (the same as the crew's
service area outline; a few seed areas use their own shade), and the selected
route keeps its thick line and numbered pins while the others fade to a thin
line with small dots. The map frames every route together, so picking one
never moves the view. A click on a pin still does what it did (opens the job
on dispatch); a click on the selected route never switches; on Route Builder a
route wins over the area under it, and route clicks are off while drawing or
editing an area. When the selected dispatch crew has no stops, the map stays
with a note instead of the empty state. The chips and crew switcher remain the
keyboard path. See [Route Builder UI](../route-builder/ui.md),
[Jobs UI](../jobs/ui.md) and the [plan](../plans/archive/route-map-all-routes.md).

## 2026-12-10 — One frequency per service

The Services editor uses a single frequency selector. The portal shows that
cadence with the catalog price and billing unit. Staff see the copied cadence
on catalog-backed quote lines and can choose a cadence on custom lines.
Existing catalog-backed lines show their saved cadence. This supersedes the
earlier catalog design that allowed several frequency badges on one service.

See the [single service frequency plan](../plans/archive/single-service-frequency.md).

## 2026-12-10 — Appointment completion photos

The user chose the job drawer as the entry point and made photos optional.
Staff can select an image from a device or take a photo. The feature reuses
the company-logo upload handler and its configured R2 bucket, with public
image URLs for this release. See [Jobs UI](../jobs/ui.md#job-drawer-photos--completion-tab)
and the [approved plan](../plans/archive/appointment-completion-photos.md).

## 2026-12-10 — Lost-edit fixes: agent defaults D1 to D6

These small choices were made by the implementing agent in the lost-edit fixes
([plan](../plans/archive/ui-lost-edits.md)); the user may veto them.

- **D1**: until crew notes can be written per visit, the calendar's "Notes for
  the crew" is read-only for workers with the hint "Ask the office to change
  crew notes", and completing from the calendar never writes or blanks
  completion notes (`jobs.complete` takes optional notes).
- **D2**: Settings and the job drawer keep their tab panels mounted (hidden) so
  drafts survive tab switches; the Subscription tab still mounts only for
  billing managers; leaving or closing with unsaved edits asks to confirm.
- **D3**: the dashboard "New request" button links to Requests (no create
  screen exists); `?new=true` is dropped.
- **D4**: header search uses the real clients and requests lists, is shown only
  to roles that manage clients or requests, loads on first focus, and no longer
  mentions jobs.
- **D5**: onboarding's team-size question is removed because nothing stores it.
- **D6**: the job drawer's crew picker hides disabled crews except the visit's
  current crew.

## 2026-12-13 · Reusable routes and manual deployments

A saved route has ordered, dispatcher-maintained service jobs and optional
recurrence. The month view shows projections. A dispatcher chooses when to
deploy every run. Service areas suggest a crew. A crew's existing route on
the selected date receives the stops, with explicit confirmation for
published additions. Deploy creates visits for standing work and missing
due recurring work. See the [approved plan](../plans/archive/reusable-route-deployments.md).

## 2026-12-15 · Scheduled publication and dispatch backlog

Service dates are suggestions. Dispatchers may move the corresponding visit
without shifting later visits. Recurring routes match each occurrence to its
nearest eligible run across calendar boundaries, with the earlier run winning
ties. The dispatcher chooses manual deployment, the full date range, or a
rolling lead time. An unrelated draft holds only that day for review. Stops
added to a published day are visible to the crew immediately.

As-needed work such as snow clearing waits for an explicit request. The Jobs
backlog holds undated one-time work and outstanding unassigned visits so
dispatchers can schedule them separately. See the [approved plan](../plans/archive/saved-route-automation.md).

### 2026-12-16 · Review recurring service dates before deployment

Show the [deployment outlook](../plans/archive/recurring-route-dates.md) before saving
an automatic schedule and when reviewing a linked run. Group all dates by
customer and job so dispatchers can compare service frequencies on the same
route. Month pages follow the original run even when it moves across a month
boundary. A warning requires explicit consent per service and date to move
an appointment beyond the agreement.

### 2026-12-21 · Let the route set visit dates

New service jobs wait for assignment by default. Dispatchers can choose
standalone scheduling in Jobs. Assigning a recurring job to a saved route
uses the original route calendar to determine frequency. Moving a run
changes the service day and preserves its place in the rotation. Agreement
exceptions require explicit approval for the listed dates. Published days
remain available for individual edits. See the [route-first plan](../plans/archive/route-first-scheduling.md).

## 2026-12-21 · Give each saved route a management page

Dispatchers found the editor dialog difficult to scan. Creation, editing and
deployment review now share a full page. The opening view pairs the ordered
stop list with a live numbered map so dispatchers can check the sequence as
they work. Settings groups the scheduling controls. Calendar distinguishes
populated days from projections, moves, skips and issues, and exposes the
available actions for the selected day. See the [management plan](../plans/archive/saved-route-management.md).

## 2026-12-21 · Show how each quote was approved

Staff could record a quote as approved by the customer. The user chose to
block staff from accepting on the customer's link and to keep an audit trail,
instead of only blocking them. A quote now shows whether it was approved on
the customer's link or by phone. Staff record a phone approval through a
separate action with a required note, and the customer's link says "Approved
by phone" so a false entry is visible to them. An approval from the network
the link was sent from is worded as worth checking, not as proof. See the
[quote screens](../quotes/ui.md) and the
[plan](../plans/archive/quote-approval-guard.md).

## 2026-12-21 — Request alert emails

Eric chose alerts that are "disabled and opt-in", with a "company switch plus
personal opt-in, both off", because nobody should get email they didn't ask
for. The email has no customer details. See the
[plan](../plans/archive/request-alerts.md), [Requests](../requests/ui.md#email-alerts)
and [Settings](../settings/ui.md#staff-email-alerts).

Agent defaults, which stand: Eric approved the boards on 2026-12-21.

- **D1**: the company card's line about where people turn on their own emails
  shows only while the switch is on, and links to Requests. While it is off,
  there is nothing to turn on there.
- **D2**: the company switch moves once it has saved, like the Public request
  page switch above it. The personal switch moves at once and goes back if the
  save fails. It has no success message, because the switch shows the result.
- **D3**: the personal switch is a pill beside the page title. All of it is
  clickable, which makes it easier to hit on a phone. If it can't load, the
  same pill says so and offers Try again.
- **D4**: the personal switch is hidden, not disabled, while the company switch
  is off, because a dispatcher can't change the company's setting.
- **D5**: the email says "Open the request" for one new request, and "Latest:"
  and "Open the latest request" for several, so it is clear which one opens.
- **D6**: a link to another of the person's companies shows "Loading
  requests…" until that company is open, so the wrong company's list never
  appears. The header shows the switch, so there is no message.
- **D7**: a link to a company the person isn't in says "You're not a member of
  this company", with a button to their own requests.

## 2026-12-21 — Bulk address upload

Eric's answers for [bulk routes, part 1](../plans/archive/bulk-routing.md):

- The app detects what each column is, shows a preview, and lets the user fix
  it before anything is saved.
- The separator is a "better guess plus a picker", because no guess is right
  for every file.
- Duplicates are kept and flagged, and a list holds up to 1,000 stops.
- Leaving while rows are saving asks first.
- On 2026-12-23 Eric approved the "Leave now?" dialog and the check icon for ready
  rows, and chose that switching company while rows are saving asks first too,
  with the same dialog.
- Words on screen are the fewest plain ones: no hints, no text that repeats a
  control, and an icon where it does the job. So the count says only how many
  rows are ready, and a check icon marks them.

Agent defaults, which stand: Eric approved the boards on 2026-12-21
([Bulk routes](../bulk-routes/ui.md)):

- **D1**: an exception to [principle 4](principles.md): **Import** stays in view
  but disabled, with its reason beside it. Hiding it would leave the user with
  a preview and no way to see what is missing.
- **D2**: Import sits in a bar that stays at the bottom, because the preview is
  longer than the screen.
- **D3**: Separator, Sheet and "Header row" sit with the file and not
  with the list's details, because they change what the table shows.
- **D4**: Result comes right after the row number in the preview, and Status in
  the saved list. At the far right, a wide file or a phone would hide why a row
  can't be used.
- **D5**: until there is an Address column, and for a file over a limit, there
  are no results or counts, because they would be wrong or say nothing.
- **D6**: changing the sheet detects the columns again. Turning the header row
  off keeps them, because the columns still line up.
- **D7**: everything on the page is disabled while the import starts, so what is
  on screen is what gets saved.
- **D8**: choosing another file keeps a typed name, the date, the country and
  the defaults, because it is usually a corrected copy of the same list.
- **D9**: an unfinished list shows "200 of 300" under Stops.

## 2026-12-23 · Compare subcontract offers on saved routes

Owners and admins use live pre-tax estimates to decide what to offer for a
route. A fixed monthly fee applies for any overlap with the service agreement,
even in a month with no visits. Rate changes follow the route job and count
changes follow that job and month. An offer belongs to the selected period
so a seasonal amount never silently becomes a monthly commitment. Retained
revenue excludes other costs. See the [Route Value plan](../plans/archive/saved-route-value.md).

## 2026-12-24 · Locating, editing and placing bulk route stops

Defaults on the boards for [part 2](../plans/bulk-routing-geocode.md), waiting
for Eric's approval ([Bulk routes](../bulk-routes/ui.md)):

- **D1**: opening a list locates its stops. There is no start button and no
  message at the end: the progress goes away.
- **D2**: "Not found", "Approximate" and "Couldn't locate" (the lookup failed)
  are in Problems, because the user does the same thing about all three: edit
  the row or place it on the map.
- **D3**: the check icon now means the stop is located. A clock icon means it
  isn't yet.
- **D4**: the pencil and the pin come right after Status, so they are in view on
  a phone.
- **D5**: Edit has every field of the row, so one dialog fixes any problem. Save
  is disabled with the reason beside it, as Import is.
- **D6**: an approximate stop opens the map there but has no pin. A pin that is
  already there would be saved without anyone checking it.
- **D7**: stops that wait at the daily limit get a time to come back, and no
  button, because nothing can be done before then.

## 2026-12-21 · Land on sign-in after signing out

Signing out opened the home page or the sign-in page, whichever won. Eric
chose the sign-in page. When the server can't be reached, it says "Signed out
on this device. We couldn't reach the server, so other devices may still be
signed in.", because "Could not sign out. Try again." was untrue. See
[Sign in](../team/ui.md#sign-in) and the [plan](../plans/archive/session-races.md).

Agent defaults, which Eric can change:

- **D2**: the message stays on the page until the next sign-in. A toast could
  still be showing after it.
- **D4**: Sign out waits 5 seconds for the server, then signs out on this
  device only.
- **D6**: after Sign out, the next sign-in in any tab that had that session
  opens the dashboard, not the page the last person had open. This lasts until
  that sign-in or a reload. A session that ends any other way still returns to
  its page.
