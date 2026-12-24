# Design reference: bulk routing, parts 2 to 6 (epic #123)

This is the shared design for the later parts of the bulk routing epic. It is not a plan and has no status. Each part gets its own plan from [\_template.md](_template.md), which restates what it builds, is audited, and then becomes the authority for it. A part that changes something here updates this file in the same commit. Part 1 is [bulk-routing.md](archive/bulk-routing.md). Facts about npm and the solver config were checked on 2026-12-21, and about main on 2026-12-23.

| PR  | Issue           | Ships                                                                                  | Branch                      |
| --- | --------------- | -------------------------------------------------------------------------------------- | --------------------------- |
| 1   | #117, part #118 | The plan and stops tables; upload, column preview, plan list, stops table              | `feat/bulk-routing`         |
| 2   | #118            | Location columns; geocoding in batches with progress; daily limit; address fix and pin | `feat/bulk-routing-geocode` |
| 3   | #119            | Inputs form, sizing, run log, results kept in the browser, a summary table             | `feat/bulk-routing-sizing`  |
| 4   | #120            | Results map, driver list, run history and side-by-side comparison                      | `feat/bulk-routing-results` |
| 5   | #121            | Driver exports, print sheets, the unmatched-rows report, re-upload into the same plan  | `feat/bulk-routing-exports` |
| 6   | #122            | The chosen run stored on the server, routes assigned to members or crews               | `feat/bulk-routing-assign`  |

The parts are built in order. Each new screen gets a clickable board for Eric before code.

## Decisions

Eric's answers, fixed for every part:

