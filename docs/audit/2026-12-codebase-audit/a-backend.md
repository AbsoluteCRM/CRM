# Backend (agent A): tRPC routers, auth/org contexts, src/server, src/lib (excl. map), edge function, root config

Re-audit on 2026-12-11 against origin/main at 1590e2e (previous pass: 1f4c553). Scope: src/integrations/trpc/** (not tests), src/integrations/auth/**, src/integrations/organization/**, src/integrations/tanstack-query/**, src/server/**, src/lib/** except src/lib/map/**, src/env.ts, src/router.tsx, supabase/functions/**, vite.config.ts, eslint.config.js, prettier.config.js, tsconfig.json, instrument.server.mjs, .storybook/*, scripts/**, Dockerfile, deploy/**. Generated files, tests and stories are excluded.

## Summary

- **Changes since the last pass**: PRs #128–#130 deleted the dead `quoteLink` stack (A-02 fixed) and moved `properties.list` onto `organizationProcedure` and `dbError` (A-04 partly fixed). They also made `orgTimezone` throw on a DB error instead of guessing. No other previous finding was fixed. Two got worse:
  - The membership query in `OrganizationProvider` now exists in **three** copies (A-08).
  - The per-procedure "is this id in my org" lookup was added to five more procedures as copy-paste (new A-26).
- **The biggest savings are still the convention breaches in the routers.** There are 41 hand-written `Sentry.startSpan` wrappers (CLAUDE.md forbids them) and 38 hand-written `NOT_FOUND` throws. Together that is about 200 lines, and both fixes are mechanical (A-01, A-05).
- **Duplicated modules and schemas**:
  - `invitations.ts` and `quote-email.ts` are still the same file twice (A-03).
  - The address schema exists twice (A-07). `shiftDate` exists three times (A-09).
  - New: DB enums are re-typed by hand instead of using `Constants` (A-30). The email schema is written four ways (A-31).
  - New: the context and client types for router helpers are written three different ways (A-27).
- **Dead code**:
  - The write half of `properties.ts` is unused (A-04). So are `auth.*` and `organization.checkAccess` (A-06), and the geocoder `suggest` path and barrel (A-11).
  - About 20 exports have no importer (A-15). Six packages are unused (A-17).
  - New: the ESLint `unicorn` block matches no file and crashes ESLint if a `.js` file ever reaches it (A-34).
- **Verbosity and defensive noise**:
  - Conditional-spread patch objects that postgrest-js already handles (new A-28).
  - `for…of` error loops that lose narrowing and force `?? []` (new A-29).
  - Hand-written row types that duplicate select inference (A-20, A-10).
  - Hand-rolled abort plumbing (A-12).
  - Casts at nullable RPC arguments (A-21).
  - Errors signalled by message strings across modules (new A-33).
- **Estimated removable**: about 900–950 production lines with no user-visible change, outside the items marked `low`/`med` risk. A-14 (multi-step writes moved into SQL functions) would cut about 150 more TS lines, but it is a `db/` feature, not a cleanup.

## Status of previous findings

| ID   | Title                                                          | Status              | Note (updated refs)                                                                                                                                                                                                             |
| ---- | -------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-01 | Hand-written Sentry spans in tRPC procedures                   | still valid         | Now 41 (3 left with the quoteLink router). Per file: availability 7, clients 8, serviceAreas 8, settings 5, properties 4, client-history 3, teams 3, routes 2 (:376, :420), services 1 (:98)                                    |
| A-02 | Dead public quote-link stack                                   | **fixed**           | `trpc/quote-links.ts`, `server/trusted/quote-links.ts`, the router entry and the test were all deleted. Nothing references `LinkedQuote` anymore                                                                                |
| A-03 | `invitations.ts` and `quote-email.ts` duplicate each other     | still valid         | invitations.ts:10-60,83-118; quote-email.ts:6-56,83-133 (jscpd flags both). invitations.ts also gained an `'America/Edmonton'` fallback (A-22e)                                                                                 |
| A-04 | Second property router, mostly dead                            | partly fixed        | `toTRPCError` is gone and `list` now uses `organizationProcedure` and `dbError`. Still dead: `create`/`update`/`archive`, `addressColumns`, `detailsInput` and the second `PROPERTY_COLUMNS` (properties.ts:10-11,48-75,92-185) |
| A-05 | ~35 hand-written NOT_FOUND throws                              | still valid         | 38 sites now (new ones: availability.ts:35, quotes.ts:346,366, crews.history uses `notFound()`). crews.ts:82 still ignores its own `notFound` at :16                                                                            |
| A-06 | Dead `auth.me`, `auth.memberships`, `organization.checkAccess` | still valid         | router.ts:24-52                                                                                                                                                                                                                 |
| A-07 | Address zod schema duplicated                                  | still valid         | clients.ts:114-134 vs properties.ts:15-44 (jscpd 123-133 ↔ 27-38)                                                                                                                                                               |
| A-08 | Auth/org contexts: duplicated query, boilerplate, useMemo      | still valid (worse) | The membership query now has 3 copies: context.tsx:95-103, 140-148, 207-215                                                                                                                                                     |
| A-09 | `shiftDate` ×3; shared date helpers live in client-history     | still valid         | services.ts:25-29, teams.ts:21-25 vs jobs/model.ts:174. `orgTimezone` now throws `dbError` (the optional part is done)                                                                                                          |
| A-10 | `routes.ts` one-use wrappers, copy-mappers, dead exports       | still valid         | routes.ts:92-114, 196-208, `?? null` at 202-205/210/217/228/230/234/246; `summarizeRun` type at 131-145 duplicates `RunRow` (jscpd 132-143 ↔ runner 42-53)                                                                      |
| A-11 | Geocoder: dead `suggest` path and barrel                       | still valid         | types.ts:34-37,39,49-53; chain.ts:37-50,54; maptiler.ts:96-112; index.ts:5-11; address.ts:82                                                                                                                                    |
| A-12 | Hand-rolled timeout/abort plumbing ×2                          | still valid         | geo/http.ts:10-46, optimizer/http.ts:15-81                                                                                                                                                                                      |
| A-13 | Upload edge function: double validation, one-use file          | still valid         | configuration.ts (whole), index.ts:31-42, handler.ts:17,27,142-147,76-81, validation.ts:56-62                                                                                                                                   |
| A-14 | Multi-step non-transactional writes                            | still valid         | jobs.ts:334-393 (addStop), 556-645, 648-696, 720-779. quotes.ts:304-463 (`upsertLine`, now up to 7 round trips). crews.ts:110-127                                                                                               |
| A-15 | Unused exports                                                 | still valid         | List updated below (`RunRow`, `Organization` re-export and edge `UUID` added)                                                                                                                                                   |
| A-16 | `env.ts` scaffold comments, unused env vars                    | still valid         | env.ts:34-37,53-56,63-75, vars :41,:44; Dockerfile:18-19,27-28; .env.example:18                                                                                                                                                 |
| A-17 | Unused and duplicated dependencies                             | still valid         | package.json:26,27,47,55,74,75 and `dotenv-cli` at :46 and :84                                                                                                                                                                  |
| A-18 | `root-provider.tsx` verbosity                                  | still valid         | root-provider.tsx:10-16,35-44,54                                                                                                                                                                                                |
| A-19 | Root config boilerplate                                        | still valid         | vite.config.ts:14-17,34,71-72; eslint.config.js:1,5; tsconfig.json:9. See also the new A-34                                                                                                                                     |
| A-20 | `settings.get` `OrgRow` + cast                                 | still valid         | settings.ts:57-74,92; the same pattern appears in runner `RunRow` (A-10)                                                                                                                                                        |
| A-21 | Nullable-RPC-arg casts                                         | still valid         | availability.ts:78,108,155; portal.ts:246,248; trusted/quotes.ts:108-111 (quote-links cast gone with A-02). Plus `as never` at quotes.ts:449 and settings.ts:156                                                                |
| A-22 | Small duplications across server modules                       | still valid         | (a) geocode-cache.ts:18-26 / runner.ts:32,101-107; (b) clients.ts:41-57 / geocode-backfill.ts:126-133; (c) geo/types.ts:24; (d) weather.ts:86,91,94; new (e) `'America/Edmonton'` fallback                                      |
| A-23 | Redundant re-validation in `sendQuoteEmail`; merge comment     | still valid         | quote-email.ts:95-100; quotes.ts:53. `quotes.get` recipient rebuild (:246-251) added                                                                                                                                            |
| A-24 | Minor verbosity in plan/runner/requests/toast/teams            | still valid         | plan.ts:144,213-215,302-310; runner:253,280; toast.tsx:59-64; teams.ts:209. requests.ts:180-187 is now only marginal (already uses a rest spread)                                                                               |
| A-25 | Misplaced/misnamed items                                       | still valid         | instrument.server.mjs:13; src/lib/redaction.test.ts; clients.ts:17                                                                                                                                                              |

## Findings

### A-01 Hand-written Sentry spans in 41 tRPC procedures (violates CLAUDE.md)

- Where: availability.ts:54,72,89,122,150,166,192; clients.ts:154,178,229,266,288,335,441,496; serviceAreas.ts:122,149,190,210,224,236,249,270; settings.ts:79,111,139,174,216; properties.ts:80,101,129,168; client-history.ts:66,119,293; teams.ts:40,135,177; routes.ts:376,420; services.ts:98
- Category: consistency / verbosity
- Severity: high
- Problem: CLAUDE.md says tRPC procedures "are traced by `Sentry.trpcMiddleware` in `init.ts`, so don't wrap them in spans by hand". Each wrapper adds an indent level and 2–3 lines. `crews.ts`, `jobs.ts`, `quotes.ts` and `requests.ts`, and most of `routes.ts`, follow the rule, so the routers disagree with each other.
- Proposal: `.query(({ ctx }) => Sentry.startSpan({ name: 'x' }, async () => { … }))` → `.query(async ({ ctx }) => { … })`. Then drop the `Sentry` imports. Spans in non-procedure code (geo chain, optimizer, runner, quote-public) stay.
- Est. lines removed: ~100
- Behaviour risk: none for users. Sentry loses one nested span per call; the middleware span already names the procedure.
- Confidence: high

### A-03 `invitations.ts` and `quote-email.ts` are the same module twice

- Where: src/server/invitations.ts:10-60,83-118; src/server/quote-email.ts:6-56,83-133 (jscpd: 24 + 16 lines)
- Category: duplication
- Severity: high
- Problem: both files contain the same pieces:
  - an identical `…Config()` (35 lines, including the same PRECONDITION_FAILED thrown twice in one function);
  - an identical `generate…Token()`;
  - an identical `escapeHtml`;
  - the same Resend `fetch` with the same "non-empty string id" check.

  Both also read `process.env.RESEND_*`/`SERVER_URL` directly, although `src/env.ts` declares those variables.

- Proposal: add `src/server/email.ts` exporting `emailConfig(feature)`, `newToken()`, `escapeHtml()` and `sendResendEmail({ config, to, replyTo?, idempotencyKey, message }): Promise<string | null>`. Keep the two message builders and the thin `send…` wrappers. Merge the two identical throws into one `if (!validOrigin || !key || !sender.success)`.
- Est. lines removed: ~60
- Behaviour risk: low. Keep the error texts exactly.
- Confidence: high

### A-04 (partly fixed) The rest of the second property router is dead

- Where: src/integrations/trpc/properties.ts:10-11 (`PROPERTY_COLUMNS` without `geocoded_at`/`geocode_accuracy`), :48-62 (`addressColumns` hand-builds EWKT; `toEwkt` exists), :64-75 (`detailsInput`), :92-185 (`create`/`update`/`archive`); callers only in src/integrations/clients/properties.ts:31-72 (`usePropertyMutations`, unused per knip, owned by B/C)
- Category: dead code / duplication
- Severity: high
- Problem: live property writes go through `clients.properties.*`. Only `properties.list` (RequestWorkspace.tsx:176, requests.ts:69) and `addressInput` (requests.scheduleVisit) are used. The dead writes stamp `geocode_source: 'geoapify'` with no accuracy, unlike the live router.
- Proposal: delete `create`, `update`, `archive`, `addressColumns`, `detailsInput` and the local `PROPERTY_COLUMNS`. Have `list` use the shared `PROPERTY_COLUMNS` from clients.ts, or move it into `clientsRouter`. Keep `addressInput` (see A-07).
- Est. lines removed: ~95 (+~45 in the dead hooks, + the dead parts of properties.test.ts)
- Behaviour risk: low. `properties.list` rows would gain `geocoded_at` and `geocode_accuracy`. Confirm with the user that the Geoapify `PropertyModal` flow (story-only) is abandoned.
- Confidence: med-high

### A-05 38 hand-written NOT_FOUND throws → one helper

- Where: availability.ts:35,98,131,205; client-history.ts:302; clients.ts:253,346,402,452,473,514 (459 is a different message); crews.ts:17 (local helper), :82; jobs.ts:329,454,710; properties.ts:155,178; quotes.ts:49,239,299,345,365,402,477; requests.ts:214,238; routes.ts:484; serviceAreas.ts:260; services.ts:221,242; settings.ts:87,126,148,195; teams.ts:161,200
- Category: duplication / verbosity
- Severity: high
- Problem: the same 4–5 line `throw new TRPCError({ code: 'NOT_FOUND', message: 'X not found' })` block appears 38 times. `crews.ts` defines `notFound()` and then writes the block out in full at :82 anyway.
- Proposal: in errors.ts, `export const notFound = (what: string) => new TRPCError({ code: 'NOT_FOUND', message: \`${what} not found\` })`. Call sites become `if (data.length === 0) throw notFound('Client')`.
- Est. lines removed: ~100
- Behaviour risk: none (same codes and messages)
- Confidence: high

### A-06 Dead procedures: `auth.me`, `auth.memberships`, `organization.checkAccess`

- Where: src/integrations/trpc/router.ts:24-52
- Category: dead code
- Severity: med
- Problem: none of these has a caller in src, tests or stories. The UI loads memberships straight from Supabase.
- Proposal: delete both routers and the then-unused imports.
- Est. lines removed: ~32
- Behaviour risk: none
- Confidence: high

### A-07 Address zod schema duplicated (`clientAddressInput` vs `addressInput`)

- Where: clients.ts:114-134 (`optionalText`, `clientAddressInput`), properties.ts:15-44 (`optionalText`, `addressInput`); the country regex also at clients.ts:79-83
- Category: duplication
- Severity: med
- Problem: the two schemas are the same field for field. `addressInput` only adds optional lat/lng and a refine. `optionalText` is defined twice, identically.
- Proposal: `addressInput = clientAddressInput.extend({ latitude, longitude }).refine(…)`, with one `optionalText` and one `countryCode` schema. Do it together with A-04, so properties.ts shrinks to `list` + `addressInput` (or folds into clients.ts).
- Est. lines removed: ~22
- Behaviour risk: none if the per-field messages are kept
- Confidence: high

### A-08 Organization/auth contexts: query ×3, boilerplate headers, redundant useMemo (worse since last pass)

- Where: src/integrations/organization/context.tsx:1-7 (header), :72 (restating comment), :95-103, :140-148, :207-215 (the same 8-line `organization_members` select, now ×3), :145,156 (`userId!` assertions, while the new refresh effect at :90 uses `const activeUserId = userId`), :170-176 (structural message check), :187-250 (`useMemo`); src/integrations/auth/context.tsx:1-7 (header), :65-97 (`useMemo`)
- Category: duplication / comments / defensive noise / React
- Severity: med
- Problem: PR #129 added a third copy of the membership query for the FORBIDDEN refresher. Both files open with scaffold prose that only restates their exports. Both `useMemo`s are redundant under React Compiler. `loadOrganizations` asserts `userId!` twice, where the new effect in the same file captures a narrowed const.
- Proposal: `const fetchMemberships = (supabase, userId) => supabase.from('organization_members').select(…).eq(…)…` once, used by all three. Delete both headers and the :72 comment. Capture `const id = userId` in the load effect. Build `value` without `useMemo`. Use `error instanceof Error ? error.message : …`, since supabase-js `PostgrestError` extends `Error` in v2.
- Est. lines removed: ~45
- Behaviour risk: low. The Compiler memoizes on the same inputs, and the version/ref logic is untouched.
- Confidence: high (med on the `instanceof Error` simplification; check that PostgrestError extends Error in the installed version)

### A-09 Date/timezone helpers: `shiftDate` ×3, shared helpers living in `client-history.ts`

- Where: services.ts:24-29, teams.ts:20-25 vs integrations/jobs/model.ts:174 (already imported by jobs.ts:12); `localToday`/`orgTimezone` in client-history.ts:20-56, imported by jobs.ts:4, services.ts:6, teams.ts:4
- Category: duplication / readability
- Severity: med
- Problem: two private copies of a helper that model.ts exports. Three routers import org-calendar helpers from the client history router file.
- Proposal: import `shiftDate` from `#/integrations/jobs/model`. Move `localToday` and `orgTimezone` to `trpc/org-time.ts`, or put `localToday` beside `shiftDate` in model.ts.
- Est. lines removed: ~12
- Behaviour risk: none
- Confidence: high

### A-10 `routes.ts`: one-use wrappers, copy-mappers, inline-duplicated types, dead exports

- Where: routes.ts:92-114 (`CrewRow`, `withVisit`, `summarizeCrew`), :196-208 (call site that repeats `withVisit`'s comment), `?? null` on non-optional columns at :202-205,210,217,228,230,234,246, :131-145 (`summarizeRun` param type = `RunRow`, jscpd-confirmed), exports :68,116,131,161
- Category: over-modularization / verbosity / duplication / dead code
- Severity: med
- Problem: `withVisit` is a one-call higher-order wrapper for `v ? use(v) : []`. `summarizeCrew` copies exactly the four columns the select already limits `crews(...)` to. The 11-line parameter type re-declares `RunRow`, which the runner exports beside `RUN_COLUMNS`. Four exports have no importer.
- Proposal: `.flatMap((stop) => stop.visits ? [{ …, ...summarizeVisit(stop.visits) }] : [])`, then `crew: route.crews ?? null`, then `summarizeRun(row: RunRow, …)`. Drop the redundant `?? null` and the `export` keywords.
- Est. lines removed: ~40
- Behaviour risk: none (same JSON)
- Confidence: high

### A-11 Geocoder: dead `suggest` path and dead barrel re-exports

- Where: server/geo/types.ts:34-37 (`GeocodeSuggestion`), :39, :49-53 (`suggest?`); chain.ts:37-50, :54 (`KNOWN_PROVIDERS`); maptiler.ts:96-112; index.ts:5-11; nominatim.ts header comment ("So this provider has no `suggest`")
- Category: dead code
- Severity: med
- Problem: only `geo.test.ts` calls `.suggest`. The only import through `#/server/geo` is `getGeocoder`. knip confirms `createGeocoderChain`/`createGeocoderFromConfig`/`parseChain` re-exports and `KNOWN_PROVIDERS` as unused.
- Proposal: delete `suggest` (interface, chain, maptiler, test), `GeocodeSuggestion`, `KNOWN_PROVIDERS` and the barrel re-exports.
- Est. lines removed: ~50
- Behaviour risk: none
- Confidence: high (med if server-side autocomplete is planned; check docs/plans/archive/property-geocoding.md)

### A-12 Hand-rolled timeout/abort plumbing ×2 → `AbortSignal.any` + `AbortSignal.timeout`

- Where: src/server/geo/http.ts:10-46, src/server/optimizer/http.ts:15-81
- Category: verbosity / duplication
- Severity: med
- Problem: both helpers hand-roll the same machinery:
  - an AbortController and a timer;
  - an `addEventListener` forward and a `finally` that clears both;
  - in the optimizer, a second listener plus a mutable `state.timedOut` flag, and the timeout error built twice (:43-46 and :62-65).

  Node 22 has `AbortSignal.any`, and the rest of src/server already uses `AbortSignal.timeout`.

- Proposal: `const signal = AbortSignal.any([AbortSignal.timeout(ms), ...(init.signal ? [init.signal] : [])])`. Detect a timeout with `signal.reason?.name === 'TimeoutError'`. Build the timeout error once.
- Est. lines removed: ~25
- Behaviour risk: low (geo.test.ts and vroom.test.ts cover both paths)
- Confidence: med

### A-13 Upload edge function: config validated twice, one-use wrapper file, manual byte concat

- Where: supabase/functions/upload-image/configuration.ts (whole), index.ts:31-42, handler.ts:17,27,142-147, handler.ts:76-81, validation.ts:56-62
- Category: defensive noise / over-modularization / verbosity
- Severity: med
- Problem:
  - `readEnvironmentUploadConfig` already returns the validated config or null.
  - index.ts wraps it in an RPC-shaped `{ data, error: null }` whose `error` is never set, and the handler then runs `uploadConfig()` on it a second time.
  - configuration.ts only lists the five names that validation.ts:56-62 lists again.
  - The chunk copy loop can be a Blob.
- Proposal: change the dependency to `configuration: () => UploadConfig | null`, used directly by the handler. Export `CONFIG_NAMES` from validation.ts and read the env inline with `Object.fromEntries(CONFIG_NAMES.map(n => [n, Deno.env.get(n)]))`. Delete configuration.ts and fold its test into the validation tests. Replace the copy loop with `new Response(new Blob(chunks), …)`.
- Est. lines removed: ~30
- Behaviour risk: low (handler.test.ts and configuration.test.ts need adjusting)
- Confidence: med

### A-14 Multi-step, non-transactional writes in routers (sql-layering, follow-up)

- Where: jobs.ts:334-393 (`addStop`: select, insert, update, select, insert), :556-645 (`reschedule`), :648-696 (`assignCrew`), :720-779 (`reorderRoute`: 2·N updates); quotes.ts:304-463 (`upsertLine`: line lookup, service lookup, update or position read + insert, tax delete, tax insert, re-read, up to 7 round trips after #130); crews.ts:110-127 (`archive`)
- Category: sql-layering
- Severity: low as a cleanup (higher as a correctness follow-up)
- Problem: CLAUDE.md says "Multi-step or transactional writes are SQL functions called with `.rpc()`". A failure midway leaves partial state. For example, `reorderRoute` can leave every stop at sequence 1000+, and `upsertLine` can leave a line without its taxes.
- Proposal: raise a `db/` feature with `upsert_quote_line(...)` and jobs-board reorder/assign functions. This is not a cleanup PR.
- Est. lines removed: ~150 TS (offset by SQL)
- Behaviour risk: med (new functions; migration and security gate)
- Confidence: high on the problem

### A-15 Unused exports in scope (each re-grepped across src, scripts and supabase, tests and stories included)

- Where:
  - trpc/clients.ts:21,25,123 (`CLIENT_COLUMNS`, `PROPERTY_COLUMNS`, `clientAddressInput`); trpc/properties.ts:10; trpc/availability.ts:11; trpc/services.ts:22; trpc/teams.ts:18; trpc/jobs.ts:86 (`toRow`); trpc/serviceAreas.ts:57 (`FeatureCollection`); trpc/routes.ts:68,116,131,161;
  - tanstack-query/root-provider.tsx:18 (`trpcClient`); organization/context.tsx:22 (`Organization` re-export);
  - server/geo/nominatim.ts:12; geo/address.ts:82 (`toEwkt`); geo/types.ts:24,39;
  - optimizer/index.ts:6,8; osrm.ts:14; plan.ts:28,48; fake.ts:19 (`haversine`); types.ts:34 (`OptimizedStep`), :5 (`LonLat` re-export), :96 (unused `'not_configured'` code);
  - trusted/optimization-runner.ts:37 (`RUN_DEADLINE_MS`), :42 (`RunRow`, used locally and by A-10);
  - weather.ts:52 (`normalizeWeather`); supabase/functions/upload-image/validation.ts:3 (`UUID`)
- Category: dead code
- Severity: low
- Problem: an `export` with no importer widens the module surface and suggests a sharing that doesn't exist.
- Proposal: drop the `export` keyword (or the symbol, where it is also unused locally). Keep `RunRow` exported if A-10 imports it.
- Est. lines removed: ~5
- Behaviour risk: none
- Confidence: high

### A-16 `env.ts` scaffold comments and unused env vars

- Where: src/env.ts:34-37,53-56,63-75 (t3 template JSDoc); `VITE_APP_TITLE` :41 and `VITE_GOOGLE_MAPS_API_KEY` :44 (no reader); Dockerfile:18-19,27-28; .env.example:18; CLAUDE.md lists both
- Category: comments / dead code
- Severity: low
- Problem: about 20 lines restate the library's own docs ("we recommend that all new projects…"), and two client vars are never read.
- Proposal: keep only the one-line `Vite only exposes VITE_*…` note. Remove the two vars from env.ts, the Dockerfile, .env.example and CLAUDE.md.
- Est. lines removed: ~26
- Behaviour risk: none
- Confidence: high

### A-17 `package.json`: unused and duplicated dependencies

- Where: package.json:26 (`@faker-js/faker`), :27 (`@geoman-io/leaflet-geoman-free`), :47 (`leaflet`), :55 (`react-leaflet`), :75 (`@types/leaflet`); `dotenv-cli` in both deps :46 and devDeps :84. `class-variance-authority` :43 and `radix-ui` :52 are reachable only from the unused shadcn files (owner of components/ui decides).
- Category: dead code
- Severity: low
- Proposal: remove the six packages and the runtime `dotenv-cli`. Remove `eslint-plugin-unicorn` (:87) too if A-34 is taken. knip's "unlisted `aws4fetch`" is a false positive: it is the Deno import map's.
- Est. lines removed: ~8
- Behaviour risk: none (run `pnpm build` and storybook once)
- Confidence: high

### A-18 `root-provider.tsx` verbosity

- Where: src/integrations/tanstack-query/root-provider.tsx:10-16 (IIFE for a two-way branch), :35-44 (`serverHelpers` → `context` → return), :54 (one-use destructure)
- Category: verbosity
- Severity: low
- Proposal: `const url = typeof window === 'undefined' ? \`http://localhost:${process.env.PORT ?? 3000}/api/trpc\` : '/api/trpc'`, then `return { queryClient, trpc: createTRPCOptionsProxy({ client: trpcClient, queryClient }) }`, and pass `context.queryClient` directly.
- Est. lines removed: ~10
- Behaviour risk: none
- Confidence: high

### A-19 Root config boilerplate

- Where: vite.config.ts:10-11,14-17 (`import.meta.dirname` fallback; Node 22 is pinned), :34,71-72 (scaffold "More info" comments); eslint.config.js:1 (storybook link), :5 (`// @ts-check` after imports does nothing); tsconfig.json:9 (`"vite.config.js"` doesn't exist; `**/*.ts` covers vite.config.ts)
- Category: comments / verbosity
- Severity: low
- Proposal: `const dirname = import.meta.dirname` and drop `fileURLToPath`. Delete the template comments and the stale include. Move `// @ts-check` to line 1 or drop it.
- Est. lines removed: ~10
- Behaviour risk: none
- Confidence: high

