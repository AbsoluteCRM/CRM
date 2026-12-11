# Tests + stories (agent D, refresh)

Scope: every `src/**/*.test.ts(x)`, `src/**/*.stories.tsx`, `src/test/**`, `src/integrations/trpc/test/**`, `.storybook/**`, `supabase/tests/**` (pgTAP), and the vitest config in `vite.config.ts`. Checked at `1590e2e` (origin/main). The unit project passes: 61 files, 1013 tests. Storybook tests were not run here because this environment has no Chromium.

## Summary

- **Nothing from the first pass has been fixed.** All 18 earlier findings are still valid. The 42 commits since then added tests and stories but did no cleanup. Two findings grew:
  - D-06: the map-ready wait now appears in two more story files.
  - D-14: `jobs.test` gained a second pure-model block (`pickableCrews`).
- **New, and the largest single item: tests and stories keep dead property code alive (D-19).** No screen calls the write half (`create`/`update`/`archive`) of the `properties` tRPC router; `properties.list` is live (RequestWorkspace.tsx:176) and `addressInput` is imported by `requests.ts:12`. The router's hooks (`useProperties`, `usePropertyMutations`) are never called, and `PropertyModal.tsx` is rendered only by its own story. knip treats tests and stories as entry points, so it misses all of this. Deleting the source (a server/UI-area call) lets this area delete the write-procedure tests in `properties.test.ts` (the `list` tests stay) and `PropertyModal.stories.tsx`, about 245 lines. That also removes one of the seven files D-01 would otherwise have to port.
- **Router tests that hand-roll their own Supabase mock (D-01) are still the biggest pure-test win, at about 330 lines.** Seven files still carry their own copy, and `quotes.test` added about 10 more `state.calls.find/some` scans this cycle.
- **`appThemes.ts` and `palettes.ts` (D-02) are still dead and still imported only by their own tests.** They hold about 215 lines, with no behaviour risk.
- **Story infrastructure is still copied: tRPC providers ×5, map helpers ×5, the team `member()` factory ×3.** The new stories added more repeated flows: CrewBuilder drag and archive actions (D-20), the WeekCalendar "open first stop" flow, and QuoteEditor's empty-quote data (D-21).
- Smaller new items:
  - avoidable `as never` / `as unknown as` casts (D-22);
  - an `onboarding-persist` test wrapper that reimplements `vi.fn` recording (D-23);
  - a PageShell test that asserts only absences (D-24);
  - a Storybook `*.mdx` glob that matches no files and prints a warning on every vitest run (D-25).
- **Estimated removable: about 1,500 lines.**
  - About 1,100 come from tests and stories alone.
  - About 400 more come only once the dead property chain's source is deleted (D-19).
  - About 60 more come only once the email source is merged (D-16).
  - The pgTAP rewrap (about 80 lines) is mainly a readability gain.

## Status of previous findings

| ID   | Title                                                   | Status      | Note (updated refs)                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---- | ------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D-01 | Router tests hand-roll a Supabase mock                  | still valid | Same 7 files; `quote-links.test.ts` was deleted. Mock blocks: properties 3-55 (+78-83), clients.properties 33-74 (+112-121), availability 30-81 (+88-95), serviceAreas 17-60 (+85-90), quotes 60-125 (+153-169), requests 61-102 (+160-181), settings 29-103 (+135-144). `adminRpcCalls` is still never asserted (quotes 15/25/53). `isCount` read-before-declare is still at settings 43/61. The properties file drops out if D-19 lands. |
| D-02 | `appThemes.ts` / `palettes.ts` dead copies of colors.ts | still valid | Unchanged; the only importers are their tests.                                                                                                                                                                                                                                                                                                                                                                                             |
| D-03 | routes.optimize re-tests runner/planner internals       | still valid | "Cannot run" block is now 291-358; "what the runner sends" is 376-441. Runner counterparts: 135-161, 234-262, 294-327.                                                                                                                                                                                                                                                                                                                     |
| D-04 | Optimizer input fixture written 3×                      | still valid | routes.optimize 48-70, optimization-runner 25-53, plan.test 15-44.                                                                                                                                                                                                                                                                                                                                                                         |
| D-05 | tRPC provider stack copied in 5 story files             | still valid | PortalView 18-51, RequestModal 33-66, QuoteHooks 51-142, RequestsAccess 16-38, RouteBuilder 818-866.                                                                                                                                                                                                                                                                                                                                       |
| D-06 | Map story helpers copied                                | still valid | Grew: the same `[data-map-ready]` wait is also inline in `calendar/RouteMap.stories.tsx:36-42` and `calendar/WeekCalendar.stories.tsx:31-35`.                                                                                                                                                                                                                                                                                              |
| D-07 | Access checks duplicated in quotes/services             | still valid | quotes 203-218 vs 341-391; services 71-94 vs 361-396.                                                                                                                                                                                                                                                                                                                                                                                      |
| D-08 | Procedure tests re-tabulate `dbError`                   | still valid | routes.mutations 129-180, routes.generate 104-150, serviceAreas 273-289, quotes 536-548.                                                                                                                                                                                                                                                                                                                                                   |
| D-09 | Raw array scans instead of `fake.called/callsTo`        | still valid | Counts are unchanged: services 20, teams 5, clients.mutations 2, crews.mutations 1.                                                                                                                                                                                                                                                                                                                                                        |
| D-10 | pgTAP inline `_ids` subselects                          | still valid | About 700 occurrences across 13 files (route_builder_rpcs alone has 212).                                                                                                                                                                                                                                                                                                                                                                  |
| D-11 | Team story `member()` factory ×3                        | still valid | CrewBuilder 8-25, MembersTab 7-24, Availability 12-29.                                                                                                                                                                                                                                                                                                                                                                                     |
| D-12 | RouteBuilder stories repeat publish flow / overrides    | still valid | Refs unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| D-13 | ServiceAreasEditor story repetitions                    | still valid | Overrides 439-446 / 631-638; review flow 370-376 / 449-453 / 640-645; ReadOnly 332-348 / PhoneIsReadOnly 350-366; cast 601-606.                                                                                                                                                                                                                                                                                                            |
| D-14 | Tests filed in the wrong suite                          | still valid | Grew: `jobs.test` now also tests the pure `pickableCrews` (736-758). Road figures are at routes.optimize 597-740.                                                                                                                                                                                                                                                                                                                          |
| D-15 | Near-identical cases → `it.each`                        | still valid | Plus one more pair: routes.test 51-67.                                                                                                                                                                                                                                                                                                                                                                                                     |
| D-16 | Invitation/quote email tests mirror each other          | still valid | Still blocked on the source; `invitations.ts`/`quote-email.ts` are still separate.                                                                                                                                                                                                                                                                                                                                                         |
| D-17 | Misleading names/comments                               | still valid | teams test is now at 195; the rest is unchanged.                                                                                                                                                                                                                                                                                                                                                                                           |
| D-18 | Shared access-matrix helper                             | still valid | properties.test now has two "stops non-members" tests (105-114, 117-123), for archive and list.                                                                                                                                                                                                                                                                                                                                            |

