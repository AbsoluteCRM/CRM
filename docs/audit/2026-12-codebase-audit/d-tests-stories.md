# Tests + stories (agent D)

## Summary

- **Eight router test files build their own Supabase mock** instead of using `src/integrations/trpc/test/fake-supabase.ts`, which exists for this purpose. Each copy carries its own `State` type, `vi.hoisted` state, chain builder, `getUser` stub and `beforeEach` reset, about 45–75 lines per file. Moving them to the shared fake needs about 20 lines added to the fake (`or`, a head-count select, `storage`, and membership lookup keyed on `user_id`). This is the largest win, about 330 lines.
- **Dead source kept alive by tests.** `components/crm/appThemes.ts` and `components/portal/palettes.ts` are imported only by their own tests. `components/crm/colors.ts` holds the same code and its test makes the same assertions. About 225 lines can be deleted.
- **The same behavior is tested at several layers.** The optimizer's locked stops, unplaceable stops and solver failures are tested in `plan.test`, again in `optimization-runner.test`, and a third time in `routes.optimize.test`. The `dbError` code tables are repeated in procedure tests, and access and role checks are repeated inside a file (quotes, services). The same stop/route input fixture is written out three times.
- **Story infrastructure is copied.** The in-memory tRPC `Providers` appears in 5 story files, the map helpers (`waitForMap`/`mapReady`, the pointer-click code, the "point is inside the frame" loop) in 3, and the team `member()` factory in 3.
- **pgTAP readability.** `(select id from _ids where key = '…')` appears about 650 times across 13 files. The `pg_temp.id('…')` helper that 3 newer files already use would replace it.
- Coverage is good and the test comments are restrained. No test should be dropped outright. Every proposal below either keeps each unique assertion or moves it. Estimated removable: **about 1,050 lines** (roughly 700 in tests, 250 in stories, plus the pgTAP rewraps).

## Findings

### D-01 Router tests hand-roll a Supabase mock that `fake-supabase.ts` already provides

- Where:
  - `src/integrations/trpc/properties.test.ts:3-60` (+ `beforeEach` 78-83)
  - `src/integrations/trpc/clients.properties.test.ts:3-74` (+112-121)
  - `src/integrations/trpc/availability.test.ts:3-81` (+88-95)
  - `src/integrations/trpc/serviceAreas.test.ts:3-60` (+85-90)
  - `src/integrations/trpc/quotes.test.ts:59-124` (+151-169)
  - `src/integrations/trpc/requests.test.ts:61-100`
  - `src/integrations/trpc/settings.test.ts:3-103` (+135-144)
  - also `quote-links.test.ts:23-30`, which is fine as is because it touches nothing
- Category: duplication
- Severity: high
- Problem: Fourteen test files use the shared fake (`fake.reset()`, `fake.setRole()`, `fake.results[table]`, `fake.callsTo()`); these 7 reimplement it. jscpd flags the `getUser`/`chain` block as a clone between availability, clients.properties, settings, quotes, serviceAreas, requests and properties. Each copy has small differences that make it hard to tell what a test actually exercises:
  - `serviceAreas` answers _every_ `maybeSingle` with a membership row, whatever the table.
  - `settings` reads `isCount` before its `let` declaration, inside a closure.
  - `quotes` records `adminRpcCalls`, which no test ever asserts (dead state, lines 15/25/53).
- Proposal: Extend `fake-supabase.ts`, then delete the local mocks:
  - add `'or'` and `'upsert'` to `CHAIN` (quotes uses `.or(`);
  - answer `organization_members` from `fake.memberships` only when the chain filtered on `user_id`. Today it answers every lookup, which would break availability's "member of the verified company" lookups;
  - add `fake.counts[table]`, returned when `select(_, { head: true })` (settings.overview);
  - add a `storage.from().createSignedUrl/remove` recorder (`fake.removed`) for settings.

  Each file then shrinks to the same 4-line header that clients.test uses (`vi.mock(... () => import('./test/fake-supabase'))`, `fake.reset()`, `fake.setRole(...)`). Rewrite `state.result =` as `fake.result =` / `fake.results.x = [...]`, and rewrite `state.calls.some/find/filter` as `fake.called` / `fake.callsTo`.