### A-20 Hand-written row types that duplicate select inference (`OrgRow`, `RunRow`)

- Where: src/integrations/trpc/settings.ts:57-74,92 (`OrgRow` + `data as OrgRow`); src/server/trusted/optimization-runner.ts:42-53 (`RunRow`, the same shape that `.select(RUN_COLUMNS)` infers)
- Category: verbosity / defensive noise
- Severity: low
- Problem: 18- and 12-line types restate the column strings. The `as OrgRow` cast hides drift between the two.
- Proposal: delete `OrgRow` and the cast. `settings` infers as `Json`, which `parseCompanySettings(unknown)` accepts. Derive `RunRow` as `NonNullable<Awaited<ReturnType<typeof selectRun>>['data']>`, or keep it but import it in routes.ts (A-10). Confirm with `tsc`.
- Est. lines removed: ~19
- Behaviour risk: none
- Confidence: med (not compiled here)

### A-21 Nullable-RPC-arg and `as never` casts at call sites

- Where: availability.ts:78,108,155 (`input.note as string`); server/trusted/portal.ts:246,248; server/trusted/quotes.ts:108-111; quotes.ts:449 (`as never` on tax rows); settings.ts:156 (`next as never`); related `?? undefined` null→omit conversions at serviceAreas.ts:110-114,154-160, quotes.ts:268, trusted/quotes.ts:92
- Category: defensive noise
- Severity: low
- Problem: `src/types/database-client.ts` exists to fix "the generator omits nullable RPC arguments", but covers only 2 functions. Eight other call sites lie to the compiler with `as string`, and two use `as never`.
- Proposal: add `string | null` overrides for `request_time_off`/`record_time_off`/`review_time_off.p_note`, `submit_request_cart.p_phone/p_notes` and `record_quote_delivery.p_message_id/p_error`, via a small `NullableArgs<Fn, K>` helper. Point the admin client at `database-client` too. Then drop the casts. Leave the `?? undefined` conversions alone unless each SQL default is confirmed to be null: omitting an argument uses its default.
- Est. lines removed: ~0 net (makes 10 casts type-checked)
- Behaviour risk: none
- Confidence: med