## Findings

### D-01 Router tests hand-roll a Supabase mock that `fake-supabase.ts` already provides

- Where:
  - `src/integrations/trpc/properties.test.ts:3-55` (+`beforeEach` 78-83)
  - `clients.properties.test.ts:3-74` (+112-121)
  - `availability.test.ts:3-81` (+88-95)
  - `serviceAreas.test.ts:3-60` (+85-90)
  - `quotes.test.ts:9-125` (+153-169)
  - `requests.test.ts:61-102` (+160-181)
  - `settings.test.ts:3-103` (+135-144)
- Category: duplication
- Severity: high
- Problem: Fifteen router test files use the shared fake (`vi.mock('#/lib/supabase/server', () => import('./test/fake-supabase'))`, `fake.reset()`, `fake.setRole()`, `fake.results[table]`, `fake.callsTo()`). These 7 each re-implement it with their own `State` type, `vi.hoisted` state, chain builder and `getUser` stub. jscpd flags the block as a clone between all 7, e.g. `properties.test:21-53` against `serviceAreas.test:21-53` (33 lines).
- The copies drift, which hides what a test really exercises:
  - `serviceAreas` answers every `maybeSingle` with a membership row (line 27).
  - `settings` reads `isCount` (43) before its `let` (61).
  - `quotes` records `adminRpcCalls` (15/25/53), which nothing asserts.
  - `quotes` added `state.calls.find/some` scans this cycle at 649-651, 652, 659-661, among about 10 in total.
- Proposal: First extend `fake-supabase.ts` by about 20 lines:
  - add `'or'` and `'upsert'` to `CHAIN`;
  - answer `organization_members` from `fake.memberships` only when the chain filtered `user_id`;
  - add `fake.counts[table]`, returned for `select(_, { head: true })`;
  - add a `storage.from().createSignedUrl/remove` recorder.

  Then rewrite each file to the 4-line header that `clients.test` uses, replacing `state.*` with `fake.*` and the raw scans with `fake.called`/`fake.callsTo`. Port one file at a time and keep every assertion. clients.properties needs its `current` read queued ahead of the write result.

- Est. lines removed: about 330 net (about 270 if D-19 deletes properties.test first)
- Behaviour risk: none (test-only)
- Confidence: high

### D-02 `appThemes.ts` and `palettes.ts` are dead copies of `colors.ts`, kept alive only by their tests

- Where: `src/components/crm/appThemes.ts` (93 lines) + `appThemes.test.ts` (57); `src/components/portal/palettes.ts` (51) + `palettes.test.ts` (26)
- Category: dead code / duplication
- Severity: high
- Problem: Every app import uses `#/components/crm/colors`, which exports the same functions. The only importers of the two files are their own tests, so knip, which treats tests as entry points, misses them. `colors.test.ts` repeats their assertions; jscpd flags `colors.test:60-75` against `palettes.test:11-26`.
- Proposal: Delete all four files. Move the three assertions that only they make into `colors.test.ts`:
  - preset names and brand colours are unique;
  - `themeCss(lake)` matches `/^:root\{--leaf-950:#[0-9a-f]{6};/`;
  - `textOn('#e7ecdf') === '#13241a'`.
