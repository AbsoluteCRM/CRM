# Feature UI (agent C), refresh

Scope: src/components/{route-builder,service-areas,map,team,quotes,services,settings,requests,clients,address}/** and src/lib/map/** (tests and stories excluded). The brief also lists `jobs`, `dashboard` and `onboarding` directories; none exist under src/components at 1590e2e (job, dashboard and onboarding UI lives in `crm/` and `routes/`, owned by B), so the file set is the same as on Dec 10. src/components/ui/** was checked only for unused files. All 50 in-scope source files were opened (QuoteLinkView.tsx has been deleted).

## Summary

- **Fixed since Dec 10:** `QuoteLinkView` and its unused `quoteLink` router and trusted module were deleted in f6a073a (C-02). PRs #128-#130 touched five files in scope: QuoteEditor, RequestsPanel, OnlineRequestsSettings, CrewBuilder and RouteBuilderLive. None of the old findings were fixed by those PRs. Two patterns were copied again:
  - CrewBuilder's new `ArchiveCrewModal` repeats the hand-rolled `crewHistory` fetch effect (C-13).
  - OnlineRequestsSettings repeats QuoteEditor's dirty-flag effect (C-17).
- **The largest item is still two copies of the address stack (C-01, ~290 lines).**
  - `components/address/*` serves the portal.
  - `portal/AddressAutocomplete.tsx` plus `clients/AddressFields.tsx` serve the CRM.
  - Each has its own Geoapify combobox, types, `EMPTY_ADDRESS`, `COUNTRIES` and complete/blank helpers. The jscpd clones confirm it.
  - All four CRM callers also override `EMPTY_ADDRESS.countryCode` with `'CA'` by hand (C-18, new).
- **Shared helpers are still re-declared instead of imported:**
  - `plural` is defined 4 times in scope, while `crm/format.pluralize` is unused (C-03).
  - `ROLE_LABEL` has 2 copies behind a comment that is false (C-04).
  - Frequency and season labels have 4 copies (C-05).
  - The default crew colour `#2f7350` is typed in about 12 places (C-09).
  - The route overlay type and the `routeName` and `formatTime` helpers are duplicated (C-08).
  - The "problem note" alert block appears 3 times (C-11).
- **Dead code (C-24, new, ~110 lines):** the three shadcn files under `components/ui/` are imported by nothing. Their only dependencies, `class-variance-authority` and `radix-ui`, are therefore unused. The Leaflet packages (`leaflet`, `react-leaflet`, `@geoman-io/leaflet-geoman-free`, `@types/leaflet`) are left over from before the OpenLayers move (ADR 0014). C-10 lists 20+ more unused or needlessly exported symbols.
- **Algorithmic slop, all small data but textbook cases (C-20, new):**
  - CrewBuilder does `.find` inside `.map` and `.some(...includes)` inside `.filter`.
  - `awayOf` runs twice per member.
  - `crewDays` formats each member's days 3 times.
- **React and readability:**
  - A redundant `useMemo` (C-15).
  - Ref writes during render (C-16).
  - Two hand-rolled fetch effects (C-13).
  - An effect that syncs selection state, plus resets that are redundant because the component remounts per date (C-23, new).
  - Duplicated link-selection logic in RequestsPanel (C-21, new).
  - `?? undefined` noise in the map code (C-19, new).
  - Five files over 500 lines with a main component over 300 lines (C-25, new).
- Estimated removable: about **720 lines**: ~290 from the address merge, ~110 from unused ui files and deps, and the rest spread across many small items.

## Status of previous findings

| ID   | Title                                                        | Status                 | Note (updated refs)                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C-01 | Two copies of the address search box, fields, types, helpers | still valid            | address/AddressAutocomplete.tsx:9-217 against portal/AddressAutocomplete.tsx:83-296 (diff is the mapper call and comments only). address/address.ts against portal/AddressAutocomplete.tsx:7-81 and clients/AddressFields.tsx:7-19,52-159. Also: the portal copy's `formatAddress` (:72) is now used only by its test, and `GEOAPIFY_API_KEY` (:8) only in its own file.                            |
| C-02 | `QuoteLinkView` is dead                                      | **fixed**              | Deleted in f6a073a ("Remove the unused quoteLink stack") with its story, `integrations/trpc/quote-links.ts` and `server/trusted/quote-links.ts`.                                                                                                                                                                                                                                                    |
| C-03 | `plural` helper defined repeatedly; `pluralize` unused       | still valid            | OptimizePanel.tsx:16, DraftRoutesPanel.tsx:96, CrewBuilder.tsx:99, service-areas/model.ts:193 (plus clients.tsx:94 and optimization-runner.ts:109 outside scope). Hand-rolled: Availability.tsx:184,842; CrewBuilder.tsx:465,608; RouteBuilder.tsx:322; AreaMap.tsx:125-127; CoveragePanel.tsx:150 (`count === 1 ? 'property' : 'properties'`). `crm/format.ts:185 pluralize` is still knip-unused. |
| C-04 | `ROLE_LABEL` copied twice behind a stale comment             | still valid            | CrewBuilder.tsx:44-50, MembersTab.tsx:19-25. permissions.ts still imports only `type Database`.                                                                                                                                                                                                                                                                                                     |
| C-05 | Frequency labels and season text written 4+ times            | still valid            | QuoteEditor.tsx:54-69, PublicQuote.tsx:109-120, portal/PortalView.tsx:23-28 (B), routes/_authed/services.tsx:70-75 (says "Bi-weekly"), services/SeasonBar.tsx:8-11. New: PortalView.tsx:125 wraps `seasonText` in `season ? seasonText(s) : 'Year-round'`, which `seasonText` already does.                                                                                                         |
| C-06 | Quote builder loads the client list and never uses it        | still valid            | integrations/quotes/quotes.ts:87-90,112; RequestWorkspace.tsx:247,259,276,291.                                                                                                                                                                                                                                                                                                                      |
| C-07 | Service-area layers hard-code layer names and z-indexes      | still valid            | AreaMapLayers.tsx:26-28, :151, :158, cursor ternary :199-210, `withAlpha` :65-72 against layers.ts:18-29 (`Z`), :60-67 (`fade`), :235 (`OTHER_ROUTES`).                                                                                                                                                                                                                                             |
| C-08 | Route Builder helpers and types re-declared                  | still valid            | RouteBuilder.tsx:79-85 `RouteOverlay` against AreaMap.tsx:24-29; `routeName` RouteBuilder.tsx:135 and OptimizePanel.tsx:19; `formatTime` RouteBuilder.tsx:1140-1145 (used :1001) against optimize-format.ts:14-19 `fmtClock` (already imported at :33).                                                                                                                                             |
| C-09 | Default crew colour literal in about 12 places               | still valid            | ServiceAreasEditor.tsx:375, RouteBuilder.tsx:55, CrewBuilder.tsx:217,722 (`CREW_COLORS[4]`). Outside scope: calendar/RouteMap.tsx:8, crm/RouteMap.tsx:24, crm/JobDrawer.tsx:323,568, jobs.tsx:69, calendar.tsx:38, dashboard.tsx:674. `settings/schema.ts:123 DEFAULT_BRAND_COLOR` holds the same value.                                                                                            |
| C-10 | Unused and needlessly exported symbols                       | still valid            | All items re-verified with rg (tests and stories included). Line numbers updated in the finding.                                                                                                                                                                                                                                                                                                    |
| C-11 | "Problem note" block copied 3 times                          | still valid            | OptimizePanel.tsx:89-102, :163-179; DraftRoutesPanel.tsx:144-158.                                                                                                                                                                                                                                                                                                                                   |
| C-12 | QuoteEditor and BuilderView repetition                       | still valid            | QuoteEditor.tsx:284-298, :105-108; RequestWorkspace.tsx:301-307, :328-329, :348; QuoteEditor.tsx:185-223 (jscpd 189-197 / 214-222).                                                                                                                                                                                                                                                                 |
| C-13 | Crew modals hand-roll a fetch effect                         | still valid (expanded) | DeleteCrewModal CrewBuilder.tsx:487-506. Copied again by the new ArchiveCrewModal, CrewBuilder.tsx:408-422 (PR #128).                                                                                                                                                                                                                                                                               |
| C-14 | Availability: duplicated schedule text, plurals, day lists   | still valid (expanded) | Availability.tsx:85-90 against teams.tsx:692-695; :137 and :499; :259-260; :323-358. New items added: :642-647, :683, :432-461.                                                                                                                                                                                                                                                                     |
| C-15 | Assorted small verbosity                                     | still valid            | Refs updated. PinLocationModal refs corrected to :8-10, :12, :98-99. Added the colour-input duplicate and the member drag handlers (jscpd CrewBuilder 190-199 / 655-664).                                                                                                                                                                                                                           |
| C-16 | "Latest ref" written during render                           | still valid            | AppThemePicker.tsx:105-106; address/AddressAutocomplete.tsx:61-62; portal/AddressAutocomplete.tsx:140-141. The effect form is used in OlMap.tsx:81-85 and AreaMapLayers.tsx:142-144.                                                                                                                                                                                                                |
| C-17 | Dirty flag pushed to the parent through an effect            | still valid (copied)   | QuoteEditor.tsx:350-353. The same effect was added to OnlineRequestsSettings.tsx:225-228 by PR #128 (lost-edits warning).                                                                                                                                                                                                                                                                           |

## Findings

### C-01 Two copies of the address search box, fields, types and helpers

- Where:
  - src/components/address/AddressAutocomplete.tsx:9-217 against src/components/portal/AddressAutocomplete.tsx:83-296. `diff` shows the only code difference is `fromGeoapify` versus `toAddressParts` on the pick (:94 / :181) and the `apiKey` default; the rest is comments. This is the jscpd clone set.
  - src/components/address/AddressFields.tsx:1-83 against src/components/clients/AddressFields.tsx:52-159. The clients copy spells out the five `<Field><TextInput>` blocks that the portal copy's `box()` helper builds.
  - src/components/address/address.ts:1-77 against portal/AddressAutocomplete.tsx:11-81 (`AddressParts`, `EMPTY_ADDRESS`, `GeoapifyResult`, `fromGeoapify`/`toAddressParts`, `formatAddress`) and clients/AddressFields.tsx:7-19 (`COUNTRIES`, `isComplete`/`addressComplete`, `isBlank`/`addressBlank`).
  - CRM consumers import the model from `portal/`: clients/ClientAddressModal.tsx:5,10; clients/PropertyModal.tsx:5,7; requests/ScheduleVisitForm.tsx:17; routes/_authed/clients.tsx:31.
  - portal/AddressAutocomplete.tsx:72 `formatAddress` is now used only by its test (the portal uses `address/address.ts`). :8 `GEOAPIFY_API_KEY` is exported but used only in its own file.
  - Both copies read `import.meta.env.VITE_GEOAPIFY_API_KEY as string | undefined` instead of `env.VITE_GEOAPIFY_API_KEY`, which src/env.ts:46 already declares.
- Category: duplication
- Severity: high
- Problem: there are two copies of a roughly 200-line combobox and its model. A fix to keyboard handling, debounce or a11y must be made twice. The CRM depends on the portal folder for its address model.
- Proposal: keep one module in `components/address/`.
  - `address.ts` holds one `AddressParts`: the CRM superset, with `countryCode` and optional `latitude`/`longitude`.
  - It also holds one `fromGeoapify` (keeping lat/lon), one `formatAddress` (code-to-name lookup), `COUNTRIES`, `isComplete`, `isBlank`, and `EMPTY_ADDRESS` with `countryCode: 'CA'` (see C-18).
  - Keep one `AddressAutocomplete` that reads `env.VITE_GEOAPIFY_API_KEY`.
  - Keep one `AddressFields` with the CRM behaviour (clear coordinates on edit, keep a valid country on pick) plus the portal's `autoFill` prop and `box()` helper.
  - Keep `toAddressInput`/`toClientAddress` in clients.
  - Delete the model and component from `portal/AddressAutocomplete.tsx`, and the duplicates from `clients/AddressFields.tsx`.
- Est. lines removed: ~290
- Behaviour risk: med. The portal's `AddressParts.country` holds a code, while the CRM's holds a name plus `countryCode`. portal/RequestModal.tsx (B) must switch to `countryCode`. Run address.test.ts and portal/AddressAutocomplete.test.ts.
- Confidence: high

### C-03 The `plural` helper is defined 4 times in scope; `crm/format.pluralize` is unused

- Where:
  - Definitions: route-builder/OptimizePanel.tsx:16-17, route-builder/DraftRoutesPanel.tsx:96-97, team/CrewBuilder.tsx:99-100, service-areas/model.ts:193-194 (also routes/_authed/clients.tsx:94 and server/trusted/optimization-runner.ts:109 outside scope).
  - Hand-rolled: team/Availability.tsx:184, :842; team/CrewBuilder.tsx:465, :607-608; route-builder/RouteBuilder.tsx:322; service-areas/AreaMap.tsx:125-127; service-areas/CoveragePanel.tsx:150.
  - Shared helper: components/crm/format.ts:185 `pluralize(n, word, plural = word+'s')`, with the same semantics.
- Category: duplication
- Severity: med
- Problem: the same 2-line formatter is pasted into each file.
- Proposal: `import { pluralize } from '#/components/crm/format'` and delete the local copies. `(n, one, many?)` matches all four signatures. Use it at the hand-rolled sites too, for example `pluralize(closedDays, 'day')`, or `pluralize(overlay.stops.length, 'stop')` in AreaMap.
- Est. lines removed: ~15
- Behaviour risk: none
- Confidence: high

### C-04 `ROLE_LABEL` copied twice behind a stale comment

- Where: team/CrewBuilder.tsx:44-50 and team/MembersTab.tsx:19-25, against integrations/organization/permissions.ts:15-20.
- Category: comments, duplication
- Problem: the comment says the copy avoids pulling in "the env-validating org context via the mock store". permissions.ts imports only `type Database`, and layout/Header.tsx and SidePanel.tsx import `ROLE_LABEL` from it directly.
- Proposal: `import { ROLE_LABEL } from '#/integrations/organization/permissions'` in both files; delete the copies and their comments.
- Est. lines removed: ~16
- Behaviour risk: none
- Confidence: high

### C-05 Quote line frequency labels and season text written 4 or more times

- Where:
  - quotes/QuoteEditor.tsx:54-69 (`FREQUENCY_LABELS`, `activeMonthsText`)
  - quotes/PublicQuote.tsx:109-120 (an object literal built per row inside the JSX, plus a season ternary)
  - portal/PortalView.tsx:23-28 (B; also :125 wraps `seasonText` in a check `seasonText` already makes)
  - routes/_authed/services.tsx:70-75 ("Bi-weekly")
  - services/SeasonBar.tsx:8-11 (`seasonText`, which uses "→")
- Category: duplication
- Severity: med
- Proposal: export `FREQUENCY_LABEL: Record<Frequency, string>` and `seasonRange(start, end)` from `integrations/services/types.ts`, which already exports `Frequency`. Use them in QuoteEditor, PublicQuote and PortalView. Keep services.tsx's "Bi-weekly" and SeasonBar's arrow only if the difference is intended.
- Est. lines removed: ~25
- Behaviour risk: none if each site keeps its wording. Unifying "Bi-weekly" with "Every 2 weeks" is a visible change (low).
- Confidence: high

### C-06 The quote builder loads the whole client list and never uses it

- Where: integrations/quotes/quotes.ts:87-90,112; requests/RequestWorkspace.tsx:247, :259, :276, :291
- Category: dead-code
- Severity: med
- Problem: `useQuoteBuilder` runs `trpc.clients.list` for the org. `BuilderView` reads `clients` only in the pending and error gates and the retry, never `clients.data`. So the builder waits on, and can fail on, an unrelated org-wide query.
- Proposal: drop the query and the four `clients.*` references.
- Est. lines removed: ~10, plus one request per quote open
- Behaviour risk: low (a client-list failure no longer blocks the builder). Check QuoteHooks stories.
- Confidence: high

### C-07 Service-area layers hard-code the map's layer names and z-indexes

- Where:
  - service-areas/AreaMapLayers.tsx:26-28 (`ROUTE_LAYERS = new Set(['other-routes','route','depot','stops'])`)
  - :151 (`zIndex: 1`), :158 (`zIndex: 6`)
  - against map/layers.ts:18-29 (`Z`, whose comment documents "areas at 1, draft at 6") and :120, :203, :278, :330 (`name` literals; only `OTHER_ROUTES` is a constant, at :235)
  - AreaMapLayers.tsx:199-210: a 5-level nested ternary for the cursor
  - AreaMapLayers.tsx:65-72 `withAlpha`, near-duplicate of layers.ts:60-67 `fade`
- Category: readability, duplication
- Severity: med
- Problem: renaming a layer in layers.ts silently breaks hit-testing in the area editor. The z-order contract lives in a comment rather than in `Z`.
- Proposal:
  - Add `areas: 1, areaDraft: 6` to `Z`.
  - Export `LAYER = { otherRoutes, route, depot, stops }` from layers.ts and use it in both files.
  - Replace the cursor ternary with early returns:
    ```ts
    const cursorAt = (pixel: Array<number>) => {
      if (current === 'pick' || current === 'draw') return 'crosshair'
      if (onRoute(pixel, OTHER_ROUTE_LAYER)) return 'pointer'
      if (onRoute(pixel)) return ''
      return map.hasFeatureAtPixel(pixel, {
        layerFilter: (l) => l === areasLayer,
      })
        ? 'pointer'
        : ''
    }
    ```
  - Optional: export `fade`. It scales alpha while `withAlpha` replaces it, so the two are only equal for opaque input.
- Est. lines removed: ~10
- Behaviour risk: none
- Confidence: high

### C-08 Route Builder helpers and types re-declared next to existing ones

- Where:
  - `RouteOverlay` at route-builder/RouteBuilder.tsx:79-85 is identical to `AreaMapOverlay` at service-areas/AreaMap.tsx:24-29.
  - `routeName` at RouteBuilder.tsx:135 is repeated at OptimizePanel.tsx:19.
  - `formatTime` at RouteBuilder.tsx:1140-1145 is byte-identical to `fmtClock` at optimize-format.ts:14-19, which RouteBuilder already imports at :33.
- Category: duplication
- Severity: med
- Proposal:
  - Delete `formatTime` and call `fmtClock` at :1001.
  - Export `routeName` from optimize-format.ts.
  - Use `AreaMapOverlay` for `RouteBuilderMap.route` and `routeOverlay()`'s return type.
- Est. lines removed: ~20
- Behaviour risk: none
- Confidence: high

### C-09 Default crew/area colour is a literal in about 12 places, plus a magic index

- Where:
  - service-areas/ServiceAreasEditor.tsx:375 `'#2f7350'` (`DEFAULT_AREA_COLOR` is in model.ts:15)
  - route-builder/RouteBuilder.tsx:55 `DEFAULT_COLOR`
  - team/CrewBuilder.tsx:217, :722 `CREW_COLORS[4]` (`#8a8f6a`, a different colour for a crew with no colour)
  - outside scope: calendar/RouteMap.tsx:8, crm/RouteMap.tsx:24, crm/JobDrawer.tsx:323,568, routes/_authed/jobs.tsx:69, calendar.tsx:38, dashboard.tsx:674
  - integrations/settings/schema.ts:123 `DEFAULT_BRAND_COLOR` already holds the value
- Category: duplication, readability
- Severity: med
- Proposal:
  - Export one `DEFAULT_CREW_COLOR` (for example from crm/colors.ts) and use it everywhere.
  - Use `DEFAULT_AREA_COLOR` at ServiceAreasEditor:375.
  - Name CrewBuilder's fallback (`const NO_COLOR = CREW_COLORS[4]`), or align it with the shared constant after asking the user.
- Est. lines removed: ~8
- Behaviour risk: none if CrewBuilder keeps its olive. Aligning it is a visible change (med).
- Confidence: high

### C-10 Unused and needlessly exported symbols

- Where (each verified with rg over src, tests and stories included):
  - Fully dead (delete): lib/map/geo.ts:15-26 `isLonLat`; service-areas/model.ts:204-210 `sameGeometry`.
  - Exported but used only in their own file (drop `export`):
    - service-areas/model.ts:182 `parseCoordinate`
    - map/layers.ts:72 `ACTIVE`, :235 `OTHER_ROUTES` (MapView.stories has its own const of that name)
    - lib/map/geojson.ts:8 `MAX_SERVICE_AREA_VERTICES`, :15 `positionSchema`, :24 `linearRingSchema`, :51 `PointGeometry`, :53 `countVertices`
    - lib/map/polyline.ts:12 `MAX_POLYLINE_LENGTH`
    - settings/OnlineRequestsSettings.tsx:84 `embedSnippet`
    - team/Availability.tsx:612 `RecordKind`, :614 `TimeOffModal`, :786 `ScheduleModal`
    - clients/ClientAddressModal.tsx:17 `clientAddressParts`
    - clients/AddressFields.tsx:7 `COUNTRIES`
    - route-builder/RouteBuilder.tsx:70 `RouteBuilderMap`, :87 `RouteBuilderActions`
    - service-areas/ServiceAreasEditor.tsx:44-45 `AreaInput`, `RotationInput`
    - map/MapView.tsx:15-16 re-exports `MapDepot`, `MapRoute`
    - quotes/QuoteEditor.tsx:28 `QuoteLine`
    - portal/AddressAutocomplete.tsx:8 `GEOAPIFY_API_KEY` (goes with C-01)
- Category: dead-code
- Severity: low
- Proposal: delete the two dead functions and drop `export` from the rest.
- Est. lines removed: ~22
- Behaviour risk: none
- Confidence: high

### C-11 The "problem note" alert is copied 3 times in the Route Builder panels

- Where: route-builder/OptimizePanel.tsx:89-102 and :163-179; route-builder/DraftRoutesPanel.tsx:144-158
- Category: duplication
- Severity: low
- Problem: the same `role="alert"` box (TriangleAlert, bold title, `message.replace(/[.\s]+$/, '') + '. …'`) appears three times; only the title and the tail differ.
- Proposal: add one `ProblemNote({ title, message, tail })` in optimize-format.ts (rename it to `route-builder/shared.tsx`).
- Est. lines removed: ~20
- Behaviour risk: none
- Confidence: high

### C-12 QuoteEditor and BuilderView repetition

- Where:
  - quotes/QuoteEditor.tsx:284-298: two nested ternaries on `delivery.delivery_status`, one for tone and one for label.
  - QuoteEditor.tsx:105-108 and requests/RequestWorkspace.tsx:301-307: the same "link is live" check (`!revoked_at && Date.parse(expires_at) > Date.now()`).
  - RequestWorkspace.tsx:328 and :348: `key=` on QuoteEditor and QuoteConversation inside a `BuilderView` that is already keyed by the same `${organizationId}:${quoteId}` (:49).
  - RequestWorkspace.tsx:329: `recipient={quote.data.recipient.email}` is what QuoteEditor already defaults to (:99).
  - QuoteEditor.tsx:185-223: two `<li><LineForm …/></li>` branches with identical `onCancel`/`onSave` (jscpd 189-197 / 214-222).
- Category: verbosity
- Severity: low
- Proposal:
  - `const DELIVERY = { sent: ['green', 'Email sent'], failed: ['clay', 'Email failed'], pending: ['gray', 'Email pending'] }`
  - Export `isLinkLive(delivery)` once.
  - Drop the two redundant keys and the `recipient` prop.
  - Hoist `const lineForm = (line: QuoteLine | null) => <li …><LineForm line={line} … /></li>`.
- Est. lines removed: ~25
- Behaviour risk: none
- Confidence: high

### C-13 Crew modals hand-roll the same fetch effect twice

- Where: team/CrewBuilder.tsx:408-422 (`ArchiveCrewModal`, added in PR #128) and :487-506 (`DeleteCrewModal`)
- Category: verbosity, duplication, React
- Severity: low
- Problem: both modals do `useRef(actions.crewHistory)`, then a `useEffect` with a `live` flag, then manual state. That re-implements a query, including the stale-response guard. The second copy arrived since Dec 10.
- Proposal: one query used by both modals:
  ```ts
  useQuery({
    queryKey: ['crewHistory', crew.id],
    queryFn: () => actions.crewHistory!(crew.id),
    enabled: !!actions.crewHistory,
    retry: false,
    gcTime: 0,
  })
  ```
  Archive reads `data?.upcomingRoutes ?? 0`. Delete maps `isPending`/`isError`/`data` onto its three states. Check that the CrewBuilder stories have a QueryClient.
- Est. lines removed: ~20
- Behaviour risk: low (with `gcTime: 0`, each open refetches as now)
- Confidence: med

### C-14 Availability: duplicated schedule text, day lists and branchy handlers

- Where:
  - team/Availability.tsx:85-90 `scheduleText` is duplicated inline at routes/_authed/teams.tsx:692-695 ("No regular days" against "No regular work days").
  - :137 and :499 build the same 14-day `days` array.
  - :259-260 call the same `fmtDate(d, { weekday:'long', month:'short', day:'numeric' })` twice in one element.
  - :323-358 Approve and Decline differ only in tone, icon, boolean and toast.
  - (new) :642-647: the `kind` initialiser is a 3-deep ternary.
  - (new) :683 `onMakeAvailable!` re-tests `kind === 'available'` where `available` (:648) already exists.
  - (new) :432-461: a 30-line inline `onMakeAvailable` builds the date list with a manual loop and ends `if (!ok) return false … return ok`.
- Category: duplication, readability
- Severity: low
- Proposal:
  - Export `scheduleText(m, empty)` from availability-utils.ts and use it in teams.tsx, keeping each wording.
  - Add a `nextDays(today, n)` helper.
  - Hoist the long date into a `const`.
  - Map `[{ approve: true, … }, { approve: false, … }]` for the two buttons.
  - Write the initialiser with early returns:
    ```ts
    useState<RecordKind>(() => {
      if (defaults.kind && (defaults.kind !== 'available' || canClear))
        return defaults.kind
      return canClear ? 'available' : mode === 'request' ? 'sick' : 'vacation'
    })
    ```
  - Move the off-day counting in `onMakeAvailable` into `offDaysBetween(member, start, end, hours)` in availability-utils (a pure function that can be tested) and `return true`.
- Est. lines removed: ~20
- Behaviour risk: none if the wordings are kept
- Confidence: high

### C-15 Assorted small verbosity

- Where and proposals:
  - requests/RequestsPanel.tsx:98-104: the `useMemo` around the counts loop is redundant under the React Compiler; drop it.
  - RequestsPanel.tsx:110: `query.trim().toLowerCase()` is recomputed for every row; hoist it.
  - `RequestRow` is inferred three times (RequestsPanel.tsx:30, RequestDetail.tsx:19, RequestWorkspace.tsx:18); export one.
  - service-areas/ServiceAreasSection.tsx:41,44,52,65,73: `organizationId!` five times. Guard once (`if (!organization) …`) or build the input from `useOrgScope()` the way RouteBoard does.
  - ServiceAreasSection.tsx:72-77: `addRegion` copies `name/center/bbox` one by one where `...input` does the same.
  - route-builder/RouteBuilder.tsx:214-216: `say()` only forwards to `setFeedback`, which :396 also calls directly. Inline it.
  - RouteBuilder.tsx:638-639: `RouteCard` gets `routes` and `editableRoutes`, which derives from them.
  - RouteBuilder.tsx:752: `dropProps: object` loses typing; use `ReturnType<…>`.
  - team/CrewBuilder.tsx:119,190,198,655,663: the `'text/member-id'` literal appears five times, and CrewColumn :189-201 duplicates UnassignedBar :654-665 (jscpd). Name a constant and share one `memberDropHandlers(enabled, onDrop, setOver)`.
  - clients/PinLocationModal.tsx:12: `PinPoint` re-declares `LonLat` from lib/map/geo.
  - PinLocationModal.tsx:98-99: hand rounding duplicates `round6` (service-areas/model.ts:175).
  - PinLocationModal.tsx:8-10: `CALGARY_BOUNDS` sits beside lib/map/geo's `CALGARY`; move it there.
  - settings/OnlineRequestsSettings.tsx:475, :530: `embedDraft.style === 'inline'` is tested twice; move `<AllowedSites>` into the first branch.
  - OnlineRequestsSettings.tsx:48,388: type `SHOW_OPTIONS[].key` as the four `show_*` keys so `draft[o.key] as boolean` needs no cast.
  - settings/CompanyLogo.tsx:93, :109: "10 MiB" and the accept list are hard-coded while `LOGO_TYPES` (knip-unused) and `LOGO_MAX_BYTES` sit in integrations/settings/logo.ts:1-2. Use `LOGO_TYPES.join(',')`.
  - settings/AppThemePicker.tsx:120-133 and settings/PortalPaletteCard.tsx:100-114 hold the same hidden `<input type="color">` over a swatch `span`. Optional: a shared `ColorSwatchInput` in crm/ui.
  - services/SeasonBar.tsx:22: `const now = currentMonth` is a pointless alias.
  - map/layers.ts:69, 156, 232, 307: `// ---- Stops ----` style banners in a 350-line file.
- Category: verbosity, comments
- Severity: low
- Est. lines removed: ~35
- Behaviour risk: none
- Confidence: high

### C-16 "Latest ref" written during render in three places, in an effect in two

- Where: settings/AppThemePicker.tsx:105-106 (`latest.current = { value, onPick }`), address/AddressAutocomplete.tsx:61-62 and portal/AddressAutocomplete.tsx:140-141 (`lookup.current = …`). The effect form is used in map/OlMap.tsx:81-85 and service-areas/AreaMapLayers.tsx:142-144.
- Category: readability, consistency
- Severity: low
- Problem: mutating a ref during render is what the React Compiler and the react-hooks rules flag, and the codebase does it two ways.
- Proposal: use the effect form everywhere. In AddressAutocomplete, `lookup` can be a plain `const` with `[text, lookup]` deps once `countries` is a stable module constant (collapses with C-01).
- Est. lines removed: ~2
- Behaviour risk: low
- Confidence: med

### C-17 Dirty flag pushed to the parent through an effect, now in two places

- Where: quotes/QuoteEditor.tsx:350-353 (`DetailsCard`); settings/OnlineRequestsSettings.tsx:225-228 (added in PR #128)
- Category: React
- Severity: low
- Problem: a `useEffect` reports derived local state (`dirty`) up to the parent; this is the sync-state-through-an-effect pattern. It is now the codebase's way of feeding the lost-edits warning, so it is at least consistent.
- Proposal: leave it unless the forms are restructured. Lifting the draft into the parent would remove the effect but lose the reset-by-`key` behaviour. Listed so the pattern does not spread further.
- Est. lines removed: ~5
- Behaviour risk: low
- Confidence: med

### C-18 (new) Every CRM caller overrides `EMPTY_ADDRESS.countryCode` with `'CA'`

- Where: portal/AddressAutocomplete.tsx:25-33 sets `countryCode: ''`. All four importers override it:
  - clients/ClientAddressModal.tsx:46 `{ ...EMPTY_ADDRESS, countryCode: 'CA' }`
  - clients/PropertyModal.tsx:22 (same)
  - requests/ScheduleVisitForm.tsx:47-50 (same)
  - routes/_authed/clients.tsx:472-475 (same)
  - The portal's RequestModal imports the other `EMPTY_ADDRESS` (address/address.ts:11-18), which already defaults to `'CA'`.
- Category: verbosity, duplication
- Severity: low
- Problem: the constant's default is never the one used, so each caller repeats the real default.
- Proposal: set `countryCode: 'CA'` in that `EMPTY_ADDRESS` and use it bare at the four sites, for example `useState(EMPTY_ADDRESS)` and `if (!p) return EMPTY_ADDRESS`. This falls out of C-01 but can land alone.
- Est. lines removed: ~10
- Behaviour risk: none (no caller uses the `''` default)
- Confidence: high

### C-19 (new) Map code: `?? undefined`, a duplicated filter, and repeated source resets

- Where:
  - map/OlMap.tsx:125, :140 and service-areas/AreaMapLayers.tsx:188: `(f.get(X) as string | undefined) ?? undefined`. The `?? undefined` does nothing.
  - AreaMapLayers.tsx:237-241 and :247-248: the same `areas.filter((a) => a.id !== editingId)` runs twice per render, once for the key and once inside the effect.
  - map/layers.ts:129-131, :211-213, :286-288, :338-340: four copies of `const source = layer.getSource(); if (!source) return; source.clear()`.
  - layers.ts:179-192, :262-267: the same round stroke options (`lineJoin: 'round', lineCap: 'round'`) are written three times.
- Category: defensive noise, verbosity
- Severity: low
- Proposal:
  - Drop `?? undefined`.
  - `const shown = areas.filter(…)` once, keying on it and using it in the effect.
  - A local `const reset = (layer) => { const s = layer.getSource(); s?.clear(); return s }` (or `getSource()!`: these layers are always built with a source).
  - `const ROUND = { lineJoin: 'round', lineCap: 'round' } as const`.
- Est. lines removed: ~12
- Behaviour risk: none
- Confidence: high

### C-20 (new) Repeated lookups inside loops (CrewBuilder, availability, small dialogs)

- Where:
  - team/CrewBuilder.tsx:829-834: `unassigned` runs `localCrews.some((c) => c.memberIds.includes(m.id))` for each member (members × crews × crew size).
  - CrewBuilder.tsx:838-841: `crewMembers` runs `members.find` inside `.map` for each crew, then a type-guard filter.
  - CrewBuilder.tsx:183 and :289: `awayOf(m)` is computed twice per member per render. Each call is `dayState` plus up to 120 `dayState` look-aheads, each scanning all `timeOff`.
  - team/availability-utils.ts:127, :134-135: `crewDays` calls `compactDays(m.work_days)` up to three times per member.
  - service-areas/ImpactDialog.tsx:162-166: `nameOf` does `areas.find` for every changed property, up to 50 rows × 2. quotes/QuoteEditor.tsx:451-454 does `taxRates.find` per line tax.
- Category: algorithmic
- Severity: low (data is small: tens of members, crews and areas)
- Proposal:
  ```ts
  const byId = new Map(members.map((m) => [m.id, m]))
  const assigned = new Set(localCrews.flatMap((c) => c.memberIds))
  const unassigned = members.filter(
    (m) => m.role === 'worker' && m.status === 'active' && !assigned.has(m.id),
  )
  const crewMembers = (c: LocalCrew) =>
    c.memberIds.flatMap((id) => byId.get(id) ?? [])
  ```
  In CrewColumn, compute `const away = new Map(members.map((m) => [m.id, awayOf(m)]))` once and read it at :183 and :289. In `crewDays`, map members to `[m, compactDays(m.work_days)]` once. In ImpactDialog, `const names = new Map(areas.map((a) => [a.properties.id, a.properties.name]))`.
- Est. lines removed: ~6 (mainly clarity and fewer passes)
- Behaviour risk: none
- Confidence: high

### C-21 (new) RequestsPanel duplicates the link-target logic it gained in PR #128

- Where: requests/RequestsPanel.tsx:78-82 (initialiser: find the linked request, switch to 'all' if it is closed) and :87-96 (render-time branch doing the same for a new link). Also :233: `[...rows].sort(...)` copies an array that `.filter` has just created.
- Category: duplication, verbosity
- Severity: low
- Problem: the "linked request not open → show all" rule is written twice. The render-time branch could handle the first render too.
- Proposal: start `seenLink` as `undefined` (and `selectedId` as `null`, `filter` as `'open'`), so the existing branch at :89-96 runs on mount and covers the initial link as well. That deletes the lazy initialiser. Use `rows.sort(...)` (or `toSorted`).
- Est. lines removed: ~6
- Behaviour risk: low. The mount then does one extra synchronous re-render, which React handles before paint. Check the RequestsPanel link stories.
- Confidence: med

### C-22 (new) Error text uses raw Tailwind reds instead of the theme tokens

- Where: team/MembersTab.tsx:99 and team/CrewBuilder.tsx:818 (`text-red-600`); settings/CompanyLogo.tsx:101 (`text-red-700`). Every other error in scope uses `text-(--clay)`, `Alert tone="danger"`, or the `--clay` tokens (for example AreaForm.tsx:196, QuoteEditor.tsx:311).
- Category: consistency
- Severity: low
- Proposal: use `text-(--clay)`, or `<Alert tone="danger">` for the two load-failure messages, to match RouteBuilder and ServiceAreasEditor.
- Est. lines removed: 0
- Behaviour risk: low (a slightly different red, visible)
- Confidence: high

### C-23 (new) RouteBuilder resets state that the date key already resets, and syncs selection in an effect

- Where:
  - route-builder/RouteBuilder.tsx:392-398: on a date change, `setOver(null); setFeedback(''); setDraftRun({ state: 'idle' })`. The only production parent, RouteBuilderLive.tsx:75-76, now keys `RouteBuilder` by `date` (PR #128), so the component remounts and these resets are dead in the app.
  - RouteBuilder.tsx:195-198: `useEffect(() => { if (shownId && selectedId === null) setSelectedId(shownId) }, …)` copies derived state into state after paint.
- Category: React, verbosity
- Severity: low
- Proposal:
  - Reduce the handler to `if (e.target.value) onDateChange(e.target.value)`.
  - Replace the effect with the render-time pattern already used in RequestsPanel: `if (selectedId === null && shownId) setSelectedId(shownId)`.
  - Stories that render `RouteBuilder` without a key and change the date would keep stale feedback; give them `key={date}` too.
- Est. lines removed: ~6
- Behaviour risk: low (stories only)
- Confidence: med

### C-24 (new) Unused shadcn files and dependencies, and Leaflet leftovers

- Where:
  - src/components/ui/button/button.tsx (64 lines), ui/input.tsx (20), ui/label.tsx (23): imported by nothing in src or .storybook (knip "Unused files"; confirmed with rg).
  - Their imports `class-variance-authority` and `radix-ui` are knip-unused dependencies (package.json:43, :52).
  - package.json:27 `@geoman-io/leaflet-geoman-free`, :47 `leaflet`, :55 `react-leaflet`, :75 `@types/leaflet`: nothing in src imports Leaflet. The map is OpenLayers (ADR 0014; lib/map, components/map). `@types/geojson` (:74) is also unused.
- Category: dead-code
- Severity: med (dependency weight and install surface)
- Problem: the dead ui primitives suggest a component layer that the app does not use (it uses `crm/ui`). The Leaflet packages are from the map library the app replaced.
- Proposal: remove the Leaflet and `@types/geojson` packages. Then either delete the three ui files with `class-variance-authority` and `radix-ui`, or keep them deliberately and say so in CLAUDE.md. CLAUDE.md's UI line still points to `src/components/ui` and `shadcn add`, so ask the user which.
- Est. lines removed: ~107 source lines plus 7 package.json lines
- Behaviour risk: none
- Confidence: high for Leaflet; med for the ui files (they may be kept for future `shadcn add`)

### C-25 (new) Very large multi-view files

- Where:
  - route-builder/RouteBuilder.tsx: 1145 lines. The `RouteBuilder` function alone is :157-710 (553 lines). It holds the create-route card, the available-jobs pool (:455-527), the route chips, and the publish modal (:671-707), with RouteCard, VisitCard, OwnerLine and MoveControl below.
  - team/CrewBuilder.tsx: 908 lines, 8 components.
  - team/Availability.tsx: 897 lines. `AvailabilityBoard` is :120-482 (362 lines).
  - quotes/QuoteEditor.tsx: 715 lines.
  - settings/OnlineRequestsSettings.tsx: 561 lines (the main component is about 350).
- Category: readability, React
- Severity: low
- Problem: the main components are hard to scan. The sub-components are already split well; what is missing is file boundaries and a couple of view extractions.
- Proposal, keeping to splits that carry their own state or props (no one-line wrappers):
  - Move `RouteCard`/`VisitCard`/`OwnerLine`/`MoveControl`/`stopTiming`/`routeOverlay`/`routeSummary` into `route-builder/RouteCard.tsx`.
  - Pull the publish confirmation (3 state hooks plus the modal) into a `PublishRouteModal` that owns `publishPending`/`publishError`.
  - In Availability, move `TimeOffModal`/`ScheduleModal` to `team/AvailabilityModals.tsx`, with the C-14 helper doing the off-day maths.
  - In CrewBuilder, move `ArchiveCrewModal`/`DeleteCrewModal`/`ArchivedCrews` to `team/CrewLifecycle.tsx`.
- Est. lines removed: ~10 (mainly navigability)
- Behaviour risk: none
- Confidence: med

### C-27 (new) A production component branches on "no router" for stories

- Where: route-builder/DraftRoutesPanel.tsx:27-56 (`Go`): `useRouter({ warn: false }) as unknown`, then a hand-built `<a href>` fallback with manual query encoding, then two `<Link>` branches.
- Category: consistency, defensive noise
- Severity: low
- Problem: test-environment handling lives in shipped code, and it is the only component that does this. RequestWorkspace.tsx:143 uses `<Link>` directly.
- Proposal: give the DraftRoutesPanel and RouteBuilder stories a memory-router decorator (area D; crm/DashboardWeather.stories.tsx already builds one), then render `<Link to={to} search={search}>` directly.
- Est. lines removed: ~20
- Behaviour risk: none in the app; stories need the decorator
- Confidence: med

(ID C-26 was not used.)

## Incidental bugs

None egregious. One minor note: `ArchiveCrewModal` and `DeleteCrewModal` (CrewBuilder.tsx:438-441, :533-536) call `actions.archiveCrew?.(…).then(…)` with no `.catch`. The `CrewActions` contract says these resolve `false` on failure, but if one ever rejects, the button stays on "Archiving…" or "Deleting…" until the modal is closed. The C-13 refactor is a good moment to add `.finally(() => setBusy(false))`.

## Checked clean

- src/components/map/OlMap.tsx (apart from C-16 and C-19)
- src/components/map/types.ts (its high comment ratio is prop docs that explain units, framing and why; keep them)
- src/components/map/UnplacedStops.tsx
- src/lib/map/providers.ts
- src/components/route-builder/RouteBuilderLive.tsx
- src/components/route-builder/optimize-format.ts (apart from hosting C-08 and C-11)
- src/components/service-areas/AreaForm.tsx
- src/components/service-areas/RegionForm.tsx
- src/components/service-areas/AreaList.tsx
- src/components/service-areas/CoveragePanel.tsx (apart from the C-03 plural)
- src/components/service-areas/ImpactDialog.tsx (apart from a minor C-20 note)
- src/components/team/InvitationDelivery.tsx
- src/components/team/InvitationAcceptance.tsx
- src/components/quotes/SendQuoteDialog.tsx
- src/components/quotes/QuoteConversation.tsx
- src/components/quotes/PublicQuote.tsx (apart from C-05)
- src/components/services/PrecipitationFields.tsx
- src/components/settings/PresetGrid.tsx
- src/components/settings/PortalPaletteCard.tsx (apart from the C-15 colour-input note)
- src/components/settings/QrCode.tsx (its effect computes locally with cancellation; fine)
- src/components/requests/RequestDetail.tsx (apart from the C-15 `RequestRow` note)
- src/components/requests/ScheduleVisitForm.tsx (apart from C-01 and C-18)
- src/components/clients/ClientAddressModal.tsx (apart from C-01, C-10 and C-18)
- src/components/clients/PropertyModal.tsx (apart from C-01 and C-18)
- src/components/clients/PinLocationModal.tsx (apart from C-15)