- Est. lines removed: about 330 (net of about 20 added to the fake)
- Behavior risk: low. These are test-only changes. Port one file at a time and keep every assertion. clients.properties needs the `current` read queued in `fake.results.properties` ahead of the write result.
- Confidence: high

### D-02 `appThemes.ts` and `palettes.ts` are dead copies of `colors.ts`, kept alive only by their tests

- Where: `src/components/crm/appThemes.ts` (93 lines) + `appThemes.test.ts` (57); `src/components/portal/palettes.ts` (51) + `palettes.test.ts` (26); compare `src/components/crm/colors.ts` and `colors.test.ts`
- Category: dead-code / duplication
- Severity: high
- Problem: `colors.ts` exports `mix`, `textOn`, `APP_THEMES`, `themeFor`, `themeVars`, `themeCss`, `PALETTE_PRESETS` and `samePalette`, and every app import uses `#/components/crm/colors`. `appThemes.ts` and `palettes.ts` are imported only by their tests, which is why knip did not flag them. `colors.test.ts` repeats their assertions almost line for line; jscpd flags `colors.test:60-75` against `palettes.test:11-26`.
- Proposal: Delete both source files and both tests. Move the three assertions that only they make into `colors.test.ts`:
  - preset names and brand colours are unique;
  - `themeCss(lake)` matches `/^:root\{--leaf-950:#[0-9a-f]{6};/`;
  - `textOn('#e7ecdf')` is `'#13241a'`.
- Est. lines removed: about 215
- Behavior risk: none. Nothing outside the tests imports these files.
- Confidence: high

### D-03 `routes.optimize.test.ts` re-tests runner and planner internals already covered one and two layers down

- Where: `src/integrations/trpc/routes.optimize.test.ts`:
  - 276-353 ("when the optimizer cannot run": no provider, unreachable, bad_response, timeout, no routes)
  - 375-438 ("what the runner sends to be saved": locked stops, no-location stops, only returned routes)

  Compare `src/server/trusted/optimization-runner.test.ts:151-178, 287-327, 205-264` and `src/server/optimizer/plan.test.ts:207-266`.

- Category: duplication
- Severity: med
- Problem: The procedure test checks runner outcomes such as `admin.runs[0].error` text, the order of `p_routes` stops, `p_unassigned`, and the solver never seeing the locked stop. Those are runner and planner behaviors with their own thorough tests. The three "fails soft" tests are also near-identical to each other.
- Proposal:
  - Keep the procedure-level wiring: `allows %s`, inputs RPC args, queued return, the trusted-RPC-only write, tenancy, input validation, `PRECONDITION_FAILED` with no service role, `CONFLICT` on a second press, and the malformed read-function answer.
  - Replace the five "cannot run" tests with one test showing that a runner-failed run comes back as `status: 'failed'` with the runner's error.
  - Drop the "what the runner sends" block. It is covered by the runner's "keeps locked stops" and "lists visits the solver could not place" tests and by `plan.test`.
  - If you keep the solver-failure cases, make them one `it.each` over `[kind, message]`.
- Est. lines removed: about 110
- Behavior risk: none. Every dropped assertion is also asserted in the runner or plan test, the solver timeout included in effect: it is an `OptimizerError`, the same path as `unreachable`. Add a `timeout` row to the runner's failure test if exact parity is wanted.
- Confidence: med

### D-04 The stop/route optimizer-input fixture is written three times

- Where:
  - `src/integrations/trpc/routes.optimize.test.ts:51-74` (`stop`, `routeInput`)
  - `src/server/trusted/optimization-runner.test.ts:23-51` (`stop`, `inputs`, `routeRow`)
  - `src/server/optimizer/plan.test.ts:16-44` (`stop`, `route`)