- Est. lines removed: about 215
- Behaviour risk: none
- Confidence: high

### D-03 `routes.optimize.test.ts` re-tests runner and planner internals

- Where: `src/integrations/trpc/routes.optimize.test.ts`
  - 291-358: "when the optimizer cannot run". It holds five tests; the three "fails soft" tests (305-350) are near-identical.
  - 376-441: "what the runner sends to be saved".
  - Compare `src/server/trusted/optimization-runner.test.ts:135-161, 234-262, 294-327` and `src/server/optimizer/plan.test.ts:207-266`.
- Category: duplication
- Severity: med
- Problem: The procedure test asserts runner and planner outcomes (`admin.runs[0].error` text, `p_routes` stop order, `p_unassigned`, whether the solver sees a locked stop). Those outcomes have their own thorough tests one and two layers down.
- Proposal:
  - Keep the procedure wiring (access, inputs RPC, queued return, trusted-only write, tenancy, validation, `PRECONDITION_FAILED`, `CONFLICT`, malformed read answer).
  - Replace the five "cannot run" tests with one "a failed run comes back as `failed` with the runner's error".
  - Drop the "what the runner sends" block.
  - Add a `timeout` row to the runner's failure test if exact parity is wanted.
- Est. lines removed: about 110
- Behaviour risk: none
- Confidence: med

### D-04 The stop/route optimizer-input fixture is written three times

- Where: `routes.optimize.test.ts:48-70` (`stop`, `routeInput`), `optimization-runner.test.ts:25-53` (`stop`, `inputs`, `routeRow`), `plan.test.ts:15-44` (`stop`, `route`). jscpd flags 48/25 and 48/15.
- Category: duplication
- Severity: med
- Problem: The same snake_case `OptimizerInputs` row builders appear three times with the same values (`lon: -114.1`, `lat: 51 + n*0.02`, `max_work_minutes: 480`).
- Proposal: Export `inputStop(n, extra)` / `inputRoute(id, stops, extra)` once, from `src/server/trusted/test/fake-admin.ts` or `src/server/optimizer/fake.ts`, and import it in all three files.
- Est. lines removed: about 45
- Behaviour risk: none
- Confidence: high

### D-05 Five story files copy the same in-memory tRPC provider stack

- Where: `portal/PortalView.stories.tsx:18-51`, `portal/RequestModal.stories.tsx:33-66` (jscpd: a 37-line clone), `quotes/QuoteHooks.stories.tsx:51-142`, `requests/RequestsAccess.stories.tsx:16-38`, `route-builder/RouteBuilder.stories.tsx:818-866`
- Category: duplication
- Severity: med
- Problem: Each file builds `QueryClient`, then `createTRPCClient({ links: [() => ({op}) => observable(...)] })`, then `QueryClientProvider` and `TRPCProvider`. Only the handler, retry setting and latency differ.
- Proposal: Add one `src/test/MockTrpc.tsx`:
  ```tsx
  export function MockTrpc({
    handle,
    delayMs = 0,
    children,
  }: {
    handle: (path: string, input: unknown) => unknown
    delayMs?: number
    children: ReactNode
  })
  ```
  It resolves `handle` (sync or promise), maps a throw to `TRPCClientError.from`, and disables retries. Each story passes only its handler.
- Est. lines removed: about 110
- Behaviour risk: low. Keep RouteBuilder's 30 ms latency and its `structuredClone`.
- Confidence: high

### D-06 Map story helpers are copied across five story files

- Where:
  - `map/MapView.stories.tsx:63-100` (`waitForMap`, `clickAt`), plus the frame-check loop at 107-120 and 186-200 (jscpd clone)
  - `crm/RouteMap.stories.tsx:71-80` (`mapReady`, the same function under another name), plus the centre-click code at 123-135 / 168-180 (jscpd clone)
  - `service-areas/ServiceAreasEditor.stories.tsx:198-221` (`waitForMap`, `clickFromCentre`) and 655-667 (`clickAt`)
  - **(grew)** `calendar/RouteMap.stories.tsx:36-42` and `calendar/WeekCalendar.stories.tsx:31-35`, which inline the same `waitFor(() => region.querySelector('[data-map-ready]'), { timeout: 10_000 })`
- Category: duplication
- Severity: med
- Problem: The same helpers are rewritten with small variations: wait for map-ready, a pointer press and release on `.ol-viewport`, lon/lat to pixel, and "every point is inside the frame".
- Proposal: Add `src/components/map/story-helpers.ts` exporting `waitForMap(canvasElement)`, `clickViewport(region, dx, dy)`, `clickLonLat(map, region, lonLat)` and `expectInFrame(map, points)`, and use them in all five files.
- Est. lines removed: about 80
- Behaviour risk: none
- Confidence: high

