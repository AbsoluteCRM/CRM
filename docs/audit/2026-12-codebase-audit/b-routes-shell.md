# Routes + shell UI (agent B)

Scope: src/routes/** (except routeTree.gen.ts and api.trpc), src/components/{crm,layout,landing,calendar,portal,auth}/**, the client hook/model modules in src/integrations/{clients,crews,jobs,quotes,requests,routes,service-areas,services,settings,teams}, src/mocks/** (dead code and labelling only), and src/styles.css. Tests and stories are excluded (agent D).

## Summary

- **Dead code is the biggest lever.** The mock store (`mocks/crm-store.ts`) is mostly dead: only `createOrganization`, `addJob` and a few `useTenant` fields are used outside the file. Two colour modules (`crm/appThemes.ts`, `portal/palettes.ts`) are dead copies of `crm/colors.ts`. There is also scaffold CSS, a set of unused exports in ui/charts/format/route/properties, and a Footer that renders `null`.
- **Copy-paste duplication.** The duplicated pieces are:
  - sign-in and sign-up, which are about 95% the same;
  - two full address-autocomplete modules;
  - an `ok/failed` mutation-to-boolean wrapper written at least 8 times;
  - KPI stat grids, chip/tag inputs and business-hours editors;
  - three `RouteStop` types and two `RouteMap`s;
  - DAY_LABEL, FREQ_LABEL and UNIT_LABEL, the default crew colour (7 or more times), and the token-route headers.
- **The hooks are inconsistent.** Org scoping is done in 4 different ways (useOrgScope, `useActiveOrgId() ?? ''`, `organization?.id ?? ''`, and `organizationId!`). There are also hand-declared enum unions that should come from the generated `Database` types.
- **Route files are too big.** clients.tsx (1337 lines), dashboard.tsx (891), teams.tsx (874) and settings.tsx (764) each hold 5–11 sub-views that belong in components/<domain>/. The React Compiler is on, but useMemo and useCallback still appear in about 8 files.
- **Incidental bugs.** Onboarding throws away everything except the org name, with no sample-data label. The client timeline shows payment amounts without checking `viewRevenue`.
- **Estimated lines removable: about 2,100–2,400** in production code, not counting tests and stories. Roughly 700 of that is the mock store, about 500 is dead modules and CSS, and about 900 is deduplication.

## Findings

### B-01 Mock store is mostly dead code

- **Where:** src/mocks/crm-store.ts:190–428 (helpers), 473–1105 (`actions`); src/mocks/crm-types.ts
- **Category:** dead-code
- **Severity:** high
- **Problem:** I checked every export with grep. The ones with no use outside crm-store.ts are:
  - Helpers: `jobEnd`, `invoiceBalance`, `isOverdue`, `detectConflicts`, `forecastFor`, `WEATHER_LABEL` and `useCrmState`. `memberAvailability`, `AVAILABILITY_LABEL` and `weekdayKey` are used only inside the dead `detectConflicts`. `quoteTotals` is used only by the dead `saveQuote`.
  - Actions: outside the file, only `actions.createOrganization` (onboarding.tsx) and `actions.addJob` (JobFormModal) are used. These 25 have no external use: setActiveOrg, updateOrganization, addClient, updateClient, updateProperty, addClientNote, addRequest, setRequestStatus, saveQuote, scheduleRequest, convertRequest, updateJob, moveJob, setJobStatus, completeJob, recordPayment, saveService, updateService, addCrew, updateCrew, moveMemberToCrew, inviteMember, updateMember, addTimeOff and removeTimeOff. Removing them also strands `logActivity`/`pushActivity`.
  - Types (knip, verified): crm-types `Frequency`, `ServiceUnit`, `ID`, `BillingCycle`, `MemberStatus`, `ClientNote`, `QuoteLine`, `Photo` and `InvoiceStatus`; crm-store `Tenant`, `Availability`, `Conflict`, `WeatherCondition` and `Forecast`.
  - `useTenant` fields still read: `clients`, `propertiesOf`, `services` and `crews` (JobFormModal); `properties` (JobDrawer PropertyNotes); and `clients`, `propertiesOf`, `visibleJobs`, `requests`, `client` and `service` (Header GlobalSearch).
- **Proposal:** Delete the dead actions, helpers and types. Keep `useTenant` with the fields listed above, plus `addJob`. Once B-02 and incidental bug 1 are fixed, `createOrganization` can go too. The seed (crm-seed.ts) can then be cut to the entities those fields read.
- **Est. lines removed:** about 700
- **Behavior risk:** none. Nothing outside the file calls these.
- **Confidence:** high

### B-02 Importers outside mocks that need only a type or a constant

- **Where:**
  - components/crm/DashboardWeather.tsx (imports `type Job`)
  - routes/_authed/dashboard.tsx:73–80 (`weatherJobs()` mapper)
  - src/lib/plans.ts or its equivalent (imports `type Plan`)
  - routes/onboarding.tsx (imports `DEFAULT_HOURS`, `DEFAULT_SERVICES`, `DayHours`, `Weekday` and `actions`)
- **Category:** dead-code
- **Severity:** high
- **Problem:** Of the 7 importers, 4 use the mock module only for a type or a constant:
  - DashboardWeather needs only `date` and `status`. Because it imports the mock `Job` type, dashboard has to remap live rows (skipped/no_show → cancelled) with `weatherJobs()`. WeatherCard counts only assigned and scheduled jobs, so the mapping has no effect.
  - `Plan` is a three-value string union.
  - onboarding can use `DEFAULT_BUSINESS_HOURS`, `Weekday` and `DayHours` from integrations/settings/schema.
- **Proposal:**
  - Type the DashboardWeather prop as `Pick<JobRow, 'date' | 'status'>` and drop `weatherJobs()`.
  - Inline the `Plan` union.
  - Point onboarding at the settings schema.
  - After that, only JobFormModal, JobDrawer and Header import from mocks, and all three show `SampleDataBadge` or `SampleDataNote`, so the labelling rule holds.
- **Est. lines removed:** about 15
- **Behavior risk:** none
- **Confidence:** high

### B-03 Dead duplicate colour modules

- **Where:** components/crm/appThemes.ts (93 lines), components/portal/palettes.ts (51 lines)
- **Category:** dead-code / duplication
- **Severity:** high
- **Problem:** Both files are imported only by their own tests. components/crm/colors.ts holds the same code (`mix`, `rgb`, `luminance`, `contrast`, `textOn`, `APP_THEMES`, `themeFor`, `themeVars`, `themeCss`, `PALETTE_PRESETS`, `samePalette`), and jscpd reports them as clones. Every live importer (AppTheme.tsx, PortalPaletteCard, AppThemePicker, PortalView, dashboard) uses colors.ts.
- **Proposal:** Delete both files. Move their tests to colors.ts, which is agent D's area. Alternatively, split colors.ts along the same lines and delete the copies inside it, but don't keep both.
- **Est. lines removed:** 144
- **Behavior risk:** none
- **Confidence:** high

### B-04 Two address-autocomplete modules

- **Where:**
  - components/portal/AddressAutocomplete.tsx (296 lines)
  - components/address/{AddressAutocomplete.tsx, address.ts, AddressFields.tsx}
  - components/clients/AddressFields.tsx
- **Category:** duplication
- **Severity:** high
- **Problem:** The portal copy re-implements the autocomplete and redefines `AddressParts`, `EMPTY_ADDRESS`, `GeoapifyResult`, `toAddressParts` (which is `fromGeoapify`), `formatAddress` and `COUNTRIES`. jscpd reports clones of 34, 61 and 116 lines. Oddly, the portal's own RequestModal uses components/address, while the staff client screens use the portal copy: AddressFields, ClientAddressModal, PropertyModal, ScheduleVisitForm and routes/_authed/clients.tsx. components/clients/AddressFields duplicates components/address/AddressFields.
- **Proposal:** Keep components/address as the single module, repoint the 5 client importers to it, and delete the portal copy and clients/AddressFields. This needs coordinating with whoever owns components/clients.
- **Est. lines removed:** about 250
- **Behavior risk:** low. Check that both versions handle Geoapify result fields the same way.
- **Confidence:** high

### B-05 Sign-in and sign-up pages are near-identical

- **Where:** routes/sign-in.tsx (131 lines), routes/sign-up.tsx (135 lines)
- **Category:** duplication
- **Severity:** high
- **Problem:** A diff shows they differ only in copy, the auth function called, the navigate target, `autoComplete`, and the password hint.
- **Proposal:** Create one `EmailPasswordAuthPage({ title, submitLabel, action, redirectTo, passwordAutoComplete, hint, altLink })` in components/auth and make each route a few lines that render it.
- **Est. lines removed:** about 110
- **Behavior risk:** low
- **Confidence:** high

### B-06 The `ok/failed` promise-to-boolean wrapper is rewritten 8 or more times

- **Where:**
  - integrations/jobs/jobs.ts:323, crews/crews.ts:192, clients/clients.ts:176 and 221, teams/teams.ts:127, availability.ts:214
  - quotes/quotes.ts:12 (6 uses)
  - routes/_authed/settings.tsx `useSave` 126–141
  - portal public.ts (decide/post)
  - AddClientModal (clients.tsx:479–491) and ServiceModal (443–454), which use try/catch with an "already toasted" comment
- **Category:** duplication
- **Severity:** high
- **Problem:** Each module writes its own `mutateAsync(...).then(() => true, () => false)` (or the try/catch version), because the hooks already toast on error.
- **Proposal:** Export one `succeeded(promise)` (about 3 lines) from integrations/organization/org-query.ts next to `settleList`, and use it everywhere.
- **Est. lines removed:** about 50
- **Behavior risk:** none
- **Confidence:** high

### B-07 Four ways to get the active org in hooks

- **Where:**
  - teams.ts uses `useActiveOrgId() ?? ''`.
  - availability.ts and requests.ts `useNewRequests` use `useOrganization().organization?.id ?? ''`.
  - properties.ts, settings.ts (useCompanySettings, useSettingsOverview, useSettingsMutations) and serviceAreas.ts (4 hooks) use `organizationId!`.
  - The others (clients, crews, jobs, services, routes) use `useOrgScope()`.
- **Category:** readability / defensive-noise
- **Severity:** high
- **Problem:** Readers have to check each pattern for how it behaves before an org is chosen. The `''` and `!` forms rely on `enabled` flags written separately in each hook. `useRequests(organizationId, canView)` takes the org as a parameter, unlike its siblings, and returns a `{ requests }` wrapper that every caller unwraps straight away.
- **Proposal:** Use `useOrgScope()` (`input`, `enabled`) in every hook, and return the query result directly from `useRequests`.
- **Est. lines removed:** about 30
- **Behavior risk:** low
- **Confidence:** high

### B-08 Giant route files mixing many sub-views

- **Where:**
  - routes/_authed/clients.tsx (1337 lines): AddClientModal, ClientProfile, InlineEdit, OverviewTab, AddressCard, PropertiesCard, JobList, InvoicesTab, PaymentModal, NotesTab, TimelineTab
  - teams.tsx (874): PerformanceTab, Stars, MemberProfile, InviteModal
  - dashboard.tsx (891)
  - settings.tsx (764)
- **Category:** readability
- **Severity:** med
- **Problem:** These files are hard to navigate. Sibling components already exist in components/clients and components/team. Small issues inside them:
  - clients.tsx prop-drills `updateClient` to cards that already call `useClientMutations`.
  - In teams.tsx, `canInvite` duplicates `editable`, `copyLink` is a one-line wrapper, and a single `Btn` is wrapped in a fragment.
- **Proposal:** Move each sub-view to components/<domain>/ so the route keeps only the page shell, and fix the small issues listed above. This saves few lines but helps a lot with navigation.
- **Est. lines removed:** about 15 net
- **Behavior risk:** none
- **Confidence:** high

### B-09 Dead exports in crm helpers and hooks

- **Where:**
  - crm/ui.tsx: `statusLabel` and `AvatarStack` (313–340), `useDisclosure` (1013–1022)
  - crm/charts.tsx: `Sparkline` (433–464)
  - crm/format.ts: `diffDays`, `addMonths`, `isWeekend` and `pluralize` are dead; `pad` is used only inside the file
  - crm/route.ts: `depotLonLat` and `DEPOT` are dead; `distanceKm` is used only inside the file
  - integrations/properties.ts: `useProperties`, `usePropertyMutations`, `CreatePropertyInput` and `UpdatePropertyPatch`
  - settings.ts:12: the re-export of `LOGO_TYPES` and `LOGO_MAX_BYTES`
- **Category:** dead-code
- **Severity:** med
- **Problem:** I checked each one with grep, and none has a non-test importer. knip also lists some internal-only exports that are not dead: jobs/model.ts `InvoiceStatus`, `RouteStatus`, `JobService` and `JobInvoice`; settings/schema.ts sub-schemas and `DEFAULT_BRAND_COLOR`; and services.ts `toService`. Those need only their `export` dropped. crews.ts `applyMove` and `applyLead` are used by a story and a test, so keep them.
- **Proposal:** Delete the dead exports. Un-export the internal-only ones.
- **Est. lines removed:** about 140
- **Behavior risk:** none
- **Confidence:** high

### B-10 PhotoTile placeholder branch is dead

- **Where:** components/crm/ui.tsx PhotoTile; JobDrawer `LocalPhoto.hue` and `url: null`
- **Category:** dead-code
- **Severity:** med
- **Problem:** JobDrawer, the only consumer, always passes an object URL. The SVG placeholder branch, the `hue` prop and the nullable url can never be used.
- **Proposal:** Remove the branch and the props.
- **Est. lines removed:** about 35
- **Behavior risk:** none
- **Confidence:** high

### B-11 Scaffold CSS left in styles.css

- **Where:**
  - src/styles.css:10–28 (`--sea-ink`, `--lagoon`, `--palm`, `--sand`, `--foam`, `--surface*`, `--kicker`, `--header-bg`, `--chip-*`, `--link-bg-hover`, `--hero-*`) and the matching `.dark` lines 102–120
  - 293–402: `.prose pre`, `.page-wrap`, `.display-title`, `.island-shell`, `.feature-card`, `.island-kicker`, `.nav-link`, `.rise-in` with `@keyframes rise-in`, `.site-footer`
- **Category:** dead-code
- **Severity:** med
- **Problem:** No .ts or .tsx file uses any of these classes; I checked each with grep. They are leftovers from the create-tsrouter-app starter. `--line` on line 19 is overridden on line 89 in the same `:root`, so line 19 never applies. Some starter rules are still live, and removing them would change visuals: the `@layer base a { color: var(--lagoon-deep) }` link colour and `body::before`/`::after` (radial gradients in lagoon/palm colours). Nothing ever toggles the `.dark` class (no file sets it), so the whole `.dark` block is probably unreachable.
- **Proposal:** Delete the unused classes and keyframes, and the starter-only variables once the live `a` and `body::before` rules use crm tokens or literal values. Decide whether dark mode is planned before deleting `.dark`.
- **Est. lines removed:** about 130
- **Behavior risk:** low for the unused classes. The variables need the live rules repointed first.
- **Confidence:** high for the classes; med for `.dark`

### B-12 Footer component renders null but is still mounted

- **Where:** components/layout/Footer.tsx:1–8, routes/_authed.tsx:36
- **Category:** dead-code / comments
- **Severity:** med
- **Problem:** The default export returns `null` and carries a long explanatory comment, but the layout still imports and renders it.
- **Proposal:** Delete the file and the `<Footer />` line.
- **Est. lines removed:** 10
- **Behavior risk:** none
- **Confidence:** high

### B-13 WeekCalendar's Storybook-only "standalone mode" and mock-routes.ts

- **Where:** components/calendar/WeekCalendar.tsx:23–86, components/calendar/mock-routes.ts
- **Category:** over-modularization / dead-code
- **Severity:** med
- **Problem:** WeekCalendar keeps local edit state, defaults `getWeekRoutes = getMockWeekRoutes`, and takes an `initialDate` prop. All of this exists only for its story; the real route always passes the data. mock-routes.ts mixes the real types (`StopStatus`, `RouteStop`, `StopUpdate`, `DayRoute`) with about 70 lines of fixtures. The week also has two sources of truth: the route's `week` and WeekCalendar's `anchor`, reconciled by the `monday !== loadedWeek` guard. date-fns is used only in calendar/, while the rest of the app uses crm/format.
- **Proposal:**
  - Move the fixtures into the story and rename the file to `types.ts`.
  - Make the data props required and drop the local-edit path.
  - Make the week controlled by the route.
  - Use the crm/format date helpers.
- **Est. lines removed:** about 80
- **Behavior risk:** low (stories need updating)
- **Confidence:** med

### B-14 Three `RouteStop` types, two `DayRoute`s and two RouteMaps

- **Where:**
  - `RouteStop`: crm/route.ts, calendar/mock-routes.ts, integrations/routes/routes.ts
  - `DayRoute`: duplicated in the same modules
  - `RouteMap`: crm/RouteMap.tsx (used by jobs.tsx) and calendar/RouteMap.tsx
- **Category:** duplication
- **Severity:** med
- **Problem:** The same concept has three shapes, and two map wrappers sit over the same `MapView`.
- **Proposal:** Derive one `RouteStop` from the router output in integrations/routes and use it in both UIs. Then merge the two RouteMap wrappers.
- **Est. lines removed:** about 60
- **Behavior risk:** low
- **Confidence:** med

### B-15 Shared constants redeclared

- **Where:**
  - Default crew colour `'#2f7350'`: jobs.tsx:69 `DEFAULT_CREW_COLOR`, calendar.tsx:38, calendar/RouteMap.tsx:8, crm/RouteMap.tsx:24, RouteBuilder.tsx:55, inline in JobDrawer:302 and 547, and dashboard:682
  - `DAY_LABEL`: settings.tsx:315, PortalView.tsx:31, onboarding.tsx:72 (short form)
  - `FREQ_LABEL`: PortalView and services.tsx:71, with different text for biweekly
  - `UNIT_LABEL`: exported from portal/RequestModal.tsx:24 and copied again in services.tsx
  - `PaymentMethod`: clients.tsx:74 and clients.ts:173
- **Category:** duplication
- **Severity:** med
- **Problem:** Each value is defined many times, and the copies have already drifted (the biweekly label).
- **Proposal:** Export one `DEFAULT_CREW_COLOR` (or reuse `DEFAULT_BRAND_COLOR`, settings/schema.ts:123). Put the day, frequency and unit label maps in integrations/services and settings. `UNIT_LABEL` should not live in a modal.
- **Est. lines removed:** about 45
- **Behavior risk:** low. Pick one biweekly label.
- **Confidence:** high

### B-16 Hand-declared enum unions instead of generated types

- **Where:**
  - services/types.ts: `ServiceUnit`, `Frequency`, the precipitation unions
  - quotes.ts:146 `saveLine` frequency, publicQuoteSchema:167
  - quotes.ts `saveLine` and `saveDetails` input types
- **Category:** duplication
- **Severity:** med
- **Problem:** These unions copy `Database['public']['Enums']` (`service_unit`, `service_frequency`, `service_precipitation_*`) and the tRPC input types, so they can drift from the schema.
- **Proposal:** Alias the generated enums and use `inferRouterInputs` for the mutation inputs.
- **Est. lines removed:** about 30
- **Behavior risk:** none
- **Confidence:** high

### B-17 KPI stat-card grid duplicated about 6 times

- **Where:** clients.tsx:218–251, teams.tsx:173–211 and 556–585, settings.tsx:717, the ClientProfile header tiles (clients.tsx:616–646), jobs.tsx:537–561
- **Category:** duplication
- **Severity:** med
- **Problem:** The same label/value/sub-label tile markup is written out in each place.
- **Proposal:** Add a `StatTile` (or `StatGrid` taking an items array) to crm/ui.tsx.
- **Est. lines removed:** about 90
- **Behavior risk:** low
- **Confidence:** high

### B-18 Removable-chip tag input written 4 times; hours editor written twice

- **Where:**
  - Chip input: settings HoursTab service areas (424–480), onboarding areas (325–367), teams certifications (633–685), services equipment (571–606)
  - Hours editor: settings HoursTab (352–388), onboarding step 5 (427–478)
- **Category:** duplication
- **Severity:** med
- **Problem:** Each copy has the same "Enter to add, × to remove, dedupe" logic and markup.
- **Proposal:** Create one `TagInput({ value, onChange, placeholder })` and one `BusinessHoursEditor({ value, onChange })`.
- **Est. lines removed:** about 150
- **Behavior risk:** low
- **Confidence:** high

### B-19 Redundant memoisation under React Compiler

- **Where:**
  - dashboard.tsx: 5 `useMemo` (rows, stats, trend, completedWeekly, breakdown)
  - clients.tsx:140, jobs.tsx:169
  - calendar.tsx:100 `useCallback`
  - WeekCalendar (days, crews), JobFormModal:79, JobDrawer:58 `useCachedRow`, Header:87
- **Category:** verbosity
- **Severity:** med
- **Problem:** The compiler already memoises these values, so the manual hooks and their dependency arrays add only noise.
- **Proposal:** Replace each with a plain expression.
- **Est. lines removed:** about 30
- **Behavior risk:** none
- **Confidence:** high

### B-20 Visit-status predicates and crew-day filters repeated

- **Where:**
  - `status !== 'cancelled' && status !== 'skipped'`: dashboard 225/688/775, JobDrawer 536, jobs.tsx 412/425, calendar.tsx 48 (which also excludes no_show)
  - Crew-day row filter: repeated 3 times
  - `canOptimize`: jobs.tsx:468 and JobDrawer:542
- **Category:** duplication
- **Severity:** med
- **Problem:** One rule is copied across 5 files, and calendar.tsx has already diverged by excluding no_show.
- **Proposal:** Export `isLiveVisit(status)`, `crewDayRows(rows, crewId, date)` and `canOptimize(...)` from jobs/model.ts.
- **Est. lines removed:** about 25
- **Behavior risk:** low (keep calendar's no_show variant explicit)
- **Confidence:** high

### B-21 jobs/model.ts re-implements format.ts date helpers

- **Where:** jobs/model.ts `pad`:130, `rowEnd`:203, `toMin` and `shiftDate` in `detectConflicts`; Header.tsx:226–231 (initials)
- **Category:** duplication
- **Severity:** med
- **Problem:** These duplicate format.ts:
  - `rowEnd` is `endTime`/`fromMinutes`.
  - `toMin` is `toMinutes`, and `shiftDate` is `addDays`.
  - The Header builds initials inline instead of calling `initials`.
  - `detectConflicts` also copies the array on every group push (`groups.set(key, [...])`).
- **Proposal:** Import the format.ts helpers, and push in place with `(groups.get(k) ?? groups.set(k, []).get(k)).push(x)` or a plain if.
- **Est. lines removed:** about 25
- **Behavior risk:** none
- **Confidence:** high

### B-22 Token routes repeat header and head boilerplate; StatusPage unused

- **Where:** routes/accept-invite.tsx, auth.callback.tsx, q/$token.tsx; components/auth/StatusPage; AuthShell
- **Category:** duplication / dead-code
- **Severity:** med
- **Problem:**
  - All three routes set the same no-store, no-referrer and noindex `headers` and `head`.
  - The token regex `/^[a-f0-9]{64}$/` appears 3 times, next to `quoteTokenSchema`.
  - auth.callback renders its own "link expired" markup, while StatusPage's `link-expired` kind and its `title`/`body`/`actions` props are unused. AuthShell's `className` prop is unused.
- **Proposal:**
  - Export `privateTokenRoute = { headers, head }` and spread it into the three routes.
  - Use one token schema.
  - Make auth.callback render `<StatusPage kind="link-expired" />`, and drop the unused props.
- **Est. lines removed:** about 50
- **Behavior risk:** low
- **Confidence:** high

### B-23 `/requests` search params never read

- **Where:** routes/_authed/requests.tsx; Header notifications (`search: { id }`); dashboard "New request" (`search: { new: true }`)
- **Category:** dead-code / readability
- **Severity:** med
- **Problem:** requests.tsx has no `validateSearch`, so both links silently drop their params. It also checks `permissions.includes('manageRequests')` instead of `useRole().can`, unlike the other pages.
- **Proposal:** Either add `validateSearch` and act on the params, or drop the params from the links. Switch the check to `useRole`.
- **Est. lines removed:** about 4
- **Behavior risk:** none if the params are dropped
- **Confidence:** high

### B-24 Settings permissions table hand-maintained apart from `can`

- **Where:** routes/_authed/settings.tsx:554–577
- **Category:** duplication
- **Severity:** med
- **Problem:** The roles × permissions table is typed out by hand, so it will drift from `can` in permissions.ts.
- **Proposal:** Derive each row with `ROLES.map((r) => can[perm](r))`.
- **Est. lines removed:** about 15
- **Behavior risk:** none. It becomes more accurate.
- **Confidence:** high

### B-25 JobDrawer quirks

- **Where:** components/crm/JobDrawer.tsx:206–280; the CompletionTab status title; the duration select (shared with StopUpdateModal)
- **Category:** readability / duplication
- **Severity:** low
- **Problem:**
  - Two consecutive `{tab === 'overview' && ...}` blocks render one tab.
  - The CompletionTab status title is a nested ternary.
  - The `DURATIONS` + `Set` + sort duration options are duplicated with StopUpdateModal.
  - Object URLs are never revoked (see Incidental bugs).
- **Proposal:** Merge the two blocks, replace the ternary with a lookup map, and share a `durationOptions(current)` helper.
- **Est. lines removed:** about 20
- **Behavior risk:** none
- **Confidence:** high

### B-26 ServiceModal repeats `setForm((f) => ({ ...f, k: v }))` about 12 times

- **Where:** routes/_authed/services.tsx (ServiceModal)
- **Category:** verbosity
- **Severity:** low
- **Problem:** The same setter is spelled out for every field. RequestModal:105, StopUpdateModal and AddClientModal already use a `set(key)` helper.
- **Proposal:** Use the same `set(key)` helper here.
- **Est. lines removed:** about 15
- **Behavior risk:** none
- **Confidence:** high

### B-27 Stale copy and leftover scaffold strings

- **Where:** crm/ui.tsx:891 (NoAccess), routes/__root.tsx:74, LandingPage.tsx:892
- **Category:** docs
- **Severity:** low
- **Problem:**
  - NoAccess says "Switch roles from the header to preview other views", but the header has no role switcher.
  - The document title is still `'TanStack Start Starter'`.
  - The landing footer links to `#terms` and `#privacy` behind a TODO.
- **Proposal:** Fix the NoAccess copy and the title. Track the TODO as an issue.
- **Est. lines removed:** 0
- **Behavior risk:** none (copy only)
- **Confidence:** high

### B-28 Section-banner comments and plan-ID references

- **Where:** `// ----` banners in crm/ui.tsx, clients.tsx, dashboard.tsx, teams.tsx and colors.ts; clients.tsx:799 ("D1:")
- **Category:** comments
- **Severity:** low
- **Problem:** The banners stand in for file structure, and the plan ID means nothing to a reader who hasn't seen the plan.
- **Proposal:** Delete them. B-08 removes most of the need.
- **Est. lines removed:** about 40
- **Behavior risk:** none
- **Confidence:** high

### B-29 ResizeObserver width hook duplicated

- **Where:** crm/charts.tsx `useWidth`; RouteStopsGrid `useColumns`
- **Category:** duplication
- **Severity:** low
- **Problem:** Two copies of the same observer hook.
- **Proposal:** Make `useColumns` call one `useElementWidth` and compute columns from the width.
- **Est. lines removed:** about 12
- **Behavior risk:** none
- **Confidence:** high

### B-30 Small verbosity in onboarding, WeatherCard, PageLoading and routes.ts

- **Where:** onboarding.tsx:593–597; WeatherCard 99–101 and 144–151; PageLoading; integrations/routes/routes.ts `generate` and line 364; portal public.queries.ts; public.ts:77
- **Category:** verbosity
- **Severity:** low
- **Problem:**
  - onboarding: `i < shown ? 'opacity-100' : i === shown ? 'opacity-100' : 'opacity-40'` is just `i <= shown`.
  - WeatherCard computes the weekday and the alert twice, and hardcodes "Calgary".
  - PageLoading injects an inline `<style>` keyframes block; it belongs in styles.css, next to `crm-*`.
  - routes.ts: `generate` spreads `{ ...settle }` for no reason, and line 364 re-implements `isActiveRun`.
  - public.queries.ts: `readPublicQuote` and `readPublicMessages` are the same function over different schemas. public.ts:77 re-spells a query key, and `messagePage` uses a magic 50.
- **Proposal:** Make each simplification above. Use one `readJson(schema)` for the two read functions, and a named page-size constant.
- **Est. lines removed:** about 35
- **Behavior risk:** none
- **Confidence:** high

### B-31 Magic values in routes

- **Where:** accept-invite.tsx:98; services.tsx:225
- **Category:** readability
- **Severity:** low
- **Problem:** accept-invite.tsx hardcodes an origin allowlist (`'https://terraformaflow.com'`, `'http://localhost:3000'`), when `SERVER_URL` exists. services.tsx tests `s.name === 'Snow Removal'`, which breaks on rename.
- **Proposal:** Build the allowlist from `env.SERVER_URL` or `window.location.origin`. Base the snow check on a service field, such as its precipitation type.
- **Est. lines removed:** about 2
- **Behavior risk:** low. Check the production origin.
- **Confidence:** med

### B-32 Data access from routes and browser

- **Where:** onboarding.tsx (`supabase.rpc('create_organization')`); teams.ts `useTeamMembers` (browser Supabase query)
- **Category:** sql-layering
- **Severity:** low
- **Problem:** These skip the tRPC layer that every other domain uses.
- **Proposal:** Move both behind procedures. Flagged for agent A.
- **Est. lines removed:** 0
- **Behavior risk:** low
- **Confidence:** med

### B-33 PortalView `toSeasonal` duplicates services' season mapping

- **Where:** components/portal/PortalView.tsx (`toSeasonal`); integrations/services `toService`
- **Category:** duplication
- **Severity:** low
- **Problem:** Two copies of the season mapping.
- **Proposal:** Export the season mapping once and import it in both.
- **Est. lines removed:** about 10
- **Behavior risk:** none
- **Confidence:** med

### B-34 `parseCompanySettings` hand-lists 15 `field()` calls

- **Where:** integrations/settings/schema.ts
- **Category:** verbosity
- **Severity:** low
- **Problem:** Each field is parsed with its own call.
- **Proposal:** Map over the schema's shape entries.
- **Est. lines removed:** about 10
- **Behavior risk:** low
- **Confidence:** med

## Incidental bugs

1. **Onboarding throws away the user's data (med–high).** routes/onboarding.tsx:157–172 sends the address, service areas, team size, services and business hours only to the mock store. Only the org name reaches the database. The "Creating" screen then says it created "N default services" and the other records, and shows no sample-data label, which breaks the CLAUDE.md rule.
2. **Payment amounts are not gated (med).** clients.tsx TimelineTab:1305 shows `money(p.amountCents)` without checking `viewRevenue`, while every other money figure on the page is gated. The server (client-history.ts) returns amounts to any role that can call the procedure, so the server side needs a fix too (agent A).
3. **Minor:**
   - calendar `updateStop` silently drops notes edits for non-managers but still shows the "updated" toast.
   - JobDrawer object URLs for photos are never revoked, so they leak until the page reloads.
   - The `/requests` links lose their search params (see B-23).

## Checked clean

These files are fine as they are: Logo.tsx, PasswordInput.tsx, routes/index.tsx, route-builder.tsx, q/$token.tsx (apart from B-22), portal/$orgSlug.tsx, optimization.ts, logo.ts, OrgAvatar.tsx, SidePanel.tsx, RouteStopCard.tsx, calendar/RouteMap.tsx (apart from B-14 and B-15), StopUpdateModal.tsx (apart from B-25), public.functions.ts, public.schemas.ts, portal/Turnstile.tsx, portal/RequestModal.tsx (apart from `UNIT_LABEL` in B-15), mocks/SampleDataBadge.tsx, and the rest of PortalView.tsx.

**Sample-data labelling:** every live screen that reads mocks shows the label (JobFormModal, JobDrawer PropertyNotes and CompletionTab, Header GlobalSearch). The exception is onboarding (incidental bug 1).
