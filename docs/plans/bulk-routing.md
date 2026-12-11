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
- **Confidence**: 80%. Eric settled the five questions the epic left open
  (7a–7e), and the repo, remote and package facts below are verified (the
  geocoding module, the remote's migration history, the open PRs' files and
  ADR numbers, the auth tracker, fflate's and the libraries' sources). What
  keeps PR 1 under 95%: agent defaults that change what PR 1 builds and that
  Eric hasn't seen (B1 the caps, B4 duplicate handling, B7 fixed rows going
  back into the same plan, B8 the address length limits and the Country
  cell rule), two process choices he hasn't confirmed (P1 when the migration
  is applied, P2 how the types are handled while #126 is open), O4 (the
  sample file PR 1 is verified with), and the coordinator's reading of
  7a–7e. Round 2 lowered it from 85% because its fixes added B8, P1 and P2.
  The other questions in the batch (B2, B3, B5, B6, O1, O3) gate later
  plans, not this one; they are asked now so Eric answers once.
- **Plan-mode file**: none (written in a worktree session; Eric approves this
  file in the PR review)

## Original request

The owner's request to the coordinator, verbatim:

> look at the open issues and begin working on the highest value items

This plan is the part of that work that covers the bulk routing epic, issue
#123 with parts #117–#122 (read in full, with their comments, on
2026-12-11; no issue has comments). The problem statement, from #123:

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
  browser-held results, fleet sizing". Rechecked on 2026-12-11 across every
  open PR's files and plans: `main` ends at 0016; 0017 is #140's; 0018 is
  #139's and #141's (the same ADR); 0019 is claimed by both #141
  (service-role RPCs) and #144 (second flatten), a clash between those two
  that one of them renumbers; 0020 is named in #142's plan; 0022 in #147's;
  0023 in #148's, and #147's and #148's plans already list 0021 as bulk
  routing. Commit 2 checks `main` and the open PRs again before writing the
  file and takes the next free number if 0021 has been taken.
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
'module' })`) is a thin shell: it receives the file, calls pure functions
  and posts back `{ sheets?, headers, rows, emptyRowsSkipped, tooManyRows }`.
  The tsconfig has no `WebWorker` lib (`lib` is ES2022, DOM, DOM.Iterable),
  so the file types its global itself (`const worker = self as unknown as {
onmessage: ((e: MessageEvent<ParseRequest>) => void) | null; postMessage(
message: ParseResponse): void }`) rather than adding the lib. The work is
  in pure modules with no Worker or DOM APIs, unit-tested in Node:
  `parse-csv.ts` (papaparse on a decoded string), `parse-xlsx.ts`
  (read-excel-file on an `ArrayBuffer`), `zip-entries.ts` and `rows.ts`. The
  Worker shell itself is covered by the running-app check. Checks, before
  parsing:
  - `.csv` or `.xlsx` only, by extension and, for xlsx, the zip signature;
  - CSV: file ≤ 10 MB;
  - xlsx: file ≤ 5 MB, then `zipEntrySizes(bytes)` must accept the zip's
    central directory. It finds the end-of-central-directory record the way
    fflate 0.8.3's `unzip` and `unzipSync` do (read in its source): scanning
    backward from `length − 22` for the signature `0x06054b50`, giving up
    past 65,558 bytes from the end, so it reads the same directory fflate
    will use. It refuses the file ("This file could not be read") when:
    there is a ZIP64 locator (`0x07064b50` at the record − 20); any entry
    has a size or offset of `0xFFFFFFFF` or a ZIP64 extra field (id
    `0x0001`); an entry's uncompressed size is more than 1,032 times its
    compressed size (more than deflate can produce, so the directory lies),
    or a stored entry's two sizes differ; an entry uses a method other than stored or deflate; the directory runs
    past the file or holds fewer entries than the record says; or the sum of
    **every** entry's uncompressed size is over 25 MB. fflate sizes each
    output buffer from that directory (`inflateSync(…, { out: new
u8(su) })`) and doesn't grow it, so the check bounds the memory the unzip
    can take.
  - **Encoding and cells**: CSV is decoded with `TextDecoder('utf-8', {
fatal: true })`, which drops a BOM; any other encoding fails with "Save
    the file as CSV UTF-8 and try again". The first non-empty row is the
    header unless the user ticks "No header row" (columns become "Column A",
    …). Every cell becomes a string: dates as `YYYY-MM-DD`, numbers as
    written. Fully empty rows are skipped and counted in the preview.
  - **Oversize content** (limits in D6, measured as in D6): a file with more
    than 100 columns is refused ("This file has more than 100 columns"). A
    header longer than 200 characters is cut to 200. A row with a cell over
    1,000 characters, or whose cells total more than 16 KB, is **not
    dropped and doesn't fail its chunk**: the Worker cuts each such cell to
    1,000 characters and then, while the row is still over 16 KB, cuts cells
    from the last one back (on character boundaries) until it fits, and
    sends the row with `cut: true`. The preview lists it under problems as
    "A cell is too long (cut in the stored copy)", and the server stores
    every `cut` row as `invalid` with that reason, whatever its cells say. A
    false `cut` can only make a row invalid, never valid, so the server
    needn't trust it further.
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
  only.
  - **Apostrophe rule**: when a cell's **first character** (position 0) is
    an apostrophe and its second is `=`, `+`, `-`, `@`, tab, CR or LF,
    `rows.ts` drops that one apostrophe from the value it maps (address
    fields, notes, numbers). This undoes the formula guard that PR 5's CSV
    export (and other tools) add, so a re-imported report keeps its
    original text. An apostrophe anywhere else, or before any other
    character, is kept. The rule applies to **every source**, CSV and xlsx
    alike, so the server needn't know which kind of file a row came from
    (it never sees the file): read-excel-file returns a cell's text without
    Excel's own quote prefix, so an xlsx cell holds a leading `'=` only when
    the guard text itself was pasted in, which is the case to undo.
  - **`raw_values` keeps the original cell** exactly as parsed (apostrophe
    included, cut only as D3 says), so the unmatched-rows report (PR 5)
    gives back what the user's file had.
  - **An invalid row stores no mapped values**: only `raw_values`,
    `invalid_reason`, the plan's country and the defaults (`quantity` 1);
    the address fields, `address_key`, `service_minutes` and `notes` are
    null. So a row that is invalid because a field is too long never
    carries that field into a column with a length check.
  - Defaults (D7's default city and province) are applied before the
    limits are checked, so a filled-in row is checked as it will be stored.
- **D5 Duplicates (B4).** A duplicate is a row whose duplicate key equals an
  earlier row's in the same plan. The key is `normalizeAddress` (moved from
  `src/server/geo/address.ts` to `src/lib/geo/address-key.ts` so the browser
  can use it too) plus `|` and the cleaned unit (`address_line2`), because
  `normalizeAddress` leaves the unit out (it is the geocoding cache key, and
  a unit doesn't move the location) while two units in one building are
  different deliveries. The key is stored as `address_key` (only for rows
  that map to an address; D6's field limits keep it within the column's
  limit). **The database alone decides**, across chunks and later uploads:
  - A row's original is the **lowest-numbered earlier `ok` row** in the same
    plan with the same key; `invalid` rows are never matched and never
    flagged. `duplicate_of_row` holds the original's row number.
  - Duplicates are **kept and flagged** by default (two parcels for one
    house are normal). The preview's "Leave out duplicate rows" switch is
    stored on the plan at create (`leave_out_duplicates`, insert-only); with
    it on, the trigger stores a duplicate as `excluded` and **writes its
    reason itself**, "Duplicate of row N" from `duplicate_of_row`, so it
    appears in the unmatched-rows report. Callers never set `excluded`
    (an insert or update that does is refused, `23514`). `appendRows` makes
    no duplicate decision; the browser's preview count is an estimate.
  - When an update or delete changes which rows hold a key (an address
    fixed in PR 2 or replaced in PR 5, a row deleted), the after-update and
    after-delete statement triggers recompute every row of each affected
    (plan, key) pair, old keys and new: the first non-invalid row is the
    original (`ok`, no `duplicate_of_row`, returned to `ok` and `pending` if
    it had been left out), and each later one points at it (and is
    `excluded` with the reason when the plan leaves duplicates out).
  - Nothing is dropped silently.
- **D6 Caps (B1)**, constants in `src/lib/route-plans/limits.ts`, mirrored in
  SQL where the database enforces them. PR 1's:
  - stops per plan: **1,000** (trigger-enforced; raising it later is a
    constant in TypeScript and SQL plus the solver limits in epic D12);
  - plans per organization: **100** (the procedure checks; the UI says
    "Delete an old plan first");
  - columns per file: 100; cell: 1,000 characters; header: 200 characters;
    stored raw row: 16 KB; notes: 1,000 characters;
  - **address fields (B8)**: street (`address_line1`) ≤ 200 characters,
    unit (`address_line2`) ≤ 60, city ≤ 60, province/state ≤ 60, postal code
    ≤ 20, and those five together ≤ 320; country is a two-letter code (a
    Country cell may be a code in any case, or blank for the plan's
    country; anything else is invalid, "Country must be a two-letter code
    such as CA"). A row past any limit is stored `invalid` with the reason
    ("Street is longer than 200 characters", "The address is longer than
    320 characters in all"), so one long row never fails its chunk. These
    bound the key: `clean` keeps or shortens the text except for lowercase
    expansions, which at most double it, so the key is at most 2 × 320 + 2
    (country) + 5 (separators) = 647 characters, ≤ 2,588 UTF-8 bytes, which
    also fits a B-tree index entry (about 2,700 bytes) with the two uuids.
    `rows.ts` still checks the key's byte length against the column's
    2,600 and makes the row invalid ("The address is too long") if it were
    ever over, so the database check
    can't be reached by a mapped row;
  - rows per `appendRows` call: 200 (so a request stays under about 3 MB).
  - **One way to measure**, in TypeScript and SQL alike: a "character" is a
    Unicode code point (`[...s].length` through a `charLength` helper in
    `limits.ts`, never `s.length` or zod's `.max()`, which count UTF-16
    units; SQL `char_length`); a size in KB or bytes is UTF-8 bytes
    (`new TextEncoder().encode(s).length`; SQL `octet_length`). So the
    16 KB row limit and the key limit are bytes, and every other limit is
    characters, on both sides.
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

One batch for Eric, each with a recommendation. PR 1 waits on **B1, B4, B7,
B8, P1, P2 and O4**; the others gate the later PRs' plans and are asked now
so Eric answers once.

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
  - **B8 Address limits (PR 1)**: street ≤ 200 characters, unit ≤ 60, city
    and province ≤ 60 each, postal code ≤ 20, the five together ≤ 320, and
    a Country column holding two-letter codes (blank means the plan's
    country). Rows past a limit are kept as problems with the reason.
    Recommended: yes; real addresses are far shorter (a Canada Post line is
    at most 40 characters), and the limits are what let one bad row never
    block the rest of an import.
- **P, process choices for PR 1** (answer "as recommended", or say which to
  change):
  - **P1 When the migration is applied.** The live database's migration
    history is already PR #144's flattened set (`20261210160001_foundation`
    … `20261210160015_uploads`) plus #126's and #137's migrations, while
    `main` still has the old files and #144 hasn't merged. Until #144
    merges, `list_migrations` can't be compared with `main` by name.
    **Recommendation**: build everything else meanwhile; once #144 merges,
    merge `main` into this branch, compare `list_migrations` with `main`
    plus this branch by name (expecting only open PRs' migrations beyond
    it), and apply the route plans migration only after Eric's yes. The
    alternative is to apply it now on top of the flattened history,
    comparing against #144's branch, which breaks if #144 changes again
    before merging.
  - **P2 Types while #126 is open.** `pnpm db:types` writes the whole of
    `src/types/database.ts`, which PR #126 also changes, and the live
    database already holds #126's migration, so regenerating now would put
    #126's types into this PR. **Recommendation**: don't run `db:types`
    until #126 has merged; until then write the route plan types by hand in
    `src/types/database-pending.ts`, merged into the `Database` type in
    `src/types/database-client.ts` (which the Supabase clients use), the
    pattern PR #141 uses; after #126 merges and `main` is merged in,
    regenerate and delete the pending types, and `tsc` shows any
    difference. The alternative is to wait for #126 before building the
    procedures.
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

| Assumption                                                                                                                             | User-confirmed?                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| The reading of 7a–7e above                                                                                                             | yes (coordinator), Eric to confirm                                |
| Vite bundles `read-excel-file/universal-single-thread` into a module Worker without changes (it uses no DOM, `window` or `Worker`)     | no (source read; checked in PR 1)                                 |
| A multi-row PostgREST insert fires the per-row trigger in the order of the JSON array, so stops are numbered in file order             | no (checked in the running app)                                   |
| `read-excel-file/universal-single-thread` unzips with fflate's `unzip`/`unzipSync`, so `zipEntrySizes` reads the directory fflate uses | no (package source read; checked in PR 1)                         |
| Lowercasing (`toLowerCase`) at most doubles a string's code points (only U+0130 expands, to two), which D6's key bound relies on       | no (Unicode SpecialCasing; `rows.ts` also checks the key's bytes) |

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
  `timezone` (`not null`), `settings`. No `route_plan*` table exists.
- Remote migration history (`list_migrations`, 2026-12-11): PR #144's
  flattened set, `20261210160001_foundation` through
  `20261210160015_uploads` (15 files), then
  `20261210165505_visit_completion_photos` (PR #126) and
  `20261211142218_invite_confirmed_email` (PR #137). `main` still has the
  pre-flatten files (`20261002014117_foundation.sql` …), because #144 is
  open (not merged, not draft). So the history doesn't match `main` by name
  until #144 merges (P1). #141's `20261211170000_quote_approval_guard` is not
  applied.
- PR #126's files include `src/types/database.ts` (and
  `src/integrations/trpc/test/fake-supabase.ts`), so regenerating types
  while #126 is open would carry its changes (P2).
- PR #141 adds `src/types/database-pending.ts` (hand-written types for its
  unapplied migration, "delete this file … once the types are
  regenerated") and merges them in `src/types/database-client.ts`.
  `src/lib/supabase/server.ts`, `client.ts` and
  `src/server/trusted/supabase-admin.ts` take `Database` from
  `database-client.ts`, so pending types reach every Supabase call.
- `tsconfig.json` `lib` is `ES2022`, `DOM`, `DOM.Iterable` (no `WebWorker`).
- fflate 0.8.3 source (`esm/index.mjs`): `unzipSync` and `unzip` find the
  end-of-central-directory record by scanning backward from `length − 22`
  (error past 65,558 bytes), follow a ZIP64 locator at the record − 20,
  read ZIP64 sizes from extra field `0x0001` only when a size is
  `0xFFFFFFFF`, and inflate each entry into `new u8(su)`.
- ADR numbers, from every open PR's files and plans: see D1.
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
- [x] Types (P2: hand-written `src/types/database-pending.ts` merged in
      `src/types/database-client.ts` while #126 is open; then
      `pnpm db:types`, regenerate only, and the pending types deleted)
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
  `default_region text` (≤ 60 characters each, D6's city and province
  limits, since they are copied into stops), `status route_plan_status not null
default 'importing'`, `source_file_name text` (≤ 255), `source_headers
text[] not null` (1–100 items, each ≤ 200 chars, checked by an immutable
  helper), `column_mapping jsonb not null` (`jsonb_typeof = 'object'`,
  ≤ 8 KB), `run_defaults jsonb` (object, ≤ 8 KB; PR 3 fills it),
  `leave_out_duplicates boolean not null default false` (D5), `row_count
integer not null default 0`, `next_row_number integer not null default
1`, `stops_version integer not null default 0`, `created_by uuid default
auth.uid()` (FK `auth.users`, set null). `unique (organization_id, id)`;
  index `(organization_id, created_at desc)`.
  - Grants to `authenticated`: SELECT, DELETE; INSERT (`organization_id`,
    `name`, `plan_date`, `country`, `default_city`, `default_region`,
    `source_file_name`, `source_headers`, `column_mapping`,
    `leave_out_duplicates`); UPDATE (`name`,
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
  (aligned with the plan's `source_headers`; ≤ 100 items, each
  `char_length` ≤ 1,000, `octet_length` of all items together ≤ 16,384,
  checked by an immutable helper, since a check can't hold a subquery);
  `import_status route_plan_row_status not null`; `invalid_reason text`
  (≤ 200; required unless `ok`); `address_key text` (D5's key,
  `octet_length` ≤ 2,600, D6); `duplicate_of_row integer` (trigger-set);
  `address_line1` (`char_length` ≤ 200), `address_line2`, `city`,
  `region` (≤ 60 each), `postal_code` (≤ 20), with the five together
  ≤ 320 (D6; `properties` has no such limits, so these are new),
  `country text not null` (`^[A-Z]{2}$`); `quantity integer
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
  - Triggers (private, definer, `volatile`, so each query sees the rows the
    same statement processed before it, as PostgreSQL's trigger visibility
    rules say):
    - **`route_plan_stops_before_insert`, before insert, per row**: lock the
      plan row (`for update`); refuse when `row_count` is at the cap
      (`raise exception 'A route plan holds at most % rows' using errcode =
'23514'`); refuse `import_status = 'excluded'` from the caller
      (`23514`, D5); set `row_number` from `next_row_number` (the column has
      no insert grant, so the API can't choose one); for an `ok` row, set
      `duplicate_of_row` to the lowest earlier `ok` row with the same
      `address_key` and, when the plan has `leave_out_duplicates`, make the
      row `excluded` with `invalid_reason = format('Duplicate of row %s',
duplicate_of_row)`; set `geocode_status` from the final
      `import_status`; bump `row_count` and `next_row_number`.
    - **`route_plan_stops_before_update`, before update, per row**: refuse
      a caller's change to `excluded` (only the recompute below, at
      `pg_trigger_depth() > 1`, may set it); when an address field changes
      **and the update doesn't also change `location`** (`new.location is
not distinct from old.location`), clear the location columns and set
      `geocode_status = 'pending'` (a `manual` pin is cleared too, because
      it was for the old address); an update that sets a new address and a
      new location together (PR 2's `fixStop`) keeps the location it sets;
      when `import_status` changes, set `geocode_status` as on insert.
    - PostgreSQL rejects a trigger with transition tables on more than one
      event, so the statement-level work is **three triggers**, each
      returning at once when its transition table is empty:
      - **`route_plan_stops_after_insert`**, `after insert referencing new
table as new_rows for each statement`: bump `stops_version` once for
        each plan in `new_rows`.
      - **`route_plan_stops_after_update`**, `after update referencing old
table as old_rows new table as new_rows for each statement`: skip when
        `pg_trigger_depth() > 1` (its own recompute); recompute duplicates
        (D5) for every (plan, key) pair whose rows changed `address_key` or
        `import_status`, from both the old and the new key; bump
        `stops_version` once for each plan with a row whose columns changed
        other than `geocode_status`, `geocode_claimed_at`, `geocode_error`
        and `updated_at`. So **claim writes don't bump `stops_version`**
        (PR 2's claim sets only `geocode_status` and `geocode_claimed_at`,
        which doesn't change what a run would use), while a geocode result
        (a new `location`) and any address, quantity, minutes or status
        change do.
      - **`route_plan_stops_after_delete`**, `after delete referencing old
table as old_rows for each statement`: subtract each plan's deleted
        rows from `row_count` (`next_row_number` never goes back), recompute
        duplicates for the deleted rows' (plan, key) pairs, and bump
        `stops_version` once per plan. When the plan itself is being deleted
        (the cascade), these updates find no plan row and do nothing.
    - The recompute is one private helper used by the update and delete
      triggers, set-based (one `update … from` per statement), as D5
      describes.
  - The cap, numbering, duplicate and `excluded` rules hold for direct API
    writes as well, so `appendRows` is not the only guard.
- `public.route_plan_overview(p_organization_id uuid, p_plan_id uuid
default null)`: `security invoker`, `stable`; office check with
  `private.has_org_role` (`42501`); returns per plan the counts the list and
  header need (`ok`, `invalid`, `excluded`, `duplicates`, `pending`,
  `done`, `failed`, `approximate`, `manual`). RLS scopes it. Revoked from
  `public`, `anon`, `service_role`; granted to `authenticated`. (PostgREST
  aggregates are off, so counts need a function.)
- No replace function: a re-uploaded row (PR 5, B7) **updates** the stop
  with that row number in place, through the update grants above, after the
  server re-validates it. The after-update statement trigger then
  recomputes duplicates for the old and new keys, and the before-update
  trigger sets `geocode_status` from `import_status`, so row numbers never
  change.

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
  Node APIs): `limits.ts` (D6, with `charLength` and `utf8Length`),
  `columns.ts` (header synonyms and `detectMapping`), `rows.ts` (`mapRow`,
  the validator with D6's field limits, the apostrophe rule, `duplicateKey`),
  `mapping.ts` (zod schema for a mapping), `parse-csv.ts` and
  `parse-xlsx.ts` (pure parsing, D3), `zip-entries.ts` (`zipEntrySizes`,
  D3), `protocol.ts` (the Worker's typed messages) and `parse.worker.ts`
  (the thin Worker shell, D3).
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
    `instructions`, `delivery notes`. Anything else is `ignore`, including
    `plan_row` and `reason`: PR 1 has no plan-row role, so those columns of a
    re-uploaded report are kept in `raw_values` and otherwise ignored; PR 5
    adds the role (epic D19). When both `address` and `street` match, `street` wins and the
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

| Procedure                 | Input                                                                                                                                               | Output                                                                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `routePlans.list`         | –                                                                                                                                                   | Plans with counts (`route_plan_overview`)                                                                                                   |
| `routePlans.get`          | `planId`                                                                                                                                            | Plan, counts, headers, mapping, `run_defaults`                                                                                              |
| `routePlans.create`       | `name`, `planDate`, `country`, `defaultCity?`, `defaultRegion?`, `sourceFileName`, `headers` (≤ 100), `mapping`, `leaveOutDuplicates: boolean`      | The plan (`importing`). BAD_REQUEST past 100 plans                                                                                          |
| `routePlans.appendRows`   | `planId`, `rows` (1–200 of `{ cells: string[], cut?: true }`, each ≤ 100 cells, each cell ≤ 1,000 characters, the row ≤ 16 KB, measured as D6 says) | `{ inserted, invalid, duplicates }`, counted from the inserted rows the database returns. Server maps and validates each row with `rows.ts` |
| `routePlans.finishImport` | `planId`                                                                                                                                            | Plan `ready`                                                                                                                                |
| `routePlans.stops`        | `planId`, `filter` (`all`, `problems`, `duplicates`), `cursor` (row number), `limit` ≤ 200                                                          | A page of stops                                                                                                                             |
| `routePlans.rename`       | `planId`, `name`, `planDate?`                                                                                                                       | Plan                                                                                                                                        |
| `routePlans.delete`       | `planId`                                                                                                                                            | `{ id }`                                                                                                                                    |

- `appendRows` loads the plan (org-filtered) to get its headers, mapping and
  defaults, refuses a plan that isn't `importing` (PR 5 adds `ready` with
  matching headers), maps each row with `rows.ts` (a `cut` row is
  `invalid`, D3; every field limit of D6 is a per-row reason, so a mapped
  row always satisfies the table's checks and one bad row can't fail the
  chunk), inserts `ok` and `invalid` rows in one statement in the request's
  order, and returns `import_status` and `duplicate_of_row` for the counts.
  The database marks duplicates (D5); `appendRows` decides nothing about
  them.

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
   re-save message; an xlsx over 5 MB is refused before parsing; and
   `zipEntrySizes` refuses, before any unzip, a **crafted fixture** built
   byte by byte in the test (not by `write-excel-file`): a valid small zip
   whose central directory claims entries summing to more than 25 MB, one
   with an entry claiming more than 1,032 × its compressed size, one with a
   ZIP64 locator, one with a ZIP64 extra field, and one with a trailing
   comment (whose record it must still find by the backward scan).
2. (#117) Invalid rows are stored with a reason and appear under Problems;
   duplicates (same address and unit) are flagged, or left out when asked
   with "Duplicate of row N", and never vanish; the same address with a
   different unit is not a duplicate; an invalid row is never an original;
   empty rows are counted in the preview.
3. (#117, D4) A crafted `appendRows` call with a row the browser called
   valid but the server rejects is stored as invalid; a 201-row or oversize
   call is BAD_REQUEST; a direct API insert past 1,000 rows fails in the
   database; stops are numbered in the order sent (pgTAP for sequential and
   multi-row `values` inserts; the PostgREST array order in the running
   app, where the sample's row numbers match its file lines).
4. (#117, D4) A cell `'=SUM(A1)` imports as `=SUM(A1)`, and `'-5` as `-5`,
   from CSV and xlsx alike, while `raw_values` keeps `'=SUM(A1)`; an
   apostrophe before any other character, or not at position 0
   (` '=SUM(A1)`), is kept.
5. (#117, D3, D6) One row with a 2,000-character street, or a 1,500-character
   cell, or 20 KB of cells, in a 200-row chunk is stored as invalid with
   its reason, and the other 199 rows import; no row reaches a database
   length check.
6. Workers, non-members and other organizations' office staff can't list,
   read, change or delete anything of a plan (procedure tests and pgTAP).

The epic's later acceptance criteria (geocoding, sizing, results, exports)
are in [bulk-routing-epic.md](bulk-routing-epic.md#acceptance-criteria-for-prs-25)
and move into each later plan.

## Commits

"main" = the main agent (remote-database steps); "implementer" = the
implementer agent.

1. `Add bulk routing plan` (main): this file and the epic reference (done,
   with the audit round 1 and 2 revisions).
2. `Add route plans and stops tables` (main): migration file
   `supabase/migrations/<timestamp>_route_plans.sql` (not applied yet),
   `supabase/tests/route_plans_test.sql`, `docs/database`
   (`tables/route-plans.md`, README, ERD), ADR 0021 (number rechecked, D1),
   and the pending types (P2): `src/types/database-pending.ts` (the two
   tables, three enums and `route_plan_overview`, in the generator's style,
   with the file's "delete after regenerating" note) merged in
   `src/types/database-client.ts`. If #141 has merged by then, its pending
   file is extended rather than replaced.
3. `Add route plan parsing and validation` (implementer): `package.json`
   and `pnpm-lock.yaml` (`papaparse` and `read-excel-file` as dependencies;
   `@types/papaparse` and `write-excel-file` as devDependencies; all exact
   pins), `pnpm audit` result in the PR, `src/lib/route-plans/*`,
   `src/lib/geo/address-key.ts`, the Worker shell, unit tests in Node
   (detection, validation and each D6 limit, `charLength` and
   `utf8Length`, the apostrophe rule, the duplicate key and its byte bound,
   `zipEntrySizes` with the crafted fixtures of AC 1, CSV and xlsx parsing
   through `parse-csv.ts` and `parse-xlsx.ts` with xlsx fixtures built by
   `write-excel-file/node` in the test).
4. `Add route plan import procedures` (implementer): `route-plans.ts`,
   `router.ts`, procedure tests.
5. `Add the route plans pages and import dialog` (implementer): routes,
   components, hooks, nav entry, stories with `play` tests.
6. `Add the route plans sample file` (main, if O4 is answered as
   recommended): `docs/route-plans/sample-300.csv`, described in
   `docs/route-plans/ui.md` as generated, with no person linked to it.
7. **Apply the migration** (main, P1), not before #144 has merged: merge
   `main` into this branch; compare `list_migrations` with `main` plus this
   branch by name (migrations of other open PRs, such as #126's and #137's,
   are expected; anything else stops the work and goes to Eric); ask Eric
   for his yes; `apply_migration` (PR 1 can't be verified in the running
   app or merged before this step, so it waits for #144); commit `Apply the route plans
migration`, renaming the file to the assigned version; run the pgTAP
   file (`pnpm db:test` if #139 or #141 has merged, otherwise through
   `execute_sql`); the advisors.
8. **Regenerate types** (main, P2), once #126 has merged and `main` is
   merged in, with the remote equal to `main` plus this branch plus other
   open PRs' migrations: commit `Regenerate types for route plans`, with
   `pnpm db:types` and the route plan part of the pending types deleted
   (the whole file, if nothing else is in it); `tsc` must pass. If #126
   hasn't merged when PR 1 is otherwise ready, PR 1 merges with the pending
   types and the first bulk-routing PR (or a small `chore/` PR) after #126
   merges does this step.
9. `Record the route plans design` (main): verified in the running app with
   the sample, shots, `docs/route-plans/ui.md`, `docs/design/README.md` row,
   status set to `implemented` once the merge conditions hold.
10. **Note for #142** (main, after Eric approves this plan; not posted
    before): a comment on PR #142 saying that route plans use its existing
    `routes.manage` key (D21), what #142's phase 3 maps if bulk routing
    lands first, and that PR 3's trusted runner will use
    `resolveMemberPermissions` with `routes.manage`. No edit to #142's
    files.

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

- **PR #126 (appointment photos)**: the build changes none of its files,
  including `src/types/database.ts` and
  `src/integrations/trpc/test/fake-supabase.ts` (verified above that the
  tests don't need it changed). These follow-ups wait until it merges, and
  go in a small docs PR (or in whichever bulk-routing PR is open then):
  - `docs/database/rls.md`: matrix rows (`route_plans`, `route_plan_stops`:
    office S I U D; later `route_plan_runs`: office S, writes by the service
    role; `geocode_usage`: service role only), notes on the invoker
    functions and the definer trigger functions in `private`, and (PR 2)
    `geocode_usage` in the "RLS enabled, no policies" accepted finding.
  - `docs/design/decisions.md`: Eric's 7a–7e answers, the batch answers, and
    the design decisions in each PR.
  - `CLAUDE.md`: "Project state" mentions route plans; nothing else.
- **`src/types/database.ts` (P2)**: not touched while #126 is open, because
  `pnpm db:types` writes the whole file and the live database already holds
  #126's migration, so regenerating would carry #126's types into this PR.
  Until then the route plan types are hand-written in
  `src/types/database-pending.ts` and merged into `Database` in
  `src/types/database-client.ts` (commit 2), which every Supabase client
  already imports. After #126 merges: merge `main` in, check that the
  remote's migrations equal `main`'s plus this branch's plus other open
  PRs' (the workflow's rule; stop and tell Eric otherwise), run
  `pnpm db:types` (regenerate only, never hand-merge), and delete the route
  plan part of the pending types (commit 8).
- **PR #141 (quote approval guard)**: also adds
  `src/types/database-pending.ts` and changes `src/types/database-client.ts`
  in the same pattern. The pending types are **extended, not duplicated**:
  if #141 merges first, commit 2 adds the route plan types to its file and
  its `database-client.ts` merge; if this PR merges first, #141 (or this
  branch, whichever merges `main` second) resolves the conflict by keeping
  both sets in one file. Each set's comment names its own migration, so the
  part for a migration is deleted when that migration's types are
  regenerated, and the file goes when it is empty. #141 also claims ADR
  0019, as #144 does (D1).
- **PR #144 (flatten migrations, P1)**: the live history is already #144's
  flattened set, `20261210160001_foundation` … `20261210160015_uploads`,
  plus #126's `20261210165505` and #137's `20261211142218`, while `main`
  still has the pre-flatten files. So this PR's migration is applied only
  after #144 merges: merge `main` in, compare `list_migrations` with `main`
  plus this branch by name (only open PRs' migrations may be extra), and
  apply with Eric's yes (commit 7). The migration file's timestamp is later
  than every flattened file either way.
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
  trusted runner uses `resolveMemberPermissions` with `routes.manage`. This
  goes to #142 as a PR comment (commit 10) after Eric approves this plan,
  not before, and never as an edit to #142's files.
- **PR #138, #143, #136, #137**: no shared files found except
  `docs/database/README.md` and `docs/database/decisions/README.md` (also
  edited by #139, #140, #141 and #144); conflicts there are table rows,
  resolved on merge. #143 edits `src/env.ts`; this plan doesn't.
- **Remote migrations**: see #144 above. Before `apply_migration`, compare
  again and stop on anything that isn't `main`'s, this branch's or an open
  PR's.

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
  `created_by`, `plan_id`, `organization_id`); the cap trigger; numbering
  for sequential inserts and for one multi-row `values` insert (pgTAP runs
  statements one after another in one session, so it can't test two
  concurrent imports: the plan row lock covers that, and the PostgREST
  array order is checked in the running app, AC 3); the column and data
  length checks (D6); the before-insert trigger (duplicate marking with and
  without a unit, an invalid row never matched, `leave_out_duplicates`
  writing "Duplicate of row N", a caller's `excluded` refused); the
  before-update trigger (a caller's `excluded` refused, an address change
  clears the location and sets `pending`, an update setting address and
  location together keeps the location); **each of the three statement
  triggers**: after insert bumps `stops_version` once per statement; after
  update recomputes duplicates for the old and new keys (fixing the
  original's address promotes the next row, and returns a left-out row to
  `ok`), bumps `stops_version` for an address or location change and not
  for a claim-only write (`geocode_status` and `geocode_claimed_at`); after
  delete lowers `row_count`, keeps `next_row_number`, recomputes the
  deleted original's key, and does nothing when the plan itself is deleted;
  the status transition; the overview function's office check. Run with
  `pnpm db:test` once #139 merges, otherwise through `execute_sql` on the
  hosted project.
- Unit tests (Node): header detection (every synonym, ties, unknowns,
  `plan_row` ignored), row validation (each reason, each D6 field limit, an
  invalid row carrying no mapped values), `charLength` and `utf8Length` on
  astral characters, the oversize cut (D3), the apostrophe rule, the
  duplicate key and its byte bound, `zipEntrySizes` (normal, the crafted
  fixtures of AC 1, truncated directory), CSV and xlsx parsing.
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

### Round 2 (`plan-auditor`): needs-changes

| #   | Blocking finding (recurring?)                                                                                                                                                                                                     | Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The Verified fact on the remote's migration history was outdated: the live history is already #144's flattened set plus #126's and #137's migrations, while `main` has the old files (no)                                         | Fixed: `list_migrations` re-run (2026-12-11) and the fact replaced; commit 7 waits for #144 to merge, merges `main` in, compares by name, and applies only on Eric's yes; Coordination (#144, Remote migrations) rewritten to match; P1 asks Eric, recommending that order                                                                                                                                                                                                                                                                                                                    |
| 2   | PR 1 regenerated `src/types/database.ts`, which PR #126 changes, so `db:types` would carry #126's types into this PR (no)                                                                                                         | Fixed: `db:types` only after #126 merges (commit 8); until then hand-written `src/types/database-pending.ts` merged in `src/types/database-client.ts` (on `main`, already imported by every Supabase client, verified), PR #141's pattern, extended not duplicated, deleted after regenerating (commit 2, Layers, Coordination's `database.ts` and new #141 entries); P2 asks Eric                                                                                                                                                                                                            |
| 3   | One statement-level trigger with transition tables on insert, update and delete: PostgreSQL rejects transition tables on a trigger with more than one event (no)                                                                  | Fixed: three statement-level triggers (after insert with `new table`, after update with `old table` and `new table`, after delete with `old table`), each returning at once on an empty table (Schema); Verification has pgTAP cases for each                                                                                                                                                                                                                                                                                                                                                 |
| 4   | `address_key` ≤ 700 while cells may be 1,000 characters and address fields had no limits, so one long row fails its whole chunk; no rule for an oversize cell or row in the browser; zod and SQL measured length differently (no) | Fixed: per-field limits (street 200, unit/city/province 60, postal 20, the five ≤ 320, country a two-letter code) bound the key at 647 characters, ≤ 2,588 bytes, under the column's 2,600 bytes and a B-tree entry (D6); `rows.ts` turns each limit into an invalid row with a reason and stores no mapped values for invalid rows (D4), mirrored by table checks; the browser cuts oversize cells and rows and flags them `cut`, which the server stores as invalid (D3); one measure, code points (`char_length`) and UTF-8 bytes (`octet_length`), on both sides (D6); AC 5; B8 asks Eric |

- **Non-blocking, adopted**:
  - Epic D11's worst case now reads "5 of the 8 it would need on [1, 199]".
  - Epic D11 says what happens when the deadline or solve cap stops step 3
    with stops unassigned: the run returns a lower bound, not an answer, and
    lists the unassigned stops as not placed, not unservable.
  - `zipEntrySizes` finds the record by fflate's backward scan, refuses ZIP64
    locators and extra fields, uncompressed > 1,032 × compressed and unknown
    methods, and sums every entry (D3); AC 1 uses a byte-built crafted
    fixture.
  - Apostrophe rule: position 0 only, applied to every source so the server
    needn't know the file type; `raw_values` keeps the original (D4, AC 4).
  - Duplicates: the trigger writes "Duplicate of row N"; only earlier `ok`
    rows are matched; the after-update and after-delete statement triggers
    recompute every affected key, old and new (D5, Schema).
  - The before-update trigger clears the location only when the same update
    doesn't set `location` (Schema).
  - Claim writes don't bump `stops_version`; geocode results and address,
    quantity, minutes or status changes do (Schema).
  - pgTAP can't test concurrency: Verification and AC 3 test sequential and
    multi-row inserts, with the PostgREST array order checked in the running
    app.
  - `plan_row` and `reason` columns are ignored in PR 1 (Shared code).
  - `parse.worker.ts` types its own `self` (no `WebWorker` lib, verified);
    parsing is in pure modules unit-tested in Node (D3).
  - ADR numbers rechecked across every open PR's files on 2026-12-11; #141
    and #144 both claim 0019 (D1).
  - The note for #142 is commit 10, a PR comment after Eric approves; not
    posted now.
  - Epic: the State column is dropped from the PR table, so it can't drift.
  - The owner's request to the coordinator is quoted verbatim (Original
    request).
- **Also fixed while checking**: invalid rows store no mapped values (D4);
  defaults are applied before the limits are checked (D4); the key's
  separator count corrected to 5; Coordination's #141 entry (shared
  pending-types files), and the `database.ts` entry no longer says to
  regenerate after every merge of `main`.
- **Unresolved**: none from the auditor; P1, P2 and B8 were added to Eric's
  batch, so confidence is 80% (header).

## Scope-change log

_None._
