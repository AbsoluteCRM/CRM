# Crews & routing

A **crew** is a team, usually one truck, that works a route. A crew can be a
single worker. `crew_members` is the crew's **default** roster.
`route_members` is who is actually on the truck that day. A **route** is one
crew's ordered list of **stops** (visits) on one date. An external optimizer
builds routes and stops from a day's visits; see
[ADR 0006](../decisions/0006-external-route-optimizer.md).

Standard columns are described in the [README](../README.md#conventions).

## Enums

| Enum                  | Values                                                        |
| --------------------- | ------------------------------------------------------------- |
| `route_status`        | `draft`, `optimized`, `published`, `in_progress`, `completed` |
| `optimization_status` | `queued`, `running`, `succeeded`, `failed`                    |

`draft` and `optimized` routes are visible to office staff only. Workers see
a route once it's `published`, and a published route is locked against
re-optimization unless someone first moves it back to `draft`.

## `crews`

| Column                   | Type                    | Null | Default   | Notes                                                  |
| ------------------------ | ----------------------- | ---- | --------- | ------------------------------------------------------ |
| `name`                   | `text`                  | no   |           | Unique per org among non-archived rows                 |
| `color`                  | `text`                  | yes  |           | `#rrggbb`                                              |
| `vehicle`                | `text`                  | yes  |           | Truck name or plate                                    |
| `default_start_location` | `geography(Point,4326)` | yes  |           | Yard or shop. Falls back to the org address            |
| `default_end_location`   | `geography(Point,4326)` | yes  |           | Null = return to start                                 |
| `default_start_time`     | `time`                  | no   | `'08:00'` | Local time                                             |
| `max_work_minutes`       | `integer`               | yes  |           | Daily capacity passed to the optimizer                 |
| `disabled_at`            | `timestamptz`           | yes  |           | Set: inactive. Stays on the board, takes no new routes |
| `archived_at`            | `timestamptz`           | yes  |           |                                                        |

**Lifecycle** (migrations `crews` and `routing`): a crew is active, **disabled**
(`disabled_at` set: keeps its roster and history, but a `before insert`
trigger on `routes` rejects new routes for it with `55000`), **archived**
(`archived_at` set: hidden from the board, members moved to Unassigned,
restorable; archived crews can't take routes either), or **deleted** for good
with `delete_crew(p_crew_id)` (`security definer`, owners and admins; removes
its routes, whose stops' visits become unrouted, and returns how many).
`crew_history(p_crew_id)` (`security invoker`) returns past and upcoming route
counts, completed visits and the last route date, so the app can suggest
disabling or archiving instead. Workers' own time entries, shifts and
completed visits are never removed.

## `crew_members`

Has no `id` column.

| Column            | Type      | Null | Default | Notes                                                             |
| ----------------- | --------- | ---- | ------- | ----------------------------------------------------------------- |
| `organization_id` | `uuid`    | no   |         |                                                                   |
| `crew_id`         | `uuid`    | no   |         | Composite FK → `crews`, on delete cascade. PK part                |
| `member_id`       | `uuid`    | no   |         | Composite FK → `organization_members`, on delete cascade. PK part |
| `is_lead`         | `boolean` | no   | `false` | Partial unique: one lead per crew                                 |

Index `(organization_id, member_id)`. The table allows a member on more than
one crew's default roster, but the Crew builder keeps each member on one crew.

The builder writes through two `security invoker` functions, so RLS (office
staff only) still decides access and each change commits as one unit:

| Function                                                      | Does                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `move_crew_member(p_organization_id, p_member_id, p_crew_id)` | Removes the member from every other crew, then adds them to `p_crew_id` (null = unassign) |
| `set_crew_lead(p_organization_id, p_crew_id, p_member_id)`    | Sets the crew's lead, or clears it when null; the member must already be in the crew      |

## `routes`

| Column                 | Type                    | Null | Default   | Notes                                                                                                                            |
| ---------------------- | ----------------------- | ---- | --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `crew_id`              | `uuid`                  | no   |           | Composite FK → `crews`, on delete restrict                                                                                       |
| `route_date`           | `date`                  | no   |           | Org timezone                                                                                                                     |
| `status`               | `route_status`          | no   | `'draft'` |                                                                                                                                  |
| `start_location`       | `geography(Point,4326)` | yes  |           | Copied from the crew default. Editable per day                                                                                   |
| `end_location`         | `geography(Point,4326)` | yes  |           |                                                                                                                                  |
| `planned_start`        | `timestamptz`           | yes  |           |                                                                                                                                  |
| `planned_end`          | `timestamptz`           | yes  |           | From the optimizer                                                                                                               |
| `total_distance_m`     | `integer`               | yes  |           |                                                                                                                                  |
| `total_duration_s`     | `integer`               | yes  |           | Drive time plus time on site                                                                                                     |
| `polyline`             | `text`                  | yes  |           | Encoded polyline for drawing the map                                                                                             |
| `optimization_run_id`  | `uuid`                  | yes  |           | Composite FK → `optimization_runs`, on delete set null                                                                           |
| `optimized_stop_count` | `integer`               | yes  |           | Stops the last optimization placed. Set only by `apply_optimization_results`; a different count later means the route was edited |
| `published_at`         | `timestamptz`           | yes  |           |                                                                                                                                  |

`unique (crew_id, route_date)`. Index `(organization_id, route_date)`.

## `route_members`

The actual people on a route that day. It's seeded from `crew_members` when
the route is created and can be edited (for sick days or swaps). Workers' scope comes from this table (through `worker_*` RPCs). Has no `id`
column.

| Column            | Type   | Null | Default | Notes                                                                          |
| ----------------- | ------ | ---- | ------- | ------------------------------------------------------------------------------ |
| `organization_id` | `uuid` | no   |         |                                                                                |
| `route_id`        | `uuid` | no   |         | Composite FK → `routes`, on delete cascade. PK part                            |
| `member_id`       | `uuid` | no   |         | Composite FK → `organization_members`, on delete cascade. PK part              |
| `route_date`      | `date` | no   |         | Copied from the route (composite FK `(organization_id, route_id, route_date)`) |

`unique (organization_id, member_id, route_date)` rejects placing a member on two
routes on the same date (a real constraint, so concurrent bookings can't both pass).

## `route_stops`

A visit's position on a route. **This row is the visit's crew assignment.**

| Column              | Type          | Null | Default | Notes                                                                                                              |
| ------------------- | ------------- | ---- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `route_id`          | `uuid`        | no   |         | Composite FK → `routes`, on delete cascade                                                                         |
| `visit_id`          | `uuid`        | no   |         | Composite FK → `visits`, on delete cascade. **Unique**                                                             |
| `sequence`          | `integer`     | no   |         | 1-based. `unique (route_id, sequence) deferrable initially deferred`, so stops can be reordered in one transaction |
| `planned_arrival`   | `timestamptz` | yes  |         |                                                                                                                    |
| `planned_departure` | `timestamptz` | yes  |         |                                                                                                                    |
| `travel_distance_m` | `integer`     | yes  |         | From the previous stop (or from the start location)                                                                |
| `travel_duration_s` | `integer`     | yes  |         |                                                                                                                    |
| `is_locked`         | `boolean`     | no   | `false` | The dispatcher pinned this stop's crew and position; the optimizer keeps it                                        |

A trigger requires `visits.scheduled_date = routes.route_date`. If a visit is
rescheduled to another date, its stop is deleted.

## `optimization_runs`

An audit trail of each call to the optimizer. One run can cover every crew
for a date, and assign visits across crews.

| Column                 | Type                  | Null | Default    | Notes                                           |
| ---------------------- | --------------------- | ---- | ---------- | ----------------------------------------------- |
| `route_date`           | `date`                | no   |            |                                                 |
| `status`               | `optimization_status` | no   | `'queued'` |                                                 |
| `provider`             | `text`                | no   |            | `google_route_optimization`, `mapbox`, `vroom`… |
| `requested_by`         | `uuid`                | yes  |            | FK → `auth.users`                               |
| `crew_ids`             | `uuid[]`              | no   |            | Crews included                                  |
| `error`                | `text`                | yes  |            |                                                 |
| `unassigned_visit_ids` | `uuid[]`              | no   | `'{}'`     | Visits the solver couldn't fit                  |
| `started_at`           | `timestamptz`         | yes  |            |                                                 |
| `finished_at`          | `timestamptz`         | yes  |            |                                                 |

Index `(organization_id, route_date desc)`. Partial unique index
`optimization_runs_one_active_idx` on `(organization_id, route_date)` where
`status in ('queued', 'running')`: one active run per organization and date.
Office staff can read and insert runs; the trusted runner (service role)
moves them through `running`, `succeeded` and `failed`. On a `succeeded` run,
`error` may hold a non-fatal note (how many routes were skipped).

## `optimization_run_payloads`

The raw solver request and response, one row per run. It's a separate table
instead of revoked columns on `optimization_runs`, because a column-level
REVOKE breaks `select *`, which supabase-js issues by default ([ADR 0009](../decisions/0009-supabase-js-data-access.md)). RLS is
enabled with **no policies**, so it's service role only. PK
`(organization_id, run_id)`, a composite FK to `optimization_runs`, on
delete cascade.

| Column     | Type    | Null |
| ---------- | ------- | ---- |
| `request`  | `jsonb` | yes  |
| `response` | `jsonb` | yes  |

## Optimization flow

Built: see [Route optimizer](#route-optimizer). The steps below are the design
the build follows.

1. A dispatcher picks a date and crews. The server inserts an
   `optimization_runs` row (`queued`).
2. The server collects inputs: that date's `visits` with status `scheduled`
   (with location, window, and duration), `routes` and `crews` (start/end,
   capacity), and locked `route_stops`.
3. The external solver returns an ordered set of stops per crew.
4. In one transaction, the server upserts `routes` (`optimized`), replaces
   the unlocked `route_stops`, and marks the run `succeeded`.
5. The dispatcher reviews the result and publishes it
   (`published`, `published_at`).

## Behaviour (as built)

Migration `routing`.

**Keys**:

- `routes`: `unique (organization_id, crew_id, route_date)`, and
  `unique (organization_id, id, route_date)` as the FK target that carries the
  date to `route_members`
- `route_stops`:
  - `unique (organization_id, visit_id)`: a visit is on at most one route
  - `unique (organization_id, route_id, sequence) deferrable initially deferred`
- `route_members`: PK `(organization_id, route_id, member_id)`, and
  `unique (organization_id, member_id, route_date)`

**Triggers**:

| Table               | Trigger                 | Does                                                                                                                                                                    |
| ------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routes`            | before insert           | Copies start and end location and `planned_start` (route date + crew start time, org timezone) from the crew                                                            |
| `routes`            | after insert            | Seeds `route_members` from active `crew_members`; anyone already routed that day is skipped (`on conflict do nothing`)                                                  |
| `routes`            | before update of status | Stamps `published_at` when the route is published                                                                                                                       |
| `route_members`     | before insert           | Copies `route_date` from the route (the composite FK proves it)                                                                                                         |
| `route_stops`       | before insert/update    | The visit's `scheduled_date` must equal `route_date` (`23514`); the visit row is locked on every write (a concurrent reschedule can deadlock with it: retry on `40P01`) |
| `visits`            | after update of date    | A rescheduled visit's stop on the old date is deleted                                                                                                                   |
| `optimization_runs` | before insert/update    | `crew_ids` and `unassigned_visit_ids` may only name this organization's crews and visits (`23503`)                                                                      |

Routes' `crew_id` and `route_date` aren't updatable through the API: build a
new route instead of moving one.

`reset_job_schedule()` (a `security definer` function with an office-role
check) never deletes a visit that has a route stop.

## Route Builder functions

The Route Builder ([UI](../../route-builder/ui.md)) writes through seven
`security invoker` functions in `public`, so RLS (office staff only) decides
access and each change is one transaction. Each locks the route row first
(two routes in id order), so edits to one route serialize. A route that is
missing, or belongs to another org, raises `P0002`. Draft and optimized routes support stop edits. Published routes support
appending available visits through `add_route_stop`. The functions reject
other stop edits on published routes and all stop edits on in-progress or
completed routes with `55000`.
Execute is granted to `authenticated` only.

| Function                                                                   | Does                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_route(p_organization_id, p_route_date, p_crew_id)`                 | Inserts a draft route and returns its id. The crew must exist and not be archived (`P0002`), and have no route that date (`23505`). The insert triggers copy depots and seed `route_members`                                                                                                                                                              |
| `change_route_crew(p_organization_id, p_route_id, p_crew_id)`              | `crew_id` is fixed, so this builds a route for the new crew (same date and status), re-points the stops, clears their planned times, and deletes the old route and its roster. Returns the new id; the same crew returns the same id                                                                                                                      |
| `add_route_stop(p_organization_id, p_route_id, p_visit_id, p_position)`    | The visit must be `scheduled` (`55000`) and unrouted (`23505`). The date guard rejects another date (`23514`). For a published route, appends after the highest existing sequence and preserves every existing stop and publication metadata. Otherwise inserts at the clamped 1-based position (null = last) and shifts later stops. Returns the stop id |
| `move_route_stop(p_organization_id, p_stop_id, p_to_route_id, p_position)` | Moves a stop to a position on another route or its own. Both routes must be editable and on one date. Closes the gap, opens the slot, and clears the moved stop's planned times and travel                                                                                                                                                                |
| `reorder_route_stops(p_organization_id, p_route_id, p_stop_ids)`           | Applies a full order. The array must name every stop on the route once (`22023`)                                                                                                                                                                                                                                                                          |
| `remove_route_stop(p_organization_id, p_stop_id)`                          | Deletes the stop and closes the gap                                                                                                                                                                                                                                                                                                                       |
| `delete_route(p_organization_id, p_route_id)`                              | Deletes a `draft` route with no stops (`55000` otherwise)                                                                                                                                                                                                                                                                                                 |

Renumbering uses the deferred `route_stops_sequence_key`, so no temporary
sequence values are needed. Concurrent moves of one stop are resolved under the
route locks: the loser raises `55000` ("that stop changed; reload"). Tests:
`supabase/tests/route_builder_rpcs_test.sql`.

## Auto-assignment (`generate_draft_routes`)

`generate_draft_routes(p_organization_id, p_date)` puts a date's scheduled,
unrouted visits on draft routes by service area. It is `security invoker`
(RLS decides access) and also requires an office role (`owner`, `admin`,
`dispatcher`; `42501` otherwise). Execute is granted to `authenticated` only.
Migration `route_planning`; tests:
`supabase/tests/generate_draft_routes_test.sql`.

**Owning crew**, first match wins:

1. `jobs.preferred_crew_id`, if that crew is not archived;
2. the rotation crew in `service_area_rotations` for the ISO weekday of the
   date, on the property's `service_area_id`;
3. the area's `crew_id`.

The area comes from `properties.service_area_id`, which already applies the
overlap rule (`priority desc`, smaller area, oldest).

**Unassigned reasons** (returned, never raised):

| Reason             | Meaning                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `no_location`      | The property has no map location (checked first; ordering needs coordinates)                  |
| `no_area`          | No service area covers the property and the job has no usable preferred crew                  |
| `area_has_no_crew` | The area (and its rotation for that weekday) names no crew                                    |
| `crew_archived`    | The owning crew is archived (also: a preferred crew that is archived with no area to fall to) |
| `route_locked`     | The owning crew's route that date is `published`, `in_progress` or `completed`                |

**Routes and stops.** One route per (crew, date), created with
`create_route` (so depots, planned start and the roster come from the same
triggers), or the existing `draft` / `optimized` one, locked `for update`. New
stops are appended after the highest existing `sequence`; existing and locked
stops are never changed. An `optimized` route keeps its status. A crew with no
placeable visit gets no route.

**Order of the new stops**: nearest neighbour from the origin, then 2-opt
passes on the open path (at most 100), using `ST_Distance` on `geography`
(straight-line metres, no roads). The origin is the last existing stop's
location if the route has stops, else `routes.start_location`, else the first
new visit (which becomes stop 1). `private.order_stops(origin, points)` is the
pure helper. `travel_distance_m` is the straight-line distance from the
previous stop (or the origin), rounded to metres. `travel_duration_s`,
`planned_arrival` and `planned_departure` stay null: there are no ETAs until
the optimizer ([ADR 0006](../decisions/0006-external-route-optimizer.md)).

**Result**: `{assigned, routes_created, remaining, unassigned: [{visit_id, reason}]}`.
At most 500 visits are handled per call (arrival window, then id); `remaining`
is the number left, and running again places them.

**Safety.** One function body is one transaction, so an error undoes
everything. An advisory lock per org and date serializes runs. A second run
finds the placed visits already routed and does nothing new (it reports the
same unassigned visits). A manual add of the same visit at the same instant
makes the run fail with `23505` and change nothing; retrying works.

## Route optimizer

[ADR 0016](../decisions/0016-optimizer-integration.md). Migrations `routing`
(the column and index) and `route_planning` (the functions); tests
`supabase/tests/optimizer_apply_results_test.sql`.
The solver call is made by server code (`src/server/optimizer/`), never by
SQL. The database provides the inputs and takes the result.

`optimizer_inputs(p_organization_id, p_date, p_route_ids default null)` is
`security invoker` and requires an office role (`42501` otherwise). It returns
`{routes, skipped}` for the date's `draft` and `optimized` routes: each
route's depots as lon/lat, `planned_start`, the crew's `max_work_minutes`, and
its stops in order with `is_locked`, visit duration, arrival window and
property lon/lat (null when the property has no location). `skipped` names
requested routes that were not returned: `not_found` or `not_editable`.
Execute: `authenticated` only.

`apply_optimization_results(p_organization_id, p_run_id, p_routes, p_unassigned)`
is `security invoker`, executable by `service_role` only. It returns
`{applied: [route_id], skipped: [{route_id, reason}]}`. For each route in
`p_routes`, in id order, it locks the route and then:

| Reason         | Skipped when                                                       |
| -------------- | ------------------------------------------------------------------ |
| `not_found`    | No such route in this org on the run's date                        |
| `not_editable` | Status is `published`, `in_progress` or `completed`                |
| `no_stops`     | The route has no stops                                             |
| `changed`      | The result's stop ids are not exactly the route's current stop ids |
| `locked_moved` | A locked stop's sequence would change                              |

A skipped route is left exactly as it was. For an applied route it renumbers
the stops (`1..n`, else `22023`) through the deferred `route_stops_sequence_key`,
sets each stop's `planned_arrival`, `planned_departure`, `travel_distance_m`
and `travel_duration_s`, then sets the route's `status = 'optimized'`,
`planned_start`, `planned_end`, `total_distance_m`, `total_duration_s`,
`polyline`, `optimized_stop_count` and `optimization_run_id`. Finally the run
becomes `succeeded` (with `finished_at`, `unassigned_visit_ids` and a note in
`error` when routes were skipped) or `failed` when routes were sent and none
could be applied. A finished run raises `55000`; an unknown run, or one in
another org, raises `P0002`. The whole call is one transaction.

Stops the solver could not place (or whose property has no location) are sent
with no planned times and listed in `p_unassigned`; they stay on their route
after the placed stops. The optimizer reorders stops within a route; it never
moves a visit to another crew.

**Stale results.** The app treats an `optimized` route as stale when a stop
has no planned arrival and is not in the run's unassigned list, the stops are
out of arrival order, the stop count differs from `optimized_stop_count`, or a
stop or the route changed after the run's `finished_at`.

## Worker access

Workers have no table policies on routes, stops, visits, jobs, properties, or
clients. They read and act through `worker_*` RPCs
([ADR 0011](../decisions/0011-worker-rpcs.md)):

| Function                                                                | Does                                                                                                                                              |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `worker_my_routes(date)`                                                | The caller's published, in-progress, or completed routes on a date, across organizations                                                          |
| `worker_route_stops(route_id)`                                          | Stops with crew-safe columns (address, access notes, client name and phone, instructions, the window, status; price only if `workers_see_prices`) |
| `worker_start_visit` / `worker_join_visit`                              | The first worker starts a scheduled visit; other rostered workers join to open their own time entry                                               |
| `worker_complete_visit` / `worker_mark_no_show`                         | Records the caller, stamps server times, and closes every open time entry                                                                         |
| `worker_add_attachment`, `worker_clock_in` / `_out`, `worker_my_shifts` | Photos for their visits, and shifts with server-stamped times                                                                                     |

Scope comes from `private.worker_routes()` and `private.worker_visits()`: the
caller's active membership on `route_members` of a route office staff have
published. Actions need a published or in-progress route; completed routes
and billed visits are read-only. Draft and optimized routes are invisible to
workers.

### Publishing from Route Builder

`publish_route` is an invoker RPC for active owners, admins, and dispatchers.
It locks the organization-scoped route, requires a nonempty draft or optimized
route, and sets `published`. The existing trigger stamps `published_at`.
Repeating publication returns the already-published route. The roster defines
which workers can see the published route. Route Builder and the optimizer
use their existing editability checks after publication.

## Saved routes and deployments

A row in `saved_routes` names a reusable ordered list of jobs for the
organization. An optional active crew is a hint. Schedule dates live in
`saved_route_schedules`. The operational `routes` table still has one
route per organization, crew, and date.

| Table                              | Purpose                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------- |
| `saved_routes`                     | Definition, optional default crew, revision and archival date                             |
| `saved_route_jobs`                 | Tenant-scoped jobs in unique positions                                                    |
| `saved_route_schedules`            | Optional weekly, biweekly or monthly projection with start and optional end               |
| `saved_route_occurrence_overrides` | Skip (null target date) or move one original projected date                               |
| `saved_route_deployments`          | Immutable request and result, plus a live daily-route link and current occurrence receipt |
| `saved_route_deployment_visits`    | Expected visit coverage for the calendar, including already attached stops                |

`saved_route_month` reads projections, exceptions, receipts, and daily routes
for one month. It performs no writes. `preview_saved_route` resolves job
eligibility and computes crew suggestions from the deployment date's service
area rotation and default crews. Dispatch makes the final crew choice.

`deploy_saved_route` checks the reviewed plan inside the transaction, creates
or reuses visits, appends in saved order, and records the receipt. Route creation
uses the regular depot and roster defaults. Published appends require separate
confirmation. A retry returns the original result with the same actor, request ID,
and inputs. If work was already attached, the dispatcher can mark an occurrence
Already covered. A later stop removal or deleted route changes the calendar
status. Crew changes repoint the live link while preserving the original receipt.

### Automatic saved routes

Schedules default to manual. Full publication requires an end date.
Rolling publication uses 0–365 local calendar days of lead time.
The minute cron drains private route cursors (31 days per batch), then
processes up to 20 pending runs. The unique key on `saved_route_runs` is
organization, definition and original date. Its state, reason, revision,
attempts, retry time and deployment date support review and retry.
Draft, optimized and started days wait for review. Published days accept
new stops at the end. Each run has its own rollback boundary. Five failed
attempts require office review. A series edit preserves published work.

### Recurring service dates and deployment outlook

A route's start and end dates limit the actual runs. Each job supplies its
own valid occurrence dates. The closest run owns an occurrence and an equal
distance goes to the earlier run. The calculation includes neighboring
cadence dates beyond the schedule to preserve the phase of the first and
last weeks. A moved run retains its original anchor.

An office user can explicitly choose an in-agreement source occurrence
and consent to serving it outside the agreement on a specific run date.
The preview and deployment both check the selection. Automatic publication
never supplies consent. Visit identity remains tied to the source date.

The read-only office RPC `route_deployment_outlook` groups a month of
original run dates with their effective dates, current stop coverage and
ordered job descriptions. It uses the same service resolver as deployment.
The outlook is a projection. Deployment rechecks the current preview under
lock before writing visits and stops.

## Route-owned recurrence

Migration 20261221164612 supersedes nearest-service matching for saved routes. One active saved_route_jobs row per organization and job is enforced by a partial unique index. Archive releases claims while retaining membership history. Save replaces claims in one transaction. The nominal route date identifies the recurring visit even after a move. A service uses the first matching run of its week or month. Biweekly service on weekly routes uses the opening week or its alternate. The first_run lower bound limits midseason additions. A published receipt prevents automatic backfill.

The shared outlook and deployment resolver holds unapproved agreement exceptions. A dispatcher can supply agreementOverrides for one run or approvals keyed by job and nominal date with actual dates on save. Membership records the approving actor, job timestamp and definition revision. A revision or job change expires approval. Review and save again to resume. Standing jobs use event dates. Same-day collisions, closed visits and edits still require review.

Migration 20261221165946 anchors new biweekly assignments to the first eligible week following assignment, preserves the alternate choice and checks for existing deployed work in the same service period. Editing a definition previews agreement exceptions again because a new revision will supersede previous consent.

The route_day_guards migration limits new one-time assignments to individual days and excludes retired visits from published move conflicts. An existing one-time template member may be retained or removed.

Published moves with confirmed out-of-agreement service append an event to the deployment result in `moveApprovals`. The event includes the approving user, timestamp, revision, original and moved dates and affected job and visit IDs. The original actor and request remain intact.

## Route value estimates

For each saved route, `saved_route_rates` replaces the live pre-tax visit
price with a per-visit or monthly rate per job. A monthly rate applies once
for any overlap of agreement and route dates, even without visits.
`saved_route_counts` replaces scheduled coverage per job and calendar month,
including explicit zero. Both follow membership through reorder and disappear
on removal. Current receipts replace projections. Moved visits count in the
service month and skips contribute nothing.

`saved_route_offers` stores one flat amount in cents or percentage with four
decimal places per exact inclusive month range. `saved_route_value_versions`
serializes edits independently of the route revision. The read RPC returns
up to twelve months per chunk. The write RPC applies a patch atomically
under the route lock, with null restoring defaults. No invoice or job changes.