### A-22 Small duplications across server modules

- Where:
  - (a) geocode-cache.ts:18-26 and optimization-runner.ts:32,101-107: `AdminClient` type + "admin client or null", twice;
  - (b) clients.ts:41-57 `toAddress` and scripts/geocode-backfill.ts:126-133: the same row → `AddressInput` mapping;
  - (c) server/geo/types.ts:24 `LonLat` vs lib/map/geo.ts (optimizer/types.ts already re-exports the lib one); optimizer/fake.ts:19 `haversine` vs components/crm/route.ts `distanceKm`;
  - (d) weather.ts:86 hard-codes `'51.0447,-114.0719'` (= `CALGARY` in lib/map/geo.ts:13), and `8000`/`600_000` are unnamed;
  - (e, new) the `'America/Edmonton'` fallback in client-history.ts:55 and invitations.ts:72.
- Category: duplication / readability
- Severity: low
- Proposal:
  - (a) `tryCreateSupabaseAdminClient()` + `AdminClient` in supabase-admin.ts.
  - (b) export `addressFromRow` from geo/address.ts.
  - (c) import `LonLat` from `#/lib/map/geo`.
  - (d) `${CALGARY.lat},${CALGARY.lon}` and a named TTL.
  - (e) one `DEFAULT_TIMEZONE` constant beside `localToday`.
