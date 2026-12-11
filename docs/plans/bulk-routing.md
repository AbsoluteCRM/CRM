# Plan: Route plans, part 1: upload and review an address list

- **Slug / branch**: `bulk-routing` / `feat/bulk-routing`
- **Tier**: full (new tables, RLS, tRPC, routes, UI)
- **Status**: draft
- **Scope**: PR 1 of the bulk routing epic (#123): #117, plus the stops table
  that #118 geocodes into. This status covers PR 1 only. The design for
  PRs 2–6 is the reference in [bulk-routing-epic.md](bulk-routing-epic.md);
  each later PR gets its own plan file (`bulk-routing-geocode.md`,
  `-sizing`, `-results`, `-exports`, `-assign`), written from the template,
  adopting the parts of the reference it builds, and audited and approved
  before that PR starts. So when PR 1 sets this file to `implemented`,
  nothing unbuilt is marked implemented (merge condition 5).
- **Confidence**: 85%. Eric settled the five questions the epic left open
  (7a–7e), and the repo and package facts below are verified (the geocoding
  module, the remote's migrations, the auth tracker, the libraries' sources
  on npm). What keeps PR 1 under 95%: three agent defaults that change what
  PR 1 builds and that Eric hasn't seen (B1 the caps, B4 duplicate handling,
  B7 fixed rows going back into the same plan, which shapes PR 1's update
  grants), O4 (the sample file PR 1 is verified with), and the coordinator's
  reading of 7a–7e, which Eric hasn't confirmed. The other questions in the
  batch (B2, B3, B5, B6, O1, O3) gate later plans, not this one; they are
  asked now so Eric answers once.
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
- **7c**: the sizing method is the agent's call (epic D11–D14).
- **7d**: what-if runs (the computed routes) are kept in the browser in
  IndexedDB, not in the database. Retention is the agent's call (epic D17).
- **7e**: yes to a lunch break option; no to a maximum shift length beyond
  the deadline window.

## Goal

