# Plan: Bulk routes, part 1: upload and review an address list

- **Slug / branch**: `bulk-routing` / `feat/bulk-routing` (PR #149)
- **Tier**: full (new tables, RLS, tRPC, routes, UI)
- **Status**: approved (the audit passed on 2026-12-23, see Confidence)
- **Confidence**: 95%. Eric approved on 2026-12-21 that this plan counts as approved once its audit passes, unless an outcome he approved changes. The outcome rests on Eric's answers (Q1 to Q15), on the boards approved on 2026-12-21 and 2026-12-23 (the "Leave now?" dialog and the check icon), and on facts read in the repo on 2026-12-23 and tried on the pinned packages. Still assumed: the agent defaults below.
- **Plan-mode file**: none (written in a worktree session)

This is PR 1 of epic #123: issue #117, plus the stops table that #118 geocodes into. The design for PRs 2 to 6 is in [bulk-routing-epic.md](bulk-routing-epic.md); each gets its own plan.

## Original request

> look at the open issues and begin working on the highest value items

> Your job is to pick up and work on ALL open github issues for this project. Plan each problem and assign the work to subagents so your thread is kept clean for other works.

Issue #123 states the problem:

> "I have 300 houses all over the city to drop packages at. How many drivers do I need, and how many houses should each one get, so everything is done by 5pm?" Today the user has to work that out by hand.

## Goal

An owner, admin or dispatcher uploads a CSV or xlsx of addresses, checks which column is which in a preview, and gets a stored **bulk route plan**: a standalone list of stops that creates no clients, properties or jobs. Rows that can't be used are stored with a reason. Duplicates are kept and flagged. A list of plans and a stops table show what was imported. Locating the stops is PR 2, and sizing the team is PR 3.

## Decisions

| #   | Question                       | Answer                                                                                                                                          |
| --- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Data model (#123)              | Standalone plan with its own stops. No clients, properties or jobs. Keep the stop shape close to properties so converting later stays possible. |
| Q2  | Column mapping (#123)          | Auto-detect from headers, show a preview, let the user confirm or fix it.                                                                       |
| Q3  | Where to parse (7a)            | "Parse in browser, validate on server I'd guess use a seperate thread for it." A Web Worker parses; the server validates the rows again.        |
| Q4  | Library (7b)                   | "Up to you." See D2.                                                                                                                            |
| Q5  | Sizing method (7c)             | "Up to you." In the epic (PR 3).                                                                                                                |
| Q6  | What-if runs (7d)              | "keep in browser via IndexDB or something, retention up to you." In the epic (PR 3).                                                            |
| Q7  | Lunch break, max shift (7e)    | "Yes, no." In the epic (PR 3).                                                                                                                  |
| Q8  | Limit (2026-12-21)             | **1,000 stops per plan.** The design must not block 5,000+ (#123).                                                                              |
| Q9  | Duplicates (2026-12-21)        | **Kept and flagged.**                                                                                                                           |
| Q10 | Fixed rows (2026-12-21)        | **They return to the same plan** (built in PR 5; row numbers here never change, which is what it needs).                                        |
| Q11 | Sample file (2026-12-21)       | **A generated 300-row sample.**                                                                                                                 |
| Q12 | Later parts (2026-12-21)       | **5,000 lookups a day** (PR 2) and **only the chosen run stored on the server** (PR 6). In the epic.                                            |
| Q13 | CSV separator (2026-12-21)     | **"Better guess plus a picker."** No guess is right for every file, so the preview shows the separator used and lets the user change it.        |
| Q14 | Leaving the page (2026-12-21)  | Leaving while rows are saving **asks first**.                                                                                                   |
| Q15 | Switching company (2026-12-23) | Switching company while rows are saving **asks first too**, with the same dialog.                                                               |

Agent defaults (Eric may veto any of them):

- **D1 Names.** Tables `bulk_route_plans` and `bulk_route_stops`, router `bulkRoutes`, pages under `/bulk-routes`, nav label "Bulk routes", records in `docs/bulk-routes/`. #118 calls this a "bulk route plan". The earlier name, "route plans", now sits too close to Route Builder's "Saved routes" tab, its "route planning" code and messages, and the optimizer's `RoutePlan` type (`src/server/optimizer/plan.ts:58`).
- **D2 Libraries**, pinned to exact versions. `npm audit` finds nothing in them or their dependencies (2026-12-23). The behaviour this plan relies on was run on these versions.
  - `papaparse` 5.7.2 (MIT, no dependencies) with `@types/papaparse` 5.5.3 (dev) reads CSV and makes the second guess at the separator.
  - `read-excel-file` 9.3.30 (MIT; not the day-old 9.3.32, and nothing older, because 9.3.30 fixes CDATA text and string cells read as numbers) reads xlsx through its `read-excel-file/universal-single-thread` entry, which starts no worker of its own, so it runs inside ours. It returns every sheet with its name.
  - `fflate` 0.8.4 (MIT), the unzipper `read-excel-file` already uses, becomes a direct dependency for D4's size check and D11.
  - `write-excel-file` 4.1.21 (MIT, dev) builds xlsx fixtures in unit tests. PR 5 uses it for exports.
- **D3 Limits** (`src/lib/bulk-routes/limits.ts`): 100 plans per organization; files up to 5 MB; 100 columns, judged on the widest row of the sheet; 200 characters per header; 16,000 characters per stored row; 200 rows per `appendRows` call. Address fields use the property form's limits (`addressInput`, `src/integrations/trpc/properties.ts:26`): street 200, unit 100, city 100, province 60, postal code 20. Notes: 1,000. Every length is counted in code points: `[...s].length` in TypeScript, `char_length` in SQL.
- **D4 xlsx size check.** Before parsing, the Worker calls fflate's `unzipSync` with a `filter` that adds up `Math.max(size, originalSize)` for every directory entry and returns false, so nothing is unpacked. Over 25 MB in total, the file is refused. Both numbers are needed: a deflated entry unpacks into a buffer of `originalSize`, while a stored entry unpacks `size` bytes whatever it declares. Entries that point at the same bytes are each counted, as they are each unpacked.
- **D5 Long and unstorable cells.** One bad row or header must never fail an import. Postgres refuses NUL, and refuses half of a surrogate pair in JSON (22P02), which an xlsx can hold as `_xD83C_`. `cleanText` in `limits.ts` removes NUL and turns a lone surrogate into `\uFFFD`: `s.replace(/\0|\p{Surrogate}/gu, (c) => (c === '\0' ? '' : '\uFFFD'))`. With the `u` flag, that class matches only unpaired ones. It gives the same result as `toWellFormed()`, which `tsconfig.json`'s ES2022 lib doesn't type. Parsing runs `cleanText` on every cell, header and sheet name, trims each cell, then cuts it to 1,001 characters (code points, so a pair is never split), so a longer one is still seen as too long. `mapRow` measures a cell as received, before any trimming, because the cut can leave a space at the end. The zod input of `create` and `appendRows` runs `cleanText` on every text field too: name, headers, the mapping's default city and province, and cells. A mapped cell past its limit makes the row a problem. A long cell in an ignored column doesn't. If a row still holds over 16,000 characters, only its ignored cells are cut, to 80 each, which always fits (8 mapped × 1,001 + 92 × 80 = 15,368). Headers are cut to 200 characters.
- **D6 Duplicates are worked out when read, not stored.** Each usable stop stores an `address_key`. A view marks every later row with the same key as a duplicate of the lowest row number. Nothing needs recalculating when a stop changes in PR 2 or PR 5. The key is `normalizeAddress` plus the unit, so two units in one building are not duplicates.
- **D7 Row numbers.** `row_number` counts the plan's rows from 1. The browser sends each chunk's first one, and `(plan, row_number)` is unique, so a chunk sent again after a lost reply adds nothing. `source_row` is the row in the user's own file, header and blank rows included, as Excel numbers it. The screens show `source_row`.
- **D8 Row values.** Packages: a whole number from 0 to 10,000; blank means 1. Minutes: 0 to 480, rounded; blank means "use the run's default". Anything else makes the row a problem. The country is one choice for the plan; Country columns are ignored.
- **D9 City.** With a City column, or a default city typed in the preview, each stop has a city. With neither, the Address cell is taken as the full address and `city` is null.
- **D10 Changing the separator.** Columns no longer line up after a change, so every column's role is detected again and roles picked by hand are dropped. Everything else the user entered stays.
- **D11 Excel errors.** `read-excel-file` returns an error cell (`t="e"`) as empty, with no option to keep it, `detailed` included. So after D4's check the Worker unzips the `.xml` and `.rels` entries, changes `t="e"` to `t="str"` on each `<c>` tag, and passes a rezipped copy (`level: 0`) to the library, which then returns the text Excel stored, such as "#N/A":
  `xml.replace(/(<(?:\w+:)?c(?=\s)[^<>]*?\st\s*=\s*)(["'])e\2/g, '$1"str"')`
  - `[^<>]` keeps it fast on a hostile file: with `[^>]`, 300 KB of `<c ` took 11 seconds, and with `[^<>]` 2 ms.
  - `mapRow` makes a row a problem when a **mapped** cell is exactly an Excel error, `/^#(N\/A|GETTING_DATA|[A-Z][A-Z0-9_]*(\/0)?[!?])$/`. The reason is "Packages is #N/A", with the column's role and the error. A City error is a problem even with a default city. This check comes before the column's own, and holds for CSV too, because Excel writes the same text there and the server only sees text.
  - In an **unmapped** column the text is kept in `raw_values` and the row stays usable.
  - An error cell that has no stored text still reads as blank. Excel always stores it.

## Open questions

- None. Eric approved the boards on 2026-12-21, and the "Leave now?" dialog and check icon on 2026-12-23. Applying the migration to the hosted project needs its own yes (commit 9).

## Assumptions

| Assumption                                                                                            | User-confirmed?                                            |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Q3's "seperate thread" means a Web Worker in the browser                                              | no (stated in PR #149; no objection)                       |
| Vite bundles `papaparse` and `read-excel-file/universal-single-thread` into a module Worker unchanged | repo fact: tried on 2026-12-23, build and dev, in Chromium |
| `upsert` with `ignoreDuplicates` works with column-level INSERT grants and RLS on the local stack     | no (checked in commit 5 on the local stack)                |

## Design refs

- Mock: the clickable `BulkRoutes*` boards in `docs/design/boards/`, approved by Eric on 2026-12-21, and the "Leave now?" dialog and check icon on 2026-12-23. For wording and layout, the boards and `ui.md` win over this file.
- Screens: `docs/bulk-routes/ui.md` with "Bulk routes", "New from a file" and "One list"; a row in `docs/design/README.md`; an entry in `docs/design/decisions.md`.

## Layers touched

- [x] Migration (`supabase/migrations/<version>_bulk_route_plans.sql`)
- [x] RLS policies / pgTAP tests (`supabase/tests/bulk_route_plans_test.sql`)
- [x] `docs/database` (`tables/bulk-routes.md`, `README.md`, `erd.md`, `rls.md`, an ADR)
- [x] Types
- [x] Middleware (the organization context gains `holdSwitch`; no new procedure middleware)
- [x] tRPC procedures
- [x] Routes / loaders (no loader prefetch of protected procedures, per the workflow's Bootstrapping)
- [x] UI components
- [x] Stories
- [x] Tests
- [ ] Sentry (tRPC is traced already; no `createServerFn` here)
- [x] Design record

Security-gated paths touched: `supabase/migrations/**`, `src/integrations/organization/context.tsx`, `src/integrations/trpc/**`, `src/server/geo/address.ts`, `src/routes/**`, `docs/database/rls.md`. The `security` agent gates the merge.

## Changes

### Schema

Migration `bulk_route_plans`, following the conventions in `docs/database/README.md`. No enums, no functions, and no triggers except the standard `set_updated_at` on both tables. Nothing it creates clashes with a name on main or in an open PR.

- **Order**: the newest migration on main is `20261223203725_request_alerts.sql`. This file's version must sort after it. It depends on nothing in it.
- **Messages**: it raises no errors of its own, so `src/integrations/trpc/db-messages/messages.gen.ts` doesn't change. If that changes, run `pnpm db:messages` in the same commit.

- **`bulk_route_plans`**: `id`, `organization_id` (FK `organizations`, cascade), `name text` (trimmed length 1 to 120), `plan_date date not null`, `country text not null` (`^[A-Z]{2}$`), `source_headers text[] not null` (1 to 100 items; `char_length(array_to_string(source_headers, ''))` up to 20,000), `mapping jsonb not null` (an object, up to 8,000 characters as text), `row_total integer not null` (1 to 1,000), `created_by uuid default auth.uid()` (FK `auth.users`, set null), `created_at`, `updated_at`. `unique (organization_id, id)`; indexes `(organization_id, created_at desc)` and `(created_by)`.
  - An import is complete when the stored rows reach `row_total`, so there is no status column.
- **`bulk_route_stops`**: `id`, `organization_id`, `plan_id`, FK `(organization_id, plan_id)` to the plan, cascade; `row_number integer not null`; `source_row integer not null` (at least 1); `raw_values text[] not null` (up to 100 items; `char_length(array_to_string(raw_values, ''))` up to 16,000); `invalid_reason text` (1 to 200); `address_line1`, `address_line2`, `city`, `region`, `postal_code` with D3's limits; `address_key text` (up to 1,000); `quantity integer not null default 1` (0 to 10,000); `service_minutes integer` (0 to 480); `notes text` (up to 1,000); `created_at`, `updated_at`.
  - `unique (organization_id, plan_id, row_number)` with `check (row_number between 1 and 1000)` is the 1,000-stop limit. It holds for direct API writes and under concurrency without a trigger or lock.
  - A row is usable when `invalid_reason` is null. Checks: exactly one of `invalid_reason` and `address_line1` is null, and `address_key` is null exactly when `address_line1` is.
  - The key fits its column: the limits allow 480 characters, lowercasing at most doubles them, and 7 more cover the country and separators (967).
- **View `bulk_route_stop_rows`** (`security_invoker = true`): every stop column plus `duplicate_of_row`, which is the `source_row` of the plan's first stop (lowest `row_number`) with the same `address_key`, or null for that first stop and for problem rows.
- **View `bulk_route_plan_overview`** (`security_invoker = true`): the plan's columns plus `stored`, `problems` and `duplicates` (`count(address_key) - count(distinct address_key)`). `labor_cost_report` is the pattern for both views.
- **Access**: `revoke all` on both tables and both views from `anon` and `authenticated`, then grant `authenticated`:
  - plans: SELECT, DELETE, INSERT (`organization_id`, `name`, `plan_date`, `country`, `source_headers`, `mapping`, `row_total`);
  - stops: SELECT, INSERT (every column above except `id`, `created_at` and `updated_at`). No UPDATE or DELETE: stops leave with their plan. PR 2 adds the update grants it needs;
  - views: SELECT.
  - Policies: one per granted action, office roles, in the array form `organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}')))`.
- **ADR 0021** "Bulk route plans are standalone lists, parsed in the browser". Main has 0020 and 0022, and #148 claims 0023. 0021 is free, but #142 planned 0020 and now needs another number, so commit 3 rechecks and takes the next free one.

### Middleware

- **Holding a company switch (Q15).** `setActiveOrganization` doesn't navigate, so `useBlocker` can't catch it. `src/integrations/organization/context.tsx` (security-gated) gains one value:

  ```ts
  type SwitchHold = (proceed: () => void) => void
  holdSwitch: (hold: SwitchHold) => () => void // returns the release
  ```

  - `holdSwitch` is a `useCallback` with no dependencies that puts `hold` in a ref. The release clears the ref only if it still holds the same function.
  - `setActiveOrganization(id)` first ignores an unknown id, as today. If a hold is set and `id` isn't the active company, it calls `hold(proceed)` and changes nothing. Otherwise it switches as today. `proceed` does nothing if the user has changed since, and doesn't select a company that has left the list.
  - Only `setActiveOrganization` is held. Signing out, a lost membership, the refresh after a FORBIDDEN, and `reloadAndSelectOrganization` set the state directly, so a page can't delay them. The permissions a page gets don't change.
  - `Header.tsx` doesn't change. Today a switch asks nothing on any page: Settings remounts per company and drops its edits. Only the import page uses the hold.
  - PR #160 changes other lines of the same file. Whichever lands second merges the other.

- Every procedure uses `requireOrgPermission('manageJobs')`, reads and writes with `ctx.supabase`, and filters by `ctx.organizationId` as well as the plan id.

### Shared code

- `src/lib/bulk-routes/`, used by the browser and the server, with no Node or DOM APIs except in the Worker:
  - `limits.ts`: D3's constants, `charLength` and `cleanText`.
  - `parse.ts`: `parseCsv(bytes, separator?)` and `parseXlsx(bytes)` return `{ separator, sheets: [{ name, rows: [{ sourceRow, cells }], rowCount, width }] }`. `separator` is the one used, given or guessed, and null for xlsx. Sheets are built by one shared function so both formats behave the same:
    - Blank rows are kept until rows are numbered, which gives `sourceRow`, then dropped.
    - `width` is the sheet's last column with content in any row, heading included. Every row is cut to it, so trailing blank columns go per sheet, never per row. An unnamed column with content stays. Short CSV rows stay short, and `mapRow` reads missing cells as blank.
    - Rows are cut off after 1,001 and at 100 columns, while `rowCount` (rows that aren't blank) and `width` describe the whole sheet. Dates become `YYYY-MM-DD`. Excel errors become text (D11) and cells are cleaned (D5).
    - CSV is decoded with `TextDecoder('utf-8', { fatal: true })`, which also drops a BOM.
    - A first line that is only `sep=<char>`, quoted or not, is an instruction to Excel. It is dropped whatever separator is used, and still counts in `sourceRow`. The line counts only when `<char>` isn't in `Papa.BAD_DELIMITERS` (line breaks, `"` and a BOM), which papaparse can't split on. Otherwise it is an ordinary first row.
  - `separator.ts`: `separatorOf(text)` returns the first of these that applies. Leading blank lines are ignored throughout, and the full parse, which keeps blank rows, then names the result.
    1. The character on a `sep=<char>` first line, unless it is in `Papa.BAD_DELIMITERS`.
    2. Of `;`, tab and `|`, the one that splits the first row into the most fields (at least 2, the earlier one on a tie) and splits more than half of the first ten non-blank rows. A `step` callback collects the ten, because papaparse's `preview` counts blank rows too. This comes before papaparse's own guess, which picks a comma when addresses hold unquoted commas.
    3. One column, when none of comma, `;`, tab and `|` splits the first row and it is an `address` heading. The addresses below may hold unquoted commas.
    4. papaparse's guess among those four, with `skipEmptyLines: 'greedy'` and `preview: 10`.
    5. When papaparse can't guess (`UndetectableDelimiter`), whichever of the four splits the first row into the most fields, or one column when none does.
    - One column is parsed with `Papa.RECORD_SEP`, which doesn't occur in the text.
    - Known wrong guesses, which need the picker: one column of addresses with unquoted commas under an unknown heading or none, and a comma file with a `;` in its first row and most of the first ten, either unquoted or in a quoted cell that isn't the first in its row. papaparse only honours a quote at the start of a field, so splitting on `;` cuts such a cell in two.
  - `parse.worker.ts`: receives a request id, the bytes and an optional separator, calls `parse.ts`, and posts back the id with the sheets or a refusal. `useParseFile` ignores a reply whose id isn't the latest, so a slow answer for an older file or separator never replaces a newer one. It types its own `self`, because `tsconfig.json` has no `WebWorker` lib.
  - `columns.ts`: the roles, header synonyms, `detectMapping(headers)`, and `headersOf(rows, firstRowIsHeader)`, which cuts headers to 200 characters and names blank ones "Column C".
  - `rows.ts`: `mapRow(cells, headers, mapping, country)` returns a stop or a reason, and `packRow` applies D5's 16,000 rule before sending. The preview and the server call the same `mapRow`; the server's answer is the one stored.
- `src/lib/geo/address-key.ts`: `clean` and `normalizeAddress` move here from `src/server/geo/address.ts`, which imports `node:crypto` and so can't load in a browser. That file re-exports `normalizeAddress`, so callers don't change. `duplicateKey` (D6) is added beside it.
- **Mapping**: `{ roles, defaultCity, defaultRegion }`, with one role per column. Each role except `ignore` is used at most once, and `address` is required.

| Role              | Headers that map to it (case, spaces and punctuation ignored)                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `address`         | address, addresses, full address, street address, delivery address, mailing address, site address, addr, street, address 1, address line 1, line 1 |
| `unit`            | unit, apt, apartment, suite, address 2, address line 2                                                                                             |
| `city`            | city, town, municipality                                                                                                                           |
| `region`          | province, prov, state, region                                                                                                                      |
| `postal_code`     | postal code, postal, postcode, zip, zip code                                                                                                       |
| `quantity`        | quantity, qty, packages, parcels, pieces, boxes, count                                                                                             |
| `service_minutes` | service minutes, minutes, service time, stop minutes, duration, time on site                                                                       |
| `notes`           | notes, note, comments, instructions, delivery notes                                                                                                |
| `ignore`          | anything else                                                                                                                                      |

When several headers match one role, the first column wins, except for `address`: with a City column a street header (street, address 1, address line 1, line 1) wins, and without one a full-address header wins.

- **Problem reasons**: "Address is missing", "City is missing" (a City column is mapped, the cell is blank and there is no default city), "Street is longer than 200 characters" (and the same for the other fields and notes), "Packages must be a whole number from 0 to 10,000", "Minutes must be a number from 0 to 480", "Packages is #N/A" (and the same for the other mapped columns, D11), "More columns than the header" (a CSV row with content past the heading's last field; xlsx rows are always full width). A problem row stores `raw_values` and its reason, and no mapped values, so it can't break a length check.

### Procedures

All in `src/integrations/trpc/bulk-routes.ts`, mounted as `bulkRoutes`. Every input includes `organizationId`. Workers, portal users and non-members get FORBIDDEN. Another organization's plan is NOT_FOUND.

| Procedure               | Input                                                                                       | Output                                                                            | Roles allowed            |
| ----------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------ |
| `bulkRoutes.list`       | none                                                                                        | Plans with counts, newest first (at most 100)                                     | owner, admin, dispatcher |
| `bulkRoutes.get`        | `planId`                                                                                    | One plan with counts                                                              | owner, admin, dispatcher |
| `bulkRoutes.create`     | `name`, `planDate`, `country`, `headers`, `mapping`, `rowTotal`                             | `{ id }`. BAD_REQUEST "You have 100 lists. Delete an old one first." at 100 plans | owner, admin, dispatcher |
| `bulkRoutes.appendRows` | `planId`, `firstRow`, `rows` (1 to 200 of `{ sourceRow, cells }`, within D5's limits)       | `{ throughRow }`. BAD_REQUEST when a row would pass the plan's `row_total`        | owner, admin, dispatcher |
| `bulkRoutes.stops`      | `planId`, `filter` (`all`, `problems`, `duplicates`), `cursor` (first row number to return) | Up to 100 rows in row order, and `nextCursor`                                     | owner, admin, dispatcher |
| `bulkRoutes.delete`     | `planId`                                                                                    | `{ id }`                                                                          | owner, admin, dispatcher |

`appendRows` loads the plan for its headers, mapping and country, runs `mapRow` on each row, and writes usable and problem rows in one `upsert`. Every row has the same keys: PostgREST inserts the union of them, and one left out becomes null, not its default. So a problem row sends `quantity: 1`, which is not null, and null for the other mapped columns. The upsert uses `onConflict: 'organization_id,plan_id,row_number'` and `ignoreDuplicates: true`. View rows are parsed with zod, because generated view types are all nullable. `fake-supabase.ts` already has `upsert`. `stops` pages by `row_number`, 100 at a time, `list` reads at most 100 plans, and the counts come from the view, so nothing here passes the Data API's 1,000-row cap and `allRows` isn't needed.

### Routes and UI

The nav gets "Bulk routes" (icon `Truck`) after Route Builder in `src/components/layout/SidePanel.tsx`, using the existing `route-builder` section, so contractors don't see it and `permissions.ts` is unchanged. Every page uses `PageShell` (kicker "Operations") and shows its no-access card to contractors. Parts come from `src/components/crm/ui.tsx`: `Card`, `Btn`, `Badge`, `Segmented`, `SelectInput`, `Toggle`, `Alert`, `EmptyState`, `Progress`, `ShowMore`, `Modal`. On phones, tables scroll sideways inside their card.

**1. Bulk routes** (`/bulk-routes`): button "New from a file", then a table, newest first: Name (opens the plan), Date, Stops, Problems, Duplicates and a delete button. An unfinished import shows an "Incomplete" badge beside its name and "200 of 300" under Stops. Delete opens a `Modal`: "Delete <name>? Its 300 stops are deleted too."

- States: loading ("Loading…"); empty ("No bulk routes yet" and the button, which then isn't also beside the title); error with Retry; populated; deleting; delete failed.

**2. New from a file** (`/bulk-routes/new`): one page with three steps.

- **File**: a drop area with "Choose file" and "CSV or Excel, up to 1,000 rows".
  - States: idle; file held over the area; reading ("Reading deliveries.xlsx…", with "Change file"); refused, as an alert above the area, which stays usable. Messages: "Choose a .csv or .xlsx file", "This file is larger than 5 MB", "This file is too large. Save it as CSV." (D4), "Save the file as CSV UTF-8", "This file is empty", "Couldn't read this file" (also after 30 seconds, when the Worker is stopped).
- **Columns**: a card with the plan's details, a card with the file and its preview, and a bar with Import that stays at the bottom.
  - Details: Name (starts as the file name without its extension, cut to 120 characters), Date (starts as tomorrow), Country (starts as the company's), Default city and Default province (inputs stop at 120, 100 and 60 characters). Choosing another file keeps a typed name, the date, the country and the defaults.
    - The company's country and time zone come from `settings.get` through `useCompanySettings()`, which the app has already loaded for its theme. If they aren't there when the file has been read, Country starts as Canada and the date uses the device's time zone. Country offers Canada, the United States, and the company's own if it is another.
    - Tomorrow is `shiftDate(localDateTime(now, timezone).date, 1)` from `src/integrations/jobs/model.ts`. Alberta has been at UTC-6 all year since 2026-11-01, and a browser with older zone data still puts its winter at UTC-7. For an Alberta company in winter, between midnight and 1 a.m., such a browser starts the date a day early, at today. The user sees the date and can change it, and nothing on the server depends on it.
  - File: its name and "Change file", then Sheet (only when the file has several), Separator (CSV only), and a "Header row" toggle (on; off names the columns "Column A", "Column B" and so on). Changing the sheet detects the roles again; the toggle keeps them.
  - Separator: a `SelectInput` preset to the one used: Comma, Semicolon, Tab, Vertical bar, or "None". A one-column file shows the last. When a `sep=` line names another character, the menu also lists it, as "Other (:)", and keeps it after the user picks another, so they can go back.
    - Changing it parses the same bytes again in the Worker, with no upload, and replaces the preview, the roles (D10) and the counts. The rows shown go back to First 20. Name, Date, Country, the default city and province, and the header toggle stay as they were.
    - While it parses, the menu shows the new choice, "Reading…" replaces the counts and the preview, and Separator, the header toggle and Import are disabled. "Change file" still works and stops the Worker.
    - If it fails or passes 30 seconds, the previous separator, roles and preview come back under an alert: "Couldn't read the file with that separator".
    - A separator that gives too many rows or columns, or no Address column, only disables Import with its reason, so the user can pick another.
  - Starting: every field, menu, toggle and button in both cards, and Import, is disabled from pressing Import until the import has started or failed. `useImport` sends the rows as they were when Import was pressed.
  - Count: "296 ready", beside the row filter, which counts the problems and duplicates. Without an Address column, or over the row or column limit, the filter, the count and the Result column are all hidden.
  - Preview table: a role menu on top of each column with the file's header under it; ignored columns are faded. A `Segmented` picks the rows: First 20, Problems (4), Duplicates (2). Row and Result are the first two columns. Result shows a check icon named "Ready", the problem's reason, or "Same address as row 13". Changing a role, sheet, toggle or default updates counts and rows at once. Choosing a role that another column holds sets that other column to Ignore.
  - Import says "Import 300 rows". It is disabled with its reason beside it: "Pick the Address column", "1,240 rows. The limit is 1,000.", "104 columns. The limit is 100.", "No rows can be used", or "Enter a name".
  - States: detected; one column; `sep=` with another character; reading again after a separator change; separator changed; separator failed; starting (Import shows progress); could not start, an alert with Retry that keeps everything entered: "Couldn't start the import" with "Check your connection and try again." for a lost connection, or the server's own message alone ("You have 100 lists. Delete an old one first."); no address column; over the row or column limit; all rows are problems; no City column and no default city (a warning: "No city column. Set a default city unless the addresses have one.").
- **Saving**: `Progress` with "Saved 400 of 1,000".
  - States: saving; failed ("Saving stopped at 400 of 1,000" with Retry and "Open list"); deleted ("This list was deleted" with "Go to bulk routes"); done, which opens the plan.
  - Leaving: while rows are saving, following a link or going back opens a `Modal`, "Leave now?" with "400 of 1,000 rows are saved." and the buttons "Stay" and "Leave". Closing or reloading the tab shows the browser's own question. Choosing another company in the header opens the same dialog (Q15). Saving goes on behind it. "Leave" sends no more chunks, so the list stays "Incomplete", and then goes on to the page or company chosen. The page is keyed by the organization, so the new company starts at an empty "New from a file".
  - It uses `useBlocker` with `withResolver` and `enableBeforeUnload`, as `settings.tsx` does. The check reads a `saving` ref, true only while rows are saving. The page also calls `holdSwitch` while it is mounted: its hold calls `proceed` at once unless that ref is true, and otherwise keeps it and opens the dialog.
  - "Stay", the close button and a click outside call the blocker's `reset()` and drop the kept switch. "Leave" clears the ref, then calls the blocker's `proceed()` if it is blocked, or else the kept switch, and drops it. If the company doesn't change, because it has left the list, the page shows "Saving stopped" with Retry.
  - Unmounting ends the chunk loop too. A chunk's reply that arrives after "Leave" or an unmount never opens the plan.
  - When saving **finishes** behind the dialog, the page clears the ref, drops the kept switch and navigates to the plan **without calling `reset()`**. After Back, `reset()` sends the browser forward again, which races with that navigation: the next Back then changes the address but not the page. When saving **stops**, it clears the ref and calls `reset()`, so the page stays and shows the failure.
  - Nothing asks in any other state.

**3. Plan** (`/bulk-routes/$planId`): title is the plan's name, subtitle its date, action Delete. A `Segmented` with counts filters the table: All (300), Problems (4), Duplicates (2). Columns: Row (the row in the user's file), Status, Address (street and unit), City, Province, Postal code, Packages, Minutes, Notes. Status is a check icon named "Ready", a problem's reason, or "Same address as row 13", as in the preview. A problem row shows its original cells across the address columns. `ShowMore` loads 100 rows at a time.

- States: loading ("Loading…"); not found, for a deleted, missing or another company's list ("List not found" with "Go to bulk routes"); error with Retry; populated; no rows in the filter ("No problems", "No duplicates"); incomplete, an alert above the table: "400 of 1,000 rows saved. Delete this list and upload the file again."

Code: `src/routes/_authed/bulk-routes.index.tsx`, `bulk-routes.new.tsx` and `bulk-routes.$planId.tsx`; components `BulkRouteList`, `ImportFile`, `ColumnPreview`, `StopsTable` in `src/components/bulk-routes/`; hooks `useParseFile` (the Worker, and the file's bytes for parsing again; each message sends a copy) and `useImport` (chunks, one at a time) in `src/integrations/bulk-routes/`.

### Acceptance criteria

1. (#117) A comma CSV, a semicolon CSV (including two columns with 5 rows and a final newline, or with a blank line near the top), a semicolon or tab file whose addresses hold unquoted commas (with or without a heading, with a comma in the heading, or with one short row), a one-column list whose addresses hold commas, a CSV starting with `sep=;`, a CSV with a BOM and an xlsx with two sheets all import. Common headers map on their own, and unknown ones start as Ignore.
2. (#117) A file with 1,001 data rows can't be imported and the message names the limit. A non-UTF-8 CSV, a file over 5 MB, an xlsx whose entries declare over 25 MB, and one with a corrupt directory are each refused with their message. So is an xlsx whose stored entries declare 0 but unpack to more, including many entries on the same bytes. A sheet whose widest row has 101 columns can't be imported even when its header has 5.
3. (#117) Problem rows are listed with a reason in the preview and stored with their original cells, with two exceptions (D5): a cell over 1,000 characters is cut, and in a row over 16,000 characters the ignored cells are cut to 80. Row numbers on screen match the file, blank rows and header included. Duplicates by address and unit are flagged and kept. The same address with another unit is not a duplicate. A problem row is never one side of a duplicate.
4. The server decides: a row the browser called usable but `mapRow` rejects is stored as a problem. A call with 201 rows, a cell over 1,001 characters, a row over 16,000, or rows past `row_total` is BAD_REQUEST.
5. A 200-row chunk holding one 2,000-character note, one 201-character street and one row with 20 ignored cells of 1,000 characters stores the first two as problems and the other 198 as usable. A NUL character in a cell, or a 500-character header, doesn't fail the import.
6. Sending the same chunk twice stores its rows once. Row 1,001 fails in the database.
7. Workers, portal users, non-members and other organizations' staff can't list, read, add or delete anything (procedure tests and pgTAP).

8. (#117) A CSV's preview shows the separator used, and an xlsx has no Separator control. When the guess is wrong, picking the right separator updates the columns, roles and counts without choosing the file again, and Import stores rows split that way. While the file is parsed again, Import can't be pressed.
9. (Q14, Q15) Leaving the page or switching company while rows are saving asks first. "Stay" changes nothing, "Leave" sends no more chunks, and a finished import opens its list without asking. After Back, letting saving finish and Back again, the page before the import shows. Signing out and losing the membership are never held.
10. An xlsx with `_xD83C_` in a cell and in a header imports, with "\uFFFD" in its place. An xlsx with #N/A under Packages, #REF! under Address and #DIV/0! in an ignored column stores the first two rows as problems that keep the error text, and the third as usable.

## Commits

1. `Refresh the bulk routing plan` (main agent): this file and the epic reference.
2. `Add the bulk routes design boards` (main agent; done, approved 2026-12-21). It builds on the shared board setup in `docs/design/` (boards, `AppRail`, `AppHeader`, design system, runtime and tools) from PR #147, which is merged into this branch.
   - `docs/design/boards/BulkRoutes*.dc.html`, `BulkRoutesNew*.dc.html` and `BulkRoutesPlan*.dc.html`: one per screen and per state listed above, with `Phone` boards for each screen, following that folder's README. They are linked so the whole flow can be clicked, take a `theme`, and are placed in `canvas.json`. `AppRail` gains the "Bulk routes" entry. The Separator menu works on the board: changing it goes through reading to the new columns.
   - A shot of each in `docs/bulk-routes/shots/`, from `node docs/design/tools/shots.mjs docs/bulk-routes/shots BulkRoutes`.
   - `docs/bulk-routes/ui.md`: a spec section per board with purpose, route, who may use it, layout, states, interactions, and what each control sends or reads. For Separator: it sends nothing to the server.
   - `docs/design/decisions.md`: dated entries with Eric's reasons, including Q13, and the exception to principle 4: Import stays visible but disabled, with its reason.
   - Boards and shots use invented rows, never real streets.
   - No explanatory sub-text in the UI. The same boards are in a Design artifact for Eric.

3. `Add bulk route plan tables` (main agent): the migration file, pgTAP tests, `docs/database` with `rls.md` and the ADR, and types generated from the local stack once it holds this migration:
   `devenv shell -- bash -c 'export PATH="${SUPABASE_CLI_DIR:+$SUPABASE_CLI_DIR:}$PATH"; supabase gen types --lang typescript --local --schema public > src/types/database.ts.tmp && mv src/types/database.ts.tmp src/types/database.ts && pnpm exec prettier --write src/types/database.ts'`
4. `Parse and validate address files` (implementer): `package.json`, `pnpm-lock.yaml`, `src/lib/bulk-routes/*`, `src/lib/geo/address-key.ts`, unit tests. The PR records `pnpm audit`'s result.
5. `Add bulk route procedures` (implementer): `bulk-routes.ts`, `router.ts`, procedure tests.
6. `Let a page hold a company switch` (implementer): `src/integrations/organization/context.tsx` and its stories.
7. `Add the bulk routes pages` (implementer): routes, components, hooks, nav entry, stories with `play` tests. `useParseFile` tests cover a late reply for an older request. `ColumnPreview` stories cover each Separator state: the preset, one column, a change that replaces hand-picked roles and keeps the other details, reading and starting with the controls disabled, failure returning to the previous preview, and no control for xlsx. The saving stories cover asking before leaving: "Stay", "Leave", and finishing without a question, each for a link and for a company switch, and the Back, finish, Back check.
8. `Add the 300-row sample list` (main agent): `docs/bulk-routes/sample-300.csv`, generated. Real Calgary numbered streets and avenues with a quadrant, plausible house numbers, no names or phones, and a few deliberate problems (a blank street, a bad quantity, two duplicates).
9. `Apply the bulk route plans migration` (main agent), **only after Eric's yes**: compare `list_migrations` with main plus this branch and open PRs, `apply_migration`, rename the file to the assigned version, run the advisors, `pnpm db:types`.
10. `Record the bulk routes design` (main agent): shots from the running app beside the boards', `docs/bulk-routes/ui.md` brought in line with what was built, the existing design README row updated, status `implemented`, and this file moved to `docs/plans/archive/` with the links to and from it fixed.

## Unhappy paths

- **Unreadable, wrong or oversize file**: refused in the Worker with a plain message. Nothing is sent. A 30-second hang ends the Worker. A sheet with a stray cell thousands of columns out can still use up the tab's memory; nothing has been stored by then.
- **Wrong separator guess**: the preview shows it, and the user picks another. Nothing is stored before Import.
- **`create` fails**: the import doesn't start, and Retry sends it again. If only the reply was lost, the first plan stays in the list as an empty "Incomplete" one that can be deleted.
- **A chunk fails** (network, server): saving stops at that chunk and offers Retry. Rows already saved stay, and a repeat adds nothing (D7).
- **Left or tab closed while saving**: the page asks first (Q14). After leaving, the plan shows as incomplete, with Delete. The browser no longer has the file, so it can't resume.
- **Signed out or removed from the company while saving**: nothing asks. The page goes away, and the list stays incomplete.
- **Left while the import starts**: `create` may still finish, leaving an empty "Incomplete" list. No chunk is sent.
- **Plan deleted elsewhere while saving**: the next chunk gets NOT_FOUND, and the page says "This list was deleted" with "Go to bulk routes".
- **Two people create the 100th plan at once**: both can succeed, leaving 101. That is harmless, so no lock is added.
- **Direct API writes**: grants, RLS, the checks and the unique key hold. Staff can skip `mapRow` this way, but only for their own organization's list.
- **Signed out or role lost midway**: the procedure returns UNAUTHORIZED or FORBIDDEN, and saving stops with that message.

## Out of scope

- Geocoding, sizing, results, exports, re-upload and assignment (PRs 2 to 6, [epic](bulk-routing-epic.md)). The location columns and stop updates arrive with PR 2, which writes and tests them.
- Leaving duplicates out. That becomes a run option in PR 3, where it has an effect.
- Renaming a plan or changing its date; resuming an interrupted import; storing the uploaded file; more than 1,000 stops; several countries in one file; `.xls` files.
- Creating clients, properties or jobs from stops (#123 non-goal).
- Changing PR #142's permission catalog. Its `routes.manage` key fits these procedures when it lands.

## Dependencies not to add

- `xlsx` (SheetJS): the npm build has two unfixed high advisories, and fixed builds are only on its own CDN. `exceljs`: unmaintained since 2023, with a vulnerable `unzipper`.
- The `/browser` and `/web-worker` entries of `read-excel-file`, which start workers of their own.
- `comlink` or any other Worker wrapper; a drag-and-drop or table library.

## Verify command

```
devenv shell -- bash -c 'unset VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY SUPABASE_SERVICE_ROLE_KEY; export PATH="${SUPABASE_CLI_DIR:+$SUPABASE_CLI_DIR:}$PATH"; pnpm lint && pnpm check && pnpm exec tsc --noEmit && LD_LIBRARY_PATH="${CHROMIUM_LIBS:-$LD_LIBRARY_PATH}" pnpm exec vitest run && pnpm db:test'
```

The Supabase variables are unset because the dev shell can export the hosted project's values, and tests must not reach it. The other two variables are optional. Export `SUPABASE_CLI_DIR` (a directory holding CLI 3.6.0, CI's version) while devenv's CLI, 2.111.0 today, rejects `supabase/config.toml`, and `CHROMIUM_LIBS` (a library path list) where Playwright's Chromium can't find its system libraries.

`pnpm db:test` resets the local database, so only the agent that owns the local stack runs it.

## Verification

The Definition of done from the workflow, plus:

- **Unit tests**: every synonym and the two `address` rules; each problem reason and limit; code-point counting with astral characters; `packRow`; `duplicateKey` with and without a unit, and its length at the field limits with `İ` in every position; CSV and xlsx parsing, with xlsx fixtures from `write-excel-file/node`; `separatorOf` on the cases below; `parseCsv` with a separator that overrides the guess, and with a `sep=` line (dropped, counted in `sourceRow`); `sourceRow` and `width` with leading, inner and trailing blank rows and columns, the same table giving the same result as CSV and xlsx; a cell with a space at position 1,001; `headersOf`; and the size check, with crafted fixtures: a deflated entry declaring more than 25 MB, one stored entry declaring 0, and many stored entries declaring 0 on the same bytes.
- **Text and error fixtures**: `write-excel-file` can't write these cells, so a test helper replaces the sheet XML of its output with `fflate`. `_xD83C_` in a cell and a header, NUL through `cleanText`, an emoji left alone, and `isWellFormed()` true for every parsed string. `t="e"` before and after `r` and `s`, in single quotes, with and without `<f>`, beside text that contains `t="e"`; each error name in the pattern, and "#5" not matching; 1 MB of `<c ` done within a second; an error in every mapped role, in an ignored column, and in a City with a default.
- **`context.stories.tsx`**: a held switch changes neither the company nor `localStorage` until `proceed`; the current company isn't held; the release, and a stale release after a newer hold; `proceed` after a sign-out or for a company no longer listed; signing out, a refresh that loses the membership, and `reloadAndSelectOrganization` with a hold set.
- **Leaving stories**: the last chunk's reply arriving after "Leave", and after an unmount, opens nothing; "Leave" for a company that has left the list shows "Saving stopped".
- **Error rows below the data**: rows holding only an Excel error count as rows and show as problems.
- **Chunk keys** (procedure test): every row passed to `upsert` has the same keys, and a problem row has `quantity: 1`.
- **`separatorOf` fixtures**, 12 rows unless noted:
  - Semicolon: two columns with 1, 5 and 8 rows and a final newline; a blank line at line 5; 200 blank lines after the heading; commas in addresses and in notes; `Address, City;Packages`; no heading with `100 5 Ave SW, Calgary, AB;0`, with two and three columns; `Address;Packages` with one of the first ten rows missing its `;`.
  - Tab and `|`: the same no-heading and comma-in-heading files.
  - Comma: quoted addresses, with and without a heading; `;` inside quoted cells and in some notes.
  - One column: under Address, Addresses, Mailing address and Site address, with no commas, quoted commas and unquoted commas.
  - `sep=` with `;`, `,`, tab and `:`, quoted and in capitals; `sep="`, which is an ordinary row; a heading that only starts with `sep=`.
  - Files where papaparse can't guess, an empty file, and the known wrong guesses (one column with unquoted commas under an unknown heading; a comma file with an unquoted `;`; a comma file with a `;` in a quoted cell that isn't first in its row), each read correctly once the right separator is passed.
- **Procedure tests**: cross-tenant, multi-org and per-role for all six procedures; `appendRows` re-validation, the `row_total` limit and the upsert options.
- **pgTAP**: RLS per role and organization on both tables and both views; no access for `anon`; no UPDATE on either table and no DELETE on stops; row 1,001; a repeated row number with `on conflict do nothing`; each check; `duplicate_of_row` and the overview counts, including units and problem rows; deleting a plan deletes its stops.
- **Running app**, first on the local stack, then once more after commit 9: import the sample, a two-sheet xlsx, a semicolon CSV, a CSV guessed wrong and corrected with Separator, and an oversize file; retry a chunk with the network cut; take the shots.
- Advisors show no new warnings.

## Scope-change log

- 2026-12-24, from the security check, before the migration was applied: the name's limit counts spaces around it, and the header and cell arrays refuse null elements. An Excel error longer than 41 characters is ordinary text, so its reason can't pass the database's limit.