- Est. lines removed: ~25
- Behaviour risk: none
- Confidence: high

### A-23 Redundant re-validation and leftovers in the quote-send path

- Where: src/server/quote-email.ts:95-100 (re-checks the recipient, token format and tokenId that `deliver` in trpc/quotes.ts:104-114 just produced); quotes.ts:53 (comment "Resolve main's prospect fallback…" names a git branch); quotes.ts:246-251 (`get` rebuilds `recipient` field by field only to drop `unavailable`, recomputing `isClient` the same way `resolveQuoteRecipient` already did)
- Category: defensive noise / comments / verbosity
- Severity: low
- Proposal:
  - Drop the three checks, or keep only `quoteRecipient`.
  - Rewrite the comment as "The client's email, else the request contact's; `unavailable` when the linked client is archived or hidden".
  - Use `const { unavailable: _, ...rest } = recipient` and return `recipient: rest`, keeping the "no client before approval" comment on `resolveQuoteRecipient.isClient`.
- Est. lines removed: ~10
- Behaviour risk: low. The three checks are defence in depth on the email-send path, so dropping them needs the security review.
- Confidence: med

### A-24 Minor verbosity in plan/runner/requests/toast/teams

- Where:
  - plan.ts:144 (`free as Eligible['free']`: `ordered.filter(located).filter((s) => !s.is_locked)` narrows without the cast), :213-215 (`new Array<…>(n).fill(undefined)`), :302-310 (four `times.get(s.stop_id)`), and `InputStop & { lon: number; lat: number }` written 4× (:82,92,93,231);
  - optimization-runner.ts:253 (`const run = inserted`), :280 (`z.infer<typeof optimizerInputs>['routes']` where `OptimizerInputs['routes']` exists);
  - lib/toast.tsx:59-64 (nested ternary for the icon);
  - teams.ts:209 (`requireOrgPermission('manageTeam')` beside the `manageTeam` const at :15).