An office user (owner, admin, dispatcher) uploads a CSV or xlsx of
addresses, confirms which column is which in a preview, and gets a stored
**route plan**: a standalone, org-scoped list of stops that creates no
clients, properties or jobs. Rows that can't be used are stored with a
reason and shown under Problems; duplicates are flagged (or left out on
request) and never vanish. The plan list and a plan's stops table show what
was imported. Stops are stored ready for geocoding (`pending`); locating
them is PR 2. The epic's goal and later parts are in
[bulk-routing-epic.md](bulk-routing-epic.md#goal-of-the-epic).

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
| Q10 | 7c: sizing method                | "Up to you." Epic D11–D14.                                                                                                                                                     |
| Q11 | 7d: what-if runs                 | "keep in browser via IndexDB or something, retention up to you." Results live in IndexedDB; epic D17.                                                                          |
| Q12 | 7e: lunch break / max shift      | "Yes, no." A lunch break option; no maximum shift length beyond the window.                                                                                                    |
| Q13 | Build on existing code           | Reuse the optimizer (ADR 0016: `src/server/optimizer`, VROOM + OSRM, `OPTIMIZER_PROVIDER`) and geocoding (ADR 0013: `src/server/geo`, `geocode_cache`) (#123, from the brief). |

Agent defaults this PR builds (Eric may veto any of them; the ones that
change the outcome are in the batch under [Open questions](#open-questions)).
The numbers are shared with the epic design, which holds D6's later caps and
D9–D23.

- **D1 Names.** Tables `route_plans` and `route_plan_stops` (later PRs:
  `route_plan_runs`, `geocode_usage`); tRPC router `routePlans`; pages
  `/route-plans` and `/route-plans/$planId`; design record
  `docs/route-plans/`; table doc `docs/database/tables/route-plans.md`; UI
  label "Route plans". New ADR **0021** "Route plans: standalone stops,
  browser-held results, fleet sizing" (0017 is #140's, 0018 #139's, 0019
  #144's, 0020 is named in #142's plan).
- **D2 Libraries (7b).** From the npm registry, pinned to exact versions (no
  `^`). Checked on 2026-12-11 against npm's bulk advisory endpoint: none has
  an advisory (papaparse's one advisory affects only versions below 5.2.0).
  PR 1 adds:
  - **CSV read: `papaparse` 5.7.1** (MIT, no dependencies) and
    `@types/papaparse` (dev). Runs in a Worker, detects `,` `;` tab and `|`,
    and can stop after N rows (`step` with `abort`). Its `unparse` is used
    for export in PR 5 with a custom formula guard (epic D20).
  - **xlsx read: `read-excel-file` 9.3.26** (MIT) through its
    **`read-excel-file/universal-single-thread`** entry. The
    `read-excel-file/web-worker` entry is a deprecated alias of `/browser`
    (its source says "This is a legacy export") whose unzipper spawns its own
    workers; the single-thread entry spawns none, takes a `Blob` or
    `ArrayBuffer`, and imports only `fflate` and `saxen` (traced in the
    package source), so it runs inside our own Worker. It returns every
    sheet with its name, which gives the sheet picker.
  - **`write-excel-file` 4.1.13** (MIT) as a **devDependency**, only for
    the unit tests, which build their xlsx fixtures with
    `write-excel-file/node`. PR 5 moves it to dependencies at the same pin
    and uses `write-excel-file/browser` (which imports only `fflate`).
  - Later: `idb` 8.0.4 (ISC) in PR 3.
  - Not chosen: **`xlsx` (SheetJS) from npm**, stuck at 0.18.5 with two
    unfixed high advisories (prototype pollution GHSA-4r6h-8v6p-xvw6, ReDoS
    GHSA-5pgg-2g8v-p4x9); its fixed builds exist only on SheetJS's own CDN,
    outside the registry and its lockfile integrity. **`exceljs` 4.4.0**: no
    release since 2023, 21 MB unpacked, and it pulls `unzipper` 0.10, which
    has a high advisory (GHSA-2756-j7rr-9464).
  - **Supply chain**: `read-excel-file`, `write-excel-file` and their own
    dependencies `worker-f`, `unzipper-esm` and `archiver-node` are all
    published by one npm account, with a fast release cadence. Their
    dependency ranges use `^`, so the exact top-level pins alone don't fix
    the tree: the committed `pnpm-lock.yaml` (with integrity hashes) and
    CI's `pnpm install --frozen-lockfile` do. An upgrade is its own reviewed
    PR that reads the packages' diffs. Commit 3 runs `pnpm audit` after the
    install and records the result in the PR. The repo has no Dependabot,
    so `pnpm audit` is the check. A `minimumReleaseAge` in
    `pnpm-workspace.yaml` (pnpm 10.16+, the repo uses 10.28) would add a
    waiting period for every package; that's a repo-wide choice, not made
    here.
- **D3 Parsing (7a).** `src/lib/route-plans/parse.worker.ts` (a module
  Worker, `new Worker(new URL('./parse.worker.ts', import.meta.url), { type:
'module' })`) runs papaparse or read-excel-file and posts back `{ sheets?,
headers, rows: string[][], emptyRowsSkipped, tooManyRows }`. Checks, in the
  Worker, before parsing:
  - `.csv` or `.xlsx` only, by extension and, for xlsx, the zip signature;
  - CSV: file ≤ 10 MB;
  - xlsx: file ≤ 5 MB, and the zip's central directory (read by a small
    pure helper, `zipEntrySizes`, in the Worker) must list a total
    uncompressed size of at most 25 MB for its `.xml` and `.rels` entries,
    with no ZIP64 entries. `fflate`, which `read-excel-file` unzips with,
    sizes each output buffer from that directory and doesn't grow it
    (`inflateSync` with a given `out`, read in fflate 0.8's source), so the
    check bounds the memory the unzip can take.
  - **Encoding and cells**: CSV is decoded with `TextDecoder('utf-8', {
fatal: true })`, which drops a BOM; any other encoding fails with "Save
    the file as CSV UTF-8 and try again". The first non-empty row is the
    header unless the user ticks "No header row" (columns become "Column A",
    …). Every cell becomes a string: dates as `YYYY-MM-DD`, numbers as
    written. Fully empty rows are skipped and counted in the preview.
  - **Row limit**: CSV parsing stops after 1,001 data rows (`step` and
    `abort`), so a large CSV can't exhaust the tab. An xlsx sheet is parsed
    whole (read-excel-file has no row limit), so for xlsx the size checks
    above are what protect the tab, and the row count is checked after
    parsing. Either way, more than 1,000 data rows is refused with the limit
    in the message.
  - A Worker crash still only ends the Worker; the page shows "This file
    could not be read". The server never receives or parses a file.
- **D4 Validation (7a).** One pure module, `src/lib/route-plans/rows.ts`,
  turns a raw row plus a mapping into a stop or an invalid row with a
  reason. The Worker uses it for the preview; `routePlans.appendRows` runs it
  again on the server as the authority, and stores the server's result, not
  the browser's. The browser sends only the raw cells, in file order, and the
  mapping, never pre-mapped values or row numbers: the database numbers the
  stops in insert order (see [Schema](#schema)), and the preview's row numbers are labels
  only. For CSV cells, `rows.ts` drops an apostrophe that comes right before
  `=`, `+`, `-`, `@`, tab, CR or LF, undoing the formula guard that PR 5's
  CSV export (and other tools) add, so a re-imported report keeps its
  original text.
- **D5 Duplicates (B4).** A duplicate is a row whose duplicate key equals an
  earlier row's in the same plan. The key is `normalizeAddress` (moved from
  `src/server/geo/address.ts` to `src/lib/geo/address-key.ts` so the browser
  can use it too) plus `|` and the cleaned unit (`address_line2`), because
  `normalizeAddress` leaves the unit out (it is the geocoding cache key, and
  a unit doesn't move the location) while two units in one building are
  different deliveries. The key is stored as `address_key`. The database
  decides, across chunks and later uploads, and stores `duplicate_of_row`.
  Duplicates are **kept and flagged** by default (two parcels for one house
  are normal); the preview has a "Leave out duplicate rows" switch, and
  left-out rows are stored as `excluded` with "Duplicate of row N", so they
  appear in the unmatched-rows report. Nothing is dropped silently.
- **D6 Caps (B1)**, constants in `src/lib/route-plans/limits.ts`, mirrored in
  SQL where the database enforces them. PR 1's:
  - stops per plan: **1,000** (trigger-enforced; raising it later is a
    constant in TypeScript and SQL plus the solver limits in epic D12);
  - plans per organization: **100** (the procedure checks; the UI says
    "Delete an old plan first");
  - columns per file: 100; cell: 1,000 characters; header: 200 characters;
    stored raw row: 16 KB; notes: 1,000 characters;
  - rows per `appendRows` call: 200 (so a request stays under about 3 MB).
  - Geocoding and run caps are epic D6.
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
- **D18 Plan lifecycle.** A plan is `importing` until the last chunk is in,
  then `ready`. An import cut off halfway shows "Import incomplete: 400 of
  1,000 rows" with "Delete plan". Plans stay until a user deletes them;
  deleting removes its stops (cascade). (PR 3's run rows keep `plan_id` null
  on delete, so the daily run count can't be reset by deleting plans.)
- **D19, PR 1's part (B7).** Fixed rows go back into the same plan (epic
  D19, PR 5). PR 1's schema allows it: a stop can be updated in place
  through column grants, and its row number never changes.
- **D21 Access.** Office roles only, as #118 and #120 say. Procedures use
  `requireOrgPermission('manageJobs')` (owner, admin, dispatcher) and every
  query filters by `ctx.organizationId`; RLS uses
  `private.my_org_ids('{owner,admin,dispatcher}')`. The nav entry "Route
  plans" uses the existing `route-builder` section, so `permissions.ts`
  (which #142 rewrites) is untouched. **For #142**: route plans use #142's
  existing `routes.manage` key ("Build, auto-assign, optimize routes", which
  requires `jobs.view_all`; default on for Manager and Dispatcher, off for
  Contractor) for reading and writing, rather than new `route_plans.*` keys.
  That matches the nav, since #142 maps the Route builder section to
  `routes.manage`, and needs no new enum values or backfill. The cost: no
  read-only access to route plans; if that is wanted later, a
  `route_plans.view` key can be added then.
- **D22, PR 1's part.** A plan has a date, default tomorrow in the
  organization's time zone (`organizations.timezone`).

## Open questions

One batch for Eric, each with a recommendation. PR 1 waits on **B1, B4, B7
and O4**; the others gate the later PRs' plans and are asked now so Eric
answers once.

- **B, defaults that change the outcome** (answer "all as recommended", or
  name the ones to change):
  - **B1 Caps (PR 1)**: at most **1,000 stops per plan** and **100 plans per
    organization**. Recommended: yes (#123's "about 1,000"; plans are
    deleted by hand, so 100 keeps the list usable).
  - **B2 Geocoding budget (PR 2)**: at most **5,000 address lookups per
    organization per day** (repeat addresses are free from the cache).
    Recommended: yes; it allows five full plans a day and bounds the shared
    MapTiler account (epic ops notes).
  - **B3 Sizing runs (PR 3)**: **one sizing run at a time per organization**,
    and **50 a day**. Recommended: yes; a run can hold the solver for up to
    8 minutes.
  - **B4 Duplicates (PR 1)**: rows with the same address and unit are
    **kept and flagged**, with a "Leave out duplicate rows" switch at
    import. Recommended: yes (two parcels for one house are normal).
  - **B5 Approximate locations (PR 2–3)**: stops located only to a town or
    street are **left out of runs by default**, with an "Include approximate
    locations" switch and a way to fix or pin each. Recommended: yes; a
    town-centre pin would distort the routes.
  - **B6 Browser history (PR 3)**: each browser keeps the **10 latest runs
    per plan for 30 days**, **cleared at sign-out** (and on any change of
    user). Recommended: yes.
  - **B7 Fixed rows (PR 5, schema in PR 1)**: the "rows that couldn't be
    used" file, fixed and uploaded, **goes back into the same plan**,
    replacing those rows. Recommended: yes; a new plan would lose the rows
    that were fine.
- **O1 (changes PR 6, #122): should the run a user chooses as final be
  stored on the server?** 7d keeps results in the browser. Assigning routes
  to members or crews, and showing "who has which route" to anyone else or on
  another device, needs the chosen routes on the server. **Recommendation**:
  yes, but only the one run the user marks "Use this plan", in
  `route_plan_routes` and `route_plan_route_stops` (stop order and planned
  times, no copies of addresses), replaced when another run is marked;
  what-if runs stay browser-only. Assignments then belong to that stored run:
  a later what-if doesn't change them, and marking a different run as final
  clears them after a confirmation that says so (#122's "clearly told"). The
  alternative is to keep assignments in IndexedDB too, which makes them
  invisible to everyone else. PR 6 is not planned until Eric answers.
- **O3 (changes PR 3's acceptance, #119): the 1,000-stop timing on the
  self-hosted VROOM.** #119 asks for "a 1,000-stop POC [that] completes in
  reasonable time on the self-hosted VROOM". Agents here can't run Docker (no
  Docker daemon in this environment), so the in-process estimate is all an
  agent can time, and it doesn't measure VROOM. **Recommendation**: Eric runs
  PR 3's `scripts/route-plans/measure-sizing.ts` once against the
  docker-compose in `docs/ops/optimizer.md`, on a machine with Docker and
  about 8 GB of RAM: download the Alberta extract from Geofabrik, prepare it
  with the three OSRM commands there (tens of minutes), start OSRM with
  `--max-table-size 6000` and VROOM v1.14.0 with `limit: '32mb'`, then run
  the script with `VROOM_URL` and `OSRM_URL` set; or he gives the agent a
  VROOM and OSRM it can reach. The alternative is an explicit waiver: PR 3
  merges with the estimate's timing, the waiver is logged, and #119's POC
  box stays open.
- **O4 (PR 1–5 verification, #120): the "real 300-row sample".** #120's
  done list says "Verified in the running app with a real 300-row sample".
  **Recommendation**: a generated file, `docs/route-plans/sample-300.csv`
  committed in PR 1: 300 rows of plausible Calgary addresses (real street
  names from the seed's streets, house numbers in plausible ranges, real
  postal-code prefixes), quantities and notes, with no names, phones or
  other personal data, plus a few deliberate problems (a blank street, a
  bad quantity, two duplicates). Some generated addresses will match real
  houses, which is what makes geocoding realistic, and the file says no
  person is linked to them. The alternative is a real customer file from
  Eric with personal fields removed, which would not be committed.
- **O2 (ops, not a question)**: the solver config; see the epic's ops notes.

## Assumptions

| Assumption                                                                                                                         | User-confirmed?                    |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| The reading of 7a–7e above                                                                                                         | yes (coordinator), Eric to confirm |
| Vite bundles `read-excel-file/universal-single-thread` into a module Worker without changes (it uses no DOM, `window` or `Worker`) | no (source read; checked in PR 1)  |
| A multi-row PostgREST insert fires the per-row trigger in the order of the JSON array, so stops are numbered in file order         | no (checked by a pgTAP test)       |

## Verified facts (repo, remote and npm, 2026-12-11)

- `src/server/geo/address.ts`: `normalizeAddress` joins line1, city,
  region, postal code and country, and leaves out `line2`; `addressHash`
  (the `geocode_cache` key) hashes it with `node:crypto`, so
  `normalizeAddress` moves to a browser-safe file and `address.ts`
  re-exports it.
- `src/server/trusted/geocode-cache.ts`: `geocodeAddressCached` probes the
  cache, then the geocoder, never throws, and writes trusted results back
  (PR 2 splits it, epic D9).
- `src/integrations/auth/user-change.ts`: `createUserChangeTracker(clear)`
  calls `clear` when the user id changes, never on the first lookup;
  `AuthProvider` passes `() => queryClient.clear()` (PR 3 adds the run store
  clear, epic D17).
- `supabase/migrations/20261002014117_foundation.sql`: default privileges
  revoke everything on new public tables from `anon`, and INSERT, UPDATE,
  TRUNCATE, REFERENCES and TRIGGER from `authenticated`, which keeps SELECT
  and DELETE; `geocode_cache` adds `revoke all … from authenticated, anon`.
- `src/integrations/trpc/test/fake-supabase.ts` records every call and
  returns queued results generically, so new procedure tests need no change
  to it (it is on PR #126 and must not change).
- `src/components/layout/SidePanel.tsx` lists nav entries with a `Section`;
  `canSee` lets every non-worker see every section.
- Remote: `organizations` has `country` (`not null default 'CA'`), `region`,
  `timezone` (`not null`), `settings`.
  Remote migrations = `main` plus `20261210165505_visit_completion_photos`
  (PR #126) and `20261211142218_invite_confirmed_email` (PR #137). No
  `route_plan*` table exists.
- npm, 2026-12-11: `papaparse` 5.7.1; `read-excel-file` 9.3.26, whose
  exports are `universal`, `universal-single-thread`, `browser`, `node` and
  `web-worker` (deprecated in its changelog, "legacy" in its source);
  `write-excel-file` 4.1.13 (dependencies `archiver-node`, `fflate`).
  `read-excel-file`, `write-excel-file`, `worker-f`, `unzipper-esm` and
  `archiver-node` list one maintainer; `papaparse` lists two others.
- papaparse 5.7.1 source: `escapeFormulae: true` uses
  `/^[=+\-@\t\r].*$/`, which doesn't match a formula cell that contains a
  line break; a `RegExp` passed as `escapeFormulae` is used instead (epic
  D20).
- The CI workflow installs with `pnpm install --frozen-lockfile`; the repo
  has no Dependabot config.
- This environment has the Docker client but no Docker daemon.

## Design refs

- Mock: none. The screens are proposed under [Routes and UI](#routes-and-ui).
  Eric may sketch them in Claude Design first; a mock would go in the design
  record.
- Screens: new `docs/route-plans/ui.md` with sections "Route plans" and
  "Import a file" and "Plan: stops"; a row in `docs/design/README.md`'s
  feature table. Later PRs add their sections.

## Layers touched

- [x] Migration (`supabase/migrations/…_route_plans.sql`)
- [x] RLS policies / pgTAP tests (`supabase/tests/route_plans_test.sql`)
- [x] `docs/database` (new `tables/route-plans.md`, `README.md` domains and
      migration table, `erd.md`, ADR 0021). `rls.md` is a follow-up while
      PR #126 is open (see [Coordination](#coordination-with-open-work))
- [x] Types (`pnpm db:types`, regenerate only)
- [ ] Middleware (none: `requireOrgPermission('manageJobs')` exists)
- [x] tRPC procedures (`src/integrations/trpc/route-plans.ts`, `router.ts`)
- [x] Routes / loaders (`/route-plans`, `/route-plans/$planId`; no loader
      prefetch of protected procedures, per Bootstrapping)
- [x] UI components (`src/components/route-plans/*`)
- [x] Stories
- [x] Tests
- [ ] Sentry (no `createServerFn` and no background work in PR 1; tRPC is
      traced by the existing middleware)
- [x] Design record (`docs/route-plans/ui.md`, shots; `docs/design/decisions.md`
      as a follow-up)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/routes/**`, `src/server/geo/address.ts`
(the re-export). Not touched: `src/env.ts`, `.env.example`,
`src/integrations/auth/**`, `src/integrations/organization/**`,
`src/lib/supabase/**`, `docs/database/rls.md` (deferred). The `security`
agent gates the merge.

## Changes

### Schema

Migration `route_plans`. It follows the conventions in
`docs/database/README.md`: uuidv7 ids, `organization_id` with composite
foreign keys, `created_at`/`updated_at` with `moddatetime`, indexes led by
`organization_id`, the array form of policies, nothing for `anon`. Each new
table starts with `revoke all on … from anon, authenticated` and then grants
SELECT, DELETE and the per-column INSERT/UPDATE below, as `geocode_cache`
does, so access doesn't depend on default privileges. New trigger functions
live in `private`, are `security definer` with `set search_path = ''`, and
are not callable through the API (triggers only), so they add no advisor
finding.

- Enums `route_plan_status` (`importing`, `ready`),
  `route_plan_row_status` (`ok`, `invalid`, `excluded`), and
  `route_plan_geocode_status` (`pending`, `claimed`, `done`, `failed`,
  `not_needed`).
- `route_plans`: `name text` (1–120), `plan_date date not null`,
  `country text not null` (ISO-2, `^[A-Z]{2}$`), `default_city text`,
  `default_region text` (≤ 120 each), `status route_plan_status not null
default 'importing'`, `source_file_name text` (≤ 255), `source_headers
text[] not null` (1–100 items, each ≤ 200 chars, checked by an immutable
  helper), `column_mapping jsonb not null` (`jsonb_typeof = 'object'`,
  ≤ 8 KB), `run_defaults jsonb` (object, ≤ 8 KB; PR 3 fills it), `row_count
integer not null default 0`, `next_row_number integer not null default
1`, `stops_version integer not null default 0`, `created_by uuid default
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
  (D5's key, ≤ 700); `duplicate_of_row integer` (trigger-set);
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
    `geocode_status`, `geocode_error`, `geocode_claimed_at` (PR 2's invoker
    claim function writes it as the caller)). No grant on `row_number`,
    `duplicate_of_row`, or updates of `plan_id` and `organization_id`.
  - Policies: office for select, insert, update, delete.
  - Triggers (private, definer): **before insert, per row**: lock the plan
    row (`for update`), refuse when `row_count` is at the cap (`raise
exception 'A route plan holds at most % rows' using errcode = '23514'`),
    set `row_number` from `next_row_number` (the column has no insert grant,
    so the API can't choose one), set `duplicate_of_row` to the lowest
    earlier `row_number` with the same `address_key`, set `geocode_status`
    from `import_status`, and bump `row_count` and `next_row_number`.
    **After insert, update or delete, per statement** (transition tables):
    bump the plan's `stops_version` once and, after delete, subtract deleted
    rows from `row_count`. **Before update, per row**: when an address field
    changes, clear the location columns and set `geocode_status = 'pending'`
    (a `manual` pin is cleared too, because the pin was for the old
    address); when `address_key` changes, recompute `duplicate_of_row`;
    when `import_status` changes, set `geocode_status` as on insert.
  - The cap and duplicate rules hold for direct API inserts as well, so
    `appendRows` is not the only guard.
- `public.route_plan_overview(p_organization_id uuid, p_plan_id uuid
default null)`: `security invoker`, `stable`; office check with
  `private.has_org_role` (`42501`); returns per plan the counts the list and
  header need (`ok`, `invalid`, `excluded`, `duplicates`, `pending`,
  `done`, `failed`, `approximate`, `manual`). RLS scopes it. Revoked from
  `public`, `anon`, `service_role`; granted to `authenticated`. (PostgREST
  aggregates are off, so counts need a function.)
- No replace function: a re-uploaded row (PR 5, B7) **updates** the stop
  with that row number in place, through the update grants above, after the
  server re-validates it. The before-update trigger then recomputes
  `duplicate_of_row` when `address_key` changes and sets `geocode_status`
  from `import_status`, so row numbers never change.

The migration adds `docs/database/tables/route-plans.md`, the README's
domain table (11, "Route plans") and migration table rows, `erd.md`, and ADR 0021. New `raise` messages are added to the allowlist with `pnpm
db:messages` if PR #140 has merged by then; procedures also pass the message
through `dbError(error, { BAD_REQUEST: … })` so nothing depends on it.

### Middleware

- None new. Every procedure is `requireOrgPermission('manageJobs')`
  (`organizationProcedure` underneath), queries with `ctx.supabase`, and
  filters by `ctx.organizationId` as well as the plan id.

### Shared code

- `src/lib/route-plans/` (shared by the Worker, the UI and the server; no
  Node APIs): `limits.ts` (D6), `columns.ts` (header synonyms and
  `detectMapping`), `rows.ts` (`mapRow`, the validator, the CSV apostrophe
  rule, `duplicateKey`), `mapping.ts` (zod schema for a mapping),
  `zip-entries.ts` (`zipEntrySizes`, D3), `parse.worker.ts` (D3) and its
  typed message protocol.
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
  `src/server/geo/address.ts` (which re-exports it, so callers don't
  change).

### Procedures

All in `src/integrations/trpc/route-plans.ts`, mounted as `routePlans`. All
inputs include `organizationId` (from `organizationProcedure`); every id is
`z.uuid()`. Roles allowed for every row: **owner, admin, dispatcher**;
workers, portal-only users and non-members get FORBIDDEN, and another
organization's plan is NOT_FOUND.

| Procedure                 | Input                                                                                                                      | Output                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `routePlans.list`         | –                                                                                                                          | Plans with counts (`route_plan_overview`)                                              |
| `routePlans.get`          | `planId`                                                                                                                   | Plan, counts, headers, mapping, `run_defaults`                                         |
| `routePlans.create`       | `name`, `planDate`, `country`, `defaultCity?`, `defaultRegion?`, `sourceFileName`, `headers` (≤ 100), `mapping`            | The plan (`importing`). BAD_REQUEST past 100 plans                                     |
| `routePlans.appendRows`   | `planId`, `rows` (1–200 of `{ cells: string[] }`, each ≤ 100 cells, ≤ 1,000 chars, ≤ 16 KB), `leaveOutDuplicates: boolean` | `{ inserted, invalid, duplicates }`. Server maps and validates each row with `rows.ts` |
| `routePlans.finishImport` | `planId`                                                                                                                   | Plan `ready`                                                                           |
| `routePlans.stops`        | `planId`, `filter` (`all`, `problems`, `duplicates`), `cursor` (row number), `limit` ≤ 200                                 | A page of stops                                                                        |
| `routePlans.rename`       | `planId`, `name`, `planDate?`                                                                                              | Plan                                                                                   |
| `routePlans.delete`       | `planId`                                                                                                                   | `{ id }`                                                                               |

- `appendRows` loads the plan (org-filtered) to get its headers, mapping and
  defaults, refuses a plan that isn't `importing` (PR 5 adds `ready` with
  matching headers), maps each row, sets `import_status = 'excluded'` for
  duplicates when asked (it checks keys against the plan and the batch, and
  the trigger records `duplicate_of_row`), and inserts in one statement, in
  the request's order.

### Routes and UI

| Route                  | Screen                                                                                                                                                                                                                                                                                      | States                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/route-plans`         | Plan list: name, date, stops, problems; "New plan from a file"                                                                                                                                                                                                                              | loading, empty (explains the feature), error, populated; worker sees "not allowed" (PageShell)                                                      |
| `/route-plans` dialog  | Import: pick file → sheet picker (xlsx with several sheets) → mapping preview (first 20 rows, a role select per column, detected roles marked, "No header row", country, default city/province, "Leave out duplicate rows", counts of invalid, duplicates, empty skipped) → import progress | reading, unreadable file, over the cap, no address column (Import disabled with the reason), importing (chunk progress), failed chunk (retry), done |
| `/route-plans/$planId` | Header with counts; stops table with filters (All, Problems, Duplicates), row number, address, quantity, minutes, status and reason; "Not located yet" until PR 2                                                                                                                           | loading, not found, importing incomplete, populated                                                                                                 |

- Components in `src/components/route-plans/`: `RoutePlanList`,
  `ImportDialog`, `MappingPreview`, `StopsTable`. Hooks in
  `src/integrations/route-plans/`: `useRoutePlans`, `useImport` (the Worker
  and the chunked upload).
- `src/components/layout/SidePanel.tsx`: "Route plans" (icon `Truck`),
  section `route-builder`. (PR #112 also edits this file; the conflict is
  one entry in a list.)

### Acceptance criteria

1. (#117) A UTF-8 CSV with commas, one with semicolons, one with a BOM, and
   an xlsx with two sheets all import; common header variants map on their
   own; unknown headers are "ignore"; a 1,001-row CSV and a 1,001-row xlsx
   are refused with the limit in the message; a non-UTF-8 CSV gets the
   re-save message; an xlsx over 5 MB, or whose zip lists more than 25 MB
   uncompressed, is refused before parsing (unit test on `zipEntrySizes`
   with a crafted directory).
2. (#117) Invalid rows are stored with a reason and appear under Problems;
   duplicates (same address and unit) are flagged, or left out when asked,
   and never vanish; the same address with a different unit is not a
   duplicate; empty rows are counted in the preview.
3. (#117, D4) A crafted `appendRows` call with a row the browser called
   valid but the server rejects is stored as invalid; a 201-row or oversize
   call is BAD_REQUEST; a direct API insert past 1,000 rows fails in the
   database; stops are numbered in the order sent.
4. (#117, D4) A CSV cell `'=SUM(A1)` imports as `=SUM(A1)`, and `'-5` as
   `-5`; an apostrophe before any other character is kept.
5. Workers, non-members and other organizations' office staff can't list,
   read, change or delete anything of a plan (procedure tests and pgTAP).

The epic's later acceptance criteria (geocoding, sizing, results, exports)
are in [bulk-routing-epic.md](bulk-routing-epic.md#acceptance-criteria-for-prs-25)
and move into each later plan.

## Commits

"main" = the main agent (remote-database steps); "implementer" = the
implementer agent.

1. `Add bulk routing plan` (main): this file and the epic reference (done,
   with the audit round 1 revision).
2. `Add route plans and stops tables` (main): migration `route_plans`,
   `supabase/tests/route_plans_test.sql`, `apply_migration`, rename to the
   assigned version, advisors, `pnpm db:types` (regenerated, never
   hand-edited), `docs/database` (`tables/route-plans.md`, README, ERD),
   ADR 0021.
3. `Add route plan parsing and validation` (implementer): `package.json`
   and `pnpm-lock.yaml` (`papaparse` and `read-excel-file` as dependencies;
   `@types/papaparse` and `write-excel-file` as devDependencies; all exact
   pins), `pnpm audit` result in the PR, `src/lib/route-plans/*`,
   `src/lib/geo/address-key.ts`, the Worker, unit tests (detection,
   validation, the apostrophe rule, the duplicate key, `zipEntrySizes`, CSV
   and xlsx parsing with fixtures built by `write-excel-file/node` in the
   test).
4. `Add route plan import procedures` (implementer): `route-plans.ts`,
   `router.ts`, procedure tests.
5. `Add the route plans pages and import dialog` (implementer): routes,
   components, hooks, nav entry, stories with `play` tests.
6. `Add the route plans sample file` (main, if O4 is answered as
   recommended): `docs/route-plans/sample-300.csv`, described in
   `docs/route-plans/ui.md` as generated, with no person linked to it.
7. `Record the route plans design` (main): verified in the running app with
   the sample, shots, `docs/route-plans/ui.md`, `docs/design/README.md` row,
   status set to `implemented` once the merge conditions hold.

## Unhappy paths

- **Unreadable, wrong-type or oversize file**: the Worker refuses it with a
  plain message; nothing is sent.
- **xlsx that inflates past the limit (zip bomb)**: refused by the
  central-directory check before unzipping; one that lies in its directory
  is bounded by fflate's fixed output buffers; a crash still ends only the
  Worker.
- **No address column mapped**: Import is disabled and says which role is
  missing.
- **A chunk fails mid-import** (network, validation): the dialog stops,
  shows which rows, and offers "Retry". Rows already stored stay; the plan
  stays `importing` and its page says "Import incomplete" with "Delete
  plan". Row numbers come from the database, so a retry can't collide.
- **Two people import into one plan at once**: the plan row lock in the
  insert trigger serializes them; numbering and the cap stay correct.
- **Cap exceeded by a direct API insert**: the trigger raises `23514`.
- **101st plan**: BAD_REQUEST "Delete an old plan first".
- **Worker, portal user, non-member, other organization**: FORBIDDEN or
  NOT_FOUND from the procedures; empty or `42501` from RLS and the
  function.

## Out of scope

- Everything in PRs 2–6 (geocoding, sizing, results, exports, assignment):
  see [bulk-routing-epic.md](bulk-routing-epic.md).
- Creating clients, properties or jobs from stops (#123 non-goal; the stop
  shape keeps it possible).
- Over 1,000 stops per plan; storing uploaded files.

## Dependencies not to add

- `xlsx` from npm or SheetJS's CDN tarball; `exceljs` (D2).
- `read-excel-file/web-worker` or `/browser` entries (D2).
- `comlink` or another Worker wrapper (one small typed `postMessage`
  protocol).
- Later PRs: a PDF library, a zip library, a queue or Redis (epic).

## Coordination with open work

- **PR #126 (appointment photos)**: the build changes none of its files.
  These follow-ups wait until it merges, and go in a small docs PR (or in
  whichever bulk-routing PR is open then):
  - `docs/database/rls.md`: matrix rows (`route_plans`, `route_plan_stops`:
    office S I U D; later `route_plan_runs`: office S, writes by the service
    role; `geocode_usage`: service role only), notes on the invoker
    functions and the definer trigger functions in `private`, and (PR 2)
    `geocode_usage` in the "RLS enabled, no policies" accepted finding.
  - `docs/design/decisions.md`: Eric's 7a–7e answers, the batch answers, and
    the design decisions in each PR.
  - `CLAUDE.md`: "Project state" mentions route plans; nothing else.
  - `src/types/database.ts` is only regenerated, never edited;
    `fake-supabase.ts` is not changed (verified above that it isn't needed).
- **`src/types/database.ts`**: regenerated with `pnpm db:types` after each
  merge of `main` into this branch, never hand-merged; before regenerating,
  the remote's migrations must equal `main`'s plus this branch's plus other
  open PRs', as the workflow says.
- **PR #144 (flatten migrations)**: it replaces `supabase/migrations/`
  with 15 domain files and rewrites the hosted migration history first. If
  it merges first, this branch merges `main` and its migration stays a later
  file; before `apply_migration`, `list_migrations` is compared again
  against the flattened set.
- **PR #146 (reusable route deployments)**: approved, not built; it adds its
  own migrations and regenerates types. No shared files beyond
  `database.ts` (regenerated) and the `docs/database` tables of contents.
- **PR #145 (route builder story fix)**: edits only
  `src/components/route-builder/RouteBuilder.stories.tsx`; no overlap. If a
  later PR changes `MapView`, the route builder stories run too.
- **PR #112 (mobile UI)**: edits `SidePanel.tsx`; a one-line merge.
- **PR #140 (db error allowlist)**: if merged first, run `pnpm db:messages`
  after the migration (the cap message, the `42501` in the overview
  function) and commit the generated file. Procedures pass explicit
  messages, so masking doesn't change what users see.
- **PR #139 (pgTAP in CI)**: the new test file is hermetic (own orgs and
  `@test.local` users, every `postgres` lookup filtered by the fixture
  organization), so it passes on an empty local database and on the hosted
  project. `pnpm db:test` joins the verify step once #139 merges.
- **PR #142 (access control)**: route plans use its existing
  `routes.manage` key (D21), so its catalog needs no change. If #142 lands
  first, this migration's policies use `private.my_org_ids_with(…)` for
  `routes.manage` and the procedures gate on it; if bulk routing lands
  first, #142's phase 3 maps these tables' office literals and the
  `routePlans` procedures from `manageJobs` to `routes.manage`, and PR 3's
  trusted runner uses `resolveMemberPermissions` with `routes.manage`. A
  note for #142's plan, not an edit to it.
- **PR #138, #141, #143, #136, #137**: no shared files found except
  `docs/database/README.md` and `docs/database/decisions/README.md` (also
  edited by #139, #140 and #144); conflicts there are table rows, resolved
  on merge. #143 edits `src/env.ts`; this plan doesn't.
- **Remote migrations**: the remote holds #126's and #137's migrations
  beyond `main`; before `apply_migration`, compare again and stop on
  anything unexpected.

## Verify command

```
pnpm lint && pnpm check && pnpm exec tsc --noEmit && pnpm exec vitest run
```

## Verification

The Definition of done from the workflow, plus:

- Procedure tests for every procedure: cross-tenant (org A can't read or
  write org B's plan or stops), multi-org (a user in two orgs sees only the
  active org's plans), per role (owner, admin, dispatcher allowed; worker
  FORBIDDEN; portal-only user and non-member FORBIDDEN).
- pgTAP: RLS per role and organization on both tables; the explicit revokes
  (no INSERT or UPDATE beyond the granted columns; no access for `anon`);
  column grants (no update of `row_number`, `row_count`, `stops_version`,
  `created_by`, `plan_id`, `organization_id`); the cap trigger; numbering in
  array order and under two concurrent inserts; duplicate marking with and
  without a unit; the status transition; the overview function's office
  check. Run with `pnpm db:test` once #139 merges, otherwise through
  `execute_sql` on the hosted project.
- Unit tests: header detection (every synonym, ties, unknowns), row
  validation (each reason), the apostrophe rule, the duplicate key,
  `zipEntrySizes` (normal, oversize, ZIP64, truncated directory), CSV and
  xlsx parsing.
- Running app: signed in as the seeded user, the O4 sample imported (and a
  two-sheet xlsx, a semicolon CSV and an oversize file tried), shots
  captured for the design record.
- Advisors: no new warnings.

## Audit log

### Round 1 (`plan-auditor`): needs-changes

| #   | Blocking finding (recurring?)                                                                                                   | Resolution                                                                                                                                                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | D11's upper bound doubles M only once, so a travel-heavy plan reports too few drivers and marks reachable stops unservable (no) | Fixed in the epic's D11 step 3: M doubles while U = M and stops are unassigned, up to min(200, S); a stop is unservable only when U < M, or at the ceiling (M = S: unreachable; M = 200 < S: "Needs more than 200 drivers"). The doubling solves count against the solve cap, raised from 10 to 12 with the last kept for balancing. Unhappy paths and epic AC 6 updated |
| 2   | papaparse 5.7.1's `escapeFormulae` regex `/^[=+\-@\t\r].*$/` misses a formula cell that contains a newline (no)                 | Fixed: verified in the 5.7.1 source. Epic D20 passes `/^[=+\-@\t\r\n]/`; epic AC 10 adds multi-line and leading-newline cases; PR 1's `rows.ts` drops the apostrophe the guard adds on CSV re-import (D4, AC 4), and the UI recommends the xlsx report for round trips (epic D19)                                                                                        |
| 3   | PR 1's tests build xlsx fixtures with `write-excel-file`, which was added only in PR 5 (no)                                     | Fixed: PR 1 adds `write-excel-file` 4.1.13 as an exact-pinned devDependency (D2, commit 3); PR 5 moves it to dependencies                                                                                                                                                                                                                                                |
| 4   | One plan file for six PRs can't meet merge condition 5 without marking unbuilt work implemented (no)                            | Fixed: this file is PR 1's plan only and is set `implemented` in PR 1; the design for PRs 2–6 moved to `bulk-routing-epic.md`, a reference with no status; each later PR gets its own plan file, audited and approved before it starts (header, epic intro)                                                                                                              |
| 5   | Confidence 85% with about 25 defaults Eric hasn't seen (no)                                                                     | Fixed: the outcome-changing defaults are one batch (B1–B7) with recommendations, with O1, O3 (timing) and O4 (the 300-row sample) under Open questions; confidence stays 85% and names what PR 1 waits on                                                                                                                                                                |
| 6   | AC 8 let PR 3 replace #119's self-hosted VROOM timing with the in-process estimate (no)                                         | Fixed: epic AC 8 requires the measurement on the ops doc's docker-compose (Alberta extract, VROOM v1.14.0, D12's config) with a measurement script; the estimate doesn't count; O3 asks Eric to run it (agents here have no Docker daemon, verified) or waive it explicitly                                                                                              |

- **Non-blocking, adopted**:
  - `read-excel-file/web-worker` is a legacy alias that spawns nested
    workers: verified in the package source and changelog; D2 uses
    `universal-single-thread`.
  - The 1,001-row stop protected CSV only: D3 now gives xlsx a 5 MB file
    limit and a 25 MB uncompressed check from the zip directory before
    parsing (fflate sizes its buffers from it, verified), and says the row
    count is checked after parsing; AC 1 covers both.
  - D9 order: epic D9 is now cache probe, reserve, look up only the granted
    misses, release the rest; `fixStop` and `locateDepot` the same; epic
    AC 4 checks no provider call without a grant.
  - D5's key now includes the unit (`normalizeAddress` leaves `line2` out,
    verified); AC 2 covers it.
  - D17: the run store is cleared from `createUserChangeTracker`'s callback
    in `AuthProvider` (any user change, including expiry) and when the first
    lookup finds no user; runs for organizations left and plans deleted
    elsewhere are pruned (epic D17).
  - Queue vs the stale window: the 8-minute deadline starts at `running`;
    start and finish writes are conditional on the status; the queue is
    bounded (2 running, 2 waiting per process, otherwise TOO_MANY_REQUESTS
    with no row); stale is 15 minutes running or 20 queued (epic D14).
  - No `cancelled` status: a cancel is `failed` with `error = 'Cancelled'`,
    `cancelled_at` and `cancelled_by` (epic D14 and PR 3 schema).
  - Explicit revokes on `route_plan_runs` (no DELETE, so the daily count
    can't be reset) and `geocode_usage`, and on PR 1's tables (Schema).
  - D4's "row's position" wording replaced: the browser sends cells in file
    order; the database numbers them; AC 3 and a pgTAP test check the order.
  - Return to depot off: the pre-check counts depot to stop plus service
    only (epic D11 step 1, AC 6).
  - The MapTiler account is shared by every organization: noted in the
    epic's ops notes for ADR 0021 and the ops doc.
  - OSRM `table` GET length: `polyline6` coordinates and a proxy note
    (epic D12).
  - `database.ts` is regenerated after `main` merges in, never hand-merged
    (Coordination, commit 2).
  - #142's `routes.manage` is reused instead of new `route_plans.*` keys
    (D21), read in #142's plan.
  - Supply chain: the shared maintainer, caret ranges below the pins, the
    lockfile and `--frozen-lockfile`, `pnpm audit` (the repo has no
    Dependabot, so the earlier mention was wrong) (D2).
  - #145 added to Coordination, with #144, #146 and #112, which were found
    while checking it.
- **Unresolved**: none from the auditor; Eric's batch is under Open
  questions.
- **Pre-existing, not fixed here**: `buildVroomRequest` omits both `start`
  and `end` when a crew route has neither, which VROOM rejects. Route
  Builder routes seem always to have a start, so it hasn't shown; noted for
  a later fix.

## Scope-change log

_None._
