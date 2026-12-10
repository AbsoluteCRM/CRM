# Feature UI (agent C)

Scope: src/components/{route-builder,service-areas,map,team,quotes,services,settings,requests,clients,address}/** and src/lib/map/** (tests and stories excluded). All 52 files opened.

## Summary

- **Two parallel address stacks.** `components/address/*` (used by the portal) and `components/portal/AddressAutocomplete.tsx` + `components/clients/AddressFields.tsx` (used by the CRM) hold the same Geoapify search box, the same types, and the same helpers. The jscpd clones in address/AddressAutocomplete.tsx are this cross-file copy. The ownership is also backwards: the CRM imports its address types from `portal/`.
- **Dead feature UI.** `QuoteLinkView.tsx` (277 lines plus a story) is not mounted anywhere. `/q/$token` renders `PublicQuote`. Its backing `quoteLink` public tRPC router also has no client.
- **Small helpers copied across files instead of shared:**
  - a `plural` helper (7 copies, while `crm/format.pluralize` is exported and unused)
  - `ROLE_LABEL` (2 local copies behind a stale comment)
  - quote frequency and season labels (4 or more copies)
  - the default crew green `#2f7350` (about 12 literals)
  - `routeName`, `fmtClock`/`formatTime`, and the route overlay type
- **Map layer coupling uses string literals and magic z-indexes**, even though `map/layers.ts` already exports constants for them (`OTHER_ROUTES`, `Z`). This module family is otherwise clean: map/types.ts's 44% comment ratio is prop documentation that reads fine.
- **Minor React and verbosity issues:**
  - one `useMemo` the React Compiler makes redundant
  - a hand-rolled fetch effect where `useQuery` would do
  - an unused query that gates a render
  - nested ternaries and repeated status-to-label branches
  - ref writes during render
- Estimated removable: about **750 lines** (about 290 from the address merge, about 280 from QuoteLinkView, the rest spread out).

## Findings

### C-01 Two copies of the address search box, fields, types and helpers

- Where:
  - src/components/address/AddressAutocomplete.tsx:1-217 against src/components/portal/AddressAutocomplete.tsx:83-296. Identical except for the mapper call on line 94/95 and the comments; this is the jscpd clone set.
  - src/components/address/AddressFields.tsx:1-83 against src/components/clients/AddressFields.tsx:52-159
  - src/components/address/address.ts:1-77 against src/components/portal/AddressAutocomplete.tsx:7-81. Duplicated pieces: `AddressParts`, `EMPTY_ADDRESS`, `GeoapifyResult`, `fromGeoapify`/`toAddressParts`, `formatAddress`.
  - src/components/address/address.ts:20-31 against src/components/clients/AddressFields.tsx:7-19. Duplicated pieces: `COUNTRIES`, `isComplete`/`addressComplete`, `isBlank`/`addressBlank`.
  - CRM consumers import from `portal/`: clients/ClientAddressModal.tsx:5,10; clients/PropertyModal.tsx:5,7; requests/ScheduleVisitForm.tsx:17; routes/_authed/clients.tsx:31.
- Category: duplication
- Severity: high
- Problem: two copies of the same roughly 200-line combobox and its model. A fix to keyboard handling, debounce, or a11y has to be made twice. The CRM depends on the portal folder for its address model.
- Proposal: keep one module in `components/address/`.
  - `address.ts` holds one `AddressParts`: the superset with `countryCode` and optional `latitude`/`longitude` (the CRM shape).
  - Keep one `fromGeoapify`, one `formatAddress` (with the code-to-name lookup), one `COUNTRIES`, `isComplete`, and `isBlank`.
  - Keep one `AddressAutocomplete`, reading the key via `env.VITE_GEOAPIFY_API_KEY` from `src/env.ts` instead of `import.meta.env` (both copies bypass `env`).
  - Keep one `AddressFields` with the CRM's behaviour (clear coordinates on edit, keep a valid country on pick) plus the portal's `autoFill` prop. Its `box()` helper already removes the 5× repeated `<Field><TextInput>` block in the clients copy.
  - Move `toAddressInput`/`toClientAddress` beside it, or keep them in clients.
  - Delete `portal/AddressAutocomplete.tsx`'s model and component, and `clients/AddressFields.tsx`'s duplicates.
- Est. lines removed: ~290
- Behavior risk: med. The portal's `AddressParts.country` holds a code; the CRM's holds a name plus a `countryCode`. `portal/RequestModal.tsx` (agent B) must read `countryCode`, and the CRM's `formatAddress` uses `country` as a name. Map the fields carefully and run both test files (address.test.ts, portal/AddressAutocomplete.test.ts).
- Confidence: high

### C-02 `QuoteLinkView` is dead; the `/q/$token` page renders `PublicQuote`

- Where: src/components/quotes/QuoteLinkView.tsx:1-277, plus its .stories.tsx. The only consumer is the story. Its server side is integrations/trpc/quote-links.ts (the `quoteLink` router, publicProcedure) and server/trusted/quote-links.ts (`LinkedQuote`, `getQuoteByToken`, ...). routes/q/$token.tsx imports `PublicQuote` and `usePublicQuote`. No code calls `trpc.quoteLink.*`.
- Category: dead-code
- Severity: high
- Problem: there is a second customer quote page with its own money formatter, frequency map, totals maths and approve/decline flow, and nothing uses it. knip misses it because stories count as entry points. The unconsumed `quoteLink` router is also an unused public, token-authorized surface.
- Proposal: delete QuoteLinkView.tsx and its story. Flag `integrations/trpc/quote-links.ts` and `server/trusted/quote-links.ts` to their owners (agents A/B) for deletion, or confirm they are planned. If the optional-extras selection is planned, keep the idea in the plan, not as dead UI.
- Est. lines removed: ~280 in my area (more server side)
- Behavior risk: none for the UI. Low for the router (verify that nothing outside src calls it).
- Confidence: high for the component; med for the router being abandoned rather than upcoming.

### C-03 The `plural` helper is defined 7 times; `crm/format.pluralize` already exists and is unused

- Where:
  - route-builder/OptimizePanel.tsx:16
  - route-builder/DraftRoutesPanel.tsx:96
  - team/CrewBuilder.tsx:99
  - service-areas/model.ts:193
  - server/trusted/optimization-runner.ts:109 (A's area)
  - routes/_authed/clients.tsx:87 (other area)
  - definition: components/crm/format.ts:173 `pluralize(n, word, plural = word+'s')`, same semantics, knip-unused
  - hand-rolled variants: team/Availability.tsx:184,842; team/CrewBuilder.tsx:437,580; RouteBuilder.tsx:322; AreaMap.tsx:125-127
- Category: duplication
- Severity: med
- Problem: the same 2-line formatter is pasted into each file.
- Proposal: import `pluralize` from `#/components/crm/format` everywhere and delete the local copies. The signatures match: `(n, one, many?)`.
- Est. lines removed: ~15
- Behavior risk: none
- Confidence: high

### C-04 `ROLE_LABEL` copied twice behind a stale comment

- Where: src/components/team/CrewBuilder.tsx:44-50 and src/components/team/MembersTab.tsx:19-25, against src/integrations/organization/permissions.ts:15.
- Category: comments, duplication
- Severity: med
- Problem: the comment says the copy avoids pulling in "the env-validating org context via the mock store". But `permissions.ts` imports only `type Database`: no env, no context, no mock store. The justification is wrong, so the copies are pure duplication.
- Proposal: `import { ROLE_LABEL } from '#/integrations/organization/permissions'` in both files and delete the two copies and comments. Check that the stories still build.
- Est. lines removed: ~16
- Behavior risk: none (the labels are identical)
- Confidence: high

### C-05 Quote line frequency labels and season-range text are written 4 or more times

- Where:
  - quotes/QuoteEditor.tsx:54-69 (`FREQUENCY_LABELS`, `activeMonthsText`)
  - quotes/PublicQuote.tsx:109-120 (inline object literal plus ternary inside the JSX)
  - quotes/QuoteLinkView.tsx:16-27 (dead, see C-02)
  - portal/PortalView.tsx:25 (B)
  - routes/_authed/services.tsx:72
  - services/SeasonBar.tsx:8-11 (`seasonText`, same idea with "→")
- Category: duplication
- Severity: med
- Problem: the enum-to-label map and the "Mar to Oct / Year-round" formatter are re-declared per screen. PublicQuote builds the object on every row inside JSX.
- Proposal: export `FREQUENCY_LABEL: Record<Frequency, string>` and `seasonRange(start, end)` from one place (for example `integrations/services/types.ts` or `crm/format.ts`), and use them in QuoteEditor, PublicQuote, PortalView and services.tsx. Keep SeasonBar's arrow wording only if the difference is intended.
- Est. lines removed: ~25
- Behavior risk: none if each call site's wording ("to" vs "→") is kept.
- Confidence: high

### C-06 The quote builder loads the whole client list and never uses it

- Where: src/integrations/quotes/quotes.ts:87-90,112 and src/components/requests/RequestWorkspace.tsx:247,255-298
- Category: dead-code
- Severity: med
- Problem: `useQuoteBuilder` runs `trpc.clients.list`, and `BuilderView` destructures `clients` only to include it in the pending/error gates and the retry. `clients.data` is never read, so the builder waits on, and can fail on, an unrelated org-wide query.
- Proposal: remove the `clients` query from `useQuoteBuilder` and the four `clients.*` references in BuilderView.
- Est. lines removed: ~10, plus one network request per quote open
- Behavior risk: low. The builder no longer shows "Couldn't load this quote" when only the client list fails, which is the intended behaviour. Check QuoteHooks.stories.
- Confidence: high

### C-07 Service-area layers hard-code the map's layer names and z-indexes

- Where:
  - service-areas/AreaMapLayers.tsx:26-28 (`ROUTE_LAYERS = new Set(['other-routes','route','depot','stops'])`)
  - :151 (`zIndex: 1`), :158 (`zIndex: 6`)
  - against map/layers.ts:19-29 (`Z`, whose comment documents "areas at 1, draft at 6") and :235 (`OTHER_ROUTES`, exported but unused; knip)
  - also AreaMapLayers.tsx:199-210, a 5-level nested ternary for the cursor
  - and AreaMapLayers.tsx:65-72 `withAlpha`, which is close to layers.ts:60-67 `fade`
- Category: readability, duplication
- Severity: med
- Problem: renaming a layer in layers.ts silently breaks hit-testing in the area editor. The z-order contract lives in a comment rather than in `Z`. The cursor expression is hard to read.
- Proposal:
  - Add `areas: 1, areaDraft: 6` to `Z` and use them.
  - Export the four layer-name constants (or `ROUTE_LAYER_NAMES`) from layers.ts and import them.
  - Replace the cursor ternary with an early-return helper:
    ```ts
    const cursorAt = (pixel) => {
      if (mode === 'pick' || mode === 'draw') return 'crosshair'
      if (onRoute(pixel, OTHER_ROUTE_LAYER)) return 'pointer'
      if (onRoute(pixel)) return ''
      return map.hasFeatureAtPixel(pixel, {
        layerFilter: (l) => l === areasLayer,
      })
        ? 'pointer'
        : ''
    }
    ```
  - Optionally export `fade` and use it as `withAlpha` (note that `fade` multiplies the existing alpha, while `withAlpha` replaces it; only equivalent for opaque inputs).
- Est. lines removed: ~10 (mostly a clarity win)
- Behavior risk: none
- Confidence: high

### C-08 Route Builder helpers and types re-declared next to existing ones

- Where:
  - `RouteOverlay` at route-builder/RouteBuilder.tsx:79-85 is identical to `AreaMapOverlay` at service-areas/AreaMap.tsx:24-29.
  - `routeName` at RouteBuilder.tsx:135 is repeated at OptimizePanel.tsx:19.
  - `formatTime` at RouteBuilder.tsx:1140-1145 is byte-identical to `fmtClock` at route-builder/optimize-format.ts:14-19, which RouteBuilder already imports.
  - `CrewOption` is declared at RouteBuilder.tsx:60 and again at service-areas/model.ts:43 (different shapes; fine to keep).
- Category: duplication
- Severity: med
- Problem: the same type and formatters are maintained twice inside one feature.
- Proposal:
  - Delete `formatTime` and call `fmtClock`.
  - Export `routeName` from optimize-format.ts (or a small route-builder util) and import it in OptimizePanel.
  - Export `AreaMapOverlay` from AreaMap and use it in RouteBuilder (`route: AreaMapOverlay | null`), deleting `RouteOverlay`.
- Est. lines removed: ~20
- Behavior risk: none
- Confidence: high

### C-09 Default crew/area colour is a literal in about 12 places, plus an inconsistent magic index

- Where:
  - service-areas/ServiceAreasEditor.tsx:375 (`'#2f7350'`, while `DEFAULT_AREA_COLOR` is in model.ts:15)
  - RouteBuilder.tsx:55 `DEFAULT_COLOR`
  - map/layers.ts:47 (CSS-token fallback; fine)
  - team/CrewBuilder.tsx:217,694 `CREW_COLORS[4]` (= `#8a8f6a`, a different colour for a crew with no colour)
  - outside my area: calendar/RouteMap.tsx:8, crm/RouteMap.tsx:24, crm/JobDrawer.tsx:302,547, routes/_authed/jobs.tsx:69, calendar.tsx:38, dashboard.tsx:682
- Category: duplication, readability
- Severity: med
- Problem: there is no single "default crew colour". One screen draws a colourless crew in leaf green and another in olive (`CREW_COLORS[4]`, a magic index).
- Proposal:
  - Export one `DEFAULT_CREW_COLOR` (for example from crm/colors.ts) and use it at every site above.
  - Use `DEFAULT_AREA_COLOR` at ServiceAreasEditor:375.
  - Name the CrewBuilder fallback, or align it with the shared constant (that changes behaviour: decide with the user).
- Est. lines removed: ~8 (mainly consistency)
- Behavior risk: none if CrewBuilder keeps its olive. Aligning it is a visible change.
- Confidence: high

### C-10 Unused and needlessly exported symbols

- Where:
  - Fully dead (delete): lib/map/geo.ts:15-26 `isLonLat`; service-areas/model.ts:204-210 `sameGeometry`.
  - Exported but only used in-file (drop `export`):
    - service-areas/model.ts:182 `parseCoordinate`
    - map/layers.ts:72 `ACTIVE` (and `OTHER_ROUTES`, which should be used, see C-07)
    - lib/map/geojson.ts:34,41,50,79 `MAX_SERVICE_AREA_VERTICES`, `positionSchema`, `linearRingSchema`, `countVertices`, and :77 `PointGeometry`
    - lib/map/polyline.ts:114 `MAX_POLYLINE_LENGTH`
    - settings/OnlineRequestsSettings.tsx:84 `embedSnippet`
    - team/Availability.tsx:612,614,786 `RecordKind`, `TimeOffModal`, `ScheduleModal`
    - clients/ClientAddressModal.tsx:17 `clientAddressParts`
    - clients/AddressFields.tsx:7 `COUNTRIES`
    - route-builder/RouteBuilder.tsx:70,87 `RouteBuilderMap`, `RouteBuilderActions`
    - service-areas/ServiceAreasEditor.tsx:44-45 `AreaInput`, `RotationInput`
    - map/MapView.tsx:12-18 re-exports `MapDepot`, `MapRoute`
    - quotes/QuoteEditor.tsx:28 `QuoteLine` (mocks/crm-types.ts has its own type of that name)
- Category: dead-code
- Severity: low
- Problem: knip-reported surface that suggests reuse that doesn't exist. Each was verified with grep (tests and stories included).
- Proposal: delete the two dead functions and drop `export` from the rest.
- Est. lines removed: ~22
- Behavior risk: none
- Confidence: high

### C-11 The "problem note" block is copied 3 times in the Route Builder panels

- Where: route-builder/OptimizePanel.tsx:89-102 and :163-179; route-builder/DraftRoutesPanel.tsx:144-158
- Category: duplication
- Severity: low
- Problem: the same `role="alert"` box (TriangleAlert, bold title, `message.replace(/[.\s]+$/, '') + '. Nothing was changed…'`) appears three times with only the title and tail differing.
- Proposal: one local `ProblemNote({ title, message, tail })` in optimize-format.ts or a shared panel file.
- Est. lines removed: ~20
- Behavior risk: none
- Confidence: high

### C-12 QuoteEditor and BuilderView repetition

- Where:
  - quotes/QuoteEditor.tsx:283-298: two nested ternaries on `delivery.delivery_status` (tone, then label)
  - QuoteEditor.tsx:105-108 and requests/RequestWorkspace.tsx:301-307: the same "link is live" check (`!revoked_at && Date.parse(expires_at) > Date.now()`)
  - RequestWorkspace.tsx:328-329,348: `key=` on QuoteEditor and QuoteConversation inside a `BuilderView` that is already keyed by `${organizationId}:${quoteId}` (line 49), and a `recipient={quote.data.recipient.email}` that QuoteEditor already defaults to (QuoteEditor.tsx:99)
  - QuoteEditor.tsx:185-223: two `<li><LineForm …/></li>` branches with identical `onCancel`/`onSave`
- Category: verbosity
- Severity: low
- Proposal:
  - `const DELIVERY = { sent: { tone: 'green', label: 'Email sent' }, failed: { tone: 'clay', label: 'Email failed' }, pending: { tone: 'gray', label: 'Email pending' } }`
  - Export `isLinkLive(delivery)` once.
  - Drop the redundant keys and the redundant `recipient`.
  - Hoist `const lineForm = (line) => <li …><LineForm line={line} … /></li>`.
- Est. lines removed: ~25
- Behavior risk: none (the keys are redundant because the parent remounts on the same key)
- Confidence: high

### C-13 DeleteCrewModal hand-rolls a fetch effect

- Where: team/CrewBuilder.tsx:459-478
- Category: verbosity
- Severity: low
- Problem: `useRef(actions.crewHistory)` plus a `useEffect` with a `live` flag and three-state `null | 'error' | data` re-implements a query, including stale-response guarding.
- Proposal: `useQuery({ queryKey: ['crewHistory', crew.id], queryFn: () => actions.crewHistory!(crew.id), enabled: !!actions.crewHistory, retry: false })`, mapping `isPending`/`isError`/`data` to the same three states. Stories need a QueryClient: check whether the decorator already provides one.
- Est. lines removed: ~10
- Behavior risk: low (caching means a re-open shows cached history; set `gcTime: 0` to keep it fresh)
- Confidence: med

### C-14 Availability: duplicated schedule text, plurals and day lists

- Where:
  - team/Availability.tsx:85-90 `scheduleText` is duplicated inline at routes/_authed/teams.tsx:692-695 (empty text "No regular days" vs "No regular work days")
  - Availability.tsx:137 and :499 build the same 14-day `days` array
  - Availability.tsx:259-260 use the same `fmtDate(d, { weekday:'long', … })` twice in one element
  - Approve and Decline buttons at :323-358 differ only in tone, icon and message
- Category: duplication
- Severity: low
- Proposal:
  - Export `scheduleText` from availability-utils.ts and use it in teams.tsx (keep each empty-state wording, or align them with the user).
  - Add a `nextDays(today)` helper.
  - Hoist the long date into a `const`.
- Est. lines removed: ~15
- Behavior risk: none if the wordings are kept
- Confidence: high

### C-15 Assorted small verbosity

- Where and proposals:
  - requests/RequestsPanel.tsx:76-82: `useMemo` around the counts loop is redundant under the React Compiler; drop it. :88: `query.trim().toLowerCase()` is recomputed per row; hoist it above the filter. `RequestRow` is re-inferred in RequestsPanel.tsx:30, RequestDetail.tsx:19 and RequestWorkspace.tsx:18; export one.
  - service-areas/ServiceAreasSection.tsx:281-324: `organizationId!` 5×. Guard once, or build the actions from `useOrgScope()` the way RouteBoard does. `addRegion` copies `name/center/bbox` one by one where `...input` does the same.
  - route-builder/RouteBuilder.tsx:214-216: `say()` only forwards to `setFeedback`, which is also called directly at :396. Inline it. `RouteCard` receives both `routes` and `editableRoutes` (derivable), and `dropProps: object` loses typing (use `ReturnType<typeof dropProps>`).
  - team/CrewBuilder.tsx:119,190,198,627,635: the `'text/member-id'` literal 5×; name a constant.
  - clients/PinLocationModal.tsx:270,356-357,266: `PinPoint` re-declares `LonLat` from lib/map/geo. Hand-rounding duplicates `round6` (service-areas/model.ts:175). `CALGARY_BOUNDS` sits beside lib/map/geo's `CALGARY`.
  - settings/OnlineRequestsSettings.tsx:468,523: `embedDraft.style === 'inline'` is tested twice; move `<AllowedSites>` into the first branch.
  - settings/CompanyLogo.tsx:381,397: the accept list and "10 MiB" are hard-coded while `LOGO_TYPES`/`LOGO_MAX_BYTES` (integrations/settings/logo.ts) are knip-unused exports. Use `LOGO_TYPES.join(',')`.
  - services/SeasonBar.tsx:22: `const now = currentMonth` is a pointless alias.
  - map/layers.ts:69,156,232,307: `// ---- Stops ----` style section banners in a 350-line file are noise.
- Category: verbosity, comments
- Severity: low
- Est. lines removed: ~30
- Behavior risk: none
- Confidence: high

### C-16 Inconsistent "latest ref" pattern: writes during render

- Where: settings/AppThemePicker.tsx:105-106 (`latest.current = { value, onPick }` in render); address/AddressAutocomplete.tsx:222 and portal/AddressAutocomplete.tsx (same line) set `lookup.current = …` in render. map/OlMap.tsx:81-85 and service-areas/AreaMapLayers.tsx:282-284 do the same thing in a `useEffect`.
- Category: readability
- Severity: low
- Problem: ref mutation during render is what React Compiler guidance and the react-hooks rules flag. The codebase does it two ways.
- Proposal: use the effect form everywhere. For AddressAutocomplete, compute `lookup` as a plain const and pass `apiKey`/`fetcher` into the effect deps instead of a ref (collapses with C-01).
- Est. lines removed: ~2
- Behavior risk: low
- Confidence: med

### C-17 DetailsCard pushes "dirty" to its parent through an effect

- Where: quotes/QuoteEditor.tsx:349-352
- Category: verbosity
- Severity: low
- Problem: a `useEffect` syncs derived local state (`dirty`) up into `QuoteEditor` state. This is the "effect for syncing state" pattern, and its only use is SendQuoteDialog's `unsaved` warning.
- Proposal: leave it as is unless QuoteEditor is restructured. Lifting the four detail fields into QuoteEditor would remove the effect and the `detailsDirty` state but loses the reset-by-`key` trick. Low value; listed for completeness.
- Est. lines removed: ~5
- Behavior risk: low
- Confidence: med

## Incidental bugs

None noticed that are egregious. Worth knowing (not a bug): C-02's `quoteLink` router exposes three unused `publicProcedure` endpoints (get/approve/decline by token). They are token-gated, but they are dead attack surface. The owning agent should confirm whether they should be removed.

## Checked clean

- src/components/map/MapView.tsx
- src/components/map/OlMap.tsx (apart from C-16 context)
- src/components/map/types.ts (its high comment ratio is prop docs that explain units, framing and why; keep them)
- src/components/map/UnplacedStops.tsx
- src/lib/map/polyline.ts
- src/lib/map/providers.ts
- src/components/route-builder/RouteBuilderLive.tsx
- src/components/service-areas/AreaForm.tsx
- src/components/service-areas/RegionForm.tsx
- src/components/service-areas/CoveragePanel.tsx
- src/components/service-areas/AreaList.tsx
- src/components/service-areas/ImpactDialog.tsx
- src/components/service-areas/AreaMap.tsx (apart from C-08)
- src/components/team/availability-utils.ts
- src/components/team/InvitationDelivery.tsx
- src/components/team/InvitationAcceptance.tsx
- src/components/team/MembersTab.tsx (apart from C-04)
- src/components/quotes/SendQuoteDialog.tsx
- src/components/quotes/QuoteConversation.tsx
- src/components/quotes/PublicQuote.tsx (apart from C-05)
- src/components/services/PrecipitationFields.tsx
- src/components/settings/PresetGrid.tsx
- src/components/settings/PortalPaletteCard.tsx
- src/components/settings/QrCode.tsx
- src/components/requests/RequestDetail.tsx
- src/components/requests/ScheduleVisitForm.tsx
- src/components/clients/ClientAddressModal.tsx (apart from C-01/C-10)
- src/components/clients/PropertyModal.tsx (apart from C-01)
