# Backend (agent A): tRPC routers, auth/org contexts, src/server, src/lib (excl. map), edge function, root config

## Summary

- **Repo-convention slop in the routers**: 44 tRPC procedures wrap their body in a hand-written `Sentry.startSpan`, which CLAUDE.md forbids because `Sentry.trpcMiddleware` already traces them. There are also about 35 copies of the 4–5 line `throw new TRPCError({ code: 'NOT_FOUND', … })` block. Together these are the biggest line savings (about 200 lines), and both changes are mechanical.
- **Dead parallel stacks**: the whole `quoteLink` tRPC router and `server/trusted/quote-links.ts` were replaced by the server-function stack (`server/trusted/quotes.ts` + `quote-public.ts`), and nothing calls them. `properties.create/update/archive` (a second property router that disagrees with `clients.properties.*`) also has no live caller. So do `auth.me`, `auth.memberships`, `organization.checkAccess` and the geocoder `suggest` path.
- **Copy-paste between modules**: `invitations.ts` and `quote-email.ts` are the same file twice (config, token, escapeHtml, Resend call). The address zod schema exists twice. `shiftDate` exists 3 times. The membership query in `OrganizationProvider` appears twice. Hand-rolled AbortController and timeout plumbing appears twice.
- **Verbosity and defensive noise**: one-use wrappers in `routes.ts`, hand-written row types where supabase-js infers them (`OrgRow`, `RunRow` duplicated inline), `useMemo` under React Compiler, double validation in the upload edge function, scaffold boilerplate comments (`env.ts`, contexts, vite/eslint config).
- **SQL layering** (a follow-up, not a pure cleanup): several multi-step, non-transactional writes in `jobs.ts` and `quotes.upsertLine` go against the "multi-step writes are SQL functions" rule.
- **Estimated removable**: about 750–800 production lines (about 900+ counting the dead tests), with no behavior change outside the items flagged `low`/`med` risk.

## Findings

### A-01 Hand-written Sentry spans in 44 tRPC procedures (violates CLAUDE.md)

- Where: src/integrations/trpc/availability.ts (7), clients.ts (8), serviceAreas.ts (8), settings.ts (5), properties.ts (4), client-history.ts (3), teams.ts (3), quote-links.ts (3), routes.ts:376,420, services.ts:99
- Category: other (convention) / verbosity
- Severity: high
- Problem: CLAUDE.md says "tRPC procedures are traced by `Sentry.trpcMiddleware` in `init.ts`, so don't wrap them in spans by hand." Every wrapped procedure turns `.query(async ({ctx}) => {…})` into `.query(({ctx}) => Sentry.startSpan({ name: 'x.y' }, async () => {…}))`. That adds 2–3 lines, an extra indent level and the extra line breaks prettier puts in because of it. `crews.ts`, `jobs.ts`, `quotes.ts` and `requests.ts` already follow the rule, so the routers are inconsistent with each other.
- Proposal: unwrap them all and drop the `Sentry` import from those files. Before/after:
  ```ts
  list: organizationProcedure.query(({ ctx }) =>
    Sentry.startSpan({ name: 'clients.list' }, async () => { … }),
  ),
  // →
  list: organizationProcedure.query(async ({ ctx }) => { … }),
  ```
- Est. lines removed: ~110
- Behavior risk: none for users. The only change is that Sentry loses one nested span per call, and the middleware span already names the procedure. No test mocks `startSpan`.
- Confidence: high

### A-02 Dead public quote-link stack (`quoteLink` router + `server/trusted/quote-links.ts`)