- Category: duplication
- Severity: med
- Problem: The same snake_case `OptimizerInputs` row builders are copied with the same values (`lon: -114.1`, `lat: 51 + n*0.02`, `max_work_minutes: 480`, …).
- Proposal: Export `inputStop(n, extra)` and `inputRoute(id, stops, extra)` once, typed against `OptimizerInputs`, from `src/server/trusted/test/fake-admin.ts` or `src/server/optimizer/fake.ts`. Import them in all three tests.
- Est. lines removed: about 45
- Behavior risk: none
- Confidence: high

### D-05 Five story files copy the same in-memory tRPC provider stack

- Where:
  - `src/components/portal/PortalView.stories.tsx:17-51`
  - `src/components/portal/RequestModal.stories.tsx:32-66` (jscpd: 37-line clone of PortalView)
  - `src/components/quotes/QuoteHooks.stories.tsx:51-~110`
  - `src/components/requests/RequestsAccess.stories.tsx:16-38`
  - `src/components/route-builder/RouteBuilder.stories.tsx:811-866`
- Category: duplication
- Severity: med
- Problem: Each file builds the same `QueryClient` + `createTRPCClient({ links: [() => ({op}) => observable(...)] })` + `QueryClientProvider` + `TRPCProvider` stack. Only the handler differs, plus the optional latency and retry settings.
- Proposal: Add one story helper, e.g. `src/test/MockTrpc.tsx`:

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

  It resolves `handle` (sync or promise) and maps a throw to `TRPCClientError.from`, with `retry: false`. Each story then passes its own handler.

- Est. lines removed: about 110
- Behavior risk: low. Keep RouteBuilder's 30 ms latency (`delayMs={30}`) and its `structuredClone`.
- Confidence: high

### D-06 Map story helpers are copied across three story files

- Where:
  - `src/components/map/MapView.stories.tsx:63-100` (`waitForMap`, `clickAt`), plus the frame-check loops at 107-116 and 186-195 (jscpd clone)
  - `src/components/crm/RouteMap.stories.tsx:71-80` (`mapReady`, the same function under a different name), plus the centre-click code at 123-135 and 168-180 (jscpd clone)
  - `src/components/service-areas/ServiceAreasEditor.stories.tsx:198-221` (`waitForMap`, `clickFromCentre`) and 655-667 (`clickAt`)
- Category: duplication
- Severity: med
- Problem: The same three helpers are written five times with small variations: waiting for `[data-map-ready]`, a `userEvent.pointer` press and release on `.ol-viewport`, and lon/lat to pixel conversion. The "every point is inside the frame" loop is pasted twice in MapView.
- Proposal: Add `src/components/map/story-helpers.ts`:
  - `waitForMap(canvas, regionName)`
  - `clickViewport(region, dx, dy)` (offset from centre)
  - `clickLonLat(map, region, lonLat)`
  - `expectInFrame(map, points)`

  Use them in all three files.

- Est. lines removed: about 70
- Behavior risk: none
- Confidence: high

### D-07 Access and role checks are duplicated within quotes.test and services.test

- Where:
  - `src/integrations/trpc/quotes.test.ts:202-217` ("denies %s on every new endpoint") against 319-374 ("quotes access … on every procedure"), which already covers `send`/`retryDelivery` for worker, portal and null
  - `src/integrations/trpc/services.test.ts:72-96` ("services mutations: access") against 359-396 ("allows %s to create and update preferences" / "denies %s both preference mutations")
- Category: duplication
- Severity: med
- Problem: The same role matrix is asserted twice in each file, with slightly different procedure lists.
- Proposal:
  - quotes: add `listMessages` and `postMessage` to the `calls()` list in "quotes access", then delete the boundaries `it.each`.
  - services: keep one `it.each(['dispatcher','worker','portal',null])` that denies `create`, `update` and `setArchived` and asserts no `services.insert`/`update`. Keep one `it.each(['owner','admin'])` that allows `create` and `update`.
- Est. lines removed: about 40
- Behavior risk: none. The merged lists are a superset of both originals.
- Confidence: high

### D-08 Procedure tests re-tabulate the `dbError` code mapping

