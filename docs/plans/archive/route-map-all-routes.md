# Plan: All routes on the map, click to select

- **Slug / branch**: `route-map-all-routes` / `feat/route-map-all-routes`
- **Tier**: full (a `feat/` change across the shared map, Route Builder and
  the Jobs route, which is a security-gated path)
- **Status**: implemented
- **Confidence**: 95%, because scope, colour, selection style and both screens
  are user answers, and the data needed (every route's stops, colour and road
  path for the day) is already loaded on both screens (verified in
  `RouteBuilder.tsx` `routeOverlay` and `jobs.tsx` `Routes`). The remaining
  defaults (D1–D5) are minor UI choices.
- **Plan-mode file**: `~/.claude/plans/robust-splashing-swing-of-19dd465a-14e3-5684-a8b3-f35ebfbbd3fc.md`

## Context

While preparing CapCon screenshots, the user saw that the Route Builder map draws
only the selected crew's route over the service areas. They want every crew's
route for the day drawn at once, in the crew's colour (the same colour as that
crew's service area outline), and clicking a route on the map should open it in
the side panel. The same treatment applies to the Jobs "Routes & dispatch" map.

## Original request

> Now that I'm looking at the map, a cool feature would be to see all of the
> routes display in the corresponding colours of the vector. Then clicking on it
> would pull up the route in the side panel.
>
> Could we build something and get some screenshots?

## Goal

On Route Builder and on Jobs → Routes & dispatch, the map shows every crew's
route for the chosen date in that crew's colour. The selected route is drawn as
today (thick line, numbered pins); the others are thin, faded lines with small
dots. Clicking another route's line or dot selects it, which updates the side
panel exactly as choosing it from the existing route chips / crew switcher does.
Screenshots of the result go in the design record and to the user.

## Decisions