- Where: src/integrations/trpc/quote-links.ts (whole file), src/integrations/trpc/router.ts:9,72 (`quoteLink: quoteLinkRouter`), src/server/trusted/quote-links.ts (whole file), src/integrations/trpc/quote-links.test.ts (agent D)
- Category: dead-code / duplication
- Severity: high
- Problem: `/q/$token` uses `usePublicQuote` → `integrations/quotes/public.functions.ts` → `server/trusted/quotes.ts` (server functions). Nothing in `src/routes` or `src/components` calls `trpc.quoteLink.*`. The only importer of `server/trusted/quote-links.ts` besides the dead router is the `LinkedQuote` _type_ in `components/quotes/QuoteLinkView.tsx`, and that component is itself mounted only by its story. The two stacks duplicate each other: token hashing (`hashToken` vs `tokenHash`), approve/decline RPC calls, and `recordQuoteDelivery`, which is defined in both files (only the `trusted/quotes.ts` one is used, from `trpc/quotes.ts`). The dead stack also keeps three unauthenticated `publicProcedure` endpoints exposed for no reason.
- Proposal: delete `trpc/quote-links.ts`, `server/trusted/quote-links.ts`, the router entry and its test. Coordinate with the owner of `components/quotes/QuoteLinkView(.stories).tsx`: delete them too, or move `LinkedQuote` next to the component if it is kept.
- Est. lines removed: ~170 production (+116 test, +QuoteLinkView if it is dead)
- Behavior risk: low. It removes an unused public API path. Check deploy logs/Sentry for `quoteLink.*` traffic first, in case an old emailed link format still points at it (the email link is `/q/<token>`, so it shouldn't).
- Confidence: high

### A-03 `invitations.ts` and `quote-email.ts` are the same module twice

- Where: src/server/invitations.ts:8-58,74-109; src/server/quote-email.ts:6-56,83-133 (jscpd flags both blocks)
- Category: duplication
- Severity: high
- Problem: both files contain the same things:
  - an identical `…Config()`, 35 lines that parse RESEND_API_KEY, RESEND_FROM_EMAIL and SERVER_URL and throw the same PRECONDITION_FAILED twice, differing in one word;
  - an identical `generate…Token()` (32 random bytes plus a sha256 hash);
  - an identical `escapeHtml`;
  - the same Resend `fetch` with the same "response has a non-empty string id" check.

  Both also read `process.env.*` directly, although `src/env.ts` declares these variables.

- Proposal: create `src/server/email.ts` with `emailConfig(feature: 'Invitation' | 'Quote')`, `newToken()`, `escapeHtml()` and `sendResendEmail({ key, from, to, replyTo?, idempotencyKey, subject, text, html }): Promise<string | null>` (returning the message id). Keep `invitationMessage` / `quoteEmailMessage` and the two thin `send…` wrappers. Inside the config, merge the two identical throws into one: `if (!validOrigin || !key || !sender.success) throw …`.
- Est. lines removed: ~60
- Behavior risk: low. Keep both error messages word for word. Switching to `env.*` would also turn an empty string into undefined (`emptyStringAsUndefined`), which fails the same way it does today.
- Confidence: high

### A-04 Second property router (`properties.ts`) is mostly dead and contradicts `clients.properties`

- Where: src/integrations/trpc/properties.ts (whole file); callers src/components/requests/RequestWorkspace.tsx:176, src/integrations/requests/requests.ts:69 (list only), src/integrations/requests… `requests.ts:12` imports `addressInput`; src/integrations/clients/properties.ts:21-70 (hooks unused per knip)
- Category: dead-code / duplication
- Severity: high
- Problem: `properties.create/update/archive` are called only from `useProperties`/`usePropertyMutations`, which nothing imports (knip, verified). `PropertyModal` is imported only by its story. Meanwhile the live property writes go through `clients.properties.*`. The dead router also differs from the live one in four ways:
  - its own `PROPERTY_COLUMNS`, missing `geocoded_at` and `geocode_accuracy`;
  - its own `toTRPCError`, a partial copy of `dbError` that forwards raw Postgres messages, which is exactly what `errors.ts` exists to prevent;
  - `addressColumns` hand-builds the EWKT (`toEwkt` already exists in `server/geo/address.ts`) and stamps `geocode_source: 'geoapify'` without an accuracy;
  - `list` uses `protectedProcedure` with a raw `organizationId` instead of `organizationProcedure`, against the CLAUDE.md tenancy rule. RLS still protects it, so this is not a leak.
- Proposal: delete `create`, `update`, `archive`, `toTRPCError`, `addressColumns`, `detailsInput` and the duplicate `PROPERTY_COLUMNS`. Move `list` into `clientsRouter` (or keep it here) on `organizationProcedure`/`manageClients` with `dbError` and the shared `PROPERTY_COLUMNS`. Keep `addressInput` (used by `requests.scheduleVisit`), see A-07. Delete the dead hooks in `integrations/clients/properties.ts` (owned by B/C).
- Est. lines removed: ~120 (+~50 in hooks, + the dead parts of properties.test.ts)
- Behavior risk: med. `properties.list` error codes and messages would follow `dbError`, and its rows would gain two columns. Confirm with the user that the Geoapify-coordinates `PropertyModal` flow is abandoned and not just unfinished.
- Confidence: med

### A-05 ~35 hand-written NOT_FOUND throws → one helper

- Where: availability.ts:76,109,181; client-history.ts:299; clients.ts:246,339,395,445,466,507; crews.ts:82 (ignores its own `notFound()` at :16); jobs.ts:327,452,706; properties.ts:165,188; quotes.ts:47,237,297,349,424; requests.ts:213,237; routes.ts:483; serviceAreas.ts:259; services.ts:221,242; settings.ts:86,125,147,194; teams.ts:160,199
- Category: duplication / verbosity
- Severity: med
- Problem: the same 4–5 line block, `if (x) { throw new TRPCError({ code: 'NOT_FOUND', message: 'Thing not found' }) }`, appears about 35 times. `crews.ts` already defines a local `notFound()` and then doesn't use it once.
- Proposal: in `errors.ts`, `export const notFound = (what: string) => new TRPCError({ code: 'NOT_FOUND', message: \`${what} not found\` })`, then use `if (data.length === 0) throw notFound('Client')` at every site. Drop the local helper in crews.ts.
- Est. lines removed: ~100
- Behavior risk: none (identical code and messages)
- Confidence: high

### A-06 Dead procedures: `auth.me`, `auth.memberships`, `organization.checkAccess`

- Where: src/integrations/trpc/router.ts:25-53
- Category: dead-code
- Severity: med
- Problem: there are no callers in `src/`, tests or stories (`my_memberships` RPC included). The UI loads memberships straight from Supabase in `OrganizationProvider`.
- Proposal: delete `authRouter` and `organizationRouter`, plus the then-unused `TRPCError`/`protectedProcedure`/`organizationProcedure` imports in router.ts.
- Est. lines removed: ~32
- Behavior risk: none (unused API)
- Confidence: high

### A-07 Address zod schema duplicated (`clientAddressInput` vs `addressInput`), plus helpers

- Where: src/integrations/trpc/clients.ts:108-128 (`optionalText`, `clientAddressInput`), src/integrations/trpc/properties.ts:24-53 (`optionalText`, `addressInput`); the country regex also at clients.ts:79-83
- Category: duplication
- Severity: med
- Problem: the two address schemas are field-for-field identical except that `addressInput` adds optional lat/lng plus a refine. `optionalText` is defined twice, identically. Separately, `clients.ts` has a third helper, `propertyOptionalText`, with different semantics.
- Proposal: keep one `clientAddressInput` (export it; it is currently exported but unused) and derive `addressInput = clientAddressInput.extend({ latitude, longitude }).refine(…)`. Put both in a small `trpc/address.ts` or keep them in clients.ts. Reuse a `countryCode` schema for the three regex copies, keeping the custom message only where one exists today.
- Est. lines removed: ~22
- Behavior risk: none if the error messages are kept per field
- Confidence: high

### A-08 Auth/organization contexts: duplicated query, boilerplate headers, redundant useMemo

- Where: src/integrations/organization/context.tsx:1-7,70,93-104 vs 162-171,143-206 (useMemo); src/integrations/auth/context.tsx:1-7,56-88
- Category: duplication / comments / verbosity
- Severity: med
- Problem:
  - The `organization_members` select chain (8 lines) is copied verbatim into `loadOrganizations` and `reloadAndSelectOrganization`.
  - Both files open with an AI-boilerplate header ("Fetches the current … context for the application … Wraps the application with …") that only restates the export names.
  - `// Create a context for managing the current organization…` restates `createContext`.
  - Both providers wrap `value` in `useMemo`, which the React Compiler makes redundant (the metrics flag both).
  - The error-message extraction in context.tsx:121-131 is a long structural type check.
- Proposal: add `function fetchMemberships(supabase, userId)` returning the query; delete both headers and the restating comment; drop the two `useMemo`s and build `value` inline.
- Est. lines removed: ~35
- Behavior risk: low. The Compiler memoizes `value` on the same inputs. The `useRef`/version logic is untouched.
- Confidence: high

### A-09 Date/timezone helpers: `shiftDate` ×3, shared helpers living in `client-history.ts`

- Where: src/integrations/trpc/services.ts:23-28, src/integrations/trpc/teams.ts:20-25, src/integrations/jobs/model.ts:172 (exported); `localToday`/`orgTimezone` defined in client-history.ts:19-54, imported by jobs.ts:4, services.ts:6, teams.ts:4
- Category: duplication / readability
- Severity: med
- Problem: two routers define the same private `shiftDate` while `jobs/model.ts` already exports one (pure and client-safe), and jobs.ts imports that one. Three routers import org-calendar helpers from the _client history_ router file, which is a misleading home. `orgTimezone` also swallows the DB error and silently falls back to `America/Edmonton`.
- Proposal: import `shiftDate` from `#/integrations/jobs/model` in services and teams. Move `localToday` and `orgTimezone` to `trpc/org-time.ts`, or put `localToday` in `jobs/model.ts` next to `shiftDate`. Optionally have `orgTimezone` throw `dbError` on error instead of guessing; that is a behavior change, so ask first.
- Est. lines removed: ~12
- Behavior risk: none for the move and dedupe (the implementations are equivalent for YYYY-MM-DD input)
- Confidence: high

### A-10 `routes.ts`: one-use wrappers, copy-mappers, inline-duplicated types, dead exports

- Where: src/integrations/trpc/routes.ts:92-114 (`CrewRow`, `withVisit`, `summarizeCrew`), :196-208, :202-205 and :228-246 (`?? null` on fields PostgREST already returns as null), :131-161 (`summarizeRun` inline row type), :68,116,131,161 (exports)
- Category: over-modularization / verbosity / duplication / dead-code
- Severity: med
- Problem:
  - `withVisit(v, use)` is a one-call-site higher-order wrapper for `v ? use(v) : []`, and its explanatory comment is repeated at the call site.
  - `summarizeCrew` copies exactly the four columns the select already restricts `crews(...)` to.
  - `summarizeRun`'s 11-line parameter type re-declares `RunRow`, which `optimization-runner.ts` exports next to `RUN_COLUMNS`.
  - `summarizeVisit`, `summarizeRun`, `VisitSummary` and `RunSummary` are exported but imported nowhere, tests included.
- Proposal: use `.flatMap((stop) => stop.visits ? [{ …, ...summarizeVisit(stop.visits) }] : [])` and drop `withVisit`. Use `crew: route.crews ?? null` and drop `CrewRow`/`summarizeCrew`. Type `summarizeRun(row: RunRow, …)`. Remove the redundant `?? null` and the `export` keywords.
- Est. lines removed: ~40
- Behavior risk: none (same JSON output, since the select limits the crew columns)
- Confidence: high

### A-11 Geocoder: dead `suggest` path and a dead barrel

- Where: src/server/geo/types.ts:35-53 (`GeocodeSuggestion`, `suggest?`, `GeocodeOptions` export), src/server/geo/chain.ts:37-50 (`suggest`), :54 (`KNOWN_PROVIDERS`), src/server/geo/maptiler.ts:96-112, src/server/geo/index.ts:5-11 (re-exports), src/server/geo/address.ts:82 (`toEwkt` export)
- Category: dead-code / over-modularization
- Severity: med
- Problem: nothing outside `server/geo` calls `.suggest` (the UI autocompletes with Geoapify in the browser); only `geo.test.ts:171` covers it. The only import through the `#/server/geo` barrel is `getGeocoder` (clients.ts:8), so `export * from './address'`, `export * from './types'` and the chain re-exports are unused. `KNOWN_PROVIDERS` is unused.
- Proposal: delete `suggest` from the interface, chain, maptiler and its test, plus `GeocodeSuggestion` and `KNOWN_PROVIDERS`; drop the barrel re-exports and keep `index.ts` for `getGeocoder` only.
- Est. lines removed: ~50
- Behavior risk: none
- Confidence: high (med if an address-autocomplete-via-server plan exists; check docs/plans/property-geocoding.md)

### A-12 Hand-rolled timeout/abort plumbing ×2 → `AbortSignal.any` + `AbortSignal.timeout`

- Where: src/server/geo/http.ts:10-46, src/server/optimizer/http.ts:15-81
- Category: verbosity / duplication
- Severity: med
- Problem: both helpers build an AbortController, a `setTimeout`, a forwarded abort listener, a `finally` that clears both and (in optimizer) a second listener plus a mutable `state.timedOut` flag. On Node 22, `AbortSignal.any([init.signal, AbortSignal.timeout(ms)].filter(Boolean))` does all of this. A timeout can be detected with `signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'`. The rest of `src/server` already uses `AbortSignal.timeout` (weather, portal, invitations, quote-email, runner).
- Proposal: replace the controller, timer, listeners and finally with one combined signal in each helper. In optimizer, derive `timedOut` from `signal.reason`.
- Est. lines removed: ~25
- Behavior risk: low. Error messages stay the same. Verify with vroom.test.ts and geo.test.ts, which exercise the timeout and abort paths.
- Confidence: med

### A-13 Upload edge function: config validated twice, one-use wrapper file, manual byte concat

- Where: supabase/functions/upload-image/configuration.ts (whole), index.ts:31-42, handler.ts:17,27,142-147, validation.ts:153-159, handler.ts:76-85
- Category: defensive-noise / over-modularization / verbosity
- Severity: med
- Problem:
  - `readEnvironmentUploadConfig` already returns `uploadConfig(...)` (validated or null).
  - `index.ts` wraps that in `{ data, error: null }` to fit an RPC-shaped `Result` type, and the handler then runs `uploadConfig()` on it a second time. `error` is never non-null.
  - `configuration.ts` exists only to map the five names, which `validation.ts:153-159` lists again.
  - `multipart()` concatenates chunks by hand where `new Response(new Blob(chunks), …)` would do.
- Proposal: make `configuration: () => UploadConfig | null`. Have the handler use it directly with `if (!config) throw 503`. Inline the env read as `uploadConfig(Object.fromEntries(CONFIG_NAMES.map((n) => [n, Deno.env.get(n)])), report)`, with `CONFIG_NAMES` exported from validation.ts, and delete configuration.ts (fold its test into the validation tests). Replace the copy loop with a Blob.
- Est. lines removed: ~30
- Behavior risk: low (handler.test.ts and configuration.test.ts need adjusting)
- Confidence: med

### A-14 Multi-step, non-transactional writes in routers (sql-layering, follow-up)

- Where: src/integrations/trpc/jobs.ts:333-392 (`addStop`: select route, insert, update status, select last, insert stop), :717-776 (`reorderRoute`: 2·N sequential updates), :645-693 (`assignCrew`), :553-642 (`reschedule`); src/integrations/trpc/quotes.ts:327-411 (`upsertLine`: 4–5 round trips); crews.ts:110-127 (`archive`: delete members, then update)
- Category: sql-layering
- Severity: low (as a cleanup); higher as a correctness follow-up
- Problem: CLAUDE.md says "Multi-step or transactional writes are SQL functions called with `.rpc()`". These procedures do this work in TypeScript, so a failure midway leaves partial state; for example `reorderRoute` can leave every stop at sequence 1000+. The existing `add_route_stop` and `reorder_route_stops` RPCs are _not_ drop-in replacements: they reject published routes and in-progress visits and null out planned times, while the Jobs board needs those cases.
- Proposal: don't treat this as a cleanup. Raise it as a `db/` feature: SQL functions for jobs-board reorder/assign and for `upsert_quote_line(…, tax_rate_ids)`, which would also delete about 150 TS lines.
- Est. lines removed: ~150 TS (offset by SQL)
- Behavior risk: med (new functions, plus migration and security gate)
- Confidence: high on the problem, med on the shape

### A-15 Unused exports in my area (verified: not imported anywhere, tests and stories included)

- Where: trpc/clients.ts:21,25,117 (`CLIENT_COLUMNS`, `PROPERTY_COLUMNS`, `clientAddressInput`); trpc/properties.ts:9; trpc/availability.ts:10 (`TIME_OFF_COLUMNS`); trpc/services.ts:21 (`USAGE_DAYS`); trpc/teams.ts:18 (`PERFORMANCE_DAYS`); trpc/jobs.ts:86 (`toRow`); trpc/serviceAreas.ts:57 (`FeatureCollection`); tanstack-query/root-provider.tsx:18 (`trpcClient`); server/geo/nominatim.ts:12; server/optimizer/index.ts:5-8 (`createFakeOptimizer` re-export, `DEFAULT_TIMEOUT_MS`); optimizer/osrm.ts:14; optimizer/plan.ts:28 (`DEFAULT_SHIFT_MINUTES`), :48 (`PlannedStop`); optimizer/fake.ts:19 (`haversine`); optimizer/types.ts (`OptimizedStep`, `LonLat` re-export); trusted/optimization-runner.ts:37 (`RUN_DEADLINE_MS`); weather.ts:142 (`normalizeWeather`); geo/types.ts (`LonLat`, `GeocodeOptions`)
- Category: dead-code
- Severity: low
- Problem: `export` keywords with no importer widen the module surface and mislead readers about what is shared.
- Proposal: drop the `export` keyword (the symbols are used locally). Also drop the unused `'not_configured'` member of `OptimizerErrorCode` (types.ts:96).
- Est. lines removed: ~5 (mostly keyword removals)
- Behavior risk: none
- Confidence: high

### A-16 `env.ts` scaffold comments and unused env vars

- Where: src/env.ts:34-37,53-56,63-76; VITE_APP_TITLE (:41) and VITE_GOOGLE_MAPS_API_KEY (:44) have no readers; Dockerfile:19-20,27-28 pass them through; CLAUDE.md lists them
- Category: comments / dead-code
- Severity: low
- Problem: three t3-env template JSDoc blocks (~20 lines) explain the library's own options, including "we recommend that all new projects…". Two client vars are never read.
- Proposal: delete the template comments (keep the one-line "Vite only exposes VITE_*…" note). Remove the two vars from env.ts, the Dockerfile and CLAUDE.md.
- Est. lines removed: ~26
- Behavior risk: none
- Confidence: high

### A-17 `package.json`: unused and duplicated dependencies

- Where: package.json:27-28,41,44,52 (deps), :75-76 (devDeps), :46 and :84 (`dotenv-cli` in both)
- Category: dead-code
- Severity: low
- Problem: `@faker-js/faker`, `leaflet`, `react-leaflet`, `@geoman-io/leaflet-geoman-free`, `@types/leaflet` and `@types/geojson` have no importer (knip, re-grepped). The map uses `ol`. `dotenv-cli` is listed under both dependencies and devDependencies. `class-variance-authority` and `radix-ui` are only used by the shadcn files knip reports as unused (`ui/button/button.tsx`, `ui/input.tsx`, `ui/label.tsx`), so whoever owns `components/ui` should decide on those.
- Proposal: remove the six packages and the runtime `dotenv-cli` entry.
- Est. lines removed: ~7
- Behavior risk: none (run `pnpm build` and storybook once)
- Confidence: high

### A-18 `root-provider.tsx` verbosity

- Where: src/integrations/tanstack-query/root-provider.tsx:10-16,35-44,54
- Category: verbosity
- Severity: low
- Problem: `getUrl` uses an IIFE for a two-way branch. `getContext` builds `serverHelpers`, then `context`, then returns it. The provider destructures a value it uses once.
- Proposal:
  ```ts
  const url = typeof window === 'undefined' ? `http://localhost:${process.env.PORT ?? 3000}/api/trpc` : '/api/trpc'
  …
  return { queryClient, trpc: createTRPCOptionsProxy({ client: trpcClient, queryClient }) }
  ```
- Est. lines removed: ~10
- Behavior risk: none
- Confidence: high

### A-19 Root config boilerplate

- Where: vite.config.ts:10-11,14-17,34,71-72; eslint.config.js:1,5 (`// @ts-check` after the imports does nothing), :1 storybook link; tsconfig.json:9 (`"vite.config.js"`, a file that doesn't exist; `**/*.ts` already covers vite.config.ts)
- Category: comments / verbosity
- Severity: low
- Problem: the `import.meta.dirname` fallback is unnecessary on the pinned Node 22. Scaffold "More info at" comments. A stale tsconfig include.
- Proposal: `const dirname = import.meta.dirname` (drop the `path`/`fileURLToPath` imports if they become unused; `path.join` is still needed). Delete the template comments and the stale include. Move `// @ts-check` to line 1 or drop it.
- Est. lines removed: ~10
- Behavior risk: none
- Confidence: high

### A-20 `settings.get`: hand-written `OrgRow` + cast duplicates select inference

- Where: src/integrations/trpc/settings.ts:57-74,92
- Category: verbosity / defensive-noise
- Problem: an 18-line type restates `ORG_COLUMNS`, which supabase-js already infers for `.select(ORG_COLUMNS)`, and `data as OrgRow` hides any drift between the two.
- Severity: low
- Proposal: delete `OrgRow` and the cast and use `data` directly. `settings` is inferred as `Json`, which `parseCompanySettings` accepts as `unknown`. Run `tsc` to confirm.
- Est. lines removed: ~19
- Behavior risk: none
- Confidence: med (not compiled here because the audit is read-only)

### A-21 Nullable-RPC-arg casts at call sites instead of in `database-client.ts`

- Where: availability.ts:58,88,134 (`input.note as string`); server/trusted/portal.ts:239,241; server/trusted/quotes.ts:228-231; server/trusted/quote-links.ts:89,109-110 (dead, A-02)
- Category: defensive-noise
- Severity: low
- Problem: `src/types/database-client.ts` already exists to fix "the generator omits nullable RPC arguments" (for 2 functions), yet 8 other call sites lie to the compiler with `as string`.
- Proposal: add `request_time_off.p_note`, `record_time_off.p_note`, `review_time_off.p_note`, `submit_request_cart.p_phone/p_notes` and `record_quote_delivery.p_message_id/p_error` as `string | null` overrides in database-client.ts, then drop the casts. Use a small generic `Nullable<Fn, Arg>` helper to keep the file short. `trusted/*` uses `#/types/database`, so the admin client needs to switch to `database-client` too.
- Est. lines removed: ~0 net (removes 8 casts; makes them type-checked)
- Behavior risk: none
- Confidence: med

### A-22 Small duplications across server modules

- Where:
  - (a) src/server/trusted/geocode-cache.ts:18-26 and src/server/trusted/optimization-runner.ts:32,101-107: `AdminClient` type + "try create admin client or null", twice.
  - (b) src/integrations/trpc/clients.ts:41-57 `toAddress` and scripts/geocode-backfill.ts:126-133: the same property-row → `AddressInput` mapping.
  - (c) src/server/geo/types.ts:13 `LonLat` vs src/lib/map/geo.ts:7 `LonLat` (optimizer/types.ts already re-exports the lib one); src/server/optimizer/fake.ts:19 `haversine` vs src/components/crm/route.ts:43 `distanceKm`.
  - (d) src/server/weather.ts:56 hard-codes `'51.0447,-114.0719'` = `CALGARY` in lib/map/geo.ts; `600_000` and `8000` are unnamed.
- Category: duplication / readability
- Severity: low
- Proposal:
  - (a) `export function tryCreateSupabaseAdminClient()` plus an `AdminClient` type in supabase-admin.ts.
  - (b) export `addressFromRow` from server/geo/address.ts and use it in both places.
  - (c) have geo/types import `LonLat` from `#/lib/map/geo`. Leave haversine/distanceKm alone unless the crm/route.ts owner consolidates; the mock store is being retired.
  - (d) use `CALGARY` and name the TTL.
- Est. lines removed: ~22
- Behavior risk: none
- Confidence: high

### A-23 Redundant re-validation and leftovers inside `quotes`/`sendQuoteEmail`

- Where: src/server/quote-email.ts:95-100 (re-validates the recipient, token format and tokenId that `deliver` in trpc/quotes.ts:103-114 just produced and validated); src/integrations/trpc/quotes.ts:52 (comment "Resolve main's prospect fallback…" refers to a git branch, not the code)
- Category: defensive-noise / comments
- Severity: low
- Problem: the email sender re-checks values its only caller already validated or generated. The comment is a merge artifact.
- Proposal: drop the three checks (or keep only `quoteRecipient` if the function should stay safe for future callers). Rewrite the comment as "The client's email, else the request contact's; `unavailable` when the linked client is archived or hidden."
- Est. lines removed: ~6
- Behavior risk: low
- Confidence: med

### A-24 Minor verbosity in plan/runner/requests/toast

- Where:
  - src/server/optimizer/plan.ts:213-215 (`new Array<InputStop | undefined>(n).fill(undefined)`) and :302-310 (four `times.get(s.stop_id)` lookups);
  - src/server/trusted/optimization-runner.ts:253 (`const run = inserted` alias) and :280 (`z.infer<typeof optimizerInputs>['routes']` where `OptimizerInputs['routes']` exists);
  - src/integrations/trpc/requests.ts:180-187 (destructures the row only to rebuild the same object for `requestedServices`);
  - src/lib/toast.tsx:59-64 (nested ternary for the icon);
  - src/integrations/trpc/teams.ts:209 (`requireOrgPermission('manageTeam')` beside the existing `manageTeam` const).
- Category: verbosity
- Severity: low
- Proposal:
  - `Array.from<InputStop | undefined>({ length: n })`;
  - `const t = times.get(s.stop_id); return { …, plannedArrival: t?.plannedArrival ?? null, … }`;
  - `select(… inserted: run …)`;
  - `services: requestedServices(row)` with a rest spread to drop the joined keys;
  - `const TONE_ICON = { success: CheckCircle2, warning: TriangleAlert, info: Info }`;
  - use `manageTeam`.
- Est. lines removed: ~15
- Behavior risk: none
- Confidence: high

### A-25 Misplaced or misnamed items (readability)

- Where:
  - instrument.server.mjs:13 `redactInvitationData`: it redacts quote tokens, `token`/`code` query params, any 64-hex string and emails, not only invitation data;
  - src/lib/redaction.test.ts tests that .mjs from `src/lib`, which has no `redaction.ts`;
  - src/integrations/trpc/clients.ts:17 imports `fmtPhone` from `#/components/crm/format`, so a server router depends on a UI module.
- Category: readability
- Severity: low
- Proposal: rename to `redactSensitive` (update the .d.mts and the test). Move the test next to `instrument.server.mjs` or into `src/test/` (agent D). Move `fmtPhone` to `src/lib/phone.ts` and import it from both sides.
- Est. lines removed: 0
- Behavior risk: none
- Confidence: med

## Incidental bugs

None egregious. Related notes, not bugs as such:

- `properties.ts` `toTRPCError` sends raw Postgres messages (table and constraint names) to clients; see A-04.
- `orgTimezone` silently falls back to `America/Edmonton` on a DB error, so a transient failure can shift "today" for orgs in other zones; see A-09.
- `jobs.reorderRoute` can leave a route's stops renumbered to 1000+ if it fails midway; see A-14.

## Checked clean

src/integrations/trpc/init.ts, src/integrations/trpc/errors.ts, src/integrations/trpc/react.ts, src/integrations/trpc/weather.ts, src/integrations/trpc/request-services.ts, src/integrations/trpc/crews.ts (apart from A-05), src/integrations/trpc/serviceAreas.ts (apart from A-01/A-05; its `as unknown as` casts on jsonb RPCs are justified), src/integrations/organization/permissions.ts, src/integrations/organization/organizations.ts, src/integrations/organization/use-role.ts, src/integrations/organization/org-query.ts, src/integrations/tanstack-query/devtools.tsx, src/router.tsx, src/routes/api.trpc.$.tsx, src/lib/supabase/server.ts, src/lib/supabase/client.ts, src/lib/utils.ts, src/server/geo/fake.ts, src/server/geo/nominatim.ts, src/server/geo/address.ts (apart from A-15), src/server/optimizer/inputs.ts, src/server/optimizer/vroom.ts, src/server/optimizer/osrm.ts, src/server/quote-public.ts, src/server/trusted/portal.ts, src/server/trusted/frame-policy.ts, src/server/trusted/supabase-admin.ts, src/server/trusted/quotes.ts, src/server/weather.ts (apart from A-22d), scripts/register-ts.mjs, scripts/geocode-backfill.ts (apart from A-22b), supabase/functions/upload-image/validation.ts, supabase/functions/upload-image/deno.json, prettier.config.js, Dockerfile (apart from A-16), deploy/docker-compose.yml, deploy/Caddyfile, devenv.nix, instrument.server.d.mts (knip false positive: it types the .mjs import in a test)