- Category: verbosity
- Severity: low
- Proposal:
  - `type Located = InputStop & { lon: number; lat: number }`;
  - `Array.from<InputStop | undefined>({ length: n })`;
  - `const t = times.get(s.stop_id)` once;
  - `.select(…)` into `run` directly;
  - `const TONE_ICON = { success: CheckCircle2, warning: TriangleAlert, info: Info }`;
  - use `manageTeam`.
- Est. lines removed: ~15
- Behaviour risk: none
- Confidence: high

### A-25 Misplaced or misnamed items

- Where: instrument.server.mjs:13 `redactInvitationData` (it redacts quote tokens, token/code params, any 64-hex string and emails); src/lib/redaction.test.ts tests that .mjs from `src/lib`, which has no `redaction.ts`; src/integrations/trpc/clients.ts:17 imports `fmtPhone` from `#/components/crm/format`, so a server router depends on a UI module
- Category: readability
- Severity: low
- Proposal: rename it to `redactSensitive` (and its .d.mts). Move the test beside the .mjs or into src/test (agent D). Move `fmtPhone` to `src/lib/phone.ts`.
- Est. lines removed: 0
- Behaviour risk: none
- Confidence: med

### A-26 (new) The org-scope existence check is copy-pasted into seven procedures

- Where: availability.ts:20-37 (`scopedTimeOff`), :90-102 and :123-135 (identical member check in `record` and `clear`, jscpd-flagged); crews.ts:160-167 and :187-194 (identical crew check in `history` and `delete`, jscpd-flagged); quotes.ts:40-51 (`scopedQuote`, the one well-factored copy); quotes.ts:336-349 and :357-369 (line and service lookups in `upsertLine`)
- Category: duplication
- Severity: med
- Problem: PR #129 added "scope the id to the verified org before the security-definer RPC" in five more places, each as a hand-written `select('id').eq(org).eq(id).maybeSingle()` with its own error and not-found branches (7–13 lines each). availability.ts uses a private helper for one table and inline copies for another.
- Proposal: add one helper in errors.ts (or a new `scope.ts`):
  ```ts
  export async function assertInOrg(
    ctx: OrgCtx,
    table:
      | 'crews'
      | 'time_off'
      | 'organization_members'
      | 'quote_line_items'
      | 'services',
    id: string,
    what: string,
  ) {
    const { data, error } = await ctx.supabase
      .from(table)
      .select('id')
      .eq('organization_id', ctx.organizationId)
      .eq('id', id)
      .maybeSingle()
    if (error) throw dbError(error)
    if (!data) throw notFound(what)
  }
  ```
  Call sites become one line: `await assertInOrg(ctx, 'crews', input.crewId, 'Crew')`. `upsertLine` needs the selected column, so it can keep its own query.