| #   | Question                               | Answer                                                                                                                                                                 |
| --- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Full feature PR or local prototype?    | Full feature PR                                                                                                                                                        |
| Q2  | Route colour?                          | Crew colour (matches the crew's service area outline)                                                                                                                  |
| Q3  | How does the selected route stand out? | Others fade (thin line, small dots), selected pops (thick, numbered). Click a line or stop to select. Map frames all of the day's routes and doesn't jump on selection |
| Q4  | Where?                                 | Route Builder and Routes & dispatch                                                                                                                                    |

Agent defaults (minor; the user may veto them):

- **D1**: Faded routes: 3 px line at ~55% opacity, 4 px dots, no numbers, drawn
  beneath the selected route and its stops; on Route Builder they sit above the
  area fills.
- **D2**: Hovering a faded route shows a pointer cursor only; no new tooltip UI.
- **D3**: On Route Builder a click that hits a route wins over the area under
  it (area selection still works on empty area space).
- **D4**: On Routes & dispatch a click on the selected crew's stop still opens
  that job (existing behaviour); a click on another crew's line or dot switches
  the crew (does not open a job).
- **D5**: Keyboard and screen-reader users keep the existing route chips and
  crew switcher; the map click is an extra path, not the only one.

## Open questions

- None.

## Assumptions

| Assumption                                                                                                                      | User-confirmed?                                                   |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Workers on Routes & dispatch still see only their own crew (the existing `crews` filter), so no other routes are drawn for them | no (keeps current access rules)                                   |
| The Teams page area editor stays as it is (no routes there)                                                                     | yes (Q4 named the two screens)                                    |
| No schema, RLS or tRPC change is needed                                                                                         | no (verified: both screens already load every route for the date) |

## Design refs

- Mock: none; the UI is the existing maps with an extra faded-routes layer.
- Screens: `docs/route-builder/ui.md` (Route Builder map), `docs/jobs/ui.md`
  (Routes & dispatch) — update layout and interactions, add shots.

## Layers touched

- [ ] Migration · [ ] RLS · [ ] `docs/database` · [ ] Types · [ ] Middleware · [ ] tRPC
- [x] Routes / loaders (`src/routes/_authed/jobs.tsx`, `route-builder.tsx`)
- [x] UI components · [x] Stories · [x] Tests (story interaction tests)
- [ ] Sentry (no server code)
- [x] Design record

Security-gated paths touched: `src/routes/_authed/jobs.tsx`,
`src/routes/_authed/route-builder.tsx` (UI only). The `security` agent gates the merge.

## Changes

### Schema / Middleware / Procedures

None. Both screens already have the data.

### Shared map (`src/components/map/`)

- `types.ts`: new `MapRouteSummary { id; name; color; path: LonLat[]; points: LonLat[] }`;
  `MapViewProps` gains `otherRoutes?: MapRouteSummary[]` and
  `onSelectRoute?: (id: string) => void`.
- `layers.ts`: `createOtherRoutesLayer(theme)` and `setOtherRoutes(layer, routes)`;
  features carry a `ROUTE_ID` key; the layer has `properties: { name: 'other-routes' }`.
  Style per D1. **Layer order (explicit zIndex)**: basemap 0 < service-area
  fills 1 (`AreaMapLayers`, unchanged) < other routes **2** < selected route
  **3** (was 1) < depot **4** (was 2) < stops **5** (was 3) < the area editor's
  draft polygon **6** (`service-area-draft`, was 2), so a shape being drawn or
  edited stays on top. Raising the
  selected route above the areas also fixes the existing case where it drew
  under the area fills.
- `OlMap.tsx`: add the layer; effect keyed on `JSON.stringify(otherRoutes)`;
  click: stop hit → `onSelectStop`, else other-route hit → `onSelectRoute`;
  pointer cursor for either. Framing: when `otherRoutes` is given, frame the
  sorted union of every route's `points` plus the selected route's depot and
  stops, so a selection change never re-frames.
- `MapRouteSummary.points` = every placed stop **plus the crew's yard when it
  has one** (so the framing union is stable on dispatch, where yards differ).
- `MapView.tsx`: pass the props through.

### Route Builder

- `RouteBuilder.tsx`: build `others = routes.filter(r ≠ selected).map(toSummary)`
  from the same data as `routeOverlay` (crew colour, road polyline or stop
  positions). Change `areas` to
  `areas({ route, others, onSelectRoute: setSelectedId })`.
- `route-builder.tsx`: pass the new object to `ServiceAreasSection`.
- `ServiceAreasSection.tsx` → `ServiceAreasEditor.tsx` → `AreaMap.tsx`: thread
  `others` and `onSelectRoute`; `AreaMap` gives them to `MapView` and frames
  all routes when any exist (else the city, as today).
- `AreaMapLayers.tsx`: in its `singleclick` handler, skip area selection when
  the pixel hits an `other-routes` feature (D3); in its `pointermove` handler,
  treat an `other-routes` hit as `cursor: pointer` (so it doesn't overwrite
  OlMap's cursor).
- `AreaMap.tsx`: passes `onSelectRoute` to `MapView` **only in `view` mode**;
  in `draw` and `pick` modes route clicks do nothing, so drawing a vertex or
  picking a city point never switches the selected route.

### Routes & dispatch (`src/routes/_authed/jobs.tsx`, `src/components/crm/RouteMap.tsx`)

- `Routes`: for each other visible crew, `buildRoute(rowsForCrew, crew.yard)`
  → `MapRouteSummary` (yard + placed stops as the path, crew colour).
- `RouteMap`: accept `otherRoutes` and `onSelectRoute`, pass to `MapView`.
  `onSelectRoute` = `setPicked`.
- **When the map renders**: when the selected crew has any stops (placed or
  not, so the existing "Not on the map" list still shows) **or** any other
  visible crew has placed stops. Framing on dispatch uses every visible crew's
  yard plus all placed stops, so picking an empty crew never re-frames.
- **Empty selected crew**: the map renders whenever any visible crew has placed
  stops on the date. If the selected crew has none, the map still shows the
  other routes (faded, clickable) with a small "No stops for <crew> on this
  day" note over the map, and the stats tiles show 0 / —. The full-width
  "No stops on this day" empty state remains only when **no** visible crew has
  stops on the date.

### Routes and UI

| Route                     | Screen            | States                                                                                                                                                               |
| ------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/route-builder`          | Service areas map | no routes (city frame, as today); one route (selected only); many (selected + faded others); routes with no placed stops (not drawn)                                 |
| `/jobs` Routes & dispatch | Route map         | selected crew has no stops but others do (map with faded others + note); no crew has stops (existing empty state); many crews (faded others); worker (own crew only) |

### Acceptance criteria

1. Route Builder with 5 routes on a date: the map shows 5 routes, each in its
   crew colour; the selected one has numbered pins, the other 4 are faded.
2. Clicking a faded route's line or dot on Route Builder selects it: the route
   chip, side-panel detail and the map's numbered route all switch to it; the
   map view does not re-frame.
3. Clicking empty space inside a service area still selects the area.
4. Routes & dispatch: all visible crews' routes show; clicking another crew's
   route switches the crew switcher, stats tiles and stop list; clicking a stop
   of the selected crew still opens the job drawer.
5. A worker on Routes & dispatch sees only their own crew's route.
6. The Teams page service-area map is unchanged.
7. Routes & dispatch with the selected crew empty and others busy: the map
   still shows the other routes, and clicking one switches to that crew.
8. On Route Builder the faded routes and the selected route draw above the
   service-area fills; while drawing or picking, clicking a route does not
   change the selected route.

## Commits

1. `docs: plan all routes on the map` (main agent): this plan as `docs/plans/route-map-all-routes.md`.
2. `feat(map): draw other routes faded and select them by click` (implementer): shared map changes + `MapView.stories.tsx` stories (many routes; click selects) with play tests.
3. `feat(route-builder): show every route on the areas map` (implementer): Route Builder threading + `RouteBuilder.stories.tsx` / `ServiceAreasEditor.stories.tsx` play tests for acceptance 1–3.
4. `feat(jobs): show every crew on the dispatch map` (implementer): `jobs.tsx` + `RouteMap.tsx`, story for `RouteMap` with other routes.
5. `docs(route-builder, jobs): record the all-routes maps` (main agent): `docs/route-builder/ui.md` and `docs/jobs/ui.md` updates (rewrite the "re-frames … when the crew or date changes" sentence and the "No stops … no map" state), `docs/design/decisions.md` entries for Q2 and Q3, and screenshots from the running app.

## Unhappy paths

- A route with no geocoded stops: not drawn; still in the chips.
- Overlapping routes: the selected route draws on top. A click that hits the selected route's line (or its stops) is handled first and never switches routes; only a click that hits no selected-route feature falls through to the topmost other route.
- Area colours vs crew colours: in the seed, "SE Calgary" and "Downtown core" use a different shade from their crew; routes follow the crew colour (Q2), noted in `ui.md`.
- A route that changes while selected (stop added/removed): layers re-keyed on content, as today.
- Map not ready: layers apply once the map exists (existing pattern).
- Area editor in draw or pick mode: route clicks are ignored (`onSelectRoute` not passed).
- Selected crew on dispatch has no stops: map stays, with others and a note (acceptance 7).

## Out of scope

- Road-following paths for dispatch (straight legs as today).
- Showing routes on the Teams page editor or the Calendar.
- Any data, schema or procedure change.

## Dependencies not to add

- None new; OpenLayers only.

## Verify command

```
pnpm lint && pnpm check && pnpm exec tsc --noEmit && pnpm exec vitest run
```

(The full run includes the other `MapView` consumers' stories:
`src/components/calendar/RouteMap.tsx`, `src/components/clients/PinLocationModal.tsx`.)

## Verification

- Definition of done from the workflow (tsc, lint, prettier, stories with
  interaction tests, verified in the running app, reviewer + security pass,
  docs updated).
- Verified in the running app against a local Supabase stack loaded with
  `supabase/seed.sql` ("Absolute Landscaping (Demo)", signed in as its owner),
  per `docs/database/seed.md`. Playwright shots per `docs/design/README.md`:
  1440×900 desktop at device scale 2, names like
  `route-builder-desktop-all-routes.png`,
  `route-builder-desktop-route-selected-from-map.png`,
  `routes-dispatch-desktop-all-crews.png`,
  `routes-dispatch-desktop-empty-crew.png`, saved to
  `docs/route-builder/shots/` and `docs/jobs/shots/` (Git LFS) and sent to the user.

## Audit log

### Round 1 (`plan-auditor`): needs-changes, confidence high

| #   | Blocking finding (recurring?)                                                                       | Resolution                                                                        |
| --- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1   | Dispatch empty state hides the map when the selected crew has no stops, so other routes vanish (no) | fixed: map renders when any crew has stops; note for the empty crew; acceptance 7 |
| 2   | Faded-routes zIndex would sit under area fills, contradicting D1 (no)                               | fixed: explicit zIndex order 0/1/2/3/4/5; acceptance 8                            |

- **Non-blocking adopted**: route hit in `AreaMapLayers` `pointermove`; `onSelectRoute` only in view mode; `points` include the yard; `decisions.md` in commit 5; full vitest run in Verify; rewrite the dispatch re-frame sentence; shot sizes and names; seed-based verification.
- **Pre-existing**: `docs/jobs/ui.md` still names the demo tenant store for Routes & dispatch data; `docs/route-builder/ui.md` says shots are pending while four exist; both corrected in commit 5 while those files are edited. Selected route under area fills: fixed by the new order.

### Round 2 (`plan-auditor`): pass, confidence high

- **Blocking**: none. Round 1 findings verified closed.
- **Non-blocking adopted**: map-render condition reworded (selected crew has any stops, or others have placed stops); dispatch framing includes every visible crew's yard; draft polygon zIndex 6; selected-route hits never switch routes; area-vs-crew colour mismatch noted; `docs/jobs/ui.md` Job drawer "As Routes & dispatch" cross-reference fixed in commit 5; D2 reworded.
- **Pre-existing**: `docs/service-areas/ui.md` names `/settings` for the editor; not touched here.

## Scope-change log

_None._