- Where:
  - `src/integrations/trpc/routes.mutations.test.ts:129-182`: 4 error tests × 8 mutations = 32 cases
  - `src/integrations/trpc/routes.generate.test.ts:113-148`
  - `src/integrations/trpc/serviceAreas.test.ts:273-290`
  - `src/integrations/trpc/quotes.test.ts:533-544`

  Compare `src/integrations/trpc/errors.test.ts`, which already covers every code, message hiding and pass-through.

- Category: duplication
- Severity: med
- Problem: Each procedure only needs proof that its errors go through `dbError`. These tables re-assert `dbError` itself, so routes.mutations runs 32 near-identical cases.
- Proposal:
  - Per procedure, keep one row that shows a SQL-raised message passes through (e.g. `P0002 'route not found'` → `NOT_FOUND` with message) and one that shows a raw Postgres message is hidden.
  - Drop the remaining rows. In routes.mutations this means dropping "locked route → CONFLICT" and "unexpected → INTERNAL" from the `describe.each`.
  - In serviceAreas and quotes, cut each table to 1–2 rows.
- Est. lines removed: about 60
- Behavior risk: low. The code-to-result mapping stays asserted in `errors.test.ts`; each procedure still proves its wiring.
- Confidence: med

### D-09 Raw array scans instead of the fake's own helpers

- Where:
  - `src/integrations/trpc/services.test.ts`: 9× `fake.calls.some(...)`, 8× `.find`, 3× `.filter`
  - `teams.test.ts` (3 some, 2 find)
  - `clients.mutations.test.ts:40, 205`
  - `crews.mutations.test.ts:41`
- Category: verbosity
- Severity: low
- Problem: `fake.calls.some(([k]) => k === 'services.insert')` is `fake.called('services.insert')`, and `fake.calls.find(([k]) => k === 'services.update')?.[1]` is `fake.callsTo('services.update')[0][1]`. The other 12 shared-fake files already use the helpers.
- Proposal: Use `fake.called` and `fake.callsTo`. Optionally add `fake.write(key)`, returning the first call's payload, and use it in services, teams and clients.mutations.
- Est. lines removed: about 25 (multi-line expressions collapse onto one line)
- Behavior risk: none
- Confidence: high

### D-10 pgTAP: about 650 inline `(select id from _ids where key = '…')` subselects

- Where:
  - `supabase/tests/route_builder_rpcs_test.sql` (205)
  - `quote_request_link_test.sql` (89)
  - `quote_conversation_test.sql` (67)
  - `audit_regressions_test.sql` (56)
  - `followup_hardening_test.sql` (49)
  - `crew_lifecycle_test.sql` (47)
  - `review_fixes_test.sql` (46)
  - `request_portal_cart_test.sql` (29)
  - `services_precipitation_test.sql` (23)
  - `quote_send_merge_test.sql` (21)
  - `r2_image_upload_test.sql` (20)
  - `quote_line_frequency_test.sql` (14)
  - `geocoding_test.sql` (9)
- Category: readability
- Severity: med
- Problem: Lines such as `public.add_route_stop((select id from _ids where key = 'pgtap-rb-e'), (select id from _ids where key = 'r1'), (select id from _ids where key = 'v1'))` bury the call being tested. The three newest files (`generate_draft_routes`, `optimizer_apply_results`, `service_areas`) already define `pg_temp.id(key)` as security definer, so it works under `authenticated`.
- Proposal: Copy the 4-line `pg_temp.id` definition into each file, since files run standalone through `execute_sql` and can't share a preamble, and replace the subselects. Optionally document the helper in `supabase/tests/README.md` under "Writing tests".
- Est. lines removed: about 80 (statements that wrapped onto 2–3 lines collapse); the main gain is readability
- Behavior risk: low. This is a mechanical rewrite. Re-run each file and expect the same `ok` count.
- Confidence: high

### D-11 Team story `member()` factory is copied three times

- Where:
  - `src/components/team/CrewBuilder.stories.tsx:8-25`
  - `src/components/team/MembersTab.stories.tsx:7-24` (jscpd clone)
  - `src/components/team/Availability.stories.tsx:12-29`