- Est. lines removed: ~35
- Behaviour risk: none (same queries, codes and messages)
- Confidence: med (the union `table` argument should type-check with supabase-js because every listed table has `organization_id` and `id`; confirm with tsc)

### A-27 (new) Router helper context/client types are written three ways

- Where:
  - jobs.ts:28 (`type Supabase = ReturnType<typeof createSupabaseServerClient>`);
  - client-history.ts:46 and availability.ts:21-24 (inline `ReturnType<…>` and an inline `{ supabase; organizationId }` struct);
  - quotes.ts:38 (`type Ctx = Parameters<Parameters<typeof manageQuotes.query>[0]>[0]['ctx']`).
- Category: consistency / readability
- Severity: low
- Problem: every helper that takes the request context re-derives its type. The quotes.ts version is a three-level `Parameters` chain that readers have to decode.
- Proposal: `export type SupabaseServerClient = ReturnType<typeof createSupabaseServerClient>` in lib/supabase/server.ts, and `export type OrgCtx = { supabase: SupabaseServerClient; organizationId: string; memberId: string; role: OrgRole }` in init.ts. Use them in all four files, and in A-26.
- Est. lines removed: ~10
- Behaviour risk: none
- Confidence: high

### A-28 (new) Conditional-spread patch objects and hand-listed "nothing to update" refines

- Where:
  - clients.ts:215-226 (8-field `!== undefined` chain) and :233-246 (8 conditional spreads);
  - clients.ts:290-297 (`blankToNull(x) ?? null` ×5, which is `x || null`);
  - crews.ts:64,72-75; teams.ts:126-131,146-152; jobs.ts:500,509 (`...(notes === undefined ? {} : { … })`).
- Category: verbosity
- Severity: med
- Problem: postgrest-js sends `update()` bodies through `JSON.stringify` (verified in @supabase/postgrest-js 2.117 dist/index.mjs:410), and that drops `undefined` keys. So `...(input.kind !== undefined && { kind: input.kind })` does nothing that `kind: input.kind` doesn't. The client and crew refines list every field by hand, while `clients.properties.update` (:326-332) already uses `Object.values(rest).some((v) => v !== undefined)`.
- Proposal: build patches as plain objects, e.g. clients.update:
  ```ts
  .update({ display_name: input.display_name, kind: input.kind, status: input.status,
            email: blankToNull(input.email), phone: blankToNull(input.phone),
            notes: blankToNull(input.notes), company_name: blankToNull(input.company_name),
            ...(input.address !== undefined && billingColumns(input.address)) })
  ```
  Use one shared `hasChanges = ({ clientId: _, ...rest }) => Object.values(rest).some((v) => v !== undefined)` refine. Keep the conditional spreads in `clients.properties.update`, because `changes` is spread over `before` there (:375) and an `undefined` would override it. In create, use `input.name || null`.
- Est. lines removed: ~30
- Behaviour risk: none (same request bodies). Document the reliance on JSON serialisation in one comment beside the helper.
- Confidence: med-high