### D-07 Access and role checks are duplicated within quotes.test and services.test

- Where:
  - `quotes.test.ts:203-218` ("denies %s on every new endpoint") against 341-391 ("quotes access … on every procedure", which already covers `send`/`retryDelivery`)
  - `services.test.ts:71-94` ("services mutations: access") against 361-396 (allows/denies the preference mutations)
- Category: duplication
- Severity: med
- Problem: Each file asserts the same role matrix twice, with slightly different procedure lists.
- Proposal:
  - quotes: add `listMessages`/`postMessage` to the `calls()` list in "quotes access" and delete the boundaries `it.each`.
  - services: keep one deny `it.each(['dispatcher','worker','portal',null])` covering `create`, `update` and `setArchived`, and one allow `it.each(['owner','admin'])`.
- Est. lines removed: about 40
- Behaviour risk: none. The merged lists are a superset of both.
- Confidence: high

### D-08 Procedure tests re-tabulate the `dbError` code mapping

- Where: `routes.mutations.test.ts:129-180` (4 cases × 8 mutations = 32), `routes.generate.test.ts:104-150`, `serviceAreas.test.ts:273-289`, `quotes.test.ts:536-548`. Compare `errors.test.ts`, which covers every code, message hiding and pass-through.
- Category: duplication
- Severity: med
- Problem: Each procedure only needs to prove its errors go through `dbError`. These tables re-test `dbError` itself.
- Proposal: Per procedure, keep one pass-through row (a SQL-raised message survives) and one hidden-message row, and drop the rest. In routes.mutations, drop the "locked → CONFLICT" and "unexpected → INTERNAL" rows from the `describe.each`. In serviceAreas and quotes, cut each table to 1-2 rows.
- Est. lines removed: about 60
- Behaviour risk: low. The mapping stays asserted in `errors.test.ts`.
- Confidence: med

### D-09 Raw array scans instead of the fake's own helpers

- Where: `services.test.ts` (20 scans, e.g. 129, 136-147), `teams.test.ts` (5), `clients.mutations.test.ts` (2), `crews.mutations.test.ts` (1). After D-01, also `quotes.test.ts` (about 10) and `requests.test.ts` (3).
- Category: verbosity
- Severity: low
- Problem: `fake.calls.some(([k]) => k === 'services.insert')` is `fake.called('services.insert')`, and `.find(([k]) => k === 'x')?.[1]` is `fake.callsTo('x')[0][1]`.
- Proposal: Use the helpers. Optionally add `fake.write(key)`, returning the first call's payload.
- Est. lines removed: about 30
- Behaviour risk: none
- Confidence: high

### D-10 pgTAP: about 700 inline `(select id from _ids where key = '…')` subselects

- Where: `supabase/tests/`:
  - route_builder_rpcs (212)
  - quote_request_link (89)
  - quote_conversation (71)
  - audit_regressions (56)
  - followup_hardening (50)
  - crew_lifecycle (47)
  - review_fixes (46)
  - request_portal_cart (41)
  - services_precipitation (23)
  - quote_send_merge (21)
  - r2_image_upload (20)
  - quote_line_frequency (14)
  - geocoding (9)
- Category: readability
- Severity: med
- Problem: The subselects bury the call under test. `generate_draft_routes`, `optimizer_apply_results` and `service_areas` already define a security-definer `pg_temp.id(p_key)` (e.g. `service_areas_test.sql:25`) that works under `authenticated`.
- Proposal: Copy the 4-line `pg_temp.id` definition and grant into each file (files run standalone through `execute_sql`), replace the subselects, and mention the helper in `supabase/tests/README.md` under "Writing tests".
- Est. lines removed: about 80, as wrapped statements collapse; the main gain is readability
- Behaviour risk: low. Re-run each file and expect the same `ok` count.
- Confidence: high

### D-11 Team story `member()` factory is copied three times

- Where: `team/CrewBuilder.stories.tsx:8-25`, `team/MembersTab.stories.tsx:7-24` (jscpd clone), `team/Availability.stories.tsx:12-29`
- Category: duplication
- Severity: low
- Problem: The same 17-line `TeamMember` builder appears three times.
- Proposal: Export it once from `src/components/team/story-fixtures.ts`.
- Est. lines removed: about 34
- Behaviour risk: none
- Confidence: high

### D-12 RouteBuilder stories repeat the publish flow and the `generateDrafts` override

- Where: `route-builder/RouteBuilder.stories.tsx`
  - The publish-North-then-confirm sequence at 1586-1600, 1614-1620, 1661-1667 and 1697-1704 (jscpd 1612/1659).
  - `actions: { ...actionSpies(), generateDrafts: fn(...) }` at 1115, 1177, 1196, 1220, 1239 and 1281.
  - `handle(…, input: Record<string, string>)` at 714, which forces `as never` at 746, 761 and 841.
- Category: verbosity
- Severity: low
- Problem: These three are the only real repetition in a file that is otherwise genuine coverage (1,756 lines).
- Proposal: Add `publishNorth(canvasElement)` and `withDrafts(result)`, and type `handle`'s input as `Record<string, unknown>`, narrowing inside each case.
- Est. lines removed: about 45
- Behaviour risk: none
- Confidence: high