- Category: duplication
- Severity: low
- Problem: The same 17-line `TeamMember` builder appears in three story files.
- Proposal: Export it once from a story fixture module (e.g. `src/components/team/story-fixtures.ts`).
- Est. lines removed: about 34
- Behavior risk: none
- Confidence: high

### D-12 RouteBuilder stories repeat the publish flow and the `generateDrafts` override

- Where: `src/components/route-builder/RouteBuilder.stories.tsx`
  - The publish-North-then-confirm sequence at 1586-1600, 1614-1620, 1661-1667 and 1697-1704 (jscpd: 1612/1659)
  - `actions: { ...actionSpies(), generateDrafts: fn(() => …) }` at 1112-1116, 1174-1180, 1193-1205, 1217-1221, 1236-1242 and 1278-1282
  - `handle(…, input: Record<string, string>)` at 714, which forces `as never` at 746, 761 and 841
- Category: verbosity
- Severity: low
- Problem: The file is long (1,756 lines), but most of that is genuine interaction coverage, and these three patterns are the only real repetition.
- Proposal:
  - Add `publishNorth(canvasElement)` (open the dialog, confirm, wait for "Published").
  - Add `withDrafts(result: Promise<DraftResult>)`, returning the `actions` object.
  - Type `handle`'s input as `Record<string, unknown>` and narrow inside the cases to remove the `as never` casts.
- Est. lines removed: about 45
- Behavior risk: none
- Confidence: high

### D-13 ServiceAreasEditor stories: repeated action overrides and "open review" steps

- Where: `src/components/service-areas/ServiceAreasEditor.stories.tsx`
  - full `actions` objects re-declared at 441-447 and 632-637, although only one spy differs from `meta.args.actions`
  - "Edit Northwest → Review impact" repeated at 372-376, 448-451 and 640-643 (jscpd 444/635)
  - `ReadOnly` (332-348) and `PhoneIsReadOnly` (350-366) are near-identical plays
  - the hand cast at 603-608 duplicates `firstCall`
- Category: verbosity
- Severity: low
- Problem: Small repetitions in an otherwise reasonable file.
- Proposal:
  - Write the overrides as `actions: { ...meta.args.actions, save: fn(() => Promise.reject(...)) }`.
  - Add a `reviewArea(canvas, name)` helper.
  - Share one `expectViewOnly(canvas, banner)` between ReadOnly and PhoneIsReadOnly.
  - Use `firstCall(args.actions.addRegion)` in FrameThisView.
- Est. lines removed: about 35
- Behavior risk: none
- Confidence: high

### D-14 Tests filed in the wrong suite, and an overlapping road-figures block

- Where:
  - `src/integrations/trpc/routes.optimize.test.ts:640-740` ("routes.list road figures") redefines a `visit()` helper that is already in `routes.test.ts:14-32`, and it tests `routes.list`.
  - `routes.test.ts:375-411` (the trailing top-level test) overlaps it on stale detection.
  - `src/integrations/trpc/jobs.test.ts:89-146` tests pure `#/integrations/jobs/model` functions inside the router test.
  - `src/integrations/trpc/client-history.test.ts:28-54` tests phone normalization on `clients.update`/`create`, not history.
- Category: readability
- Severity: low
- Problem: Readers can't find a procedure's tests where they would look for them, and helper fixtures get copied as a result.
- Proposal:
  - Move "road figures" into `routes.test.ts` and reuse its `visit()`. Fold the trailing published-route test in as one more case; keep its published_at and stop-`updated_at` assertions.
  - Move the model-helper tests to `src/integrations/jobs/model.test.ts`.
  - Move the phone tests to `clients.mutations.test.ts`.
- Est. lines removed: about 25
- Behavior risk: none
- Confidence: high

### D-15 Small near-identical cases that should be one `it.each`

