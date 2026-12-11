# Plan: Bulk address routing and driver sizing (route plans)

- **Slug / branch**: `bulk-routing` / `feat/bulk-routing` (this plan and
  PR 1); later PRs get their own branches, see [PR split](#pr-split)
- **Tier**: full (new tables, RLS, trusted server code, tRPC, routes, UI),
  across six PRs
- **Status**: draft
- **Confidence**: 85%. Eric settled the five questions the epic left open
  (7a–7e, below), and the repo facts are verified (optimizer and geocoding
  modules, the remote's migrations, the vroom-express and OSRM limits in
  `docs/ops/optimizer.md`). What keeps this under 95%: about 25 agent
  defaults (caps, retention, the sizing search's limits, duplicate handling,
  re-upload rules) that Eric hasn't seen; one open question that changes
  PR 6 (whether the final run is stored on the server); and three solver
  behaviours that are documented but not run here (custom matrices with a
  zero-cost dummy location for open routes, the per-request `l` time limit,
  and how long a 1,000-stop solve takes on the self-hosted VROOM).
- **Plan-mode file**: none (written in a worktree session; Eric approves this
  file in the PR review)

## Original request

The epic is issue #123 with parts #117–#122 (read in full, with their
comments, on 2026-12-11; no issue has comments). The problem statement, from
#123:

> Some jobs are one-off batches of addresses rather than CRM clients. For
> example: "I have 300 houses all over the city to drop packages at. How many
> drivers do I need, and how many houses should each one get, so everything
> is done by 5pm?" Today the user has to work that out by hand.

Eric's answers to the epic's open questions, verbatim:

> 7a: Parse in browser, validate on server I'd guess use a seperate thread
> for it. 7b: Up to you. 7c: Up to you. 7d: keep in browser via IndexDB or
> something, retention up to you. 7e: Yes, no.

**How this plan reads them** (the coordinator confirmed this reading; the PR
says it so Eric can correct it):

- **7a**: the uploaded file is parsed in the browser in a Web Worker (the
  "separate thread"). Only the parsed rows go to the server, which validates
  them again (zod, size caps) before storing them. The file itself never
  leaves the browser.
- **7b**: the CSV/xlsx libraries are the agent's call (see D2).
- **7c**: the sizing method is the agent's call (see D11–D14).
- **7d**: what-if runs (the computed routes) are kept in the browser in
  IndexedDB, not in the database. Retention is the agent's call (see D17).
- **7e**: yes to a lunch break option; no to a maximum shift length beyond
  the deadline window.

## Goal