### D-13 ServiceAreasEditor stories: repeated action overrides and "open review" steps

- Where: `service-areas/ServiceAreasEditor.stories.tsx`
  - Full `actions` objects at 439-446 and 631-638.
  - "Edit Northwest → Review impact" at 370-376, 449-453 and 640-645 (jscpd 444/635).
  - `ReadOnly` (332-348) and `PhoneIsReadOnly` (350-366) are near-identical.
  - A hand cast at 601-606, although the file has `firstCall` at 512.
- Category: verbosity
- Severity: low
- Problem: Small repetitions in an otherwise reasonable file.
- Proposal:
  - Write each override as `{ ...meta.args.actions, save: fn(() => Promise.reject(...)) }`.
  - Add a `reviewArea(canvas, name)` helper.
  - Share one `expectViewOnly(canvas, banner)` between ReadOnly and PhoneIsReadOnly.
  - Use `firstCall(args.actions.addRegion)` for the cast.
- Est. lines removed: about 35
- Behaviour risk: none
- Confidence: high

### D-14 Tests filed in the wrong suite (grew)

- Where:
  - `routes.optimize.test.ts:597-740` ("routes.list road figures") tests `routes.list` and redefines `visit()`, which already exists at `routes.test.ts:14-32` (jscpd 600/16). `routes.test.ts:375-411` overlaps it on stale detection.
  - `jobs.test.ts:90-137` ("time and shape helpers") and **new** `jobs.test.ts:736-758` (`pickableCrews`) test pure `#/integrations/jobs/model` functions inside the router test. No `model.test.ts` exists.
  - `client-history.test.ts:26-51` tests phone normalization on `clients.create/update`.
- Category: readability
- Severity: low
- Problem: A procedure's tests aren't where a reader would look for them, and helper fixtures get copied as a result.
- Proposal:
  - Move road figures into `routes.test.ts`, reusing `visit()`, and fold the trailing published-route test in as one more case.
  - Move both pure blocks to `src/integrations/jobs/model.test.ts`.
  - Move the phone tests to `clients.mutations.test.ts`.
- Est. lines removed: about 25
- Behaviour risk: none
- Confidence: high

### D-15 Small near-identical cases that should be one `it.each`

- Where:
  - `crews.mutations.test.ts:67-91`: two `moveMember` tests that differ only in `crewId`.
  - `quotes.test.ts:472-519`: the createDraft per-role test and the "copying" test differ by `p_copy_from_quote_id`.
  - `optimization-runner.test.ts:294-327`: unreachable and bad_response.
  - `geocode-cache.test.ts:60/82/107`: `client as unknown as Client` three times. Type `fakeClient`'s return once instead.
  - **(new)** `routes.test.ts:51-67`: "rejects non-members" and "rejects workers" are identical except for `setRole(null|'worker')` (jscpd 52/61).
- Category: verbosity
- Severity: low
- Problem: Each pair is a copy-and-paste that differs by one value.
- Proposal: Make each pair a two-row `it.each`, and use one typed cast in geocode-cache.
- Est. lines removed: about 48
- Behaviour risk: none
- Confidence: high

### D-16 Invitation and quote email tests mirror each other because the source does

- Where: `src/server/invitations.test.ts` and `src/server/quote-email.test.ts`; jscpd flags 65-78 against 60-73. Each test has a twin: token, escaping, send, bad responses, timeout, localhost config.
- Category: duplication (blocked on source)
- Severity: low here
- Problem: `invitations.ts` and `quote-email.ts` still each carry their own config, token generation, `escapeHtml` and Resend fetch.
- Proposal: If the server-code area merges them into a shared Resend helper, test that helper once. Each caller then keeps only its own tests: idempotency key, subject, `quoteRecipient`, role label and time zone (the new invitations case at 42-51). Do nothing in tests alone.
- Est. lines removed: about 60, after the source change
- Behaviour risk: none
- Confidence: med

### D-17 Misleading test names and comments

- Where:
  - `services.test.ts:451`: the comment says "11:00 in Calgary", but the fake org timezone at 453 is `'UTC'`.
  - `teams.test.ts:195`: "rejects malformed email and owner role" tests only the email.
  - `quotes.test.ts:237`: "…even for a multi-org member…" sets up no second membership.
  - `organizations.test.ts:14-31` hard-codes the dispatcher permission list that `permissions.test.ts` owns.
  - `supabase/tests/hosted_member_metrics_test.sql` emits TAP directly (`select plan(6)`). It is the only file in the folder without the `_tap`/`string_agg` pattern the README requires, so through `execute_sql` a failure shows only the `finish()` rows.
- Category: comments / readability
- Severity: low
- Problem: Each name or comment doesn't match what the test does.
- Proposal:
  - Fix the Calgary comment, or set the org timezone to `America/Edmonton` and adjust the expected dates.
  - Rename the teams and quotes tests, or add the missing owner-role and multi-org cases.
  - Use `permissionsFor('dispatcher')` in organizations.test.
  - Convert hosted_member_metrics to the `_tap` pattern.