- Where:
  - `src/integrations/trpc/crews.mutations.test.ts:69-95`: "passes a literal null" and "calls move_crew_member scoped" differ only in `crewId`.
  - `src/integrations/trpc/quotes.test.ts:442-488`: the createDraft per-role test and the "copying" test check the same RPC with `p_copy_from_quote_id` undefined or set.
  - `src/server/trusted/optimization-runner.test.ts:287-318`: unreachable and bad_response.
  - `src/server/trusted/geocode-cache.test.ts`: `client as unknown as Client` ×3. Type `fakeClient`'s return value as `Client & {upserts, reads}` once.
- Category: verbosity
- Severity: low
- Problem: Each pair is a copy-and-paste that differs by one value.
- Proposal: Make each pair a two-row `it.each`, and add the single typed cast in geocode-cache.
- Est. lines removed: about 40
- Behavior risk: none
- Confidence: high

### D-16 Invitation and quote email tests mirror each other because the source does

- Where: `src/server/invitations.test.ts` and `src/server/quote-email.test.ts`; jscpd flags 54-67 against 60-73. Every test in the first has a twin in the second: random token, escaped HTML, send, three bad responses, timeout, localhost-only config.
- Category: duplication (blocked on source)
- Severity: low (here)
- Problem: `invitations.ts` and `quote-email.ts` duplicate config, token generation, `escapeHtml` and the Resend send code, so the tests duplicate too.
- Proposal: If the server-code audit merges these into a shared Resend helper, test that helper once. Each caller then keeps only its own tests: idempotency key, subject, `quoteRecipient`, and the origin checks. Do nothing in tests alone.
- Est. lines removed: about 60, but only after the source change
- Behavior risk: none
- Confidence: med

### D-17 Misleading test names and comments

- Where:
  - `src/integrations/trpc/services.test.ts:458`: the comment says "11:00 in Calgary", but the fake org timezone two lines below is `'UTC'`.
  - `src/integrations/trpc/teams.test.ts:173`: "rejects malformed email and owner role" tests only the email.
  - `src/integrations/trpc/quotes.test.ts:236`: "…even for a multi-org member…" sets up no second membership.
  - `src/integrations/organization/organizations.test.ts:18-25`: hard-codes the dispatcher permission list that `permissions.test.ts` owns. Use `permissionsFor('dispatcher')`.
  - `supabase/tests/hosted_member_metrics_test.sql` emits TAP directly with `plan(6)` instead of the `_tap` pattern the README requires. Through `execute_sql` only the `finish()` rows come back, so a failure reports a count but not which assertion failed.
- Category: comments / readability
- Severity: low
- Problem: Names and comments that don't match what the test does mislead the next reader.
- Proposal:
  - Fix the comment, or set the org timezone to `America/Edmonton` and adjust the expected dates.
  - Rename the teams and quotes tests, or add the missing owner-role and multi-org cases.
  - Import `permissionsFor` in organizations.test.
  - Convert `hosted_member_metrics` to the `_tap` / `string_agg` pattern.
- Est. lines removed: about 5
- Behavior risk: none
- Confidence: high

### D-18 A shared access-matrix helper could replace about 15 hand-written role ladders (optional)

- Where: the "rejects unauthenticated / rejects non-members / rejects workers / allows %s" blocks in:
  - `clients.test.ts:19-39`
  - `crews.test.ts:19-39`
  - `clients.mutations.test.ts:19-64`
  - `crews.mutations.test.ts:20-64`
  - `services.test.ts:33-48`
  - `routes.generate.test.ts:35-65`
  - `properties.test.ts:261-290`
  - `clients.properties.test.ts:123-175`
  - `serviceAreas.test.ts:92-106`
  - `requests.test.ts:378-420`

  `routes.mutations.test.ts` and `routes.test.ts` already use a table form (`describe.each`).