An office user (owner, admin, dispatcher) uploads a CSV or xlsx of
addresses, confirms which column is which, and gets a **route plan**: a
standalone, org-scoped list of stops that creates no clients, properties or
jobs. Every stop is geocoded in visible batches, and bad or approximate rows
are flagged for a fix. The user then enters a deadline window, minutes per
stop, vehicle capacity, an optional depot and an optional lunch break, and
the app answers "how many drivers, and which stops each": the smallest
driver count that serves every reachable stop, split into balanced routes,
with stops it can't serve listed with a reason. Results show on a map with a
summary; the user can re-run with other inputs and compare runs; each
driver's list exports as CSV, xlsx or a printed sheet, and the rows that
couldn't be used come back as a file to fix and upload again. Assigning
routes to existing members or crews (#122) is planned last and waits on one
answer from Eric.

In scope: everything in #117–#121, the design for #122, and the docs, tests
and design record for each. Out of scope: see [Out of scope](#out-of-scope).

## Decisions

| #   | Question                         | Answer (user's words or a faithful summary)                                                                                                                                    |
| --- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q1  | Data model (#123 decision 1)     | A standalone route plan with its own stops. It does not create clients, properties or jobs. Keep the stop shape close to properties so converting later stays possible.        |
| Q2  | Sizing inputs (#123 decision 2)  | Deadline window; time per stop (a default, plus an optional per-row column); vehicle capacity.                                                                                 |
| Q3  | Drivers (#123 decision 3)        | Calculate a headcount N and N balanced routes. Assigning existing members or crews is optional.                                                                                |
| Q4  | Depot (#123 decision 4)          | Optional. Without one, a route starts at its first stop.                                                                                                                       |
| Q5  | Column mapping (#123 decision 5) | Auto-detect from headers, show a preview, let the user confirm or fix it.                                                                                                      |
| Q6  | Outputs (#123 decision 6)        | Map and summary; per-driver export (CSV, xlsx, printable); what-if re-runs; unmatched-rows report.                                                                             |
| Q7  | Scale (#123 decision 7)          | Cap uploads at about 1,000 rows for now; the design must not block 5,000+ (batched geocoding with progress, longer optimizer runs).                                            |
| Q8  | 7a: where to parse               | "Parse in browser, validate on server … use a seperate thread for it." Parse in a Web Worker; the server validates the rows again.                                             |
| Q9  | 7b: which library                | "Up to you." See D2.                                                                                                                                                           |
| Q10 | 7c: sizing method                | "Up to you." See D11–D14.                                                                                                                                                      |
| Q11 | 7d: what-if runs                 | "keep in browser via IndexDB or something, retention up to you." Results live in IndexedDB; see D17.                                                                           |
| Q12 | 7e: lunch break / max shift      | "Yes, no." A lunch break option; no maximum shift length beyond the window.                                                                                                    |
| Q13 | Build on existing code           | Reuse the optimizer (ADR 0016: `src/server/optimizer`, VROOM + OSRM, `OPTIMIZER_PROVIDER`) and geocoding (ADR 0013: `src/server/geo`, `geocode_cache`) (#123, from the brief). |

Agent defaults (Eric may veto any of them):

- **D1 Names.** Tables `route_plans`, `route_plan_stops`, `route_plan_runs`
  and `geocode_usage`; tRPC router `routePlans`; pages `/route-plans` and
  `/route-plans/$planId`; design record `docs/route-plans/`; table doc
  `docs/database/tables/route-plans.md`; UI label "Route plans". New ADR
  **0021** "Route plans: standalone stops, browser-held results, fleet
  sizing" (0017–0020 are taken by open PRs).
- **D2 Libraries (7b).** All from the npm registry, pinned to exact versions
  (no `^`), because two of them release several times a week. Checked on
  2026-12-11 against npm's bulk advisory endpoint: none of the four, nor
  their dependencies, has an advisory.
  - **CSV read and write: `papaparse` 5.7.1** (MIT, no dependencies). Runs in
    a Worker, detects `,` `;` tab and `|`, and its `unparse` has an
    `escapeFormulae` option for export. Its one advisory (ReDoS) affects only
    versions below 5.2.0.
  - **xlsx read: `read-excel-file` 9.3.26** (MIT), through its
    `read-excel-file/web-worker` entry, which is made to run inside our own
    Worker and spawns none of its own. It returns every sheet with its name,
    which gives the sheet picker. It depends on `fflate`, `saxen`,
    `unzipper-esm` and `worker-f`, all advisory-free.
  - **xlsx write: `write-excel-file` 4.1.13** (MIT, same author), through
    `write-excel-file/browser`: one sheet per driver, column widths, bold
    headers, string cells (never formulas).
  - **IndexedDB: `idb` 8.0.4** (ISC, about 1 KB): typed promises over
    IndexedDB, widely used.
  - Not chosen: **`xlsx` (SheetJS) from npm**, stuck at 0.18.5 with two
    unfixed high advisories (prototype pollution GHSA-4r6h-8v6p-xvw6, ReDoS
    GHSA-5pgg-2g8v-p4x9); its fixed builds exist only on SheetJS's own CDN,
    outside the registry and its lockfile integrity. **`exceljs` 4.4.0**: no
    release since 2023, 21 MB unpacked, and it pulls `unzipper` 0.10, which
    has a high advisory (GHSA-2756-j7rr-9464).
  - Cost: the two excel packages come from one maintainer with a fast
    release cadence. Exact pins, the lockfile and a reviewed upgrade are the
    mitigation; Dependabot or `pnpm audit` flags advisories.
- **D3 Parsing (7a).** `src/lib/route-plans/parse.worker.ts` runs papaparse
  or read-excel-file and posts back `{ sheets?, headers, rows: string[][],
emptyRowsSkipped, truncated }`. Limits, checked in the Worker before
  parsing: file ≤ 10 MB, `.csv` or `.xlsx` only (by extension and, for xlsx,
  the zip signature). CSV is decoded with `TextDecoder('utf-8', { fatal:
true })`, which drops a BOM; any other encoding fails with "Save the file
  as CSV UTF-8 and try again". The first non-empty row is the header unless
  the user ticks "No header row" (columns become "Column A", …). Every cell
  becomes a string: dates as `YYYY-MM-DD`, numbers as written. Fully empty
  rows are skipped and counted in the preview. Parsing stops after 1,001
  data rows, so a large file can't exhaust the tab, and the preview says the
  file is over the limit. A Worker crash (for example a zip bomb) only ends
  the Worker; the page shows "This file could not be read". The server never
  receives or parses a file.
- **D4 Validation (7a).** One pure module, `src/lib/route-plans/rows.ts`,
  turns a raw row plus a mapping into a stop or an invalid row with a
  reason. The Worker uses it for the preview; `routePlans.appendRows` runs it
  again on the server as the authority, and stores the server's result, not
  the browser's. The browser sends raw cells, the mapping and the row's
  position, never pre-mapped values.
- **D5 Duplicates.** A duplicate is a row whose normalized address key
  (`normalizeAddress` from `src/server/geo/address.ts`, moved to
  `src/lib/geo/address-key.ts` so the browser can use it too) equals an
  earlier row's in the same plan. The database decides, across chunks and
  later uploads, and stores `duplicate_of_row`. Duplicates are **kept and
  flagged** by default (two parcels for one house are normal); the preview
  has a "Leave out duplicate rows" switch, and left-out rows are stored as
  `excluded` with "Duplicate of row N", so they appear in the unmatched-rows
  report. Nothing is dropped silently.
- **D6 Caps** (constants in `src/lib/route-plans/limits.ts`, mirrored in
  SQL where the database enforces them):
  - stops per plan: **1,000** (trigger-enforced; raising it later is a
    constant in TypeScript and SQL plus the ops limits in D12);
  - columns per file: 100; cell: 1,000 characters; header: 200 characters;
    stored raw row: 16 KB; notes: 1,000 characters;
  - rows per `appendRows` call: 200 (so a request stays under about 3 MB);
  - plans per organization: 100 (the procedure checks; the UI says "Delete
    an old plan first");
  - geocoding: 25 stops per `geocodeNext` call, 4 provider lookups at a
    time, and 5,000 provider lookups per organization per UTC day (cache
    hits are free), enforced through `geocode_usage` (D9);
  - runs: one active run per organization (partial unique index), 50 runs
    per organization per rolling 24 hours, at most 2 sizing runs computing
    at once per server process (others wait as `queued`), 200 drivers at most
    (vroom-express `maxvehicles`).
- **D7 Addresses.** A mapping uses either one **Address** column
  (single line) or **Street** with optional **Unit**, **City**,
  **Province/State**, **Postal code** and **Country** columns. The import
  step asks for the plan's country (default: the organization's `country`)
  and, for split columns, an optional default city and province for rows
  that leave them blank. A single-line address is stored whole in
  `address_line1` with `city` null, and the geocoder query is that line plus
  the country. A split row with no street, or no city and no default city,
  is invalid.
- **D8 Numbers.** **Quantity** (packages): a whole number 0–10,000; blank
  means 1. **Service minutes**: a number 0–480, rounded to whole minutes;
  blank means the run's default. Anything else makes the row invalid with
  "Quantity is not a number" or "Service minutes is not a number". Postal
  codes that an xlsx stored as numbers lose leading zeros; the preview warns
  when a postal-code column holds numbers.
- **D9 Geocoding (#118).** Driven by the browser in batches, so no request
  runs long and nothing runs when nobody is watching: the plan page calls
  `routePlans.geocodeNext` in a loop while stops are pending and shows "412
  of 1,000 located". Each call claims up to 25 pending stops with
  `claim_route_plan_stops_for_geocoding` (`for update skip locked`, so two
  tabs never geocode the same stop; a claim older than 2 minutes is free to
  take again), looks each one up through `geocodeAddressCached` (cache, then
  the provider chain; unchanged), reserves provider lookups for cache misses
  with `reserve_geocode_lookups`, and writes each result to its stop under
  the user's session. Closing the tab pauses; reopening resumes. A row that
  fails is `failed` with a reason and never blocks the others. Over the
  daily cap, the remaining stops stay `pending` and the page says geocoding
  resumes tomorrow.
- **D10 Approximate locations.** The property rule (ADR 0013):
  `locality` and `unknown` accuracy are stored but flagged "approximate".
  Approximate stops are **left out of runs by default**, each listed as
  "Location is only approximate", with a run option "Include approximate
  locations". Per stop the user can drop a pin on the map (`geocode_source =
'manual'`, which wins until the address changes) or edit the address,
  which re-geocodes it.
- **D11 Sizing method (7c).** A search over the driver count N on one shared
  travel-time matrix:
  1. **Pre-checks** (pure, no solver): stops with no usable location,
     quantity above capacity, service time longer than the window, or (with
     a depot) a depot-to-stop-and-back drive plus service longer than the
     window are marked unservable with that reason.
  2. **Lower bound** L = the larger of ⌈total quantity ÷ capacity⌉ and
     ⌈total service time ÷ window length⌉, at least 1.
  3. **Upper bound**: one solve with M = min(200, number of servable
     stops, max(2L, L + 10)) candidate vehicles, each with a fixed cost
     larger than any route's cost (VROOM `costs.fixed`), so the solver uses
     as few as it can. It uses U vehicles. A stop it leaves unassigned even
     with spare vehicles is unservable ("Could not be reached within the
     window"). If U = M and stops are still unassigned, M is doubled once
     (capped at 200) before giving up.
  4. **Binary search** on [L, U − 1] with exactly N vehicles and no fixed
     cost: N is feasible when every servable stop is assigned. The smallest
     feasible N found is the answer N\*. VROOM is a heuristic, so
     feasibility isn't strictly monotonic; the search keeps the best
     feasible solution it has seen and says the count is "the smallest found"
     rather than proven.
  5. **Balance**: one more solve with N\* vehicles and `max_tasks` =
     ⌈servable ÷ N\*⌉ + max(1, 10% of that). If that leaves a stop
     unassigned, the solve without `max_tasks` from step 4 is used and the
     summary says the routes couldn't be evened out.
  - Time limits: each solve passes VROOM `options.l` (30 s for steps 3–4,
    60 s for step 5) and `x: 3` (exploration level) for the search steps;
    the HTTP timeout is `l` + 60 s. A whole run has an 8-minute deadline and
    at most 10 solves; at the deadline it returns the best feasible result so
    far with "Search stopped early; fewer drivers may be possible". A run row
    stuck `queued` or `running` for 15 minutes is failed before a new one
    starts (as ADR 0016's runner does).
- **D12 Matrix and open routes.** VROOM needs a `start` or an `end` on every
  vehicle, so "no depot" (Q4) can't be sent as plain coordinates. The run
  therefore fetches one duration and distance matrix from OSRM's `table`
  service (new `table()` in `src/server/optimizer/osrm.ts`) and sends VROOM
  custom `matrices` with `location_index` on every job. Without a depot it
  adds one synthetic row and column of zeros and uses it as each vehicle's
  `start_index` (and `end_index` unless routes return), so a route starts at
  its first stop and ends at its last. With a depot, `start_index` is the
  depot and `end_index` is the depot when "Return to depot" is on (the
  default). The same matrix serves every solve in the search, so OSRM is
  called once per run instead of once per solve. Road polylines come
  afterward from OSRM `route` per driver, in chunks of 100 points (OSRM's
  default limit, `OSRM_MAX_POINTS`), and the totals come from the matrix.
  The self-hosted solver needs three config changes, recorded in
  `docs/ops/optimizer.md`: OSRM `--max-table-size` from 1000 to at least
  1,002 (6,000 to leave room), vroom-express `limit` from `1mb` to `32mb`
  (a 1,001² duration-plus-distance matrix is about 13 MB of JSON), and
  `maxlocations` stays 1,000 until the cap rises. For 5,000+ stops the JSON
  matrix (about 300 MB) is not viable: that needs VROOM run as a library or
  CLI beside the app, or a router VROOM queries itself plus a real depot.
  The plan says so and builds nothing for it.
- **D13 Without VROOM.** When `OPTIMIZER_PROVIDER` is `none` (today's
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
- **D14 Runs.** Asynchronous, as ADR 0016's are: `routePlans.runs.start`
  returns a `queued` run at once and the page polls `runs.status` every 2 s.
  A `route_plan_runs` row records every run, including failures (#119), with
  its inputs, method, provider, counts, totals, error and timings, and **no
  locations and no routes**. The computed result is held in the server
  process's memory for 30 minutes (at most 20 results, least recently used
  dropped first) until the browser fetches it with `runs.result` and keeps
  it in IndexedDB (7d). `runs.result` first reads the run row through RLS,
  so only office staff of that organization get it. If the process restarted
  or the 30 minutes passed, the page says "This result is no longer on the
  server; run it again". `runs.cancel` aborts a run. Request and response
  payloads are not stored (they hold non-client addresses' coordinates);
  Sentry spans carry counts only.
- **D15 Lunch break (7e).** Off by default. When on: one break per driver,
  default 30 minutes, starting between 11:30 and 13:30 (all editable;
  15–90 minutes; the earliest start must fall inside the window). Sent as a
  VROOM vehicle `break`; the heuristic inserts it at the first stop
  boundary inside its window. No maximum shift length: the window is the only
  time limit.
- **D16 Depot.** One optional address, picked with the existing
  `AddressAutocomplete` (Geoapify suggestions with coordinates) or geocoded
  through `routePlans.locateDepot` (the server chain and cache). "Return to
  depot at the end" defaults on. The depot is an input of each run, kept with
  the run in IndexedDB and in the plan's saved defaults; the run row records
  only `has_depot` and `returns_to_depot`.
- **D17 IndexedDB retention (7d).** Database `absolutecrm-route-plans`,
  store `runs` keyed by run id with an index on (user id, organization id,
  plan id, created at). Kept per signed-in user, organization and plan:
  the **10 most recent runs per plan**, none older than **30 days** (pruned
  each time the plan opens and after each new run). All of them are deleted
  at sign-out, so a shared computer keeps no addresses, and a plan's runs are
  deleted when that plan is deleted from this browser. Other devices and
  other staff see the plan, its stops and its run log (counts, inputs,
  status), but must run it again to see routes. If IndexedDB is unavailable
  (private windows in some browsers), results stay in memory for the session
  and the page says so.
- **D18 Plan lifecycle.** A plan is `importing` until the last chunk is in,
  then `ready`. An import cut off halfway shows "Import incomplete: 400 of
  1,000 rows" with "Delete plan". Plans stay until a user deletes them;
  deleting removes its stops (cascade) and keeps its run rows with
  `plan_id` null, so the daily run count can't be reset by deleting plans.
  Run rows hold no locations (D14), so keeping them keeps no addresses.
- **D19 Re-upload (#121).** The unmatched-rows report has the plan's
  original columns, then `reason`, then `plan_row` (the stop's row number in
  the plan). "Add rows from a file" on a plan accepts a file whose headers,
  apart from `reason` and `plan_row`, equal the plan's stored headers;
  otherwise it says "These columns differ from this plan's file; start a new
  plan". A row with a `plan_row` that names a stop in this plan replaces that
  stop (same row number, new values, geocoding reset); other rows are added
  at the end. So fixed rows go back into the **same plan** (the issue's
  "decide in the plan").
- **D20 Exports (#121).** Built in the browser from the plan's stops and the
  selected run in IndexedDB; no server export endpoint.
  - Per driver: CSV (UTF-8 with BOM and CRLF, which Excel, Sheets and
    Numbers all open correctly; papaparse `escapeFormulae` prefixes cells
    starting with `=`, `+`, `-`, `@`, tab or CR) and xlsx; columns Sequence,
    Address, Unit, City, Postal code, Quantity, Notes, Planned arrival
    (organization time, `h:mm a`), Drive from previous (min).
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
- **D21 Access.** Office roles only, as #118 and #120 say. Procedures use
  `requireOrgPermission('manageJobs')` (owner, admin, dispatcher) and every
  query filters by `ctx.organizationId`; RLS uses
  `private.my_org_ids('{owner,admin,dispatcher}')`. The trusted run starter
  checks the caller's active office membership again with the service-role
  client, as `optimization-runner.ts` does. The nav entry "Route plans" uses
  the existing `route-builder` section, so `permissions.ts` (which #142
  rewrites) is untouched. For #142, the keys are `route_plans.view` and
  `route_plans.manage` (see [Coordination](#coordination-with-open-work)).
- **D22 Time.** A plan has a date (default tomorrow in the organization's
  time zone). Window times, the break and planned arrivals are wall-clock
  times on that date in `organizations.timezone`, converted with a tested
  `zonedEpoch(date, 'HH:mm', timeZone)` helper (`Intl`, DST-safe). The window
  ends after it starts, on the same day.
- **D23 Run inputs.** Window start and end (default 09:00–17:00), default
  minutes per stop (default 3, 0–240), capacity (optional, 1–100,000; when
  blank there is no capacity limit; stops with no quantity column count 1),
  depot (D16), lunch break (D15), "Include approximate locations" (D10).
  The last-used inputs, depot included, are saved on the plan
  (`run_defaults`) so the form opens as it was left; the plan already holds
  stop locations, so this adds nothing new to it.

## Open questions

- **O1 (changes PR 6, #122): should the run a user chooses as final be
  stored on the server?** 7d keeps results in the browser. Assigning routes
  to members or crews, and showing "who has which route" to anyone else or on
  another device, needs the chosen routes on the server. **Recommendation**:
  yes, but only the one run the user marks "Use this plan", in
  `route_plan_routes` and `route_plan_route_stops` (stop order and planned
  times, no copies of addresses), replaced when another run is marked; what-if
  runs stay browser-only. Assignments then belong to that stored run: a later
  what-if doesn't change them, and marking a different run as final clears
  them after a confirmation that says so (#122's "clearly told"). The
  alternative is to keep assignments in IndexedDB too, which makes them
  invisible to everyone else. PR 6 is not built until Eric answers.
- **O2 (ops, not blocking): the solver's config.** Road-time sizing for a
  1,000-stop plan needs the three config changes in D12 on the self-hosted
  VROOM/OSRM. Hosting is Eric's call (ADR 0016); until it changes, runs use
  the estimate (D13) and say so.

## Assumptions

| Assumption                                                                                                                                                                                | User-confirmed?                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| The reading of 7a–7e above                                                                                                                                                                | yes (coordinator), Eric to confirm  |
| VROOM accepts custom `matrices` with `location_index`, `start_index`/`end_index`, `costs.fixed`, `max_tasks`, `breaks`, `delivery`/`capacity` (VROOM `docs/API.md`, v1.14 in the ops doc) | no (docs, not run here)             |
| vroom-express honours request `options.l` and `options.x` when `override` allows them; the ops doc sets `override: true` (vroom-express `src/index.js`, `config.yml`)                     | no (source read, not run)           |
| A zero row and column for a synthetic start location gives open routes that start at the first stop                                                                                       | no (standard technique, not run)    |
| A 1,000-stop solve at `x: 3`, `l: 30` finishes in under a minute on 4 threads; the whole search within 8 minutes                                                                          | no (estimate; measured in PR 3)     |
| The app runs as one long-lived Nitro process, so in-process background runs and the 30-minute result cache work (as ADR 0016 assumes)                                                     | yes (ADR 0016, hosting Eric's call) |
| PostgREST returns at most 1,000 rows per request here, so the run reads stops in pages of 500                                                                                             | no (Supabase default)               |
| Office staff losing results on another device (D17) is acceptable, as the cost of 7d                                                                                                      | no (follows from 7d; O1 covers it)  |

## Verified facts (repo and remote, 2026-12-11)

- `src/server/optimizer/types.ts`: `OptimizerJob.vehicleId` pins every job
  to one vehicle; there is no capacity, break, fixed cost or `max_tasks`.
  The Route Builder path is left as it is; bulk sizing adds a separate
  `solveFleet` (below).
- `src/server/optimizer/vroom.ts` sends coordinates and `options: { g: true }`
  and lets VROOM query OSRM; `osrm.ts` has `route` only, capped at
  `OSRM_MAX_POINTS = 100`. `OPTIMIZER_TIMEOUT_MS` is 1–120 s (`src/env.ts`).
- `docs/ops/optimizer.md`: VROOM `v1.14.0`, OSRM `--max-table-size 1000`,
  vroom-express `limit: '1mb'`, `maxlocations: 1000`, `maxvehicles: 200`,
  `override: true`. vroom-express counts only jobs toward `maxlocations`.
- VROOM API: a vehicle needs `start` or `end` ("as long as at least one of
  them is present"); with custom matrices, `location_index` is mandatory.
- `src/server/trusted/geocode-cache.ts`: `geocodeAddressCached(address, {
geocoder })` never throws and writes trusted results to `geocode_cache`.
  `AddressInput` needs `line1`, `city` and `country`; `formatAddressQuery`
  drops empty parts, so a single line with an empty city works.
- `src/server/geo/address.ts`: `isLowConfidence` (`locality`, `unknown`),
  `normalizeAddress`, `locationColumns`, `toEwkt`. It imports `node:crypto`
  only for `addressHash`, so `normalizeAddress` moves to a browser-safe file.
- `src/server/trusted/optimization-runner.ts`: the pattern for a trusted
  background run (re-check membership with the service role, insert the run,
  `inFlight` set, `settled()` for tests, fail stale runs after 15 minutes,
  fail soft).
- `src/integrations/trpc/test/fake-supabase.ts` records every call and
  returns queued results generically, so new procedure tests need no change
  to it (it is on PR #126 and must not change).
- `src/components/map/MapView.tsx` draws one selected route with numbered
  stops plus faded `otherRoutes` and a depot; `MapRoute.path` takes any
  number of vertices. No pin-drop control exists yet.
- `src/components/address/AddressAutocomplete.tsx` returns Geoapify
  suggestions with coordinates when `VITE_GEOAPIFY_API_KEY` is set.
- `src/components/layout/SidePanel.tsx` lists nav entries with a `Section`;
  `canSee` lets every non-worker see every section.
- Remote: `optimization_status` enum is `{queued, running, succeeded,
failed}`; `organizations` has `country`, `region`, `timezone`, `settings`.
  Remote migrations = `main` plus `20261210165505_visit_completion_photos`
  (PR #126) and `20261211142218_invite_confirmed_email` (PR #137). No
  `route_plan*` table exists.
- npm, 2026-12-11: `papaparse` 5.7.1, `read-excel-file` 9.3.26 (has a
  `web-worker` export), `write-excel-file` 4.1.13, `idb` 8.0.4, `exceljs`
  4.4.0, `xlsx` 0.18.5. The npm bulk advisory endpoint lists advisories only
  for `papaparse` < 5.2.0, `xlsx` < 0.19.3 and < 0.20.2, and `unzipper`
  ≤ 0.12.3.
- Pre-existing, not fixed here: `buildVroomRequest` omits both `start` and
  `end` when a crew route has neither, which VROOM rejects. Route Builder
  routes seem always to have a start, so it hasn't shown; noted for a later
  fix.

## Design refs

- Mock: none. The screens are proposed under [Routes and UI](#routes-and-ui).
  Eric may sketch them in Claude Design first; a mock would go in the design
  record.
- Screens: new `docs/route-plans/ui.md` with sections "Route plans",
  "Import a file", "Plan: stops and geocoding", "Size the team",
  "Results and what-if", "Exports"; later "Assign routes" (PR 6). A row in
  `docs/design/README.md`'s feature table.

## PR split

Each PR is a shippable vertical slice with its own migration (if any),
`docs/database`, procedures, UI, stories with `play` tests, unit and pgTAP
tests, and design record section. Each starts from `origin/main` after the
previous one merges, and updates this plan's status line for its part.

| PR  | Issue(s)                 | Branch                      | Ships                                                                                                                                      |
| --- | ------------------------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | #117, #118 (schema part) | `feat/bulk-routing`         | Tables `route_plans`, `route_plan_stops`; upload in a Worker, column detection, preview, server validation; plan list and stops table      |
| 2   | #118                     | `feat/bulk-routing-geocode` | Batch geocoding with progress, daily cap, approximate flags, pin drop and address fix                                                      |
| 3   | #119                     | `feat/bulk-routing-sizing`  | `route_plan_runs`; OSRM table, VROOM fleet solve, heuristic, sizing search, trusted runner; the inputs form and a summary table; IndexedDB |
| 4   | #120                     | `feat/bulk-routing-results` | Results map, per-driver route list, run history and side-by-side compare                                                                   |
| 5   | #121                     | `feat/bulk-routing-exports` | CSV, xlsx and printed driver sheets; unmatched-rows report; re-upload into the same plan                                                   |
| 6   | #122 (optional, later)   | `feat/bulk-routing-assign`  | Waits on O1. Final run stored, routes assigned to members or crews, names in exports                                                       |

PR 1 stands alone as "upload and review a list"; PR 2 as "see every stop
located"; PR 3 is the first that answers the headcount question; PR 4 and 5
make it usable for drivers.

## Layers touched

- [x] Migration (`supabase/migrations/…`): PR 1, PR 2, PR 3 (PR 6 after O1)
- [x] RLS policies / pgTAP tests
- [x] `docs/database` (new `tables/route-plans.md`, `README.md` domains and
      migration table, `erd.md`, ADR 0021). `rls.md` is a follow-up while
      PR #126 is open (see [Coordination](#coordination-with-open-work))
- [x] Types (`pnpm db:types`, regenerate only)
- [ ] Middleware (none: `requireOrgPermission('manageJobs')` exists)
- [x] tRPC procedures (`src/integrations/trpc/route-plans.ts`, `router.ts`)
- [x] Routes / loaders (`/route-plans`, `/route-plans/$planId`; no
      loader prefetch of protected procedures, per Bootstrapping)
- [x] UI components (`src/components/route-plans/*`, a pin-drop control in
      `src/components/map/`)
- [x] Stories
- [x] Tests
- [x] Sentry (spans in the runner and geocoding batches; counts only)
- [x] Design record (`docs/route-plans/ui.md`, shots; `docs/design/decisions.md`
      as a follow-up)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/server/**` (optimizer, geo, trusted
runner, geocode usage), `src/routes/**`, `src/integrations/auth/context.tsx`
(one call in `signOut`, PR 3). Not touched: `src/env.ts`, `.env.example`,
`src/integrations/organization/**`,
`src/lib/supabase/**`, `docs/database/rls.md` (deferred). The `security`
agent gates every PR.

## Changes

### Schema

All tables follow the conventions in `docs/database/README.md`: uuidv7 ids,
`organization_id` with composite foreign keys, `created_at`/`updated_at` with
`moddatetime`, indexes led by `organization_id`, the array form of policies,
`authenticated` with SELECT/DELETE plus per-column INSERT/UPDATE, nothing for
`anon`. New trigger functions live in `private`, are `security definer` with
`set search_path = ''`, and are not callable through the API (triggers
only), so they add no advisor finding.

**PR 1, migration `route_plans`:**

- Enums `route_plan_status` (`importing`, `ready`) and
  `route_plan_row_status` (`ok`, `invalid`, `excluded`), and
  `route_plan_geocode_status` (`pending`, `claimed`, `done`, `failed`,
  `not_needed`).
- `route_plans`: `name text` (1–120), `plan_date date not null`,
  `country text not null` (ISO-2, `^[A-Z]{2}$`), `default_city text`,
  `default_region text` (≤ 120 each), `status route_plan_status not null
default 'importing'`, `source_file_name text` (≤ 255), `source_headers
text[] not null` (1–100 items, each ≤ 200 chars, checked by an immutable
  helper), `column_mapping jsonb not null` (`jsonb_typeof = 'object'`, ≤ 8 KB),
  `run_defaults jsonb` (object, ≤ 8 KB; PR 3 fills it), `row_count integer
not null default 0`, `next_row_number integer not null default 1`,
  `stops_version integer not null default 0`, `created_by uuid default
auth.uid()` (FK `auth.users`, set null). `unique (organization_id, id)`;
  index `(organization_id, created_at desc)`.
  - Grants to `authenticated`: SELECT, DELETE; INSERT (`organization_id`,
    `name`, `plan_date`, `country`, `default_city`, `default_region`,
    `source_file_name`, `source_headers`, `column_mapping`); UPDATE (`name`,
    `plan_date`, `default_city`, `default_region`, `run_defaults`, `status`).
    `row_count`, `next_row_number`, `stops_version`, `created_by` have no
    grant; triggers write them. A `status` change is checked by a trigger:
    only `importing` → `ready`.
  - Policies: office (`my_org_ids('{owner,admin,dispatcher}')`) for select,
    insert, update, delete.
- `route_plan_stops`: `plan_id uuid not null`, FK `(organization_id,
plan_id) → route_plans (organization_id, id) on delete cascade`;
  `row_number integer not null` (trigger-assigned), `unique
(organization_id, plan_id, row_number)`; `raw_values text[] not null`
  (aligned with the plan's `source_headers`; ≤ 100 items, each ≤ 1,000
  chars, whole row ≤ 16 KB); `import_status route_plan_row_status not null`;
  `invalid_reason text` (≤ 200; required unless `ok`); `address_key text`
  (normalized, ≤ 600); `duplicate_of_row integer` (trigger-set);
  `address_line1`, `address_line2`, `city`, `region`, `postal_code` (text,
  same limits as `properties`), `country text not null`; `quantity integer
not null default 1` (0–10,000); `service_minutes integer` (0–480);
  `notes text` (≤ 1,000); location columns as on `properties`: `location
geography(Point, 4326)`, generated stored `latitude`/`longitude`,
  `geocoded_at`, `geocode_source`, `geocode_accuracy` (same check as
  properties), plus `geocode_status route_plan_geocode_status not null`
  (`not_needed` for invalid and excluded rows, else `pending`),
  `geocode_error text` (≤ 200), `geocode_claimed_at timestamptz`.
  - Checks: `import_status = 'ok'` requires `address_line1`; `invalid_reason`
    present exactly when not `ok`.
  - Indexes: the unique one above; `(organization_id, plan_id,
address_key)`; partial `(organization_id, plan_id, row_number) where
geocode_status in ('pending', 'claimed')`; GiST on `location` (the
    convention).
  - Grants to `authenticated`: SELECT, DELETE; INSERT (`organization_id`,
    `plan_id`, `raw_values`, `import_status`, `invalid_reason`,
    `address_key`, the address fields, `quantity`, `service_minutes`,
    `notes`); UPDATE (the address fields, `address_key`, `import_status`,
    `invalid_reason`, `quantity`, `service_minutes`, `notes`, `raw_values`,
    `location`, `geocoded_at`, `geocode_source`, `geocode_accuracy`,
    `geocode_status`, `geocode_error`, `geocode_claimed_at` (the invoker
    claim function in PR 2 writes it as the caller)). No grant on
    `row_number`, `duplicate_of_row`, or updates of `plan_id` and
    `organization_id`.
  - Policies: office for select, insert, update, delete.
  - Triggers (private, definer): **before insert, per row**: lock the plan
    row (`for update`), refuse when `row_count` is at the cap
    (`raise exception 'A route plan holds at most % rows' using errcode =
'23514'`), set `row_number` from `next_row_number` (the column has no
    insert grant, so the API can't choose one), set `duplicate_of_row`
    to the lowest earlier `row_number` with the same `address_key`, set
    `geocode_status` from `import_status`, and bump `row_count` and
    `next_row_number`. **After insert, update or delete, per statement**
    (transition tables): bump the plan's `stops_version` once and, after
    delete, subtract deleted rows from `row_count`. **Before update, per
    row**: when an address field changes and the source is not `manual`,
    clear the location columns and set `geocode_status = 'pending'`
    (a `manual` pin is cleared too, because the pin was for the old address);
    when `address_key` changes, recompute `duplicate_of_row`; when
    `import_status` changes, set `geocode_status` as on insert.
  - The cap and duplicate rules hold for direct API inserts as well, so
    `appendRows` is not the only guard.
- `public.route_plan_overview(p_organization_id uuid, p_plan_id uuid
default null)`: `security invoker`, `stable`; office check with
  `private.has_org_role` (`42501`); returns per plan the counts the list
  and header need (`ok`, `invalid`, `excluded`, `duplicates`, `pending`,
  `done`, `failed`, `approximate`, `manual`). RLS scopes it. Revoked from
  `public`, `anon`, `service_role`; granted to `authenticated`.
  (PostgREST aggregates are off, so counts need a function.)
- No replace function: a re-uploaded row (PR 5) **updates** the stop with
  that row number in place, through the update grants above, after the
  server re-validates it. The before-update trigger then recomputes
  `duplicate_of_row` when `address_key` changes and sets `geocode_status`
  from `import_status` (`not_needed` for invalid or excluded, `pending`
  when it becomes `ok`), so row numbers never change.

**PR 2, migration `route_plan_geocoding`:**

- `public.claim_route_plan_stops_for_geocoding(p_organization_id,
p_plan_id, p_limit integer)`: `security invoker`, office check, `p_limit`
  1–25; selects stops with `geocode_status = 'pending'` or `claimed` with
  `geocode_claimed_at < now() - interval '2 minutes'`, in row order,
  `for update skip locked`, sets them `claimed` with `geocode_claimed_at =
now()`, and returns their ids and address fields. Execute:
  `authenticated`.
- `geocode_usage`: `organization_id uuid not null` (FK, cascade), `day date
not null`, `lookups integer not null default 0`, primary key
  `(organization_id, day)`. RLS on, **no policies**, no grants to
  `authenticated` or `anon` (service role only, like `geocode_cache`).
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
  e.g. "stopped early"); `error text` (≤ 500); `started_at`, `finished_at`.
  Indexes: `(organization_id, plan_id, created_at desc)`,
  `(organization_id, created_at)` (daily count), and the partial unique
  index `route_plan_runs_one_active_idx on (organization_id) where status in
('queued', 'running')`.
  - Grants: `authenticated` SELECT only. Policy: office select. The trusted
    runner writes every row with the service role.

**PR 6, migration `route_plan_routes`** (after O1): designed then.

Each migration updates `docs/database/tables/route-plans.md`, the README's
domain table (11, "Route plans") and migration table, and `erd.md`. PR 1 adds
ADR 0021. New `raise` messages are added to the allowlist with
`pnpm db:messages` if PR #140 has merged by then; procedures also pass the
message through `dbError(error, { BAD_REQUEST: … })` so nothing depends on
it.

### Middleware

- None new. Every procedure is `requireOrgPermission('manageJobs')`
  (`organizationProcedure` underneath), queries with `ctx.supabase`, and
  filters by `ctx.organizationId` as well as the plan id.

### Server

- `src/lib/route-plans/` (shared by the Worker, the UI and the server; no
  Node APIs): `limits.ts` (D6), `columns.ts` (header synonyms and
  `detectMapping`), `rows.ts` (`mapRow`, the validator), `mapping.ts` (zod
  schema for a mapping), `inputs.ts` (zod schema for run inputs),
  `zoned.ts` (`zonedEpoch`, `formatZoned`).
  - Header synonyms (lower-cased, punctuation and spaces folded):
    address: `address`, `full address`, `street address`, `delivery address`,
    `addr`; street: `street`, `address 1`, `address line 1`, `line 1`;
    unit: `unit`, `apt`, `apartment`, `suite`, `address 2`, `address line 2`;
    city: `city`, `town`, `municipality`; region: `province`, `prov`,
    `state`, `region`; postal code: `postal code`, `postal`, `postcode`,
    `zip`, `zip code`; country: `country`; quantity: `quantity`, `qty`,
    `packages`, `parcels`, `pieces`, `count`, `boxes`; service minutes:
    `service minutes`, `minutes`, `service time`, `stop minutes`,
    `duration`, `time on site`; notes: `notes`, `note`, `comments`,
    `instructions`, `delivery notes`; plan row: `plan_row`. Anything else is
    `ignore`. When both `address` and `street` match, `street` wins and the
    full-address column is ignored (the split is more precise).
- `src/lib/geo/address-key.ts`: `normalizeAddress` moved out of
  `src/server/geo/address.ts` (which re-exports it, so callers don't change).
- `src/server/optimizer/` (PR 3):
  - `types.ts`: `FleetRequest` (`stops` with matrix index, service seconds,
    quantity; `vehicles` count; shared `startIndex`/`endIndex` or none; time
    window; optional capacity, `maxTasks`, break, fixed cost; `matrix`
    durations and distances as `Int32Array[]`) and `FleetResult` (routes
    with ordered steps, arrival, travel, break position, load; unassigned
    stop ids). `Optimizer` gains optional `solveFleet` and `table`. The
    existing `optimize` and its types are unchanged.
  - `osrm.ts`: `table(points)` → durations and distances (one request,
    `annotations=duration,distance`, ≤ `OSRM_MAX_TABLE` = 1,002 points);
    `legs` gains chunking over 100 points for long driver routes.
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
- `src/server/trusted/geocode-usage.ts` (PR 2): `reserveGeocodeLookups(orgId,
n)` with the service-role client; on any failure it grants 0 (fail closed).
- `src/server/route-plans/geocode-batch.ts` (PR 2): claims, looks up with
  concurrency 4, reserves lookups for cache misses, writes results through
  `ctx.supabase` (filtered by org, plan, id and `geocode_status =
'claimed'`), and returns counts. A Sentry span with counts only.
- `src/server/trusted/route-plan-runner.ts` (PR 3): modelled on
  `optimization-runner.ts`. `startRoutePlanRun` re-checks the caller's
  active office membership with the service-role client; fails a stale
  active run (15 minutes); checks the daily count (50); inserts the run
  (`queued`; `23505` on the active-run index becomes CONFLICT "A sizing run
  is already in progress for this company"); queues the work behind a
  process-wide semaphore of 2; runs `sizing.ts` under an 8-minute
  `AbortSignal`; fetches polylines; writes the run's counts and status; and
  stores the result in `src/server/route-plans/result-store.ts` (an LRU
  map: 30 minutes, 20 entries, keyed by run id, holding the organization id
  too). `cancel(runId, orgId)` aborts. `settled()` for tests. Unexpected
  errors go to Sentry and the run fails with "The routes could not be
  calculated."; `OptimizerError` messages are shown as they are (they hold
  no URLs or coordinates).

### Procedures

All in `src/integrations/trpc/route-plans.ts`, mounted as `routePlans`. All
inputs include `organizationId` (from `organizationProcedure`); every id is
`z.uuid()`. Roles allowed for every row: **owner, admin, dispatcher**;
workers, portal-only users and non-members get FORBIDDEN, and another
organization's plan is NOT_FOUND.

| Procedure (PR)                | Input                                                                                                                      | Output                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `routePlans.list` (1)         | –                                                                                                                          | Plans with counts (`route_plan_overview`)                                                  |
| `routePlans.get` (1)          | `planId`                                                                                                                   | Plan, counts, headers, mapping, `run_defaults`                                             |
| `routePlans.create` (1)       | `name`, `planDate`, `country`, `defaultCity?`, `defaultRegion?`, `sourceFileName`, `headers` (≤ 100), `mapping`            | The plan (`importing`). BAD_REQUEST past 100 plans                                         |
| `routePlans.appendRows` (1)   | `planId`, `rows` (1–200 of `{ cells: string[] }`, each ≤ 100 cells, ≤ 1,000 chars, ≤ 16 KB), `leaveOutDuplicates: boolean` | `{ inserted, invalid, duplicates }`. Server maps and validates each row with `rows.ts`     |
| `routePlans.finishImport` (1) | `planId`                                                                                                                   | Plan `ready`                                                                               |
| `routePlans.stops` (1)        | `planId`, `filter` (`all`, `problems`, `approximate`, …), `cursor` (row number), `limit` ≤ 200                             | A page of stops                                                                            |
| `routePlans.rename` (1)       | `planId`, `name`, `planDate?`                                                                                              | Plan                                                                                       |
| `routePlans.delete` (1)       | `planId`                                                                                                                   | `{ id }`                                                                                   |
| `routePlans.geocodeNext` (2)  | `planId`                                                                                                                   | `{ processed, pending, done, failed, approximate, capped: boolean }`                       |
| `routePlans.fixStop` (2)      | `stopId`, address fields, `quantity?`, `serviceMinutes?`, `notes?`                                                         | The stop, re-validated server-side and geocoded at once (cache, then chain)                |
| `routePlans.pinStop` (2)      | `stopId`, `lat`, `lon`                                                                                                     | The stop (`manual`, `done`)                                                                |
| `routePlans.locateDepot` (3)  | address fields or a single line                                                                                            | `{ lat, lon, accuracy, label }` or null (no write; counts against the daily cap on a miss) |
| `routePlans.solverInfo` (3)   | –                                                                                                                          | `{ method: 'vroom' \| 'estimate', reason }`, no URLs                                       |
| `routePlans.runs.start` (3)   | `planId`, `inputs` (D23, zod in `inputs.ts`)                                                                               | The run row (`queued`); saves `run_defaults`                                               |
| `routePlans.runs.status` (3)  | `runId`                                                                                                                    | Run row plus in-memory progress (`phase`, `solves`)                                        |
| `routePlans.runs.result` (3)  | `runId`                                                                                                                    | The result, or `{ expired: true }`                                                         |
| `routePlans.runs.cancel` (3)  | `runId`                                                                                                                    | Run row                                                                                    |
| `routePlans.runs.list` (3)    | `planId`, `limit` ≤ 50                                                                                                     | Run rows, newest first                                                                     |

- `appendRows` loads the plan (org-filtered) to get its headers, mapping and
  defaults, refuses a plan that isn't `importing` (or, for "Add rows" in
  PR 5, `ready` with matching headers), maps each row, sets
  `import_status = 'excluded'` for duplicates when asked (it checks keys
  against the plan and the batch, and the trigger records
  `duplicate_of_row`), and inserts in one statement.
- `runs.start` reads stops in pages of 500 (`import_status = 'ok'`,
  located), builds the run's stop list and pre-check exclusions, then calls
  the trusted runner with the inputs, the stops and the organization's time
  zone. Locations go to the runner in memory only.
- `runs.status`, `runs.result` and `runs.cancel` first read the run row
  through `ctx.supabase` with the organization filter; a missing row is
  NOT_FOUND, so another organization's run id reveals nothing.

### Routes and UI

| Route                         | Screen                                                                                                                                                                                                                                                                                      | States                                                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/route-plans` (1)            | Plan list: name, date, stops, located, problems, last run's driver count; "New plan from a file"                                                                                                                                                                                            | loading, empty (explains the feature), error, populated; worker sees "not allowed" (PageShell)                                                      |
| `/route-plans` dialog (1)     | Import: pick file → sheet picker (xlsx with several sheets) → mapping preview (first 20 rows, a role select per column, detected roles marked, "No header row", country, default city/province, "Leave out duplicate rows", counts of invalid, duplicates, empty skipped) → import progress | reading, unreadable file, over the cap, no address column (Import disabled with the reason), importing (chunk progress), failed chunk (retry), done |
| `/route-plans/$planId` (1, 2) | Header with counts; geocoding progress bar (PR 2); stops table with filters (All, Problems, Approximate, Duplicates), row number, address, quantity, minutes, status and reason; per-stop "Fix address" and "Place on map" (PR 2)                                                           | loading, not found, importing incomplete, geocoding, paused at the daily cap, populated                                                             |
| `/route-plans/$planId` (3)    | "Size the team" panel: window, minutes per stop, capacity, depot (autocomplete), return to depot, lunch break, include approximate; solver line ("Road times by VROOM" or the estimate reason); Run                                                                                         | idle, invalid inputs, queued, running (phase, solves), succeeded (summary), failed (message), cancelled, result expired                             |
| `/route-plans/$planId` (3, 4) | Results: headline (drivers needed, unserved, latest finish, total drive), driver list (stops, packages, drive time, distance, finish), unserved list with reasons; map (PR 4) with one colour per driver, selected driver's numbered stops, others faded, depot                             | no run, stale (stops changed since the run), populated, estimate badge                                                                              |
| `/route-plans/$planId` (4)    | Run history (from IndexedDB, plus server run log entries not on this device marked "run on another device"); pick up to 3 to compare side by side: inputs and headline numbers                                                                                                              | none, one, compare                                                                                                                                  |
| `/route-plans/$planId` (5)    | Export menu per driver and for all; "Download rows that couldn't be used"; "Add rows from a file"; print view                                                                                                                                                                               | no run (only the unmatched report), populated                                                                                                       |

- Components in `src/components/route-plans/`: `RoutePlanList`,
  `ImportDialog`, `MappingPreview`, `StopsTable`, `GeocodeProgress`,
  `StopFixDialog`, `SizingForm`, `RunStatus`, `RunSummary`, `DriverList`,
  `PlanMap`, `RunCompare`, `ExportMenu`, `PrintSheets`. Hooks in
  `src/integrations/route-plans/` (`useRoutePlans`, `useImport` (Worker and
  chunked upload), `useGeocodeLoop`, `useSizingRun`, `runs-store.ts` (idb,
  D17), `exports.ts` (pure builders for CSV rows, xlsx sheets, the unmatched
  report)).
- `src/components/map/PinDropControl.tsx` (PR 2): click the map to place a
  pin, built on `MapView`'s `onReady`; stories with a `play` test.
- `src/components/layout/SidePanel.tsx`: "Route plans" (icon `Truck`),
  section `route-builder`.
- Colours: a 12-colour palette from the existing route colours, repeated
  with the driver number on every pin beyond 12.
- Sign-out clears the IndexedDB store: `runs-store.ts` exports
  `clearAllRuns()`, called from `signOut` in
  `src/integrations/auth/context.tsx` (the one place every sign-out path
  goes through). On load the store also deletes runs saved by any other
  user id, which covers a session that expired without a sign-out.

### Acceptance criteria

1. (#117) A UTF-8 CSV with commas, one with semicolons, one with a BOM, and an
   xlsx with two sheets all import; common header variants map on their own;
   unknown headers are "ignore"; a 1,001-row file is refused with the limit
   in the message; a non-UTF-8 CSV gets the re-save message.
2. (#117) Invalid rows are stored with a reason and appear under Problems;
   duplicates are flagged (or left out when asked) and never vanish; empty
   rows are counted in the preview.
3. (#117, D4) A crafted `appendRows` call with a row the browser called valid
   but the server rejects is stored as invalid; a 201-row or oversize call is
   BAD_REQUEST; a direct API insert past 1,000 rows fails in the database.
4. (#118) A 1,000-row plan geocodes in batches with a progress bar and no
   request longer than about 20 s; closing and reopening the page resumes; a
   failing row doesn't stop the rest; two tabs never geocode the same stop;
   the daily cap pauses with a message.
5. (#118) Approximate stops are flagged; a dropped pin or fixed address makes
   a stop usable and the pin survives until the address changes.
6. (#119) With the fake solver, deterministic tests cover: the window binds
   (N rises as the window shrinks), capacity binds (N = ⌈quantity ÷
   capacity⌉ when travel is trivial), depot vs no depot (open routes start at
   their first stop), unservable stops (too far, quantity over capacity,
   service longer than the window, no location), the lunch break, the
   balance step, and the deadline cutting the search short.
7. (#119) Every run, including failed and cancelled ones, has a
   `route_plan_runs` row with no coordinates in it.
8. (#119) A 1,000-stop plan sizes within 8 minutes on the self-hosted VROOM
   (measured in PR 3 and recorded in ADR 0021; if the solver isn't reachable
   from the build environment, measured on the estimate path and noted).
9. (#120) The map shows every driver's route in its own colour with road
   polylines when OSRM is set; changing inputs and re-running keeps earlier
   runs to compare; reload keeps the last 10 runs; sign-out clears them.
10. (#121) Per-driver CSV and xlsx and the all-drivers workbook open cleanly
    in Excel, Google Sheets and Numbers (checked by hand, noted in the PR); a
    cell starting with `=` exports as text; the unmatched-rows file, fixed and
    uploaded, replaces those rows in the same plan.
11. Workers, non-members and other organizations' office staff can't list,
    read, change, geocode, run or fetch anything of a plan (procedure tests
    and pgTAP).

## Commits

Per PR, in order. "main" = the main agent (remote-database steps);
"implementer" = the implementer agent.

**PR 1** (`feat/bulk-routing`):

1. `Add bulk routing plan` (main): this file (this commit).
2. `Add route plans and stops tables` (main): migration `route_plans`,
   `supabase/tests/route_plans_test.sql`, `apply_migration`, rename to the
   assigned version, advisors, `pnpm db:types`, `docs/database`
   (`tables/route-plans.md`, README, ERD), ADR 0021.
3. `Add route plan parsing and validation` (implementer): `package.json`
   (`papaparse`, `read-excel-file`, exact pins; `@types/papaparse` dev),
   `src/lib/route-plans/*`, `src/lib/geo/address-key.ts`, the Worker, unit
   tests (detection, validation, CSV and xlsx fixtures written with
   `write-excel-file/node` in the test).
4. `Add route plan import procedures` (implementer): `route-plans.ts`,
   `router.ts`, procedure tests.
5. `Add the route plans pages and import dialog` (implementer): routes,
   components, hooks, nav entry, stories with `play` tests.
6. `Record the route plans design` (main): verified in the running app,
   shots, `docs/route-plans/ui.md`, `docs/design/README.md` row.

**PR 2**: `Add route plan geocoding functions` (main: migration
`route_plan_geocoding`, pgTAP, types, docs); `Add batch geocoding for route
plans` (implementer: geocode helpers, procedures, tests); `Add geocoding
progress, pin drop and address fix` (implementer: UI, `PinDropControl`,
stories); `Record route plan geocoding` (main).

**PR 3**: `Add route plan runs` (main: migration `route_plan_runs`, pgTAP,
types, docs, ADR 0021 update); `Add fleet solving to the optimizer`
(implementer: types, OSRM table and chunked legs, VROOM fleet adapter,
heuristic, fake, sizing search, unit tests); `Add the route plan runner`
(implementer: trusted runner, result store, procedures, tests);
`Add the sizing panel and run storage` (implementer: `idb`, `runs-store`,
`SizingForm`, `RunStatus`, `RunSummary`, `DriverList`, stories);
`Document solver limits for route plans` (main: `docs/ops/optimizer.md`,
measured timings, design record).

**PR 4**: `Add the route plan map and run comparison` (implementer:
`PlanMap`, `RunCompare`, history, stories); `Record route plan results`
(main).

**PR 5**: `Add route plan exports` (implementer: `write-excel-file`,
`exports.ts`, `ExportMenu`, `PrintSheets`, tests and stories); `Add rows from
a fixed file` (implementer: header match, in-place update by `plan_row`,
tests); `Record route plan exports` (main).

**PR 6**: after O1.

## Unhappy paths

- **Unreadable, wrong-type or oversize file**: the Worker refuses it with a
  plain message; nothing is sent.
- **No address column mapped**: Import is disabled and says which role is
  missing.
- **A chunk fails mid-import** (network, validation): the dialog stops,
  shows which rows, and offers "Retry". Rows already stored stay; the plan
  stays `importing` and its page says "Import incomplete" with "Delete
  plan". Row numbers come from the database, so a retry can't collide.
- **Two people import into one plan at once**: the plan row lock in the
  insert trigger serializes them; numbering and the cap stay correct.
- **Cap exceeded by a direct API insert**: the trigger raises `23514`.
- **Geocoder down or no key**: rows end `failed` ("Could not find this
  address"); the page offers "Try failed rows again" (sets them `pending`).
- **Daily geocoding cap reached**: remaining rows stay `pending`; the loop
  stops; the page says when it resumes.
- **Tab closed during geocoding**: claimed rows become claimable after
  2 minutes.
- **Address fixed after a run**: `stops_version` changes; the results show
  "Stops changed since this run" and exports warn.
- **No servable stops** (all invalid, failed or approximate-and-excluded):
  Run is disabled with the reason.
- **Even 200 drivers can't serve some stops**: those stops are unservable
  with "Could not be reached within the window"; the rest are routed.
- **Solver unreachable, slow, or malformed reply mid-search**: if a feasible
  solution exists, it is returned with a note; otherwise the run fails with
  the `OptimizerError` message. The matrix call failing ends the run failed
  ("The road network service could not be reached") unless the method is
  the straight-line estimate.
- **Another run already active for the organization**: CONFLICT with a
  plain message; the UI shows the active run's plan.
- **Server restarted mid-run**: the run row stays active until the
  15-minute stale check fails it; the page shows it as failed on the next
  poll after that; the result store is empty, so `runs.result` says expired.
- **Result fetched on another device**: the run log lists it as "run on
  another device"; this device shows inputs and counts only.
- **IndexedDB unavailable or full**: the result is kept in memory for the
  session with a notice; a quota error drops the oldest stored runs first.
- **Plan deleted while a run is computing**: the run finishes or fails
  normally; its `plan_id` becomes null; the result store drops it at expiry.
- **Worker, portal user, non-member, other organization**: FORBIDDEN or
  NOT_FOUND from the procedures; empty or `42501` from RLS and the
  functions.

## Out of scope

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

## Dependencies not to add

- `xlsx` from npm or SheetJS's CDN tarball; `exceljs` (D2).
- A PDF library (printing uses the browser).
- A zip library (no zip of CSVs).
- A queue, job runner or Redis for runs (in-process, as ADR 0016).
- `comlink` or another Worker wrapper (one small typed `postMessage`
  protocol).

## Coordination with open work

- **PR #126 (appointment photos)**: the build changes none of its files.
  These follow-ups wait until it merges, and go in a small docs PR (or in
  whichever bulk-routing PR is open then):
  - `docs/database/rls.md`: matrix rows (`route_plans`, `route_plan_stops`:
    office S I U D; `route_plan_runs`: office S, writes by the service role;
    `geocode_usage`: service role only), notes on the invoker functions,
    `reserve_geocode_lookups` (service role only) and the definer trigger
    functions in `private`, and `geocode_usage` in the "RLS enabled, no
    policies" accepted finding.
  - `docs/design/decisions.md`: Eric's 7a–7e answers and the design
    decisions in each PR.
  - `CLAUDE.md`: "Project state" mentions route plans; nothing else.
  - `src/types/database.ts` is only regenerated, never edited; `fake-supabase.ts`
    is not changed (verified above that it isn't needed).
- **PR #140 (db error allowlist)**: if merged first, run `pnpm db:messages`
  after each migration with a new `raise` (PR 1's cap message, `P0002`s in
  the functions) and commit the generated file. Procedures pass explicit
  messages, so masking doesn't change what users see.
- **PR #139 (pgTAP in CI)**: the new test files are hermetic (own orgs and
  `@test.local` users, every `postgres` lookup filtered by the fixture
  organization), so they pass on an empty local database and on the hosted
  project. `pnpm db:test` joins the verify step once #139 merges.
- **PR #142 (access control)**: its catalog needs two keys,
  `route_plans.view` (see plans, stops, runs) and `route_plans.manage`
  (create, import, geocode, fix, run, delete; requires `route_plans.view`),
  both default on for Manager and Dispatcher, off for Contractor, in group
  "Routes". If #142 lands first, the bulk-routing migration that follows adds
  the two enum values in their own migration with the `organization_roles`
  backfill, and its policies use `private.my_org_ids_with(…)`; if bulk
  routing lands first, #142's phase 3 maps these tables' office literals to
  the keys and `routePlans` procedures from `manageJobs` to the keys. The
  trusted runner's role check becomes `resolveMemberPermissions` with
  `route_plans.manage`. A note for #142's plan, not an edit to it.
- **PR #138 (review follow-ups), #141, #143, #136, #137**: no shared files
  found except `docs/database/README.md` and `docs/database/decisions/README.md`
  (also edited by #139 and #140); conflicts there are table rows, resolved
  on merge. #143 edits `src/env.ts`; this plan doesn't.
- **ADRs**: 0021 is this epic's (0017–0020 belong to #140, #139, #141/#142).
- **Remote migrations**: the remote holds #126's and #137's migrations
  beyond `main`; before each `apply_migration`, compare again and stop on
  anything unexpected.

## Verify command

```
pnpm lint && pnpm check && pnpm exec tsc --noEmit && pnpm exec vitest run
```

## Verification

The Definition of done from the workflow, for each PR, plus:

- Procedure tests for every procedure: cross-tenant (org A can't read or
  write org B's plan, stops or runs), multi-org (a user in two orgs sees only
  the active org's plans), per role (owner, admin, dispatcher allowed;
  worker FORBIDDEN; portal-only user and non-member FORBIDDEN).
- pgTAP: RLS per role and organization on each new table; column grants
  (no update of `row_number`, `row_count`, `stops_version`, `created_by`;
  no access to `geocode_usage`); the cap trigger; numbering under two
  inserts; duplicate marking; the status transition; `claim_…` skip-locked
  behaviour; `reserve_geocode_lookups` executable only by the service role
  and never granting past the limit; the one-active-run index; `on delete
set null` keeping run rows. Run with `pnpm db:test` once #139 merges,
  otherwise through `execute_sql` on the hosted project.
- Unit tests: header detection (every synonym, ties, unknowns), row
  validation (each reason), CSV and xlsx parsing, `zonedEpoch` across DST,
  the heuristic, VROOM fleet request and response parsing (fixtures), OSRM
  table and chunked legs, the sizing search (D11 cases), the result store
  (TTL, LRU, org check), export builders (formula escaping, BOM, sheet
  names), and the run store's retention logic, tested through an injected
  storage interface so no IndexedDB fake is needed.
- Running app: PR 1–5 each verified signed in as the seeded user with a
  300-row sample file generated for the test (fake Calgary addresses from
  the seed's streets, no real people's data), shots captured for the design
  record. PR 3 records the measured run time.
- Advisors: no new warnings beyond the accepted "RLS enabled, no policies"
  on `geocode_usage` (listed in the rls.md follow-up).

## Audit log

_Not audited yet._

## Scope-change log

_None._