### A-29 (new) `for (const r of […]) if (r.error) throw` loses narrowing and forces `?? []`

- Where: client-history.ts:157-160 then `?? []` at :160,194,197,200,222,237,263; :187-189; teams.ts:63-65 then `?? []` at :69,83,92
- Category: defensive noise / verbosity
- Problem: checking errors in a loop leaves each `.data` typed as nullable, so every later read adds `?? []` for a case that can't happen. `summaries` in the same file (:80-81) and `loadCrewsAndMembers` in jobs.ts (:165-166) check each result on its own line and then use `.data` directly.
- Severity: low
- Proposal: one `if (x.error) throw dbError(x.error)` per result, which is the same line count as the loop, and then drop the ten `?? []`.
- Est. lines removed: ~10 (and a clearer read)
- Behaviour risk: none
- Confidence: high

### A-30 (new) Database enums re-typed by hand instead of `Constants.public.Enums`

- Where:
  - services.ts:44-52 (`service_unit`), :57 (`service_frequency`), :61-62 (precipitation type/action);
  - quotes.ts:318 and integrations/quotes/public.schemas.ts:45 (`service_frequency` again);
  - requests.ts:194-202 (`request_status`); clients.ts:170,206-207 (`client_kind`, `client_status`);
  - organization/permissions.ts:5-12 (`isOrgRole` spells out the four roles);
  - optimization-runner.ts:45 (the `optimization_status` union).
- Category: duplication
- Severity: low
- Problem: `src/types/database.ts` exports `Constants` with every enum's values (knip flags it as unused). Nine hand copies will drift the next time a migration changes an enum. The frequency enum alone appears three times.
- Proposal: use `z.enum(Constants.public.Enums.service_unit)`, etc. For roles, use `(Constants.public.Enums.org_role as ReadonlyArray<unknown>).includes(role)`. Leave the deliberate subsets alone: invite roles without `owner` (teams.ts:119,213) and payment methods (client-history.ts:289).
- Est. lines removed: ~25
- Behaviour risk: none (same values)
- Confidence: high

### A-31 (new) The email schema is written four different ways

- Where: clients.ts:107-112 (`trim().toLowerCase().pipe(union(literal(''), email().max(254)))`); settings.ts:35-45 (`trim().toLowerCase().max(254).refine(v === '' || z.email().safeParse(v).success).transform(…)`); teams.ts:212 and requests.ts:36 (`trim().toLowerCase().pipe(z.email().max(254))`); server/quote-email.ts:190-191,219 and invitations.ts:12 (`z.email().safeParse(x?.trim())`)
- Category: consistency / duplication
- Severity: low
- Problem: four spellings of "lower-cased, trimmed, ≤254, optionally blank". The settings version re-runs a zod parse inside a refine.
- Proposal: in a shared `trpc/fields.ts`, `export const email = z.string().trim().toLowerCase().pipe(z.email().max(254))` and `export const optionalEmail = z.string().trim().toLowerCase().pipe(z.union([z.literal(''), z.email().max(254)]))`. Settings uses `optionalEmail.transform((v) => v || null).nullable()`. A-07's `optionalText`/`countryCode` would live in the same file.
- Est. lines removed: ~15
- Behaviour risk: low. The settings error text changes from "Invalid email" to zod's default; pass `{ error: 'Invalid email' }` to keep it.
- Confidence: med

### A-32 (new) `Organization.permissions` is a second permission mechanism next to `can`/`useRole`

- Where: organization/organizations.ts:14,42 (`permissions: Array<string>` filled from `permissionsFor`), organization/context.tsx:27,197; the only reader is routes/_authed/requests.tsx:20-21 (`permissions.includes('manageRequests')`, area B). Every other screen uses `useRole().can(…)`.
- Category: consistency / dead code
- Severity: low
- Problem: the field duplicates `can` as a stringly-typed array. The `string` type loses `Permission` typing, so a typo would compile. Only one screen reads it.
- Proposal: change requests.tsx to `useRole().can('manageRequests')`. Then drop `permissions` from `Organization`, from the context value and from `permissionsFor` if it has no other user (check permissions.test.ts).
- Est. lines removed: ~8
- Behaviour risk: none
- Confidence: high

### A-33 (new) Public-quote errors are passed between modules as message strings

- Where: src/server/trusted/quotes.ts:21-27 (`check()` throws `new Error('Quote unavailable')` / `'Too many messages. Try again later.'` / a generic one); src/server/quote-public.ts:21-36 matches `error.message === 'Quote unavailable'` and `=== 'Too many messages. Try again later.'` and then re-types the same three literals as its output
- Category: consistency / readability
- Severity: low
- Problem: the two files are coupled by exact English strings, and each literal is written twice. Rewording one side silently breaks the mapping. The runner and optimizer already use a coded error class (`RunnerError`, `OptimizerError`).
- Proposal: `class PublicQuoteError extends Error { constructor(readonly code: 'unavailable' | 'rate_limited' | 'failed', message: string) }` thrown by `check()`. quote-public.ts then returns `{ ok: false, unavailable: e.code === 'unavailable', message: e.message }` for a `PublicQuoteError` and the generic message otherwise.
- Est. lines removed: ~10
- Behaviour risk: none (same messages)
- Confidence: high

### A-34 (new) The ESLint `unicorn` block matches no file, and crashes ESLint if one ever matches

- Where: eslint.config.js:32-41 (`files: ['**/*.js']`, `extends: ['unicorn/recommended']`); the only tracked `.js` files (eslint.config.js, prettier.config.js) are in the global `ignores` at :22-23; package.json:87 `eslint-plugin-unicorn`; CLAUDE.md "plus the storybook and unicorn (for `.js` files) configs"
- Category: dead code / config
- Severity: low
- Problem: the block applies to zero files. Plain flat config (without `defineConfig`) also doesn't support `extends`. `pnpm exec eslint --print-config foo.js` fails with "A config object is using the "extends" key, which is not supported in flat config system". `pnpm lint` passes only because no linted file reaches this block.
- Proposal: delete the block and the `eslint-plugin-unicorn` devDependency, and fix the CLAUDE.md line. If unicorn is wanted for `scripts/*.mjs`, use `...unicorn.configs.recommended` with `files: ['**/*.{js,mjs}']` instead.
- Est. lines removed: ~12
- Behaviour risk: none
- Confidence: high (reproduced with `--print-config`)

### A-35 (new) `jobs.ts` small duplication: open-visit statuses, row building, date validators

