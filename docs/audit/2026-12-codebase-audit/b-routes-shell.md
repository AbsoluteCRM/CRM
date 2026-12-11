# Routes and shell UI (area B)

Scope: src/routes/** (except routeTree.gen.ts and api.trpc.$.tsx), src/components/{crm,layout,landing,calendar,portal,auth}/**, the client hook and model modules in src/integrations/{clients,crews,jobs,quotes,requests,routes,service-areas,services,settings,teams}/**, src/mocks/** (dead code and labelling only) and src/styles.css. src/hooks/ does not exist. Tests and stories are excluded (area D). Checked at origin/main 1590e2e. The repo was read only.

## Summary

- **Nothing from the previous audit has been fully fixed.** Of 34 findings, 32 are still valid and 2 are partly fixed (B-23, B-25). Several have grown since December 10:
  - The `ok/failed` wrapper (B-06) now has 12 or more copies, plus two try/catch variants.
  - The mock store (B-01) is deader than before. Header no longer imports it, and onboarding no longer calls `actions.createOrganization`. Only `actions.addJob`, five `useTenant` fields and three onboarding constants are still used.
  - Pluralization (B-35, new) is hand-rolled in about 25 places, while `format.pluralize` is dead.
- **Dead code is still the biggest lever, at about 1,300 lines.** It is made up of:
  - the mock store and seed (about 700 lines);
  - the dead colour modules `crm/appThemes.ts` and `portal/palettes.ts`;
  - the scaffold CSS (about 130 lines);
  - the Footer that renders `null`;
  - the dead exports in ui, charts, format, route and properties;
  - the Storybook-only standalone mode of WeekCalendar;
  - the demo-only "Schedule a job" modal (B-58, new), which is the main reason the mock store is still alive.
- **Duplication is the next lever, at about 1,000 lines.** It covers:
  - two address-autocomplete stacks;
  - sign-in and sign-up;
  - the KPI grids;
  - the chip and hours editors;
  - three `RouteStop` types;
  - the label maps: FREQ_LABEL now has four copies with two different wordings, "Bi-weekly" and "Every 2 weeks";
  - the dirty-state reporting effect, written 5 times (B-36, new);
  - the mutation toast-option factories, written 5 times (B-38, new);
  - the chart gridlines (B-44, new).
- **React under the React Compiler.** Manual `useMemo` and `useCallback` remain in 8 files, and settings.tsx added three more `useCallback`s. Refs are written during render in JobDrawer, Turnstile and settings.ts (B-37, new). auth.callback and accept-invite sync state in effects (B-54, new).
- **Consistency.** The hooks still scope the active org in 4 ways (B-07). Some components read `import.meta.env` directly, though src/env.ts already declares those keys (B-52, new). mocks/README.md is badly stale and tells readers that live screens are still demo (B-53, new).
- **The route files are still too big.** They are clients.tsx (1,363 lines), dashboard.tsx (883), teams.tsx (874) and settings.tsx (834).
- **Incidental bugs.** The onboarding data-loss bug is fixed. The client timeline still shows payment amounts to roles without `viewRevenue`. The landing page's "Book a demo" form reports success but sends nothing. accept-invite blocks sign-up on any origin other than one hardcoded domain and localhost.
- **Estimated lines removable: about 2,600–2,900** in production code, excluding tests and stories. That is about 1,300 dead, about 1,000 deduplication and about 400 verbosity.

## Status of previous findings

| ID    | Title                                                     | Status       | Note                                                                                                                                                                                                                                                                     |
| ----- | --------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B-01  | Mock store is mostly dead code                            | still valid  | It is worse than before. `actions.createOrganization` is now dead too, since onboarding uses `persistOnboarding`, and Header no longer imports mocks. The only live uses are `actions.addJob`, `useTenant` (5 fields), `SampleDataBadge` and three onboarding constants. |
| B-02  | Importers outside mocks that need only a type or constant | still valid  | The importers are the same, apart from Header. `DEFAULT_SERVICES` and `DEFAULT_HOURS` are real onboarding defaults that live in mocks/crm-seed.ts. The mock `DEFAULT_HOURS` differs from `DEFAULT_BUSINESS_HOURS`, so swapping one for the other is a behaviour change.  |
| B-03  | Dead duplicate colour modules                             | still valid  | appThemes.ts and palettes.ts are still imported only by their own tests, and jscpd still flags the clones against colors.ts.                                                                                                                                             |
| B-04  | Two address-autocomplete modules                          | still valid  | The two stacks now cross over. The public portal (RequestModal) uses components/address, while 5 internal screens import `EMPTY_ADDRESS` and `AddressParts` from components/portal/AddressAutocomplete.                                                                  |
| B-05  | Sign-in and sign-up near-identical                        | still valid  | jscpd still finds 5 clones.                                                                                                                                                                                                                                              |
| B-06  | `ok/failed` wrapper rewritten                             | still valid  | It has grown to 12 or more copies, plus try/catch variants in inline-save.ts (`saveThenNotify`) and AddClientModal.                                                                                                                                                      |
| B-07  | Four ways to get the active org in hooks                  | still valid  | Unchanged.                                                                                                                                                                                                                                                               |
| B-08  | Giant route files                                         | still valid  | clients.tsx grew from 1,337 to 1,363 lines and settings.tsx from 764 to 834.                                                                                                                                                                                             |
| B-09  | Dead exports in crm helpers and hooks                     | still valid  | Line numbers updated. onboarding-persist.ts adds one more needless export.                                                                                                                                                                                               |
| B-10  | PhotoTile placeholder branch dead                         | still valid  | Unchanged.                                                                                                                                                                                                                                                               |
| B-11  | Scaffold CSS in styles.css                                | still valid  | Lines moved to 10–28, `.dark` 101–120, and the classes at 300–410.                                                                                                                                                                                                       |
| B-12  | Footer renders null but is mounted                        | still valid  | Unchanged.                                                                                                                                                                                                                                                               |
| B-13  | WeekCalendar standalone mode and mock-routes.ts           | still valid  | The only production caller (calendar.tsx:167) always passes `getWeekRoutes` and `onUpdateStop`.                                                                                                                                                                          |
| B-14  | Three `RouteStop` types                                   | still valid  | Unchanged.                                                                                                                                                                                                                                                               |
| B-15  | Shared constants redeclared                               | still valid  | It has grown. FREQ_LABEL now has 4 copies with 2 wordings, UNIT_LABEL has 2 identical copies, and DAY_LABEL has 3 (PortalView added one). The `'#2f7350'` colour appears 9 or more times.                                                                                |
| B-16  | Hand-declared enum unions                                 | still valid  | onboarding-persist.ts adds another copy.                                                                                                                                                                                                                                 |
| B-17  | KPI stat grid duplicated                                  | still valid  | Unchanged.                                                                                                                                                                                                                                                               |
| B-18  | Chip input and hours editor duplicated                    | still valid  | services.tsx:575–620 is a 5th chip input.                                                                                                                                                                                                                                |
| B-19  | Redundant memoisation under the React Compiler            | still valid  | settings.tsx:80–91 adds three `useCallback`s.                                                                                                                                                                                                                            |
| B-20  | Visit-status predicates repeated                          | still valid  | Unchanged.                                                                                                                                                                                                                                                               |
| B-21  | jobs/model.ts re-implements format helpers                | still valid  | Header's inline initials (204–209) remain too.                                                                                                                                                                                                                           |
| B-22  | Token-route boilerplate; StatusPage unused                | still valid  | StatusPage's `link-expired` kind and its `title`, `body` and `actions` props, and AuthShell's `className`, are still unused. auth.callback still hand-renders unstyled markup.                                                                                           |
| B-23  | `/requests` search params never read                      | partly fixed | requests.tsx now has `validateSearch({ id })`. It still checks `permissions.includes('manageRequests')` instead of using `useRole().can`, and it hand-rolls the org loading, error and no-org states (lines 35–55).                                                      |
| B-24  | Settings permissions table hand-maintained                | still valid  | It is now at settings.tsx:624–647.                                                                                                                                                                                                                                       |
| B-25  | JobDrawer quirks                                          | partly fixed | The duplicate overview is gone and object URLs are now revoked. The nested ternaries (208–212, 766–774) remain, and so does the DURATIONS list duplicated with StopUpdateModal (jscpd).                                                                                  |
| B-26  | ServiceModal repeats `setForm`                            | still valid  | There are 13 copies at services.tsx:451–690.                                                                                                                                                                                                                             |
| B-27  | Stale copy and scaffold strings                           | still valid  | NoAccess still says "Switch roles from the header". `__root` title is still 'TanStack Start Starter'. The landing TODO is still at 892.                                                                                                                                  |
| B-28  | Section banners and plan-ID comments                      | still valid  | `// D1:` is at clients.tsx:816.                                                                                                                                                                                                                                          |
| B-29  | ResizeObserver width hook duplicated                      | still valid  | The two copies are charts.tsx:19–33 and RouteStopsGrid.tsx:12–25.                                                                                                                                                                                                        |
| B-30  | Small verbosity in onboarding, WeatherCard, PageLoading   | still valid  | onboarding is now at 587–591, the PageLoading `<style>` at 31, and the magic 50 at public.schemas.ts:62.                                                                                                                                                                 |
| B-31  | Magic values in routes                                    | still valid  | accept-invite.tsx:98–101 and services.tsx:225. See also incidental bug 4.                                                                                                                                                                                                |
| B-32  | Data access from routes and browser                       | still valid  | onboarding.tsx:129–145 and teams.ts:114–132.                                                                                                                                                                                                                             |
| B-33  | PortalView `toSeasonal` duplicate                         | still valid  | It is at PortalView.tsx:41–47.                                                                                                                                                                                                                                           |
| B-34  | `parseCompanySettings` hand-lists fields                  | still valid  | It is at schema.ts:209–227.                                                                                                                                                                                                                                              |
| Bug 1 | Onboarding discards data                                  | fixed        | `persistOnboarding` now saves the address, hours, areas and services.                                                                                                                                                                                                    |
| Bug 2 | Timeline payment amount not gated                         | still valid  | It is at clients.tsx:1324.                                                                                                                                                                                                                                               |
| Bug 3 | Minor items (calendar notes, object URLs, `/requests`)    | mostly fixed | Calendar notes are now read-only for non-managers (`canEditNotes={manage}`) and JobDrawer revokes its URLs. `/requests` is partly fixed (B-23).                                                                                                                          |

## Findings

### B-01 The mock store is mostly dead code

- **Where:** mocks/crm-store.ts (1,106 lines), mocks/crm-seed.ts (1,592), mocks/crm-types.ts (280)
- **Category:** dead-code
- **Severity:** high
- **Problem:** These are the only live importers left outside mocks/:
  - JobFormModal.tsx:4–5 uses `actions.addJob`, `useTenant` (for `clients`, `propertiesOf`, `services` and `crews`) and `SampleDataNote`.
  - JobDrawer.tsx:29–30 uses `useTenant().properties` and `SampleDataBadge`.
  - onboarding.tsx:31 and 36 use `DEFAULT_HOURS`, `DEFAULT_SERVICES`, `DayHours` and `Weekday`.
  - dashboard.tsx:54, DashboardWeather.tsx:13 and plans.ts:1 import types only.

  `actions.createOrganization` is now dead, as are `useCrmState` (crm-store.ts:72), `jobEnd`, `invoiceBalance`, `isOverdue`, `quoteTotals`, `weekdayKey`, `memberAvailability`, `AVAILABILITY_LABEL`, `detectConflicts`, `forecastFor` and `WEATHER_LABEL` (crm-store.ts:190–418, per knip). The same goes for 9 type exports in crm-types.ts and nearly all of the action bodies (crm-store.ts:473–1105).

- **Proposal:** Do B-02 and B-58 first. Then the store shrinks to nothing and the folder can go, as its README already says.
- **Est. lines removed:** about 750 now. About 2,900 once B-58 lands and the seed goes.
- **Behaviour risk:** none for the dead exports. B-58 decides the rest.
- **Confidence:** high

### B-02 Importers that need only a type or a constant

- **Where:**
  - dashboard.tsx:54 and DashboardWeather.tsx:13 (`type Job`, which only feeds `weatherJobs()` at dashboard.tsx:75–81)
  - crm/plans.ts:1 (`type Plan`)
  - onboarding.tsx:31 and 36
- **Category:** consistency / dead-code
- **Severity:** med
- **Problem:** The dashboard and weather card import a mock `Job` type only to shape live rows. Onboarding takes its real defaults from mocks/crm-seed.ts:63 (`DEFAULT_SERVICES`) and from mock `DEFAULT_HOURS` and `Weekday`. Meanwhile, integrations/settings/schema.ts exports `Weekday`, `DayHours` and `DEFAULT_BUSINESS_HOURS`.
- **Proposal:**
  - Declare the 4-field shape that `weatherJobs` needs locally.
  - Move `Plan` into plans.ts.
  - Import `Weekday` and `DayHours` from settings/schema.
  - Move `DEFAULT_SERVICES` and the onboarding hours to `integrations/settings/defaults.ts`. Don't swap in `DEFAULT_BUSINESS_HOURS`: the mock hours are Mon–Fri 07–18, Sat 08–14 and Sun closed, while the schema's are 08–17 every day.
- **Est. lines removed:** about 15
- **Behaviour risk:** none if the onboarding hours are kept as they are. Med if they are unified.
- **Confidence:** high

### B-03 Dead duplicate colour modules

- **Where:** crm/appThemes.ts (93 lines), portal/palettes.ts (51); jscpd clones against crm/colors.ts 5–14, 49–66, 87–107 and 117–138
- **Category:** dead-code / duplication
- **Severity:** med
- **Problem:** Each module is imported only by its own test.
- **Proposal:** Delete both modules and their tests.
- **Est. lines removed:** 144 (plus tests)
- **Behaviour risk:** none
- **Confidence:** high

### B-04 Two address-autocomplete stacks

- **Where:** components/portal/AddressAutocomplete.tsx (296 lines) vs components/address/{AddressAutocomplete,AddressFields,address}.ts(x); clients/AddressFields.tsx 148–159 vs address/AddressFields.tsx 72–83
- **Category:** duplication
- **Severity:** high
- **Problem:** jscpd reports 3 large clones: 9–42/83–120, 42–102/120–181 and 102–217/181–296. The names are now backwards. The public portal (RequestModal.tsx:16–22) uses `components/address`, while 5 internal screens import from `components/portal/AddressAutocomplete`: clients.tsx:31, ScheduleVisitForm:17, PropertyModal:5–7, ClientAddressModal:5–10 and clients/AddressFields:2–3. knip lists `GEOAPIFY_API_KEY` and `COUNTRIES` as unused exports.
- **Proposal:** Keep `components/address`, repoint the 5 importers, and delete `portal/AddressAutocomplete.tsx` and `clients/AddressFields.tsx`.
- **Est. lines removed:** about 250
- **Behaviour risk:** low. Diff the two `parse` and `format` helpers first.
- **Confidence:** high

### B-05 Sign-in and sign-up are near-identical

- **Where:** routes/sign-in.tsx (131 lines) and sign-up.tsx (135); jscpd clones 1–10, 16–29, 35–75, 95–107 and 111–124
- **Category:** duplication
- **Severity:** med
- **Problem:** The two files differ only in the following:
  - the auth call (`signInWithPassword` or `signUpWithPassword`);
  - the redirect: sign-in goes to `/dashboard` and sign-up to `/`;
  - the copy: title, subtitle, email label, password hint and `autoComplete`.
- **Proposal:** Build one `PasswordAuthPage({ mode })` and make both routes one-line wrappers around it, or table the per-mode copy.
- **Est. lines removed:** about 110
- **Behaviour risk:** none
- **Confidence:** high

### B-06 The `ok/failed` promise-to-boolean wrapper is rewritten 12 or more times

- **Where:**
  - crews.ts:197–201, jobs.ts:73–77, clients.ts:176–179 and 222–226, teams.ts:208–209, availability.ts:296–297
  - quotes.ts:12–13, then `.then(refresh).then(ok, failed)` 7 times
  - settings.tsx `useSave` 168–183, public.ts:312–320
  - try/catch variants: inline-save.ts `saveThenNotify`, clients.tsx:486–498
- **Category:** duplication
- **Severity:** med
- **Problem:** Every hook module redefines `const ok = () => true; const failed = () => false` (or the same thing inline) so that a mutation returns `Promise<boolean>`.
- **Proposal:** Add a single `settled(promise): Promise<boolean>` (or `asBoolean`) beside `settleList` in org-query.ts and use it everywhere. Fold `saveThenNotify` into it as an option.
- **Est. lines removed:** about 60
- **Behaviour risk:** none
- **Confidence:** high

### B-07 Four ways to get the active org in hooks

- **Where:**
  - teams.ts `useActiveOrgId() ?? ''`
  - availability.ts and requests.ts `organization?.id ?? ''`
  - properties.ts, settings.ts (3 hooks) and serviceAreas.ts (4 hooks) `organizationId!`
  - `useOrgScope` and `settleList` elsewhere
  - `useRequests(orgId, canView)`, which returns a `{ requests }` wrapper (callers at requests.tsx:22 and dashboard.tsx:198–201)
- **Category:** consistency
- **Severity:** med
- **Problem:** The same "query only when there is an org" logic is written in 4 styles, two of which pass `''` or a non-null-asserted id into `queryOptions`.
- **Proposal:** Use `useOrgScope` everywhere and return the query itself, not a wrapper object.
- **Est. lines removed:** about 30
- **Behaviour risk:** low
- **Confidence:** high

### B-08 Giant route files that mix many sub-views

- **Where:** clients.tsx (1,363 lines), dashboard.tsx (883), teams.tsx (874), settings.tsx (834)
- **Category:** over-modularization (inverse) / readability
- **Severity:** med
- **Problem:** Each file holds 5–11 sub-views:
  - clients has ClientProfile, NotesTab, InvoicesTab, TimelineTab and others;
  - teams has MemberProfile and its tabs;
  - settings has its tabs.

  There are also some smaller issues:
  - clients.tsx prop-drills `updateClient` to NotesTab, although ClientProfile already calls `useClientMutations` at 595.
  - teams.tsx: `canInvite` (88–89) duplicates `editable`, `copyLink` (755–757) is a wrapper around one call, and fragments wrap a single child at 163–169 and 786–790.

- **Proposal:** Move the sub-views to components/{clients,team,settings}/ and drop the drilled prop and the wrappers.
- **Est. lines removed:** about 20 net (the rest is moves)
- **Behaviour risk:** none
- **Confidence:** high

### B-09 Dead exports in crm helpers and hooks

- **Where:**
  - ui.tsx: `statusLabel` 276, `AvatarStack` 313 (and Avatar's `ring` prop, used only by it), `useDisclosure` 1078
  - charts.tsx: `Sparkline` 433
  - format.ts: `diffDays` 53, `addMonths` 83, `isWeekend` 90, `pluralize` 185; `pad` is exported but only used internally
  - route.ts: `DEPOT` 35, `depotLonLat` 38; `distanceKm` is used internally only
  - properties.ts: `useProperties` 21, `usePropertyMutations` 31, and the `CreatePropertyInput` and `UpdatePropertyPatch` types
  - settings.ts:12: re-export of `LOGO_TYPES` and `LOGO_MAX_BYTES`
  - internal-only exports: model.ts `InvoiceStatus`, `RouteStatus`, `JobService`, `JobInvoice`; schema.ts sub-schemas and `DEFAULT_BRAND_COLOR`; services.ts `toService`; logo.ts `isPublicLogo`; onboarding-persist.ts `OnboardingServiceInput`
- **Category:** dead-code
- **Severity:** med
- **Problem:** knip lists these, and I confirmed each with rg.
- **Proposal:** Delete the dead ones and un-export the internal ones. Before deleting `pluralize` and `diffDays`, see B-35 and B-59, which should use them instead.
- **Est. lines removed:** about 140
- **Behaviour risk:** none
- **Confidence:** high

### B-10 PhotoTile placeholder branch is dead

- **Where:** ui.tsx PhotoTile at about 986–1056; JobDrawer `LocalPhoto` type `url: string | null` and `hue`, and the guards `if (gone?.url)` at 694 and `p.url &&` at 702
- **Category:** dead-code / defensive noise
- **Severity:** low
- **Problem:** JobDrawer, the only consumer, always passes an object URL.
- **Proposal:** Make `url` required. Drop the SVG branch, `hue` and the guards.
- **Est. lines removed:** about 35
- **Behaviour risk:** none
- **Confidence:** high

### B-11 Scaffold CSS left in styles.css

- **Where:** styles.css:10–28 (`--sea-ink`, `--lagoon*`, `--palm`, `--sand`, `--foam`, `--surface*`, `--kicker`, `--header-bg`, `--chip-*`, `--link-bg-hover`, `--hero-*`), the `.dark` block at 101–120, and classes at 300–410 (`.page-wrap`, `.display-title`, `.island-shell`, `.feature-card`, `.island-kicker`, `.nav-link`, `.rise-in` with its keyframes, `.site-footer`)
- **Category:** dead-code
- **Severity:** med
- **Problem:** No TS or TSX file uses these classes; I re-checked each with rg. Three rules still use the scaffold variables: `body` (203–224: `color: var(--sea-ink)` and a background from `--hero-a`, `--hero-b`, `--sand`, `--foam`), the base link colour `a` (`var(--lagoon-deep)`, 265) and `code` (`var(--surface-strong)`, 279). `body::before` uses only rgba literals. Nothing sets `.dark`. (Corrected after review.)
- **Proposal:** Delete the classes. Repoint `body`, `a` and `code` to crm tokens with the same computed values (or keep the few variables they need), then delete the rest. Decide whether dark mode is planned before removing `.dark`.
- **Est. lines removed:** about 130
- **Behaviour risk:** low for the classes. The three live rules (`body`, `a`, `code`) need repointing first, or the page text colour and background change.
- **Confidence:** high

### B-12 Footer renders null but is still mounted

- **Where:** layout/Footer.tsx:1–8; _authed.tsx:7 and 36
- **Category:** dead-code / comments
- **Severity:** low
- **Problem:** The default `Footer` export is a no-op component with an explanatory comment, and the layout still mounts it. The same file also exports the live `AppFooter`, which `PageShell` renders on every page.
- **Proposal:** Delete only the default `Footer` export and its comment (Footer.tsx:1–9) and the two lines in the layout. Keep `AppFooter`. (Corrected after review: the file is not wholly dead.)
- **Est. lines removed:** 10
- **Behaviour risk:** none
- **Confidence:** high

### B-13 WeekCalendar's Storybook-only standalone mode, and mock-routes.ts

- **Where:** calendar/WeekCalendar.tsx:23–89 (`getWeekRoutes = getMockWeekRoutes`, `localEdits`, `initialDate`, the `as StopUpdate | undefined` cast at 68); calendar/mock-routes.ts:36–107
- **Category:** dead-code / over-modularization
- **Severity:** med
- **Problem:** The real caller (calendar.tsx:167) always passes `getWeekRoutes` and `onUpdateStop`, so the 25-line local-edit branch and the mock default exist only for stories. mock-routes.ts mixes the production types (`RouteStop`, `StopUpdate`, `DayRoute` and `StopStatus`, imported by 6 production files) with 70 lines of fixtures.
- **Proposal:** Move the types to `calendar/types.ts` and the fixtures to the story. Make `getWeekRoutes` and `onUpdateStop` required, and delete `localEdits`.
- **Est. lines removed:** about 95 (production)
- **Behaviour risk:** none in the app. The stories need fixtures.
- **Confidence:** high

### B-14 Three `RouteStop` types, two `DayRoute`s and two RouteMaps

- **Where:** crm/route.ts:63, calendar/mock-routes.ts:7, integrations/routes/routes.ts:13; crm/RouteMap.tsx vs calendar/RouteMap.tsx
- **Category:** duplication
- **Severity:** med
- **Problem:** Three types describe the same thing, and two map wrappers sit over the same MapView.
- **Proposal:** Use one stop type and one RouteMap. calendar/RouteMap (68 lines) is a subset of crm/RouteMap.
- **Est. lines removed:** about 60
- **Behaviour risk:** low
- **Confidence:** med

### B-15 Shared constants redeclared

- **Where:**
  - default crew colour `'#2f7350'`: jobs.tsx:69, calendar.tsx:38, JobDrawer 323 and 568, dashboard 674, crm/RouteMap.tsx:24, calendar/RouteMap.tsx:6, the charts defaults (×3), schema.ts:123
  - unassigned colour `'#a3ab9c'`: calendar.tsx:37, JobDrawer:263, charts `OTHER_COLOR`
  - FREQ_LABEL: services.tsx:70 ("Bi-weekly"), PortalView.tsx:24, QuoteEditor.tsx:55 and PublicQuote.tsx:111 (all three "Every 2 weeks")
  - UNIT_LABEL: services.tsx:60 and RequestModal.tsx:24 (identical)
  - DAY_LABEL: settings.tsx:368, onboarding.tsx:61, PortalView.tsx:31
  - `PaymentMethod`: clients.tsx:79 vs clients.ts:174
  - `['admin','dispatcher','worker'] as const`: teams.tsx 619 and 838
- **Category:** duplication / consistency
- **Severity:** med
- **Problem:** The same constants are redeclared, and the copies have already drifted. Staff see "Bi-weekly" on /services, while customers and quotes see "Every 2 weeks".
- **Proposal:**
  - Export `FREQUENCY_LABEL` and `UNIT_LABEL` from integrations/services/types.ts.
  - Export `WEEKDAY_LABEL` (long and short) from settings/schema.ts.
  - Export `DEFAULT_CREW_COLOR` and `UNASSIGNED_COLOR` from crm/colors.ts.
  - Pick one wording for biweekly.
- **Est. lines removed:** about 70
- **Behaviour risk:** low. It changes one label's wording.
- **Confidence:** high

### B-16 Hand-declared enum unions instead of generated types

- **Where:** services/types.ts:7–9 and 23–24; quotes.ts:146; onboarding-persist.ts:6, 11 and 14–15 (new copy)
- **Category:** consistency
- **Severity:** low
- **Problem:** The `frequency`, `unit` and `precipitation_*` unions are retyped by hand.
- **Proposal:** Use `Database['public']['Enums'][...]`.
- **Est. lines removed:** about 30
- **Behaviour risk:** none
- **Confidence:** high

### B-17 KPI stat-card grid duplicated about 6 times

- **Where:** clients.tsx:225–258, ClientProfile 624–654, teams.tsx 173–211 and 556–585, jobs.tsx 539–563, settings SecurityTab
- **Category:** duplication
- **Severity:** med
- **Problem:** The same grid of label, value and sub is written 6 times.
- **Proposal:** Write one `<StatGrid items>` in ui.tsx.
- **Est. lines removed:** about 90
- **Behaviour risk:** none
- **Confidence:** high

### B-18 Chip/tag input written 5 times; hours editor written twice

- **Where:**
  - chip inputs: settings.tsx areas 487–543, onboarding.tsx areas 341–396, teams.tsx certifications 633–685, services.tsx equipment 575–620 and `addEquip` 435–440
  - hours editors: settings.tsx 414–451, onboarding.tsx 421–473
- **Category:** duplication
- **Severity:** med
- **Problem:** The same removable-chip input appears 5 times, and the hours editor twice.
- **Proposal:** Write `<ChipInput value onChange placeholder>` and `<HoursEditor>`.
- **Est. lines removed:** about 180
- **Behaviour risk:** low. The Enter and comma key handling differs slightly between copies.
- **Confidence:** high

### B-19 Redundant memoisation under the React Compiler

- **Where:** dashboard.tsx 204, 206, 295, 321, 336; clients.tsx:147; jobs.tsx:171; calendar.tsx:100 (`useCallback`); JobFormModal:79; JobDrawer:60 (`useCachedRow`); Header:110; settings.tsx:80–91 (three `useCallback` dirty setters, new); WeekCalendar.tsx:59 and 96
- **Category:** react
- **Severity:** low
- **Problem:** The React Compiler already memoises these.
- **Proposal:** Remove them. In settings.tsx, replace the three setters with one `setDirty(key)(value)` (see B-36).
- **Est. lines removed:** about 40
- **Behaviour risk:** none
- **Confidence:** high

### B-20 Visit-status predicates and crew-day filters repeated

- **Where:**
  - dashboard.tsx 221, 680–681, 767
  - jobs.tsx 410–416 and 423–428 (the same crew-day filter twice in one function), 189 and 197–198 ('missed')
  - JobDrawer 553–559 and 563–567 vs jobs.tsx 470–474 (`canOptimize`)
  - calendar.tsx `onRoute` 47–48
- **Category:** duplication
- **Severity:** low
- **Problem:** The same status predicates and crew-day filters are spelled out in several places.
- **Proposal:** Export `isOnRoute`, `isMissed`, `canOptimize` and `crewDayStops` from integrations/jobs/model.ts.
- **Est. lines removed:** about 25
- **Behaviour risk:** low. calendar's `onRoute` also excludes `no_show`, so check whether jobs.tsx should too.
- **Confidence:** high

### B-21 jobs/model.ts re-implements format.ts helpers

- **Where:**
  - model.ts: `pad` 132, `shiftDate` 174 (same as `addDays`), `rowEnd` 205 (same as `endTime`), `toMin` in detectConflicts at 242 (same as `toMinutes`), spreads at 250 and 259–264
  - Header.tsx:204–209: inline initials, while `format.initials` exists
- **Category:** duplication
- **Severity:** low
- **Problem:** These re-implement helpers that format.ts already provides.
- **Proposal:** Import the helpers from format.ts.
- **Est. lines removed:** about 25
- **Behaviour risk:** none
- **Confidence:** high

### B-22 Token routes repeat header and head boilerplate; StatusPage options unused

- **Where:**
  - accept-invite.tsx:10–27, auth.callback.tsx:6–25, q/$token.tsx:7–18
  - the token regex at accept-invite:12 and auth.callback:8, alongside `quoteTokenSchema` (public.schemas.ts:5)
  - auth.callback.tsx:64–85 (hand-rolled, unstyled markup)
  - StatusPage.tsx:22–27 and 39–50; AuthShell.tsx:34
- **Category:** duplication / dead-code
- **Severity:** med
- **Problem:**
  - The three routes repeat the same no-store, no-referrer and noindex headers and meta tags.
  - The same 64-hex regex is written 3 times.
  - auth.callback renders a bare `<main>` with no design-system styling.
  - Meanwhile StatusPage's `link-expired` kind and its `title`, `body` and `actions` props are never used, and nor is AuthShell's `className`.
- **Proposal:**
  - Export `privateRoute = { headers, head }` and one `tokenSchema`.
  - Render `<StatusPage kind="link-expired" body=… actions=…>` in auth.callback.
  - Drop whatever props stay unused.
- **Est. lines removed:** about 50
- **Behaviour risk:** low (visual only, for auth.callback)
- **Confidence:** high

### B-23 /requests route (partly fixed)

- **Where:** requests.tsx:21 and 35–55
- **Category:** consistency
- **Severity:** low
- **Problem:** The search params are now validated. The page still checks `permissions.includes('manageRequests')` instead of `useRole().can`, and it hand-rolls loading, error and no-org states that PageShell already handles elsewhere.
- **Proposal:** Use `useRole().can` and PageShell's `allowed` and states.
- **Est. lines removed:** about 15
- **Behaviour risk:** low
- **Confidence:** med

### B-24 The settings permissions table is maintained by hand, apart from `can`

- **Where:** settings.tsx:624–647 (`PERMISSIONS`, `ROLES`)
- **Category:** duplication
- **Severity:** low
- **Problem:** The table restates the role matrix in permissions.ts, so the two can drift.
- **Proposal:** Derive the ticks from `can(role, permission)`.
- **Est. lines removed:** about 15
- **Behaviour risk:** low
- **Confidence:** med

### B-25 JobDrawer quirks (partly fixed)

- **Where:** JobDrawer.tsx 208–212 (invoice badge), 766–774 (CompletionTab title), 54 and 494–500 (DURATIONS plus a Set/sort), which jscpd matches to StopUpdateModal.tsx:16 and 125–135
- **Category:** readability / duplication
- **Severity:** low
- **Problem:** Two nested ternaries remain, and the duration-options builder appears twice.
- **Proposal:** Use lookup maps for the badge and title. Export `durationOptions(current)` once.
- **Est. lines removed:** about 15
- **Behaviour risk:** none
- **Confidence:** high

### B-26 ServiceModal repeats `setForm((f) => ({ ...f, k: v }))` 13 times

- **Where:** services.tsx:451–690; jscpd also flags the two month selects 649–660 and 666–677
- **Category:** verbosity
- **Severity:** low
- **Problem:** Every field updates the form with the same spread.
- **Proposal:** Add `const set = (k) => (v) => setForm(f => ({ ...f, [k]: v }))`, as StopUpdateModal does, and a `<MonthSelect>`.
- **Est. lines removed:** about 35
- **Behaviour risk:** none
- **Confidence:** high

### B-27 Stale copy and leftover scaffold strings

- **Where:** ui.tsx NoAccess ("Switch roles from the header…"); __root.tsx title 'TanStack Start Starter'; LandingPage.tsx:892 TODO and the `#terms`/`#privacy` links
- **Category:** readability
- **Severity:** low
- **Problem:** The role switcher no longer exists, and the page title is the starter's.
- **Proposal:** Fix the copy and set the app title.
- **Est. lines removed:** 0
- **Behaviour risk:** none
- **Confidence:** high

### B-28 Section-banner comments and plan-ID references

- **Where:** clients.tsx 443–445 and 578–580; dashboard 180–182 and 751–753; teams 340–342 and 494–496; ui.tsx (many); colors.ts 45–47 and 113–115; `// D1:` at clients.tsx:816
- **Category:** over-commenting
- **Severity:** low
- **Problem:** The banners stand in for file structure, and the plan ID means nothing to a reader who hasn't seen the plan.
- **Proposal:** Delete them. B-08 removes most of the need.
- **Est. lines removed:** about 40
- **Behaviour risk:** none
- **Confidence:** high

### B-29 ResizeObserver width hook duplicated

- **Where:** charts.tsx:19–33 (`useWidth`); RouteStopsGrid.tsx:12–25 (`useColumns`)
- **Category:** duplication
- **Severity:** low
- **Problem:** There are two copies of the same observer hook.
- **Proposal:** Write one `useElementWidth` and derive the column count from the width.
- **Est. lines removed:** about 12
- **Behaviour risk:** none
- **Confidence:** high

### B-30 Small verbosity in onboarding, WeatherCard, PageLoading, routes.ts and public quotes

- **Where:** onboarding.tsx:587–591; WeatherCard 99–101 and 144–151; PageLoading.tsx:31; routes.ts 246–248 and 364; public.queries.ts; public.ts:277; public.schemas.ts:62
- **Category:** verbosity
- **Severity:** low
- **Problem:**
  - onboarding: `i < shown ? 'opacity-100' : i === shown ? 'opacity-100' : 'opacity-40'` is just `i <= shown`.
  - WeatherCard computes the weekday and the alert twice, hardcodes "Calgary" 4 times and calls `days.slice(1)` twice.
  - PageLoading injects an inline `<style>` with keyframes.
  - routes.ts spreads `{ ...settle }` for no reason, and line 364 re-implements `isActiveRun`.
  - public.queries.ts has twin read functions, public.ts re-spells a query key, and the page size is a magic 50.
- **Proposal:** Make each simplification above. Use a `readJson(schema)` helper and a `MESSAGE_PAGE_SIZE` constant.
- **Est. lines removed:** about 35
- **Behaviour risk:** none
- **Confidence:** high

### B-31 Magic values in routes

- **Where:** accept-invite.tsx:98–101; services.tsx:225
- **Category:** readability
- **Severity:** low (see incidental bug 4)
- **Problem:** accept-invite hardcodes an origin allowlist, `'https://terraformaflow.com'` and `'http://localhost:3000'`, although `SERVER_URL` exists. services.tsx tests `s.name === 'Snow Removal'`, which breaks on rename.
- **Proposal:** Build the allowlist from `env.SERVER_URL`. Base the icon on `precipitation_type === 'snow'`.
- **Est. lines removed:** about 3
- **Behaviour risk:** med. Check the production origin first.
- **Confidence:** med

### B-32 Data access from routes and the browser

- **Where:** onboarding.tsx:129–145 (`supabase.rpc('create_organization')`); teams.ts:114–132 (a browser Supabase query)
- **Category:** layering
- **Severity:** low
- **Problem:** These two skip the tRPC layer that every other domain uses.
- **Proposal:** Move both behind procedures (area A).
- **Est. lines removed:** 0
- **Behaviour risk:** low
- **Confidence:** med

### B-33 PortalView `toSeasonal` duplicates the services season mapping

- **Where:** PortalView.tsx:41–47; integrations/services `toService`
- **Category:** duplication
- **Severity:** low
- **Problem:** The season mapping is written twice.
- **Proposal:** Export one `seasonOf(row)`.
- **Est. lines removed:** about 8
- **Behaviour risk:** none
- **Confidence:** med

### B-34 `parseCompanySettings` hand-lists its fields

- **Where:** settings/schema.ts:209–227
- **Category:** verbosity
- **Severity:** low
- **Problem:** Each field gets its own `field()` or `embedField()` call.
- **Proposal:** Map over the shape's entries.
- **Est. lines removed:** about 10
- **Behaviour risk:** low
- **Confidence:** med

### B-35 Pluralization hand-rolled about 25 times while `pluralize` is dead (new)

- **Where:**
  - format.ts:185 (`pluralize`, unused)
  - local helpers: clients.tsx:94 (`plural`), CrewBuilder:100, OptimizePanel:17, DraftRoutesPanel:97, service-areas/model.ts:194, optimization-runner.ts:110
  - inline ternaries: clients.tsx:245, dashboard.tsx:741, onboarding.tsx:537, services.tsx:317, teams.tsx:190, PortalView.tsx:448, WeekCalendar.tsx:231, DashboardWeather:165, Header:362
- **Category:** duplication
- **Severity:** med
- **Problem:** Example: `${count} ${count === 1 ? 'job' : 'jobs'}`. There are six local helpers plus about 15 inline copies of the shared helper. clients.tsx:108 also wraps a value that is already a string in a template literal.
- **Proposal:** Use `pluralize(n, 'job')` everywhere and delete the local helpers.
- **Est. lines removed:** about 30
- **Behaviour risk:** none
- **Confidence:** high

### B-36 The dirty-state reporting effect is written 5 times (new)

- **Where:** settings.tsx 250–253 and 393–396; JobDrawer.tsx 674–677; QuoteEditor.tsx 351–353; OnlineRequestsSettings.tsx 225–228
- **Category:** duplication / react
- **Severity:** low
- **Problem:** Each component repeats `useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false) }, [dirty, onDirtyChange])`. settings.tsx also keeps three `useCallback` setters (80–91), one per tab, to receive it.
- **Proposal:** Write one `useReportDirty(dirty, onDirtyChange)` hook. In settings, keep `Record<Tab, boolean>` and one setter.
- **Est. lines removed:** about 25
- **Behaviour risk:** none
- **Confidence:** high

### B-37 Refs written during render (new)

- **Where:** JobDrawer.tsx:698–699 (`photosRef.current = photos`); Turnstile.tsx:61–62 (`latest.current = onToken`); settings.ts:69–72 (`activeOrganization.current = …` inside the render body). Outside this area, OlMap.tsx:82–84 and AppThemePicker.tsx:106 do the same.
- **Category:** react
- **Severity:** low
- **Problem:** React's rules, and the compiler's lint, forbid writing a ref during render, because concurrent renders can discard the write. JobDrawer uses the ref only to revoke URLs on unmount.
- **Proposal:**
  - JobDrawer: revoke in a `useEffect` cleanup keyed on `photos`, which also covers removals, or assign the ref in an effect.
  - Turnstile: use `useEffectEvent`, or assign in an effect.
  - settings.ts: compare `organizationId` inside the async operation instead of mirroring it in a ref.
- **Est. lines removed:** about 5
- **Behaviour risk:** low
- **Confidence:** high

### B-38 Mutation toast-option factories duplicated; a hand-rolled `settle` (new)

- **Where:** teams.ts:195–200 (`opts(failure)`); availability.ts:264–269; services.ts (3 near-identical option objects); properties.ts; routes.ts:239–243 (`failed(what)`); settings.ts:50–53 (`settle` written out by hand, which is what `settleList()` produces)
- **Category:** duplication
- **Severity:** low
- **Problem:** Each hook module builds `{ onSuccess: invalidate, onError: e => toast(\`Couldn't ${what}: ${e.message}\`, 'warning') }` its own way.
- **Proposal:** Add one `mutationToast(what, invalidate)` in org-query.ts next to `settleList`.
- **Est. lines removed:** about 35
- **Behaviour risk:** none
- **Confidence:** high

### B-39 quotes.ts defines `refresh` twice (new)

- **Where:** integrations/quotes/quotes.ts:25–30 and 75–80 (jscpd 21–31 vs 71–81)
- **Category:** duplication
- **Severity:** low
- **Problem:** Two hooks in one file define the same invalidation closure, and each mutation repeats `.then(refresh).then(ok, failed)`.
- **Proposal:** Hoist `refresh` to module level as `refreshQuotes(queryClient, trpc)`, and use B-06's helper.
- **Est. lines removed:** about 12
- **Behaviour risk:** none
- **Confidence:** high

### B-40 jobs.tsx verbosity cluster (new)

- **Where:** jobs.tsx:379–389, 250–278, 180, 175, 475–476, 446–459
- **Category:** verbosity / algorithmic
- **Severity:** low
- **Problem:**
  - Lines 379–389 hand-roll "Show more" with a magic 60 instead of using ui `ShowMore`.
  - The Tabs list (250–278) repeats `counts.x ?? 0` 7 times.
  - `needle` is recomputed for every row (180), and `crewOf` runs a `.find` per row (175).
  - `[...stops].reverse().find` (475; also route.ts:141) is `findLast`.
  - `lastPlaced` and `backToYard` (475–476) repeat what `totalDrive` computes.
  - `frameBounds` (446–459) builds a bounding box that OlMap turns back into points.
- **Proposal:**
  - Use `ShowMore`.
  - Make `counts` a complete record so the `?? 0` goes.
  - Hoist `needle` and build a `crewById` map.
  - Use `findLast`.
  - Pass points instead of a bounding box.
- **Est. lines removed:** about 30
- **Behaviour risk:** none
- **Confidence:** med

### B-41 dashboard re-scans every row for each chart point (new)

- **Where:** dashboard.tsx:68 (`earned`), 243–252, 297–308 (30 calls for the trend), 315 (8 weekly calls); also 83, 207, 214–216, 300 and 572–576
- **Category:** algorithmic / verbosity
- **Severity:** low
- **Problem:** `earned(rows, from, to)` filters the whole row list once per call: 30 times for the daily trend, 8 times for the weekly chart and 6 times for the KPIs. There are also smaller issues:
  - The `minDate` spread (83) is redundant.
  - `const jobs = rows` (207) is an alias.
  - `daysIntoWeek` (214–216) hand-rolls `diffDays`, which is itself dead.
  - The `centerValue` reduce is duplicated (572–576).
  - `fmtDate(d, { month: 'short', day: 'numeric' })` (300) passes the default options.
- **Proposal:** Group the completed revenue by date once, `Map<date, cents>`, and sum ranges from it. Drop the alias and the spread, and use `diffDays`.
- **Est. lines removed:** about 15
- **Behaviour risk:** none
- **Confidence:** high

### B-42 clients.tsx small verbosity (new)

- **Where:** clients.tsx:152 and 351, 179–185, 290–294, 481, 529–530, 829, 1147 and 1347, 1161–1180, 486–498
- **Category:** verbosity / consistency
- **Severity:** low
- **Problem:**
  - `address` from `clientAddressLines` is only ever tested for truthiness (152, 351).
  - `counts` makes 4 separate filter passes (179–185).
  - The status-filter label is a nested ternary (290–294).
  - `busy = creating` (481) is an alias.
  - The `aria-invalid` conditional spread (529–530) duplicates RequestModal's `invalid()` helper.
  - InlineEdit gets a redundant `key={client.phone ?? ''}` (829), although it already keys on its value.
  - The `{ month, day, year }` date options are repeated (1147, 1347).
  - InvoicesTab has a nested ternary (1161–1180).
  - The file uses three different save-error patterns (B-06).
- **Proposal:**
  - Compute the counts in one reduce.
  - Use label maps.
  - Drop the alias and the redundant key.
  - Share a single `ariaInvalid(touched && bad)` helper in ui.tsx.
- **Est. lines removed:** about 25
- **Behaviour risk:** none
- **Confidence:** high

### B-43 JobDrawer small cluster (new)

- **Where:** JobDrawer.tsx:95, 319, 341–346, 414–425, 592
- **Category:** verbosity
- **Severity:** low
- **Problem:**
  - `anyDirty = completionDirty` (95) is an alias.
  - AssignedCrew takes `crewId` and then calls `board.crews.find(...)!` (319), although the caller already has the crew.
  - The avatar (341–346) is hand-rolled instead of using `<Avatar>`.
  - `saveDate` and `saveStart` (414–425) are twins.
  - RouteTab calls `dayRows.find(...)!` inside a map (592).
- **Proposal:**
  - Pass the crew object.
  - Use `Avatar`.
  - Write one `saveField(key)`.
  - Build an id map before the loop.
- **Est. lines removed:** about 20
- **Behaviour risk:** none
- **Confidence:** high

### B-44 charts.tsx duplicates its gridlines and ticks (new)

- **Where:** charts.tsx LineChart vs BarChart (jscpd 117–125/249–257 and 142–150/258–266); DonutChart legend dot; the `format = (v) => String(v)` default ×3
- **Category:** duplication
- **Severity:** low
- **Problem:** The two charts carry identical y-grid and tick blocks. The Donut legend re-creates ColorDot, and the default formatter is written three times.
- **Proposal:** Add a `<YGrid ticks width format>` sub-component and a module-level `defaultFormat`, and use `ColorDot`.
- **Est. lines removed:** about 30
- **Behaviour risk:** none
- **Confidence:** high

### B-45 Unused props (new)

- **Where:** crm/RouteMap.tsx:27, 30, 40 and 44 (`className` and `basemap`; `showLegs` is set only in stories); calendar/RouteMap.tsx:208 and 212 (`basemap`); PageLoading.tsx:6–8 (`label` and `className`); StatusPage and AuthShell (B-22)
- **Category:** dead-code
- **Severity:** low
- **Problem:** No production caller passes these props. jobs.tsx:518, JobDrawer:572 and WeekCalendar:291 pass neither `className` nor `basemap`, and the three PageLoading callers pass at most `plain`.
- **Proposal:** Remove the unused props, or keep `basemap` only if a story needs it.
- **Est. lines removed:** about 12
- **Behaviour risk:** none
- **Confidence:** high

### B-46 Demo-only geo code in a production module (new)

- **Where:** crm/route.ts (`demoLonLat`, `CITY_FRAMES`); used only by mocks/crm-seed.ts and a story
- **Category:** dead-code / layering
- **Severity:** low
- **Problem:** route.ts is the live route-geometry module, but it carries demo coordinates for fake cities.
- **Proposal:** Move them into mocks/, or into the story, together with B-13's fixtures.
- **Est. lines removed:** about 30 from production
- **Behaviour risk:** none
- **Confidence:** med

### B-47 Duplicated shell expressions in Header, SidePanel and AppTheme (new)

- **Where:** Header.tsx:197 and SidePanel.tsx:93 (the same `orgName` expression); Header.tsx:187 (`ORG_AVATAR`, used once); AppTheme.tsx:18 and 26 (`AppThemeStyles` calls `useCompanySettings()` and then `useAppTheme()`, which calls it again)
- **Category:** duplication / verbosity
- **Severity:** low
- **Problem:** The org-name fallback is spelled out twice, a constant exists for a single use, and the settings query hook is subscribed twice.
- **Proposal:**
  - Return `displayName` from the organization context.
  - Inline `ORG_AVATAR`.
  - Have `useAppTheme` return `{ theme, saved }`.
- **Est. lines removed:** about 8
- **Behaviour risk:** none
- **Confidence:** high

### B-48 global-search uses two push loops, and its client search differs from /clients (new)

- **Where:** layout/global-search.ts:30–59; clients.tsx search (around 147)
- **Category:** verbosity / consistency
- **Severity:** low
- **Problem:** Two `for` loops push into arrays and then slice them, where `filter(...).slice(0, 5).map(...)` would do. Header search also matches different client fields from the /clients search box, so a client can show up in one and not the other.
- **Proposal:** Rewrite as filter, slice and map, and share one `clientSearchText(c)`.
- **Est. lines removed:** about 12
- **Behaviour risk:** low. It aligns which fields match.
- **Confidence:** high

### B-49 onboarding verbosity (new)

- **Where:** onboarding.tsx:305–333, 171–186, 192–198, 157–164; components/crm/onboarding-persist.ts
- **Category:** verbosity / layering
- **Severity:** low
- **Problem:**
  - The `setAddr((a) => ({ ...a, k: v }))` pattern is repeated 4 times (305–333).
  - The `DEFAULT_SERVICES`-to-input mapping lives in the route (171–186).
  - The error message is a nested ternary (192–198).
  - `(input) => x.mutateAsync(input)` forwarding lambdas (157–164) could simply be `x.mutateAsync`.
  - onboarding-persist.ts is not a component, yet it lives in components/crm.
- **Proposal:**
  - Add a `set(key)` helper.
  - Move the mapping and onboarding-persist.ts to `integrations/settings/onboarding.ts`.
  - Pass the method references directly.
- **Est. lines removed:** about 20
- **Behaviour risk:** none
- **Confidence:** high

### B-50 Hook-module verbosity (new)

- **Where:** clients.ts:74–105; routes.ts 336, 364–373 and 376–383; settings.ts:134; jobs/model.ts detectConflicts
- **Category:** verbosity
- **Severity:** low
- **Problem:**
  - clients.ts `update.onMutate` (74–105) uses 6 conditional spreads.
  - routes.ts spreads `{ ...input }` (336) for no reason, builds `const control = {...}; return control` (376–383) and nests ifs (364–373).
  - settings.ts calls `window.location.origin.toString()` (134), although `origin` is already a string.
  - detectConflicts returns `Map<string, Array<{ message }>>`, but every caller reads only `.message`.
- **Proposal:**
  - Loop over the patch keys in `onMutate`.
  - In routes.ts, return the object directly, drop the spread and flatten the ifs.
  - Drop `.toString()`.
  - Return `Map<string, string[]>`.
- **Est. lines removed:** about 25
- **Behaviour risk:** none
- **Confidence:** med

### B-51 teams.tsx leftovers from the mock era (new)

- **Where:** teams.tsx (`realMembers`, `realCrews`, `realActive`); `timeOff.data ?? []` ×5; `performance.data?.days ?? 90` ×2
- **Category:** readability
- **Severity:** low
- **Problem:** The "real" prefix only meant something next to the mock data, which is gone. The fallbacks are repeated at every use.
- **Proposal:** Rename to `members`, `crews` and `active`, and compute each fallback once.
- **Est. lines removed:** about 6
- **Behaviour risk:** none
- **Confidence:** high

### B-52 Components read `import.meta.env` directly instead of src/env.ts (new)

- **Where:** portal/Turnstile.tsx:45; portal/AddressAutocomplete.tsx:8; address/AddressAutocomplete.tsx:42; src/env.ts:45–46 declares both keys
- **Category:** consistency
- **Severity:** low
- **Problem:** `VITE_TURNSTILE_SITE_KEY` and `VITE_GEOAPIFY_API_KEY` are validated in `createEnv` but read untyped, with `as string | undefined` casts. That bypasses validation, which is the point of the env module.
- **Proposal:** Import `env` and read `env.VITE_TURNSTILE_SITE_KEY` and the Geoapify key from it.
- **Est. lines removed:** about 3
- **Behaviour risk:** none
- **Confidence:** high

### B-53 mocks/README.md is badly stale (new)

- **Where:** src/mocks/README.md:19–37 and 41–77
- **Category:** readability / labelling
- **Severity:** med
- **Problem:** The "Screens that still read it" table says these are fully demo:
  - Dashboard, Jobs and Calendar;
  - Settings ("none" live);
  - Onboarding, described as "creates the company in memory only";
  - Header search and notifications.

  It also says the `create_organization` RPC is unused. All of this is wrong now. Settings, onboarding (`persistOnboarding`), jobs, calendar and Header are live, and the only remaining demo surfaces are JobFormModal and JobDrawer's property notes and photos. Readers will treat live screens as disposable.

- **Proposal:** Cut the table to the 2 real consumers, and tick or remove the checklist items that are done. Delete the README with the folder once B-58 lands.
- **Est. lines removed:** about 40
- **Behaviour risk:** none
- **Confidence:** high

### B-54 Effects used for derived state in the auth and public routes (new)

- **Where:** auth.callback.tsx:30–36; accept-invite.tsx:45–48, 40–43, 89 and 147; q/$token.tsx:22–25 and 43
- **Category:** react / defensive noise
- **Severity:** low
- **Problem:**
  - auth.callback calls `setFailed(true)` synchronously inside an effect when the params are invalid. That is derived state, and `const invalid = !token || !code || denied` would do.
  - accept-invite resets `joined` and `error` in an effect on token or user change, and also stores `userId` inside `joined` so it can re-check the user at 89 and 147. That is two guards for one concern.
  - In q/$token, `QuotePage` exists only to put `key={token}` on `CustomerQuote`, and `QuoteConversation` then gets the same `key={token}` again.
- **Proposal:**
  - Derive `invalid` during render.
  - Key `AcceptInvitePage`'s body on `${token}:${userId}` and drop the reset effect and the `userId` field.
  - Remove the inner key.
- **Est. lines removed:** about 15
- **Behaviour risk:** low
- **Confidence:** med

### B-55 Calendar small items (new)

- **Where:** calendar.tsx:63, 68, 110–122; WeekCalendar.tsx:96–102 and 177–181; RouteStopCard.tsx:166
- **Category:** verbosity / consistency
- **Severity:** low
- **Problem:**
  - `weekRoutes` calls `board.crews.find` for every row (63).
  - The address hardcodes `'Canada'` (68).
  - The `change` object (110–122) is built field by field with an explicit type.
  - WeekCalendar dedupes crews twice, in two different styles: a Map with forEach (96–102), and a Map with a filter and `!` (177–181).
  - RouteStopCard shows `{durationMinutes} min`, where every other screen uses `fmtDuration`.
- **Proposal:**
  - Use a `crewById` map.
  - Use the org country or drop the country.
  - Write one `uniqueCrews(stops)`.
  - Use `fmtDuration`.
- **Est. lines removed:** about 12
- **Behaviour risk:** low. The address string changes.
- **Confidence:** high

### B-56 PortalView magic numbers and hardcoded background (new)

- **Where:** PortalView.tsx:367, 426, 459 and 461 (cart cap `100`, which mirrors `.max(100)` in trpc/requests.ts:34); `bg-[#f7f6f2]` in PortalView.tsx:513, portal/$orgSlug.tsx:36, PageLoading.tsx:19 and settings/PortalPaletteCard.tsx:38; `const brand = primary` (PortalView.tsx:372)
- **Category:** readability / consistency
- **Severity:** low
- **Problem:** The cart limit is a bare 100 in four places, and it has to stay in sync with the server schema. A raw hex background is repeated four times instead of a token. `brand` is an alias of `primary`.
- **Proposal:**
  - Export a shared `PORTAL_CART_MAX` and use it on both client and server.
  - Add a `--portal-bg` token.
  - Drop the alias.
- **Est. lines removed:** about 3
- **Behaviour risk:** none
- **Confidence:** high

### B-57 services.tsx verbosity outside the modal (new)

- **Where:** services.tsx:102, 117, 372–376, 475–477; `allowed={access.can('manageClients')}` at 136
- **Category:** verbosity / consistency
- **Severity:** low
- **Problem:**
  - `parseDate(todayISO()).getMonth() + 1` (102) is a long way to write `new Date().getMonth() + 1`.
  - `needle` is recomputed inside the filter for every service (117).
  - `inSeason(s, i + 1)` is evaluated twice per cell (372, 376).
  - `onClick={() => { save() }}` (475–477) is a needless wrapper.
  - The Services page is gated on `manageClients`. That may be intended, but it reads like a copy-paste slip next to `editable = can('manageServices')`.
- **Proposal:**
  - Hoist `needle`.
  - Compute `inSeason` once per cell.
  - Pass `save` directly.
  - Confirm which permission gates the page.
- **Est. lines removed:** about 8
- **Behaviour risk:** low for the gate, if it changes
- **Confidence:** med

### B-58 The "Schedule a job" modal is demo-only on live pages (new)

- **Where:** components/crm/JobFormModal.tsx (about 260 lines), opened from jobs.tsx:142 and calendar.tsx:176; `actions.addJob` in crm-store.ts
- **Category:** dead-code
- **Severity:** med
- **Problem:** Both live pages show a primary "New job" button. It opens a form fed by mock clients, properties, services and crews and writes to an in-memory store that no live screen reads. It is labelled honestly: there is a SampleDataNote, and the toast says "Demo only, not saved". But it is a whole feature that does nothing, and it is the main reason `useTenant` and the 1,600-line seed are still alive.
- **Proposal:** Hide the button until a `jobs.create` procedure exists, then delete JobFormModal's mock wiring along with B-01. Otherwise, rebuild it on the live client, service and crew hooks.
- **Est. lines removed:** about 260, plus most of B-01
- **Behaviour risk:** med. It removes a visible, if inert, button. This is a product decision.
- **Confidence:** high

### B-59 Format helpers bypassed (new)

- **Where:** DashboardWeather (a local `weekday`, which duplicates `fmtWeekday`); JobFormModal:251 (duration formatted by hand instead of `fmtDuration`); dashboard.tsx:214–216 (hand-rolled `diffDays`); `fmtDate(d, { month: 'short', day: 'numeric' })` at dashboard:300 and Header:347, which passes the default; `{ month, day, year }` repeated at clients.tsx:1147 and 1347
- **Category:** duplication
- **Severity:** low
- **Problem:** format.ts already has helpers for each of these, and two of them (`diffDays`, `pluralize`) are dead because callers re-implement them.
- **Proposal:** Use the helpers. Add `fmtDateLong` if the year variant is needed.
- **Est. lines removed:** about 12
- **Behaviour risk:** none
- **Confidence:** high

### B-60 __root.tsx scaffold leftovers (new)

- **Where:** routes/__root.tsx:9, 11 and 18
- **Category:** consistency
- **Severity:** low
- **Problem:** It uses relative imports (`'../integrations/...'`, `'../styles.css?url'`) instead of the `#/` alias that CLAUDE.md sets as the convention. The scaffold's `MyRouterContext` name also remains, along with B-27's title.
- **Proposal:** Switch to `#/` imports and rename it to `RouterContext`.
- **Est. lines removed:** 0
- **Behaviour risk:** none
- **Confidence:** high

### B-61 Settings forwarding wrapper and repeated default hours (new)

- **Where:** settings.tsx:550–571 (OnlineTab); settings/schema.ts:126–134 (`DEFAULT_BUSINESS_HOURS`)
- **Category:** over-modularization / verbosity
- **Severity:** low
- **Problem:** OnlineTab is a one-off component that only forwards props to OnlineRequestsSettings. `DEFAULT_BUSINESS_HOURS` writes the same `{ closed: false, open: '08:00', close: '17:00' }` literal 7 times.
- **Proposal:** Render OnlineRequestsSettings inline. Build the default with `Object.fromEntries(WEEKDAYS.map(d => [d, DAY]))`.
- **Est. lines removed:** about 25
- **Behaviour risk:** none
- **Confidence:** high

## Incidental bugs

1. **Fixed: onboarding discarded data.** `persistOnboarding` now saves the address, hours, service areas and services.
2. **Still open: who may see payment amounts (product question).** The client timeline shows payment amounts, while every other money figure on the Clients page is hidden from roles without `viewRevenue`. The database rules and the client-history procedures let office roles read them, so the fix is a decision on whether dispatchers may see revenue, then one change across the database rules, the procedures and the UI.
3. **New: the landing "Book a demo" form reports success but sends nothing (med).** LandingPage.tsx:771–790: `onSubmit` only calls `setDemoSent(true)`, then tells the visitor "We'll email {email} within one business day". Nobody receives the request. Wire it to a procedure or a mailto, or change the copy.
4. **New, related to B-31: accept-invite sign-up is hardcoded to one origin (med, behaviour risk).** accept-invite.tsx:98–101 throws "Account confirmation is not configured" for any origin other than `https://terraformaflow.com` and `http://localhost:3000`. Preview deploys, any other port, and an absolutecrm domain (the landing page uses absolutecrm.app for support mail) can't complete invited sign-ups. I couldn't verify which origin production uses.
5. **Minor:** calendar.tsx:68 appends 'Canada' to every stop address, so the label is wrong for non-Canadian orgs. Earlier minor items are fixed: calendar notes are now read-only for non-managers, and JobDrawer revokes its object URLs.

## Checked clean

These files are fine as they are, apart from the findings cited:

- **Auth and routes:**
  - routes: index.tsx, route-builder.tsx, portal/$orgSlug.tsx (B-56 only), q/$token.tsx (B-22, B-54)
  - auth components: Logo.tsx, PasswordInput.tsx, AuthShell.tsx (B-22 `className` only), StatusPage.tsx (B-22)
- **Calendar:** RouteStopsGrid.tsx (B-29), RouteStopCard.tsx (B-55), StopUpdateModal.tsx (B-25)
- **Portal:** Turnstile.tsx (B-37, B-52), RequestModal.tsx (B-15, B-42)
- **Integrations:**
  - routes/optimization.ts: lines 70–74 could be a single `some`, but that is trivial.
  - settings/logo.ts (B-09 `isPublicLogo` only)
  - quotes/public.functions.ts: the handlers are traced through `publicQuoteRequest`'s `Sentry.startSpan`, as the convention requires.
  - quotes/public.schemas.ts (B-30 magic 50)
- **Layout and mocks:** OrgAvatar.tsx, mocks/SampleDataBadge.tsx

**Sample-data labelling.** Every live screen that still renders mock values carries the label: JobFormModal shows a `SampleDataNote` and a "Demo only" toast, and JobDrawer shows a `SampleDataBadge` on its property notes and photos. Header and onboarding no longer render mock data. Onboarding imports only default constants from mocks, which is a location problem (B-02), not demo data. The dashboard and DashboardWeather import only a type. mocks/README.md misreports all of this (B-53).