| Topic                       | Answer                                                                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sizing inputs (#123)        | Deadline window; time per stop (a default, plus an optional column); vehicle capacity                                                                                                   |
| Drivers (#123)              | Calculate N drivers and N balanced routes. Assigning people is optional                                                                                                                 |
| Depot (#123)                | Optional. Without one, a route starts at its first stop                                                                                                                                 |
| Sizing method (7c)          | "Up to you"                                                                                                                                                                             |
| What-if runs (7d)           | "keep in browser via IndexDB or something, retention up to you"                                                                                                                         |
| Lunch break, max shift (7e) | "Yes, no": a lunch break option, and no shift limit beyond the window                                                                                                                   |
| 2026-12-21, decision 7      | "1,000 stops per plan, duplicates kept and flagged, fixed rows return to the same plan, 5,000 lookups a day, a generated 300-row sample, and only the chosen run stored on the server." |

Agent defaults, not named to Eric, who may veto them:

- **Runs (PR 3)**: one sizing run at a time per organization, and 50 in any 24 hours.
- **Approximate locations (PR 2, 3)**: stops located only to a town or worse are left out of runs unless "Include approximate locations" is on. Each can be fixed or pinned.
- **Browser history (PR 3)**: the 10 latest runs per plan, for 30 days, cleared at sign-out and on any change of user.
- **Duplicates (PR 3)**: a run option, "Leave out duplicate stops", off by default. Duplicates are worked out when read (part 1, D6), so the option is a filter.

## PR 2: geocoding (#118)

**Schema.** Adds to `bulk_route_stops` the location columns `properties` has (`location`, generated `latitude` and `longitude`, `geocoded_at`, `geocode_source`, `geocode_accuracy`), plus `geocode_status` (`pending` by default, `claimed`, `done`, `failed`), `geocode_error` and `geocode_claimed_at`; UPDATE grants on the address, value and location columns and on `invalid_reason` and `address_key`, which change when an address is fixed; an office update policy; and the new columns in the stops view and the overview counts. Problem rows are never geocoded.

- `claim_bulk_route_stops(p_organization_id, p_plan_id, p_limit)`: `security invoker`. Claims up to 25 pending stops with `for update skip locked`, so two tabs never look up the same stop. A claim older than 2 minutes can be taken again.
- `geocode_usage` (`organization_id`, `day`, `lookups`; primary key on the first two): RLS on, no policies, all revoked from `anon` and `authenticated`.
- `reserve_geocode_lookups(p_organization_id, p_requested, p_daily_limit)`: atomically grants what is left of today's (UTC) limit. Executable by `service_role` only.

**Flow.** The plan page calls `bulkRoutes.geocodeNext` in a loop while stops are pending, so no request runs long. Closing the tab pauses it and reopening resumes. Each call:

1. claims up to 25 stops;
2. looks them all up in `geocode_cache`;
3. reserves provider lookups for the misses only;
4. looks up only as many as were granted, 4 at a time, and writes trusted results to the cache;
5. writes each result to its stop with the user's session, and returns ungranted misses to `pending`.

No provider call happens without a grant, and a failed reservation grants 0. When the limit is reached, the loop stops and the page says when it resumes. `geocodeAddressCached` (`src/server/trusted/geocode-cache.ts:38`) is split into a cache lookup and a provider step, keeping its signature. A null city becomes `''` in the geocoder's `AddressInput`, which `formatAddressQuery` already leaves out.

**Procedures.** `geocodeNext`; `retryFailed`; `fixStop` (address, packages, minutes, notes: validated by `mapRow`'s rules, geocoded in the same order for its one address, and written with its new location in one update, so an old location never stays on a new address); `pinStop` (`geocode_source = 'manual'`, which wins until the address changes).

**Screens.** Progress ("412 of 1,000 located"), a status for stops that aren't located in place of part 1's check icon, "Fix address" and "Place on map" per stop. The pin control is built on `MapView`.

**Accepted when** a 1,000-row plan geocodes with progress and no request over about 20 seconds; reopening resumes; one failing row stops nothing; approximate stops are flagged as `isLowConfidence` defines; a fixed or pinned stop becomes usable; a grant of 0 makes no provider call.

## PR 3: sizing (#119)

**Inputs**: window start and end (09:00 to 17:00), minutes per stop (3), capacity (optional; blank means no limit), depot (optional, through the existing `AddressAutocomplete` or `locateDepot`, which follows PR 2's limit), return to depot (on), lunch break (off; 30 minutes, starting between 11:30 and 13:30), include approximate locations (off), leave out duplicate stops (off). The last inputs are saved on the plan. Times are wall-clock on the plan's date in `organizations.timezone`, converted by a DST-safe helper.

### Method

A search over the driver count on one shared travel matrix. S is the number of servable stops.

1. **Pre-checks.** A stop can't be served, with the reason shown, when it has no usable location, its packages exceed the capacity, its service time exceeds the window, or the drive from the depot plus service (plus the drive back only when "Return to depot" is on) exceeds the window.
2. **Lower bound** L: the larger of ⌈packages ÷ capacity⌉ and ⌈service time ÷ window⌉, at least 1.
3. **Upper bound.** Solve with M = min(200, S, max(2L, L + 10)) vehicles, each with a fixed cost above any route's cost, so the solver uses as few as it can. It uses U.
   - Nothing unassigned: U is the upper bound.
   - Some unassigned and U < M: a vehicle was spare, so those stops can't be reached in the window. They become unservable, and U is the upper bound.
   - Some unassigned, U = M and M < min(200, S): double M (up to that ceiling) and solve again. A travel-heavy plan therefore never has reachable stops marked unservable for lack of vehicles.
   - Some unassigned at the ceiling: when M = S they are unreachable. When M = 200 < S they are listed as "Needs more than 200 drivers", the answer is 200, and steps 4 and 5 are skipped.
4. **Binary search** on [L, U − 1] with exactly N vehicles. The smallest N that places every servable stop wins. The solver is a heuristic, so the screen says "the smallest found".
5. **Balance**: one more solve with that N and `max_tasks` of ⌈S ÷ N⌉ plus 10% (at least 1). If it leaves a stop out, step 4's result stands and a note says the routes couldn't be evened out.

**Limits**: 30 seconds per solve in steps 3 and 4, 60 in step 5; 8 minutes per run, counted from when it starts running; 12 solves, with the last kept for step 5.

- Cut short with a full result in hand: return the best one, noted "Search stopped early; fewer drivers may be possible".
- Cut short in step 3 with stops unassigned: return a partial answer, "At least M drivers are needed", and list those stops as "Not placed: the search stopped early", never as unservable.
- Cut short before the first solve returns: the run fails with a plain message.

### Solver

- **Open routes.** VROOM needs a start or an end on every vehicle, so "no depot" can't be sent as coordinates. The run fetches one duration and distance matrix from OSRM's `table` service and sends VROOM custom `matrices` with `location_index`. Without a depot, one added row and column of zeros serves as every vehicle's start and end. OSRM's table is called once per run.
- **OSRM requests** use `polyline6(…)` coordinates; 1,002 points still make a URL of 10 to 20 KB, so a proxy in front of OSRM must accept 32 KB request lines. Road lines come afterwards from `route`, in chunks of 100 points (`OSRM_MAX_POINTS`, `src/server/optimizer/osrm.ts:14`).
- **Config changes** in `docs/ops/optimizer.md`: OSRM `--max-table-size` from 1000 to 6000 and vroom-express `limit` from `1mb` to `32mb`. `maxlocations: 1000` counts jobs' locations; check it against 1,000 stops plus the depot in the timing test.
- **Without VROOM** (`OPTIMIZER_PROVIDER` unset, today's default), the same search runs on a deterministic in-process heuristic: a sweep by angle, nearest-neighbour filling under the window, capacity, `max_tasks` and break, then 2-opt. It uses OSRM's matrix when `OSRM_URL` is set, and otherwise straight-line distance × 1.3 at 35 km/h. Screens and exports label it "Estimate". The fake optimizer uses it at a fixed speed, so tests need no solver.
- **Code**: `Optimizer` in `src/server/optimizer/types.ts` gains optional `solveFleet` and `table`; `optimize` is unchanged. The search is a pure module that is given a solver.
- **5,000+ stops** need more than this: a 5,000² JSON matrix is about 300 MB, so VROOM would run beside the app as a CLI or library. Nothing is built for it.

### Runs

- `bulk_route_runs` records every accepted run, including failed and cancelled ones: `plan_id` (null once the plan is deleted), `requested_by`, `status` (the existing `optimization_status` enum), `method`, `provider`, `inputs` (no coordinates), `stops_hash`, stop and driver counts, totals, `note`, `error`, timings, `cancelled_at`, `cancelled_by`. No locations and no routes. Office staff can only read it, so nobody can reset the daily count by deleting rows; the trusted runner writes it. A partial unique index allows one active run per organization.
- `stops_hash` covers the servable stops' ids, locations, packages and minutes. When the plan's current hash differs, the results say "Stops changed since this run". This needs no counter or trigger on the stops.
- The runner follows `src/server/trusted/optimization-runner.ts`: check the caller's membership again, fail a stale run, insert, answer at once, work in the background, poll every 2 seconds. Differences:
  - **Queue**: 2 runs compute and 2 wait per server process. When full, the start is refused with TOO_MANY_REQUESTS before a row is inserted.
  - **Conditional writes**: a run moves to `running` only from `queued` and finishes only from `running`, so a cancel and a finish can't both win. Stale means 15 minutes running or 20 queued.
  - **Cancel**: `failed` with `error = 'Cancelled'` and `cancelled_at`. The shared enum is not extended.
  - **Result**: held in server memory for 30 minutes (20 at most) until the browser fetches it and stores it. `runs.result` reads the run row through RLS first. A lost result says "run it again".
- **Browser store**: IndexedDB through `idb` 8.0.4, keyed by user, organization and plan. Cleared from the callback `AuthProvider` gives `createUserChangeTracker` (`src/integrations/auth/context.tsx:40`), and also when the first lookup finds no user, which that tracker doesn't report. Runs of deleted plans and of organizations the user has left are removed. When IndexedDB is unavailable, results last for the session and the page says so.

**Accepted when** deterministic tests cover: the window binds, capacity binds, depot and no depot, return on and off, each unservable reason, doubling M, the 200 ceiling, the break, the balance step, and both early stops; every accepted run has a row without coordinates; and the timing test below is recorded.

**Timing test (#119).** Docker works on the coordinator's machine (30 GB of RAM), so the coordinator runs it there during PR 3; nothing is needed from Eric. Set up `docs/ops/optimizer.md`'s docker-compose with the Alberta extract and the config changes above, then run `scripts/bulk-routes/measure-sizing.ts`: 1,000 seeded points on Calgary roads through the full search, printing each solve and the total. The target is under 8 minutes on VROOM v1.14.0. Record the result in PR 3's ADR. The estimate's timing does not count.

## PR 4: results (#120)

On the plan page: drivers needed, stops not served, latest finish, total driving; a driver list (stops, packages, drive time, distance, finish); unserved stops with reasons; and a map with a colour per driver, the selected driver's stops numbered and the others faded, reusing `MapView`'s other-routes layer. Beyond 12 drivers the colours repeat and the driver number tells them apart. History lists this browser's runs, marks server-logged runs from other devices as such, and compares up to 3 side by side. Checked in the running app with the 300-row sample.

## PR 5: exports and re-upload (#121)

- **Built in the browser** from the plan's stops and the selected run. `write-excel-file` moves to dependencies and is used through its `/browser` entry.
- **Per driver**: CSV (UTF-8 with BOM, CRLF) and xlsx: sequence, address, packages, notes, planned arrival, drive from previous. **All drivers**: one workbook with a summary sheet and a sheet per driver. **Print**: one page per driver through `window.print()`.
- **CSV formula guard**: papaparse's own `escapeFormulae: true` misses a formula cell that contains a line break (tried on 5.7.2), so the export passes `/^[=+\-@\t\r\n]/`. xlsx cells are written as strings and need no guard.
- **Unmatched rows**: the plan's original columns, then `reason`, then `plan_row`, as CSV and xlsx. Covers problem rows, stops that couldn't be located, stops left out as approximate, and the selected run's unserved stops.
- **Re-upload into the same plan**: "Add rows from a file" accepts a file whose columns, apart from `reason` and `plan_row`, match the plan's. A row with a `plan_row` replaces that stop, keeping its row number and resetting its location. Other rows are added after the last one, raising `row_total`, within 1,000. Their `source_row` refers to the new file, so PR 5's plan settles how the table tells the two files apart. On the way in, `rows.ts` drops an apostrophe at a cell's first position when `=`, `+`, `-`, `@`, tab, CR or LF follows, which undoes the guard; `raw_values` keeps the cell as it was.
- **Accepted when** files open cleanly in Excel, Google Sheets and Numbers; the guard covers multi-line cells; and a fixed file replaces its rows with no added apostrophes.

## PR 6: chosen run and assignment (#122)

- "Use this run" stores that one run on the server in `bulk_route_routes` and `bulk_route_route_stops` (stop order and planned times, no copied addresses). Choosing another run replaces it. What-if runs stay in the browser.
- Each stored route can be assigned to an active member or a crew of the same organization, enforced by composite foreign keys, or left unassigned. The name appears in the exports.
- A what-if run changes no assignment. Choosing a different run clears them, after a confirmation that says so.
- Its plan settles what happens to a stored route when a stop is replaced or a member leaves.

## Assumptions to test

| Assumption                                                                                                                    | Settled by          |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| VROOM v1.14 accepts custom `matrices` with start and end indexes, `costs.fixed`, `max_tasks` and `breaks` as its API doc says | PR 3's timing setup |
| vroom-express honours per-request `options.l` and `options.x` with `override: true`                                           | PR 3's timing setup |
| A zero row and column gives routes that start at their first stop                                                             | PR 3's timing setup |
| OSRM's `table` accepts `polyline6(…)` and a 20 KB request line                                                                | PR 3's timing setup |
| The app stays one long-lived Node process (`docs/deploy.md`: one container), so background runs and the in-memory result work | Recheck in PR 3     |

## Notes for later parts

- **Reads over 1,000 rows**: PostgREST returns at most 1,000 (`max_rows` in `supabase/config.toml`), so runs read stops with `allRows` (`src/integrations/trpc/paging.ts`), which pages by id. Order by `row_number` afterwards.
- **Shared MapTiler account**: every organization uses the same keys, so 5,000 lookups a day bounds one organization and not the account. PR 2's ops note says to watch usage.
- **Access**: every procedure uses `requireOrgPermission('manageJobs')`. When PR #142 lands, they move to its `routes.manage` key, and PR 3's runner uses the same key.
- **Database messages**: run `pnpm db:messages` after any migration that raises an error; CI fails until its output is committed.
- **Decision records**: PR 3 writes its own ADR for sizing and browser-held results.
- **Existing defect, not fixed here**: `buildVroomRequest` (`src/server/optimizer/vroom.ts:55`) leaves out both `start` and `end` for a crew route that has neither, which VROOM rejects.

## Out of scope for the epic

- Clients, properties or jobs from uploaded rows; hiring; live tracking; proof of delivery (#123).
- Arrival windows per stop, several depots, mixed vehicles, multi-day plans, a maximum shift length (7e).
- More than 1,000 stops per plan; storing uploaded files; sharing what-if runs between devices.
- Changes to Route Builder's or Saved routes' own scheduling and optimizing.
- A PDF library, a zip library, a queue or Redis.