- Est. lines removed: about 5
- Behaviour risk: none
- Confidence: high

### D-18 A shared access-matrix helper could replace about 15 hand-written role ladders (optional)

- Where: "rejects unauthenticated / non-members / workers / allows %s" blocks in:
  - `clients.test.ts:19-39`
  - `crews.test.ts:19-39`
  - `clients.mutations.test.ts:19-64`
  - `crews.mutations.test.ts:20-64`
  - `services.test.ts:32-46`
  - `routes.generate.test.ts:35-65`
  - `properties.test.ts:85-123` (now including two "stops non-members" tests, for archive and list)
  - `clients.properties.test.ts:123-175`
  - `serviceAreas.test.ts:92-106`
  - `requests.test.ts:378-420`
- Category: duplication
- Severity: low
- Problem: CLAUDE.md requires these cases, but each file spends 20-45 lines writing them the same way. `routes.test`/`routes.mutations` already use `describe.each`.
- Proposal: After D-01, add a roughly 20-line `accessCases(run, { allowed, denied, noWrite })` to `fake-supabase.ts`. It would emit the four rows. Keep the cross-tenant and multi-org tests explicit.
- Est. lines removed: about 120 net
- Behaviour risk: low
- Confidence: med

### D-19 (new) Tests and a story keep a dead property chain alive

- Where:
  - `src/integrations/trpc/properties.test.ts` (288 lines) tests `propertiesRouter` (`src/integrations/trpc/properties.ts`, 186 lines; mounted at `router.ts:61`).
  - `src/components/clients/PropertyModal.stories.tsx` (109 lines) is the only importer of `src/components/clients/PropertyModal.tsx` (155 lines).
- Category: dead code (tests for dead code; blocked on the source deletion)
- Severity: high
- Problem: Every live path goes through the `clients.properties` sub-router instead:
  - Outside tests, only `properties.list` is used (RequestWorkspace.tsx:175-177, and the invalidation at `src/integrations/requests/requests.ts:69`), plus `addressInput`, which `requests.ts:12` imports. The write procedures have no live caller. (Corrected after review.)
  - The two hooks that would call the router, `useProperties` and `usePropertyMutations` in `src/integrations/clients/properties.ts:21-60`, have no callers. knip lists both as unused exports.
  - `PropertyModal` is rendered nowhere in `src/routes` or `src/components`; `rg PropertyModal` finds only the component and its story. Git history shows `<PropertyModal` was never used in a route.

  Because knip counts tests and stories as entry points, it misses the router, the component and both test files. The duplicated create/update/archive behaviour is tested twice: in properties.test and in clients.properties.test.

- Proposal: The server and UI areas delete the `create`/`update`/`archive` procedures (A-04), keeping `properties.list` and `addressInput` (or moving them into `clientsRouter` first), plus `useProperties`/`usePropertyMutations` and `PropertyModal.tsx`. The types `PropertyRow`, `PropertyAddressInput` and `propertyLines` are still used and stay. This area then deletes the write-procedure tests in `properties.test.ts` (keeping the `list` tests) and `PropertyModal.stories.tsx`, and D-01 has one file fewer to port.
- Est. lines removed: about 245 in tests and stories, plus about 400 in source (counted by the other areas)
- Behaviour risk: none, if the source chain is deleted with it. While the router exists, keep its test.
- Confidence: high on "no app caller"; med on whether the product wants the modal back.

### D-20 (new) CrewBuilder stories repeat the drag sequence and the full action set

- Where: `src/components/team/CrewBuilder.stories.tsx`
  - `DragToCrew` 154-187 and `DragToUnassigned` 189-219 differ only in card name, column and expected arguments. jscpd flags three clones in this file: 161/195, 172/205 and 258/279.
  - The new `ArchiveWarnsAboutUpcomingRoutes` (258-278) and `ArchiveWithoutUpcomingRoutesHasNoWarning` (280-300) re-declare all seven actions, although only `archiveCrew`/`crewHistory` differ from `meta.args.actions` (52-58).
- Category: duplication / verbosity
- Severity: low
- Problem: About 30 lines of identical `fireEvent(…new DragEvent(...))` calls, plus two 9-line action objects.
- Proposal:
  - Add `async function drag(card: Element, column: Element)` that fires dragstart, dragover and drop, and returns the `dataTransfer` so each story keeps its `getData('text/member-id')` assertion.
  - Write the archive args as `actions: { ...meta.args.actions, archiveCrew: fn(() => Promise.resolve(true)), crewHistory: fn(() => Promise.resolve(history(3))) }`.
- Est. lines removed: about 35
- Behaviour risk: none
- Confidence: high

### D-21 (new) Repeated setup in the new WeekCalendar, QuoteEditor and OnlineRequestsSettings stories

