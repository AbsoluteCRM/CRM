# Design: bulk address routing and driver sizing (epic #123)

This is the **reference design** for the bulk routing epic (#123, parts
#117–#122). It is not a plan and has no status. Each PR builds from its own
plan file, written from [\_template.md](_template.md), which adopts the parts
of this design that it builds, restates them in full, and is audited and
approved before that PR starts. Once a plan adopts a part, that plan is the
authority for it; the PR that changes a part here updates this file in the
same commit.

| PR  | Issue(s)                 | Plan file                                       | Branch                      |
| --- | ------------------------ | ----------------------------------------------- | --------------------------- |
| 1   | #117, #118 (stops table) | [bulk-routing.md](bulk-routing.md)              | `feat/bulk-routing`         |
| 2   | #118                     | `bulk-routing-geocode.md` (written after PR 1)  | `feat/bulk-routing-geocode` |
| 3   | #119                     | `bulk-routing-sizing.md` (written after PR 2)   | `feat/bulk-routing-sizing`  |
| 4   | #120                     | `bulk-routing-results.md` (written after PR 3)  | `feat/bulk-routing-results` |
| 5   | #121                     | `bulk-routing-exports.md` (written after PR 4)  | `feat/bulk-routing-exports` |
| 6   | #122 (optional, later)   | `bulk-routing-assign.md` (after O1 is answered) | `feat/bulk-routing-assign`  |

What each PR ships:

| PR  | Ships                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Tables `route_plans`, `route_plan_stops`; upload in a Worker, column detection, preview, server validation; plan list and stops table      |
| 2   | Batch geocoding with progress, daily cap, approximate flags, pin drop and address fix                                                      |
| 3   | `route_plan_runs`; OSRM table, VROOM fleet solve, heuristic, sizing search, trusted runner; the inputs form and a summary table; IndexedDB |
| 4   | Results map, per-driver route list, run history and side-by-side compare                                                                   |
| 5   | CSV, xlsx and printed driver sheets; unmatched-rows report; re-upload into the same plan                                                   |
| 6   | Waits on O1. Final run stored, routes assigned to members or crews, names in exports                                                       |

PR 1 stands alone as "upload and review a list"; PR 2 as "see every stop
located"; PR 3 is the first that answers the headcount question; PR 4 and 5
make it usable for drivers.

The user's request, Eric's 7a–7e answers and how they are read, the decision
table (Q1–Q13), the open questions for Eric (the defaults batch B1–B8, the
process choices P1–P2, O1, O3, O4) and the defaults PR 1 builds (D1–D8, D18, D21, the plan date of D22) are
in [bulk-routing.md](bulk-routing.md). This file holds the rest.

## Goal of the epic

An office user (owner, admin, dispatcher) uploads a CSV or xlsx of
addresses, confirms which column is which, and gets a **route plan**: a
standalone, org-scoped list of stops that creates no clients, properties or
jobs. Every stop is geocoded in visible batches, and bad or approximate rows
are flagged for a fix. The user then enters a deadline window, minutes per
stop, vehicle capacity, an optional depot and an optional lunch break, and
the app answers "how many drivers, and which stops each": the smallest
driver count it finds that serves every reachable stop, split into balanced
routes, with stops it can't serve listed with a reason. Results show on a map
with a summary; the user can re-run with other inputs and compare runs; each
driver's list exports as CSV, xlsx or a printed sheet, and the rows that
couldn't be used come back as a file to fix and upload again. Assigning
routes to existing members or crews (#122) is designed last and waits on O1.

## Defaults for PRs 2–6

Numbers continue PR 1's (D1–D8 are in [bulk-routing.md](bulk-routing.md)).
Items marked **(B n)** are in the defaults batch Eric is asked to confirm.

- **D6 (rest) Caps** for later PRs, in `src/lib/route-plans/limits.ts`:
  - geocoding: 25 stops per `geocodeNext` call, 4 provider lookups at a
    time, and **5,000 provider lookups per organization per UTC day**
    (B2; cache hits are free), enforced through `geocode_usage` (D9);
  - runs: **one active run per organization** (partial unique index) and
    **50 runs per organization per rolling 24 hours** (B3); per server
    process at most 2 runs computing and 2 waiting (D14); 200 drivers at most
    (vroom-express `maxvehicles`).
- **D9 Geocoding (#118, PR 2).** Driven by the browser in batches, so no
  request runs long and nothing runs when nobody is watching: the plan page
  calls `routePlans.geocodeNext` in a loop while stops are pending and shows
  "412 of 1,000 located". Each call, in this order:
  1. claims up to 25 pending stops with
     `claim_route_plan_stops_for_geocoding` (`for update skip locked`, so two
     tabs never geocode the same stop; a claim older than 2 minutes is free
     to take again);
  2. probes the cache for all of them in one query
     (`lookupGeocodeCache(addresses)`, split out of
     `geocodeAddressCached`, which keeps its signature and callers);
  3. reserves provider lookups for the cache misses only, with
     `reserve_geocode_lookups` (it grants `0 … n`);
  4. looks up only as many misses as were granted (through the provider
     chain, then the cache write-back, as today), 4 at a time;
  5. writes each result to its stop under the user's session, and releases
     the misses that weren't granted back to `pending` (claim cleared).

  Closing the tab pauses; reopening resumes. A row that fails is `failed`
  with a reason and never blocks the others. When the grant is short, the
  response has `capped: true`, the loop stops, and the page says geocoding
  resumes after midnight UTC (shown in the organization's time). `fixStop`
  and `locateDepot` follow the same order for their one address: cache probe,
  reserve 1 on a miss, look up only if granted, otherwise "Today's address
  lookup limit is reached".

- **D10 Approximate locations (B5).** The property rule (ADR 0013):
  `locality` and `unknown` accuracy are stored but flagged "approximate".
  Approximate stops are **left out of runs by default**, each listed as
  "Location is only approximate", with a run option "Include approximate
  locations". Per stop the user can drop a pin on the map
  (`geocode_source = 'manual'`, which wins until the address changes) or edit
  the address, which re-geocodes it.
- **D11 Sizing method (7c, PR 3).** A search over the driver count N on one
  shared travel-time matrix. S is the number of servable stops after step 1.
  1. **Pre-checks** (pure, no solver). A stop is unservable, with that
     reason, when it has no usable location, its quantity is above capacity,
     its service time is longer than the window, or, with a depot, the drive
     from the depot plus service (plus the drive back when "Return to depot"
     is on) is longer than the window. With return off, the drive back is
     not counted.
  2. **Lower bound** L = the larger of ⌈total quantity ÷ capacity⌉ and
     ⌈total service time ÷ window length⌉, at least 1.
  3. **Upper bound.** Solve with M = min(200, S, max(2L, L + 10)) candidate
     vehicles, each with a fixed cost larger than any route's cost (VROOM
     `costs.fixed`), so the solver uses as few as it can. It uses U vehicles.
     - If no stop is unassigned, U is the upper bound.
     - If stops are unassigned and **U < M**, a vehicle was spare, so those
       stops can't be reached within the window by any driver: they become
       unservable ("Could not be reached within the window"), S drops, and
       U is the upper bound.
     - If stops are unassigned and **U = M** and M < min(200, S): set
       M = min(2M, 200, S) and solve again. Repeat until one of the cases
       above holds or M reaches min(200, S).
     - If stops are unassigned with **U = M = min(200, S)**: when M = S
       (one vehicle per stop), the unassigned stops are unreachable and
       become unservable as above; when M = 200 < S, they become unservable
       with "Needs more than 200 drivers", the answer is 200, the summary
       says "200 drivers serve X of Y stops; the rest need more than 200",
       and steps 4–5 are skipped.
     - Each of these solves counts against the run's solve cap. From the
       smallest first M (11, when S ≥ 11) to 200 takes at most 6 solves (11, 22, 44, 88, 176, 200).
  4. **Binary search** on [L, U − 1] with exactly N vehicles and no fixed
     cost: N is feasible when every servable stop is assigned. The smallest
     feasible N found is the answer N\*. VROOM is a heuristic, so
     feasibility isn't strictly monotonic; the search keeps the best
     feasible solution it has seen and says the count is "the smallest found"
     rather than proven.
  5. **Balance**: one more solve with N\* vehicles and `max_tasks` =
     ⌈S ÷ N\*⌉ + max(1, 10% of that). If that leaves a stop unassigned, the
     step 4 solution is used and the summary says the routes couldn't be
     evened out.
  - Limits: each solve passes VROOM `options.l` (30 s for steps 3–4, 60 s for
    step 5) and `x: 3` for the search steps; the HTTP timeout is `l` + 60 s.
    A run has an 8-minute deadline, counted from when it starts running (not
    from when it was queued, D14), and at most **12 solves**, of which the
    last is kept for step 5. When the deadline or the cap stops step 3 or 4,
    the run returns the best feasible result so far (U from step 3 at worst)
    with "Search stopped early; fewer drivers may be possible", and step 5
    runs if a solve remains.
  - **Stopped in step 3 with stops still unassigned** (U = M, no feasible
    result yet): the run succeeds with the last step-3 solution as a
    partial answer, not a count. Its summary says "At least M drivers are
    needed; the search stopped before it could place every stop", the
    unplaced stops are listed as "Not placed: the search stopped early"
    (not unservable, since more drivers might reach them), the run's
    `note` says so, and steps 4–5 are skipped. If the deadline ends the
    first solve before it returns anything, the run fails with "The route
    calculator ran out of time; try fewer stops or a longer limit". Worst case: 6 upper-bound solves, then the
    binary search gets 5 of the 8 it would need on [1, 199], which the note
    covers; a typical plan needs 1 upper-bound solve and 3–5 search solves.
- **D12 Matrix and open routes (PR 3).** VROOM needs a `start` or an `end`
  on every vehicle, so "no depot" (Q4) can't be sent as plain coordinates.
  The run therefore fetches one duration and distance matrix from OSRM's
  `table` service (new `table()` in `src/server/optimizer/osrm.ts`) and
  sends VROOM custom `matrices` with `location_index` on every job. Without a
  depot it adds one synthetic row and column of zeros and uses it as each
  vehicle's `start_index` and `end_index`, so a route starts at its first
  stop and ends at its last. With a depot, `start_index` is the depot and
  `end_index` is the depot when "Return to depot" is on (the default). The
  same matrix serves every solve in the search, so OSRM is called once per
  run instead of once per solve.
  - `table` is a GET request. Coordinates are sent as `polyline6(…)`, which
    is shorter than plain `lon,lat;…` pairs; 1,002 points still make a URL
    of roughly 10–20 KB. The ops doc calls osrm-routed directly on the
    private network; it gains a note that any proxy put in front of OSRM must
    accept request lines of at least 32 KB (nginx's default buffers answer
    414 for this).
  - Road polylines come afterward from OSRM `route` per driver, in chunks of
    100 points (`OSRM_MAX_POINTS`), and the totals come from the matrix.
  - The self-hosted solver needs three config changes, recorded in
    `docs/ops/optimizer.md`: OSRM `--max-table-size` from 1000 to at least
    1,002 (6,000 to leave room), vroom-express `limit` from `1mb` to `32mb`
    (a 1,001² duration-plus-distance matrix is about 13 MB of JSON), and
    `maxlocations` stays 1,000 until the cap rises.
  - For 5,000+ stops the JSON matrix (about 300 MB) is not viable: that
    needs VROOM run as a library or CLI beside the app, or a router VROOM
    queries itself plus a real depot. The design says so and builds nothing
    for it.
- **D13 Without VROOM (PR 3).** When `OPTIMIZER_PROVIDER` is `none` (today's
  default) the same search runs on a deterministic in-process heuristic
  (`src/server/optimizer/heuristic-fleet.ts`): a sweep by angle around the
  depot (or the stops' centroid), then nearest-neighbour filling of each
  vehicle under the window, capacity, `max_tasks` and break, and 2-opt per
  route. It uses the OSRM matrix when `OSRM_URL` is set and otherwise
  straight-line distance × 1.3 at 35 km/h. Results say "Estimate:
  straight-line distances" (or "Estimate: road times, simple ordering") on
  the screen and in exports, and the run's `method` is `estimate`. The fake
  optimizer's fleet solve uses the same heuristic with fixed speed, so tests
  are deterministic and need no solver.
- **D14 Runs (PR 3).** Asynchronous, as ADR 0016's are:
  `routePlans.runs.start` returns a `queued` run at once and the page polls
  `runs.status` every 2 s. A `route_plan_runs` row records every run that
  was accepted, including failures and cancels (#119), with its inputs,
  method, provider, counts, totals, error and timings, and **no locations
  and no routes**.
  - **Queue**: per server process, at most 2 runs compute at once and 2 wait.
    When both are full, `runs.start` answers TOO_MANY_REQUESTS ("The route
    calculator is busy; try again in a few minutes") before inserting a row,
    so a refused request is not a run. A waiting run waits for at most one
    running run (≤ 8 minutes plus the polyline step).
  - **Start and finish are conditional**: the runner moves a run to
    `running` with `update … set status = 'running', started_at = now()
where id = … and status = 'queued'`, and skips it if no row changed
    (cancelled or failed as stale meanwhile). The 8-minute deadline starts
    there. It writes the outcome with `… where id = … and status =
'running'`; if no row changed, the result is dropped.
  - **Stale runs**: before inserting, `startRoutePlanRun` fails the
    organization's `running` run whose `started_at` is over 15 minutes old,
    or `queued` run whose `created_at` is over 20 minutes old ("The server
    stopped before this run finished"), as ADR 0016's runner does.
  - **Cancel**: `optimization_status` has no `cancelled` value, and the enum
    is shared with Route Builder, so it isn't extended. A cancel sets
    `status = 'failed'`, `error = 'Cancelled'`, `cancelled_at = now()` and
    `cancelled_by` (the caller), only while the run is `queued` or
    `running`, and aborts the in-process work. The UI shows a run with
    `cancelled_at` as "Cancelled", not as a failure.
  - **Result store**: the computed result is held in the server process's
    memory for 30 minutes (at most 20 results, least recently used dropped
    first) until the browser fetches it with `runs.result` and keeps it in
    IndexedDB (7d). `runs.result` first reads the run row through RLS, so
    only office staff of that organization get it. If the process restarted
    or the 30 minutes passed, the page says "This result is no longer on the
    server; run it again".
  - Request and response payloads are not stored (they hold non-client
    addresses' coordinates); Sentry spans carry counts only.
- **D15 Lunch break (7e, PR 3).** Off by default. When on: one break per
  driver, default 30 minutes, starting between 11:30 and 13:30 (all
  editable; 15–90 minutes; the earliest start must fall inside the window).
  Sent as a VROOM vehicle `break`; the heuristic inserts it at the first stop
  boundary inside its window. No maximum shift length: the window is the only
  time limit.
- **D16 Depot (PR 3).** One optional address, picked with the existing
  `AddressAutocomplete` (Geoapify suggestions with coordinates) or geocoded
  through `routePlans.locateDepot` (D9's order). "Return to depot at the
  end" defaults on. The depot is an input of each run, kept with the run in
  IndexedDB and in the plan's saved defaults; the run row records only
  `has_depot` and `returns_to_depot`.
- **D17 IndexedDB retention (7d, PR 3; B6).** Database
  `absolutecrm-route-plans`, store `runs` keyed by run id with an index on
  (user id, organization id, plan id, created at). Kept per signed-in user,
  organization and plan: the **10 most recent runs per plan**, none older
  than **30 days** (pruned each time the plan opens and after each new run).
  - **Cleared on any change of user**: `runs-store.ts` exports
    `clearAllRuns()`, and `AuthProvider` in
    `src/integrations/auth/context.tsx` calls it from the callback it passes
    to `createUserChangeTracker` (`src/integrations/auth/user-change.ts`),
    beside `queryClient.clear()`. That callback fires on sign-out, on signing
    in as someone else, and when a session ends without a sign-out (the next
    lookup returns no user). `applyUser` also calls it when the first lookup
    on page load finds no user, which the tracker doesn't report, so a
    session that expired while the browser was closed leaves nothing behind.
    On open, the store also deletes runs saved under any other user id.
  - **Pruned when access goes away**: when the organization context loads
    the user's memberships, runs for organizations the user no longer
    belongs to are deleted; when the plan list loads, runs for plans not in
    it are deleted (plans deleted on another device); a plan page that gets
    NOT_FOUND deletes that plan's runs.
  - Other devices and other staff see the plan, its stops and its run log
    (counts, inputs, status), but must run it again to see routes. If
    IndexedDB is unavailable (private windows in some browsers), results
    stay in memory for the session and the page says so.
- **D19 Re-upload (#121, PR 5; B7).** The unmatched-rows report has the
  plan's original columns, then `reason`, then `plan_row` (the stop's row
  number in the plan). "Add rows from a file" on a plan accepts a file whose
  headers, apart from `reason` and `plan_row`, equal the plan's stored
  headers; otherwise it says "These columns differ from this plan's file;
  start a new plan". A row with a `plan_row` that names a stop in this plan
  replaces that stop (same row number, new values, geocoding reset); other
  rows are added at the end. So fixed rows go back into the **same plan**.
  The CSV report's formula guard (D20) is undone on the way back in by PR 1's
  `rows.ts` (an apostrophe at a cell's first position, followed by `=`,
  `+`, `-`, `@`, tab, CR or LF, is dropped, from any source; `raw_values`
  keeps the cell as it was); the xlsx report needs no guard, and the UI recommends it for
  round trips.
- **D20 Exports (#121, PR 5).** Built in the browser from the plan's stops
  and the selected run in IndexedDB; no server export endpoint.
  - Per driver: CSV (UTF-8 with BOM and CRLF, which Excel, Sheets and
    Numbers all open correctly) and xlsx; columns Sequence, Address, Unit,
    City, Postal code, Quantity, Notes, Planned arrival (organization time,
    `h:mm a`), Drive from previous (min).
  - **CSV formula guard**: papaparse's `escapeFormulae: true` uses
    `/^[=+\-@\t\r].*$/` (5.7.1 source), whose `.` and `$` don't cross a line
    break, so a cell such as `=HYPERLINK(…)` followed by a newline is not
    escaped. The export passes its own RegExp, `escapeFormulae:
/^[=+\-@\t\r\n]/`, which papaparse accepts (it uses any `RegExp` given)
    and which matches on the first character alone; matching cells get a
    leading `'` and are quoted.
  - xlsx cells are written as strings (never formulas), so they need no
    guard.
  - "All drivers": one xlsx workbook with a Summary sheet and one sheet per
    driver ("Driver 1", … ; with #122, the assignee's name, cut to Excel's
    31 characters and made unique), and one CSV with a Driver column. No zip
    of CSVs.
  - Printable: "Print driver sheets" renders a print-only view (one page per
    driver, `break-after: page`, the stop table and a header with totals)
    and calls `window.print()`. No PDF library.
  - Unmatched rows: CSV and xlsx, as in D19, covering invalid, excluded
    (duplicates), failed and approximate-and-left-out stops, and, when a run
    is selected, its unservable stops with the run's reason.
  - `write-excel-file` moves from PR 1's devDependencies to dependencies
    (same exact pin) and is used through `write-excel-file/browser`, which
    imports only `fflate`.
- **D22 (rest) Time (PR 3).** Window times, the break and planned arrivals
  are wall-clock times on the plan's date in `organizations.timezone`,
  converted with a tested `zonedEpoch(date, 'HH:mm', timeZone)` helper
  (`Intl`, DST-safe). The window ends after it starts, on the same day.
- **D23 Run inputs (PR 3).** Window start and end (default 09:00–17:00),
  default minutes per stop (default 3, 0–240), capacity (optional,
  1–100,000; when blank there is no capacity limit; stops with no quantity
  column count 1), depot (D16), lunch break (D15), "Include approximate
  locations" (D10). The last-used inputs, depot included, are saved on the
  plan (`run_defaults`) so the form opens as it was left; the plan already
  holds stop locations, so this adds nothing new to it.

## Assumptions for PRs 2–6

| Assumption                                                                                                                                                                                | User-confirmed?                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| VROOM accepts custom `matrices` with `location_index`, `start_index`/`end_index`, `costs.fixed`, `max_tasks`, `breaks`, `delivery`/`capacity` (VROOM `docs/API.md`, v1.14 in the ops doc) | no (docs, not run here)             |
| vroom-express honours request `options.l` and `options.x` when `override` allows them; the ops doc sets `override: true` (vroom-express `src/index.js`, `config.yml`)                     | no (source read, not run)           |
| A zero row and column for a synthetic start location gives open routes that start at the first stop                                                                                       | no (standard technique, not run)    |
| OSRM accepts `polyline6(…)` coordinates on `table`, and osrm-routed takes a request line of about 20 KB                                                                                   | no (OSRM HTTP docs, not run)        |
| A 1,000-stop solve at `x: 3`, `l: 30` finishes in under a minute on 4 threads; the whole search within 8 minutes                                                                          | no (estimate; measured per O3)      |
| The app runs as one long-lived Nitro process, so in-process background runs and the 30-minute result cache work (as ADR 0016 assumes)                                                     | yes (ADR 0016, hosting Eric's call) |
| PostgREST returns at most 1,000 rows per request here, so the run reads stops in pages of 500                                                                                             | no (Supabase default)               |
| Office staff losing results on another device (D17) is acceptable, as the cost of 7d                                                                                                      | no (follows from 7d; O1 covers it)  |

## Schema for PRs 2, 3 and 6

Conventions as in PR 1's plan. Every new table starts with `revoke all on …
from anon, authenticated` and then grants what it needs, as `geocode_cache`
does, so its access doesn't depend on the default privileges (which leave
`authenticated` SELECT and DELETE on new tables).

**PR 2, migration `route_plan_geocoding`:**

- `public.claim_route_plan_stops_for_geocoding(p_organization_id,
p_plan_id, p_limit integer)`: `security invoker`, office check, `p_limit`
  1–25; selects stops with `geocode_status = 'pending'` or `claimed` with
  `geocode_claimed_at < now() - interval '2 minutes'`, in row order,
  `for update skip locked`, sets them `claimed` with `geocode_claimed_at =
now()`, and returns their ids and address fields. Revoked from `public`,
  `anon`, `service_role`; execute to `authenticated`.
- `geocode_usage`: `organization_id uuid not null` (FK, cascade), `day date
not null`, `lookups integer not null default 0`, primary key
  `(organization_id, day)`. RLS on, **no policies**, and `revoke all on
public.geocode_usage from anon, authenticated` (service role only, like
  `geocode_cache`).
- `public.reserve_geocode_lookups(p_organization_id uuid, p_requested
integer, p_daily_limit integer) returns integer`: `security invoker`,
  executable by `service_role` only (revoked from `public`, `anon`,
  `authenticated`), like `apply_optimization_results`. Upserts today's row
  (UTC) and grants `least(p_requested, p_daily_limit - lookups)` (never
  below 0) atomically. Called only from the trusted geocode helper with
  `ctx.organizationId`, after the procedure's membership check.

**PR 3, migration `route_plan_runs`:**

- `route_plan_runs`: `plan_id uuid` (nullable), FK `(organization_id,
plan_id) → route_plans (organization_id, id) on delete set null
(plan_id)` (Postgres 15+ column list); `requested_by uuid` (FK
  `auth.users`, set null); `status optimization_status not null default
'queued'` (the existing enum); `method text not null` (`vroom` |
  `estimate`); `provider text not null`; `inputs jsonb not null` (window,
  minutes, capacity, break, flags; **no coordinates**; ≤ 4 KB);
  `stops_version integer not null`; `stop_count`, `servable_count`,
  `driver_count`, `unserved_count integer`; `total_distance_m`,
  `total_duration_s bigint`; `finish_at timestamptz`; `note text` (≤ 500,
  e.g. "stopped early"); `error text` (≤ 500); `started_at`, `finished_at`;
  `cancelled_at timestamptz`, `cancelled_by uuid` (FK `auth.users`, set
  null), with a check that `cancelled_at` is set only when `status =
'failed'`. Indexes: `(organization_id, plan_id, created_at desc)`,
  `(organization_id, created_at)` (daily count), and the partial unique
  index `route_plan_runs_one_active_idx on (organization_id) where status in
('queued', 'running')`.
  - Grants: `revoke all on public.route_plan_runs from anon,
authenticated`, then `grant select on public.route_plan_runs to
authenticated`. No DELETE, so deleting run rows can't reset the daily
    count. Policy: office select. The trusted runner writes every row with
    the service role.

**PR 6, migration `route_plan_routes`** (after O1): designed in its plan.

Each migration updates `docs/database/tables/route-plans.md`, the README's
domain and migration tables, and `erd.md`; PR 3 updates ADR 0021.

## Server for PRs 2–3

- `src/server/trusted/geocode-cache.ts` (PR 2): `lookupGeocodeCache` and
  `geocodeAndCache` split out of `geocodeAddressCached`, which keeps its
  signature and behaviour and calls the two.
- `src/server/trusted/geocode-usage.ts` (PR 2):
  `reserveGeocodeLookups(orgId, n)` with the service-role client; on any
  failure it grants 0 (fail closed).
- `src/server/route-plans/geocode-batch.ts` (PR 2): D9's five steps; writes
  results through `ctx.supabase` (filtered by org, plan, id and
  `geocode_status = 'claimed'`); returns counts. A Sentry span with counts
  only.
- `src/server/optimizer/` (PR 3):
  - `types.ts`: `FleetRequest` (`stops` with matrix index, service seconds,
    quantity; `vehicles` count; shared `startIndex`/`endIndex` or none; time
    window; optional capacity, `maxTasks`, break, fixed cost; `matrix`
    durations and distances as `Int32Array[]`) and `FleetResult` (routes
    with ordered steps, arrival, travel, break position, load; unassigned
    stop ids). `Optimizer` gains optional `solveFleet` and `table`. The
    existing `optimize` and its types are unchanged.
  - `osrm.ts`: `table(points)` → durations and distances (one request,
    `annotations=duration,distance`, `polyline6` coordinates, ≤
    `OSRM_MAX_TABLE` = 1,002 points); `legs` gains chunking over 100 points
    for long driver routes.
  - `vroom.ts`: `buildVroomFleetRequest` / `parseVroomFleetResponse`
    (custom `matrices.car`, `location_index`, `start_index`/`end_index`,
    `capacity`/`delivery`, `max_tasks`, `breaks`, `costs.fixed`,
    `options: { l, x, g: false }`), with the same id remapping and
    validation as today's adapter.
  - `heuristic-fleet.ts`: D13. Pure and deterministic.
  - `fake.ts`: `solveFleet` (the heuristic at fixed speed) and `table`
    (haversine × 1.3), recording requests like `optimize` does.
  - `sizing.ts`: D11's search, pure apart from the solver it is given;
    returns N\*, the routes, unservable stops with reasons, a `note`, and
    the solve count. Reports progress through a callback.
  - `index.ts`: `getFleetSolver()` returns `{ method: 'vroom', … }` when
    VROOM is configured (and needs `OSRM_URL` for the matrix; without it the
    method is `estimate`, with a reason), else the heuristic.
- `src/server/trusted/route-plan-runner.ts` (PR 3): modelled on
  `optimization-runner.ts`. `startRoutePlanRun` re-checks the caller's
  active office membership with the service-role client (with #142:
  `resolveMemberPermissions` and `routes.manage`); checks the process queue
  (D14); fails a stale active run (D14); checks the daily count (50); inserts
  the run (`queued`; `23505` on the active-run index becomes CONFLICT "A
  sizing run is already in progress for this company"); queues the work;
  moves it to `running` conditionally and runs `sizing.ts` under an
  8-minute `AbortSignal`; fetches polylines; writes the outcome
  conditionally; and stores the result in
  `src/server/route-plans/result-store.ts` (an LRU map: 30 minutes, 20
  entries, keyed by run id, holding the organization id too).
  `cancelRoutePlanRun(runId, orgId, userId)` records the cancel (D14) and
  aborts. `settled()` for tests. Unexpected errors go to Sentry and the run
  fails with "The routes could not be calculated."; `OptimizerError`
  messages are shown as they are (they hold no URLs or coordinates).
- `scripts/route-plans/measure-sizing.ts` (PR 3, for O3): generates 1,000
  points on Calgary roads (seeded random points in the city's bounding box,
  snapped with OSRM `nearest`), runs `sizing.ts` against `VROOM_URL` and
  `OSRM_URL`, and prints the solve count, each solve's time and the total.
  It reads nothing from the database and stores nothing.

## Procedures for PRs 2–5

Same rules as PR 1's (`requireOrgPermission('manageJobs')`, office roles,
another organization's ids are NOT_FOUND).

| Procedure (PR)               | Input                                                              | Output                                                                                         |
| ---------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `routePlans.geocodeNext` (2) | `planId`                                                           | `{ processed, pending, done, failed, approximate, capped: boolean }`                           |
| `routePlans.fixStop` (2)     | `stopId`, address fields, `quantity?`, `serviceMinutes?`, `notes?` | The stop, re-validated server-side and geocoded at once (D9's order)                           |
| `routePlans.pinStop` (2)     | `stopId`, `lat`, `lon`                                             | The stop (`manual`, `done`)                                                                    |
| `routePlans.locateDepot` (3) | address fields or a single line                                    | `{ lat, lon, accuracy, label }` or null (no write; a cache miss reserves 1 from the daily cap) |
| `routePlans.solverInfo` (3)  | –                                                                  | `{ method: 'vroom' \| 'estimate', reason }`, no URLs                                           |
| `routePlans.runs.start` (3)  | `planId`, `inputs` (D23, zod in `inputs.ts`)                       | The run row (`queued`); saves `run_defaults`. TOO_MANY_REQUESTS when the queue is full         |
| `routePlans.runs.status` (3) | `runId`                                                            | Run row plus in-memory progress (`phase`, `solves`)                                            |
| `routePlans.runs.result` (3) | `runId`                                                            | The result, or `{ expired: true }`                                                             |
| `routePlans.runs.cancel` (3) | `runId`                                                            | Run row (cancelled, D14)                                                                       |
| `routePlans.runs.list` (3)   | `planId`, `limit` ≤ 50                                             | Run rows, newest first                                                                         |

- `runs.start` reads stops in pages of 500 (`import_status = 'ok'`,
  located), builds the run's stop list and pre-check exclusions, then calls
  the trusted runner with the inputs, the stops and the organization's time
  zone. Locations go to the runner in memory only.
- `runs.status`, `runs.result` and `runs.cancel` first read the run row
  through `ctx.supabase` with the organization filter; a missing row is
  NOT_FOUND, so another organization's run id reveals nothing.
- PR 5's "Add rows from a file" reuses `appendRows` (a `ready` plan with
  matching headers) and updates stops named by `plan_row` in place.

## Routes and UI for PRs 2–5

| Route                         | Screen                                                                                                                                                                                                                                                          | States                                                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `/route-plans/$planId` (2)    | Geocoding progress bar; per-stop "Fix address" and "Place on map"                                                                                                                                                                                               | geocoding, paused at the daily cap, populated                                                                                              |
| `/route-plans/$planId` (3)    | "Size the team" panel: window, minutes per stop, capacity, depot (autocomplete), return to depot, lunch break, include approximate; solver line ("Road times by VROOM" or the estimate reason); Run                                                             | idle, invalid inputs, busy (queue full), queued, running (phase, solves), succeeded (summary), failed (message), cancelled, result expired |
| `/route-plans/$planId` (3, 4) | Results: headline (drivers needed, unserved, latest finish, total drive), driver list (stops, packages, drive time, distance, finish), unserved list with reasons; map (PR 4) with one colour per driver, selected driver's numbered stops, others faded, depot | no run, stale (stops changed since the run), populated, estimate badge                                                                     |
| `/route-plans/$planId` (4)    | Run history (from IndexedDB, plus server run log entries not on this device marked "run on another device"); pick up to 3 to compare side by side: inputs and headline numbers                                                                                  | none, one, compare                                                                                                                         |
| `/route-plans/$planId` (5)    | Export menu per driver and for all; "Download rows that couldn't be used"; "Add rows from a file"; print view                                                                                                                                                   | no run (only the unmatched report), populated                                                                                              |

- Components: `GeocodeProgress`, `StopFixDialog`, `SizingForm`, `RunStatus`,
  `RunSummary`, `DriverList`, `PlanMap`, `RunCompare`, `ExportMenu`,
  `PrintSheets`; hooks `useGeocodeLoop`, `useSizingRun`, `runs-store.ts`
  (`idb`, D17), `exports.ts` (pure builders for CSV rows, xlsx sheets, the
  unmatched report).
- `src/components/map/PinDropControl.tsx` (PR 2): click the map to place a
  pin, built on `MapView`'s `onReady`; stories with a `play` test. If
  `MapView` itself must change, the route builder stories (PR #145's file)
  run too.
- Colours: a 12-colour palette from the existing route colours, repeated
  with the driver number on every pin beyond 12.

## Acceptance criteria for PRs 2–5

4. (#118) A 1,000-row plan geocodes in batches with a progress bar and no
   request longer than about 20 s; closing and reopening the page resumes; a
   failing row doesn't stop the rest; two tabs never geocode the same stop;
   the daily cap pauses with a message, and no provider lookup happens
   without a grant (a test with a grant of 0 makes no provider call).
5. (#118) Approximate stops are flagged; a dropped pin or fixed address makes
   a stop usable and the pin survives until the address changes.
6. (#119) With the fake solver, deterministic tests cover: the window binds
   (N rises as the window shrinks), capacity binds (N = ⌈quantity ÷
   capacity⌉ when travel is trivial), depot vs no depot (open routes start at
   their first stop), return to depot on vs off in the pre-check, unservable
   stops (too far, quantity over capacity, service longer than the window,
   no location), the upper bound doubling while U = M (a travel-heavy plan
   whose first M is too small reports the right N and no unservable stops),
   the 200-driver ceiling, the lunch break, the balance step, and the
   deadline and the solve cap cutting the search short, in step 4 (best
   feasible result with the note) and in step 3 with stops unassigned
   ("At least M drivers", stops "Not placed", no unservable stops added).
7. (#119) Every accepted run, including failed and cancelled ones, has a
   `route_plan_runs` row with no coordinates in it; a cancelled run shows as
   cancelled; a queue-full refusal creates no row.
8. (#119) A 1,000-stop plan sizes within 8 minutes on the self-hosted VROOM
   and OSRM set up as `docs/ops/optimizer.md`'s docker-compose describes
   (the Alberta extract from Geofabrik, prepared with the MLD pipeline, VROOM
   v1.14.0, and D12's three config changes), measured with
   `scripts/route-plans/measure-sizing.ts` and recorded in ADR 0021 and the
   PR. Agents here can't run Docker, so this depends on O3. The estimate
   path's timing does not satisfy it; without the measurement or Eric's
   logged waiver, PR 3 leaves #119's "1,000-stop POC" box open.
9. (#120) The map shows every driver's route in its own colour with road
   polylines when OSRM is set; changing inputs and re-running keeps earlier
   runs to compare; reload keeps the last 10 runs; sign-out, a user change
   and an expired session clear them.
10. (#121) Per-driver CSV and xlsx and the all-drivers workbook open cleanly
    in Excel, Google Sheets and Numbers (checked by hand, noted in the PR).
    In the CSV, a cell starting with `=`, `+`, `-`, `@`, tab, CR or LF exports
    with a leading apostrophe, including multi-line cells such as
    `=HYPERLINK("x")` followed by a line break and more text, and a cell
    whose first character is a line break; the unmatched-rows file (CSV or
    xlsx), fixed and uploaded, replaces those rows in the same plan with
    their original text (no added apostrophes).

## Unhappy paths for PRs 2–5

- **Geocoder down or no key**: rows end `failed` ("Could not find this
  address"); the page offers "Try failed rows again" (sets them `pending`).
- **Daily geocoding cap reached**: misses that weren't granted go back to
  `pending` with no provider call; the loop stops; the page says when it
  resumes.
- **Tab closed during geocoding**: claimed rows become claimable after
  2 minutes.
- **Address fixed after a run**: `stops_version` changes; the results show
  "Stops changed since this run" and exports warn.
- **No servable stops** (all invalid, failed or approximate-and-excluded):
  Run is disabled with the reason.
- **Travel-heavy plan whose first upper bound is too small**: D11 step 3
  doubles M while every vehicle is used and stops are unassigned, so no
  reachable stop is marked unservable for lack of vehicles.
- **Even 200 drivers can't serve some stops**: those stops are unservable
  with "Needs more than 200 drivers"; the rest are routed with 200; the
  summary says so.
- **Solver unreachable, slow, or malformed reply mid-search**: if a feasible
  solution exists, it is returned with a note; otherwise the run fails with
  the `OptimizerError` message. The matrix call failing ends the run failed
  ("The road network service could not be reached") unless the method is
  the straight-line estimate.
- **Another run already active for the organization**: CONFLICT with a
  plain message; the UI shows the active run's plan.
- **Queue full on this server**: TOO_MANY_REQUESTS, no run row; the UI says
  to try again in a few minutes.
- **Cancel races the finish**: both writes are conditional on the status, so
  exactly one wins; a result that loses is dropped.
- **Server restarted mid-run**: the run row stays active until the stale
  check (15 minutes running, 20 queued) fails it on the organization's next
  start; the page shows it as failed after its own polls time out; the
  result store is empty, so `runs.result` says expired.
- **Result fetched on another device**: the run log lists it as "run on
  another device"; this device shows inputs and counts only.
- **IndexedDB unavailable or full**: the result is kept in memory for the
  session with a notice; a quota error drops the oldest stored runs first.
- **Plan deleted while a run is computing**: the run finishes or fails
  normally; its `plan_id` becomes null; the result store drops it at expiry.

## Ops notes (ADR 0021 and `docs/ops/optimizer.md`)

- **O2, solver config**: road-time sizing for a 1,000-stop plan needs D12's
  three config changes on the self-hosted VROOM/OSRM. Hosting is Eric's call
  (ADR 0016); until it changes, runs use the estimate (D13) and say so.
- **Shared provider keys**: `MAPTILER_API_KEY` (server geocoding) and the
  map tile key (`VITE_MAP_API_KEY`, ADR 0014) belong to one MapTiler account
  that every organization shares. The per-organization daily cap (B2)
  bounds one organization, not the account's total: N organizations can use
  N × 5,000 lookups a day, and route plan maps load tiles for every stop.
  ADR 0021 and the ops doc say so and say to watch the account's usage; a
  global daily ceiling in `reserve_geocode_lookups` is the fix if it bites,
  and is not built now.
- **OSRM request length**: D12's note on proxies in front of OSRM.

## Out of scope for the epic

- Creating clients, properties or jobs from stops (#123 non-goal; the stop
  shape keeps it possible).
- Hiring or HR workflows; live tracking; proof of delivery (#123).
- Per-stop arrival windows, multiple depots, mixed vehicle types, multi-day
  plans, a maximum shift length (7e "no").
- Over 1,000 stops per plan; the 5,000+ path is described in D12 only.
- Storing uploaded files.
- Sharing what-if results between devices (7d), unless O1 adds the final run.
- Changing Route Builder's optimizer path or fixing its pre-existing
  no-start/no-end case.
- Hosting the solver (O2).