- Category: duplication
- Severity: low
- Problem: CLAUDE.md requires these tests, but the copies are near-identical. Each file spends 20–45 lines on the same four cases.
- Proposal: After D-01, add a roughly 20-line `accessCases(run, { allowed, denied, noWrite })` to `fake-supabase.ts`. It would emit `it.each` rows for signed-out → UNAUTHORIZED, `null` / `portal` / denied roles → FORBIDDEN with no domain call, and allowed roles → resolves. Keep the cross-tenant and multi-org tests explicit, since each asserts file-specific filters.
- Est. lines removed: about 120 (net)
- Behavior risk: low. Every current case maps to a row.
- Confidence: med. It is a new abstraction, but it pays for itself well past the 3-duplicate bar.

## Incidental bugs

None noticed in the code under test. The hosted_member_metrics TAP-output issue in D-17 is a test-reporting gap, not a product bug.

Cross-area notes for the other agents (source code, not mine to fix):

- `src/components/portal/AddressAutocomplete.ts` `toAddressParts`/`formatAddress` and `src/components/address/address.ts` `fromGeoapify`/`formatAddress` are parallel implementations; their tests (`portal/AddressAutocomplete.test.ts`, `address/address.test.ts`) are near-mirror copies.
- Both a `properties` router (`trpc/properties.ts`) and a `clients.properties` sub-router exist, with overlapping create/update/archive behavior, and both are tested separately.
- `invitations.ts` and `quote-email.ts` duplicate the Resend config, token and send code (see D-16).

## Checked clean

- `src/integrations/trpc/test/fake-supabase.ts`, `src/server/trusted/test/fake-admin.ts`, `src/test/setup.ts`
- `.storybook/main.ts`, `.storybook/preview.tsx`, the `vite.config.ts` test section, `vitest.shims.d.ts`
- `src/integrations/trpc/`: `routes.test.ts` (except D-14), `routes.mutations.test.ts` (except D-08), `jobs.test.ts` (except D-14), `teams.test.ts` (except D-09/D-17), `requests.schedule.test.ts`, `client-history.test.ts` (except D-14), `crews.lifecycle.test.ts`, `crews.test.ts` / `clients.test.ts` (except D-18), `weather.test.ts`, `errors.test.ts`, `quote-links.test.ts`
- `src/integrations/organization/permissions.test.ts`; `src/integrations/quotes/public.schemas.test.ts`, `public.queries.test.ts`, `public.functions.test.ts`; `src/integrations/routes/routes.test.ts`, `optimization.test.ts`; `src/integrations/settings/logo.test.ts`
- `src/lib/redaction.test.ts`, `src/lib/map/polyline.test.ts`, `src/lib/map/providers.test.ts`
- `src/server/weather.test.ts`, `src/server/trusted/portal.test.ts`, `quotes.test.ts`, `frame-policy.test.ts`, `src/start.test.ts`, `src/server/optimizer/index.test.ts`, `vroom.test.ts`, `plan.test.ts` (except D-04), `src/server/geo/geo.test.ts`, `src/server/geo/fixtures/*.json` (all four are used by geo.test)
- `src/components/crm/format.test.ts`, `src/components/team/availability-utils.test.ts`, `src/components/address/address.test.ts`
- `supabase/tests/README.md`, `monthly_service_unit_test.sql`, `generate_draft_routes_test.sql`, `optimizer_apply_results_test.sql`, `service_areas_test.sql`. These already use `pg_temp.id`. The repeated preamble across files is intentional, because each file is pasted whole into `execute_sql`.
- Stories:
  - Data, portal and quotes: DashboardWeather, PageLoading, AppThemePicker, PortalPaletteCard, SampleDataBadge, SeasonBar, PrecipitationFields, InvitationDelivery, InvitationAcceptance, SendQuoteDialog, QuoteConversation, QuoteEditor, QuoteLinkView, PublicQuote, AddressAutocomplete.stories
  - Requests, clients and settings: RequestsPanel, RequestDetail, ScheduleVisitForm, PropertyModal, ClientAddressModal, CompanyLogo, OnlineRequestsSettings
  - Calendar and team: WeekCalendar, calendar/RouteMap, MembersTab, CrewBuilder, Availability (except D-11)
  - PortalView, RequestModal, QuoteHooks and RequestsAccess are clean apart from D-05. MapView and crm/RouteMap are clean apart from D-06.