- Where:
  - `calendar/WeekCalendar.stories.tsx`: `UpdateStop` 43-58, `FailedSaveKeepsModalOpen` 61-80 and `WorkerSeesReadOnlyCrewNotes` 82-101 each repeat "click `/8 jobs/` → Route stops → first item → `Update` → `findByRole('dialog')`" (jscpd 63/85).
  - `quotes/QuoteEditor.stories.tsx`: `Empty` (~235-246) and `CantSendWithoutLines` (~307-318) declare the same empty-quote `data` (jscpd 235/307).
  - `QuoteEditor.stories.tsx:203-233`: `TrimmedTitleIsNotLeftUnsaved` collects saved titles in a module-level `const savedTitles: Array<string> = []`. The array is never reset, so it grows on every replay. An `fn()` spy in `args` that `render` calls would do the same job.
  - `settings/OnlineRequestsSettings.stories.tsx:96`: `onDirtyChange` is a module-level `fn` although the meta has a `component`. `args: { onDirtyChange: fn() }` with `args.onDirtyChange` is the file's own pattern.
- Category: duplication / verbosity
- Severity: low
- Problem: These are new stories from PR #128, and each repeats setup that a helper or args would hold.
- Proposal:
  - WeekCalendar: add `openFirstStop(canvasElement)`, returning `{ canvas, stops, dialog }`.
  - QuoteEditor: add `const emptyQuote = { quote: {...}, lines: [], delivery: null, recipient }`, and make `onSaveDetails` a spied arg that the render wraps; assert with `toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Fall cleanup' }))`.
  - OnlineRequestsSettings: move the spy into `args`.
- Est. lines removed: about 25
- Behaviour risk: none
- Confidence: high

### D-22 (new) Avoidable casts in tests

- Where:
  - `src/integrations/organization/refresh.test.ts:61-62`: `({ id, name: id, role: 'admin', permissions: [] }) as never`. The arrow already declares `: Organization`, and `'admin'` is an `OrgRole`, so the cast only hides type errors.
  - `src/server/optimizer/vroom.test.ts:229/240, 364/366, 382, 390`: `vi.fn()` followed by `as unknown as [URL, RequestInit]` / `as unknown as typeof fetch`. Writing `vi.fn<typeof fetch>(...)` once types both `.mock.calls` and the argument.
  - `src/integrations/trpc/client-history.test.ts:135-142`: dynamic `await import('./client-history')` and `await import('./test/fake-supabase')` inside the test body, then `createSupabaseServerClient() as never`. Static imports work, because `vi.mock` is hoisted and the file already imports `fake` statically.
  - `src/integrations/trpc/availability.test.ts:307-325`: a ternary builds a union input and then casts with `input as never`. Two `it.each` rows that each carry a typed call function remove both the ternary and the cast.
- Category: defensive noise
- Severity: low
- Problem: Each cast hides a type the compiler could check. These are distinct from the deliberate invalid-input casts in services.test 136/246/345, which should stay.
- Proposal: As above.
- Est. lines removed: about 10
- Behaviour risk: none
- Confidence: high (refresh and vroom), med (availability: the typed-row form is slightly longer per row but cast-free)

### D-23 (new) `onboarding-persist.test` re-implements `vi.fn` call recording

- Where: `src/components/crm/onboarding-persist.test.ts:29-49` (`makeApi` with a generic `record` wrapper and an `inputs` array), used at 69-70
- Category: over-modularization
- Severity: low
- Problem: Each method is already a `vi.fn`. The `record` higher-order function only copies arguments into `inputs`, which `mock.calls` already holds.
- Proposal: Drop `record` and `inputs`, and compute the list in the one test that uses it:
  ```ts
  const inputs = Object.values(api).flatMap((f) => f.mock.calls.map(([i]) => i))
  expect(inputs).toHaveLength(5)
  expect(inputs.every((i) => i.organizationId === NEW_ORG)).toBe(true)
  ```
- Est. lines removed: about 10
- Behaviour risk: none. Both assertions are kept.
- Confidence: high

### D-24 (new) The PageShell "no access" test asserts only absences

- Where: `src/components/crm/PageShell.test.ts:55-59`
- Category: readability (weak assertion)
- Severity: low
- Problem: "shows no access once the role is known and not allowed" checks only `not.toContain('Loading…')` and `not.toContain('body')`. An empty render would pass, and `'body'` is a fragile token to search for in HTML.
- Proposal: Add `expect(html).toContain('is limited to managers')`, the `NoAccess` title, and render with a distinctive child string such as `'page-body'`.
- Est. lines removed: 0 (+1)
- Behaviour risk: none
- Confidence: high

### D-25 (new) Storybook scaffold leftovers