- Where:
  - `['scheduled', 'in_progress']` at jobs.ts:514,538,578,659;
  - `toRow` (:112-121) and `workerBoard` (:280-289) both build `location` with the same lat/lng ternary and `start` with `window_start ? localDateTime(…).time : (eta ?? '08:00')`, plus the same `eta` computation (:96-98, :264-266);
  - jobs.ts:63-64 uses regex `isoDate`/`hhmm`, while availability.ts:15,18, quotes.ts:36 and routes.ts:24 use `z.iso.date()` and a different time regex;
  - workerBoard :312 `crews.find` per route.
- Category: duplication / consistency
- Severity: low
- Proposal:
  - `const OPEN_VISIT = ['scheduled', 'in_progress'] as const`;
  - `function placement(lat, lon, windowStart, plannedArrival, tz) → { location, start, eta }`, used by both builders;
  - use `z.iso.date()` (keep the 'Use YYYY-MM-DD' message via `{ error }`);
  - a `crewById` Map (optional; the lists are small).
- Est. lines removed: ~15
- Behaviour risk: low (the date validator's error message changes unless the custom text is kept)
- Confidence: med

### A-36 (new) `geocodeForSave` wraps a function that already never throws

- Where: src/integrations/trpc/clients.ts:59-67
- Category: defensive noise / over-modularization
- Problem: `geocodeAddressCached` is documented and implemented as "Never throws" (geocode-cache.ts:34-36, every branch caught). `getGeocoder()` only builds providers from validated env. The try/catch wrapper and its comment repeat that contract, and the 9-line helper has 3 call sites that could call `geocodeAddressCached(address, { geocoder: getGeocoder() })` directly.
- Severity: low
- Proposal: inline it, or keep a one-line `const geocode = (a: AddressInput) => geocodeAddressCached(a, { geocoder: getGeocoder() })` without the try/catch.
- Est. lines removed: ~6
- Behaviour risk: low (a throw from a future `getGeocoder` change would then surface as a save error instead of a silent miss)
- Confidence: med

### A-37 (new) `init.ts` and `env.ts` small verbosity, and deprecated zod forms

- Where: init.ts:58-60 (`throw new TRPCError({\n code: 'UNAUTHORIZED',\n })`), :63-68 (`next({ ctx: { ...ctx, user } })` over 6 lines), :75 (`z.string().uuid()`, deprecated in zod 4; every router uses `z.uuid()`), :81 (selects `status`, which is never read and is already filtered by `.eq('status', 'active')`); env.ts:24-25,42 (`z.string().url()` → `z.url()`)
- Category: verbosity / consistency
- Severity: low
- Proposal: `throw new TRPCError({ code: 'UNAUTHORIZED' })`, `return next({ ctx: { ...ctx, user } })`, `z.uuid()`, `.select('id, organization_id, role')`, `z.url()`.
- Est. lines removed: ~8
- Behaviour risk: none
- Confidence: high

### A-38 (new) Logo URL signing duplicated; `isPublicLogo` re-implemented; two admin clients per portal load

- Where: settings.ts:93-98 and server/trusted/portal.ts:110-115 (the same `resolveLogoUrl(path, async (p) => (await storage.from('org-files').createSignedUrl(p, TTL)).data?.signedUrl ?? null)`; TTLs `60 * 60` vs `LOGO_URL_TTL_SECONDS`); settings.ts:205 `!old.startsWith('https://')` where `isPublicLogo` exists in integrations/settings/logo.ts:4; portal.ts:87-88 creates an admin client and then `loadPortalOrg` (:68) creates another
- Category: duplication
- Severity: low
- Proposal:
  - `signedLogoUrl(storageClient, path, ttlSeconds)` in integrations/settings/logo.ts, or server-side, used by both;
  - `!isPublicLogo(old)`;
  - pass `admin` into `loadPortalOrg`.
- Est. lines removed: ~10
- Behaviour risk: none
- Confidence: high

## Incidental bugs

- **ESLint config crash (latent)**: the `unicorn` block in eslint.config.js uses `extends` in plain flat config. Any `.js` file that isn't ignored (e.g. a new `scripts/foo.js`) makes `pnpm lint` exit with a config error. Reproduced with `pnpm exec eslint --print-config foo.js`. See A-34.
- `jobs.reorderRoute` can still leave a route's stops at sequence 1000+ if it fails midway. `quotes.upsertLine` can now leave a saved line without its taxes if the tax insert fails after the delete. See A-14.
- `properties.list` (RequestWorkspace) selects its own `PROPERTY_COLUMNS` without `geocode_accuracy`/`geocoded_at`, so it is inconsistent with `clients.properties.list`. It is not wrong today because nothing reads those columns from it (A-04).
- Resolved since last pass: `orgTimezone` no longer silently falls back on a DB error. The raw-Postgres-message leak in `properties.toTRPCError` is gone.

## Checked clean

src/integrations/trpc/errors.ts, src/integrations/trpc/limits.ts, src/integrations/trpc/react.ts, src/integrations/trpc/weather.ts, src/integrations/trpc/request-services.ts, src/integrations/auth/user-change.ts, src/integrations/organization/refresh.ts (`isForbidden` is a long structural check, but it is tested with plain objects and is fine as is), src/integrations/organization/organizations.ts (apart from A-32), src/integrations/organization/use-role.ts, src/integrations/organization/org-query.ts, src/integrations/tanstack-query/devtools.tsx, src/router.tsx, src/lib/utils.ts, src/lib/supabase/client.ts, src/lib/supabase/server.ts, src/server/geo/fake.ts, src/server/geo/nominatim.ts (apart from A-11/A-15), src/server/geo/maptiler.ts (apart from A-11), src/server/optimizer/inputs.ts, src/server/optimizer/vroom.ts, src/server/optimizer/osrm.ts (apart from A-15), src/server/optimizer/index.ts (apart from A-15), src/server/optimizer/types.ts (apart from A-15), src/server/trusted/frame-policy.ts, src/server/trusted/supabase-admin.ts, scripts/register-ts.mjs, scripts/geocode-backfill.ts (apart from A-22b), prettier.config.js, .storybook/main.ts, .storybook/preview.tsx, deploy/docker-compose.yml, deploy/Caddyfile (new Cloudflare `trusted_proxies` block is commented and necessary), supabase/functions/upload-image/validation.ts (apart from A-13/A-15), instrument.server.d.mts (knip false positive: it types the .mjs import in a test).