- Where:
  - `.storybook/main.ts:4`: `stories: ['../src/**/*.mdx', '../src/**/*.stories.@(js|jsx|mjs|ts|tsx)']`. The repo has no `.mdx` files, so every vitest run prints `No story files found for the specified pattern: src/**/*.mdx` (seen in this session's unit run).
  - `.storybook/preview.tsx:24-27`: a three-line comment listing the a11y `test` options.
  - `vite.config.ts:72-73`: scaffold comments above `storybookTest(...)`.
- Category: dead config / over-commenting
- Severity: low
- Problem: These are leftovers from the Storybook scaffold: a glob that matches nothing and adds a warning on every run, plus comments that restate the docs.
- Proposal: Use `stories: ['../src/**/*.stories.tsx']`, and cut the a11y comment to one line explaining why it is `'todo'` (or drop it). Drop the two scaffold comments.
- Est. lines removed: about 5
- Behaviour risk: none. All 47 stories are `.tsx`.
- Confidence: high

## Incidental bugs

None in the code under test.

Cross-area notes (source, not this area's to fix):

- **Dead property chain (D-19):** the write procedures in `src/integrations/trpc/properties.ts` (not `list` or `addressInput`), `useProperties`/`usePropertyMutations` in `src/integrations/clients/properties.ts`, and `src/components/clients/PropertyModal.tsx`. The `trpc.properties.list` invalidation at `requests.ts:68-70` stays, since `list` is live.
- `src/integrations/trpc/clients.ts`: the `clients.properties.*` procedures wrap their bodies in `Sentry.startSpan` (e.g. 266, 288). CLAUDE.md says tRPC procedures are traced by middleware and must not be wrapped by hand.
- `invitations.ts` / `quote-email.ts` still duplicate the Resend config, token, `escapeHtml` and send code (D-16).
- `portal/AddressAutocomplete` and `address/address` still have parallel `formatAddress` implementations, and their tests are near-mirror copies.

## Checked clean

- Infra: `src/integrations/trpc/test/fake-supabase.ts`, `src/server/trusted/test/fake-admin.ts`, `src/test/setup.ts`, `vitest.shims.d.ts`, the `vite.config.ts` test projects (apart from D-25), `.storybook/preview.tsx` (apart from D-25).
- New this cycle: `components/layout/global-search.test.ts`, `integrations/auth/user-change.test.ts`, `integrations/clients/inline-save.test.ts`, `integrations/trpc/init.test.ts`, `components/crm/ui.stories.tsx`. Its module-level spies with `mockClear` are needed because the stories use `render` with no component. Also `refresh.test.ts` apart from D-22, `onboarding-persist.test.ts` apart from D-23 and `PageShell.test.ts` apart from D-24.
- `src/integrations/trpc/`: `routes.test.ts` (except D-14/D-15), `routes.mutations.test.ts` (D-08), `jobs.test.ts` (D-14), `teams.test.ts` (D-09/D-17), `requests.schedule.test.ts`, `client-history.test.ts` (D-14/D-22), `crews.lifecycle.test.ts` (the new history-scope case is fine), `crews.test.ts`/`clients.test.ts` (D-18), `weather.test.ts`, `errors.test.ts`.
- `src/integrations/organization/permissions.test.ts`; `src/integrations/quotes/public.schemas.test.ts`, `public.queries.test.ts`, `public.functions.test.ts`; `src/integrations/routes/routes.test.ts`, `optimization.test.ts`; `src/integrations/settings/logo.test.ts`.
- `src/lib/redaction.test.ts`, `src/lib/map/polyline.test.ts`, `src/lib/map/providers.test.ts`.
- `src/server/weather.test.ts`, `src/server/trusted/portal.test.ts` (new logo-path cases fine), `src/server/trusted/quotes.test.ts`, `frame-policy.test.ts`, `src/start.test.ts`, `src/server/optimizer/index.test.ts`, `vroom.test.ts` (D-22 only), `plan.test.ts` (D-04), `src/server/geo/geo.test.ts` and its `fixtures/*.json`.
- `src/components/crm/format.test.ts` (new `previousMonthToDate` case is fine), `src/components/team/availability-utils.test.ts`, `src/components/address/address.test.ts`, `src/components/portal/AddressAutocomplete.test.ts` (mirror noted above).
- `supabase/tests/README.md`, `monthly_service_unit_test.sql`, `generate_draft_routes_test.sql`, `optimizer_apply_results_test.sql`, `service_areas_test.sql`. The repeated preamble across files is intentional, because each file is pasted whole into `execute_sql`.
- Stories:
  - Data, portal and quotes: DashboardWeather, PageLoading, AppThemePicker, PortalPaletteCard, SampleDataBadge, SeasonBar, PrecipitationFields, InvitationDelivery, InvitationAcceptance, SendQuoteDialog, QuoteConversation, PublicQuote, AddressAutocomplete, CompanyLogo. CompanyLogo's two upload calls are a trivial clone, not worth a helper.
  - Requests and clients: RequestsPanel (the new linked-request story is fine), RequestDetail, ScheduleVisitForm, ClientAddressModal.
  - Calendar and team: calendar/RouteMap and WeekCalendar (D-06/D-21 only), MembersTab and Availability (D-11 only).
  - PortalView, RequestModal, QuoteHooks and RequestsAccess (D-05 only); MapView and crm/RouteMap (D-06 only); QuoteEditor (D-21 only); OnlineRequestsSettings (D-21 only).
