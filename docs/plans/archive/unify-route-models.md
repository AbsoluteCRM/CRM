# Plan: Unify the route models (#82)

- **Slug / branch**: `unify-route-models` / `chore/unify-route-models`
- **Tier**: full (types, two screens' components and a gated route file)
- **Status**: implemented
- **Confidence**: 95%. The map and date behaviour below was read and run, not assumed, and Eric answered the one choice that could change the outcome (Q3).

## Original request

> Your job is to pick up and work on ALL open github issues for this project. Plan each problem and assign the work to subagents so your thread is kept clean for other works.

Approved scope (2026-12-21): "**#82**: one stop/route type, one `RouteMap`, and `date-fns` inside `crm/format.ts`, which keeps its function names", under "clean-up, no new behaviour".

Issue #82's scope line: "one stop and route type derived from the `routes` / `route_stops` tables, one `RouteMap`, and `format.ts` date maths replaced with `date-fns`." This plan narrows the first part (Q3). The issue also names `addMonths` and `isWeekend`; neither exists in `format.ts` any more.

## Goal

The calendar and the jobs screens use one stop type and one map component, and `format.ts` does its date maths with `date-fns`. Nothing a user sees changes.

## Decisions

| #   | Question                                                       | Answer                                                                                                                                                                                                                                                                                                                    |
| --- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | How far does the date swap reach?                              | Only inside `crm/format.ts`, exported names unchanged                                                                                                                                                                                                                                                                     |
| 2   | New behaviour?                                                 | None                                                                                                                                                                                                                                                                                                                      |
| 3   | Does the Route Builder keep its own server-inferred stop type? | "Keep two types" (Eric, 2026-12-21). Calendar and Jobs share one; Route Builder keeps the one its server code returns. `routes.list` returns `route_stops` rows, `jobs.board` returns visits, including ones on no route. This is narrower than the issue's single type derived from the `routes` / `route_stops` tables. |

Agent defaults (minor; the user may veto them):

- **D1**: `src/components/crm/RouteMap.tsx` is the survivor. Its path, default export and existing call sites stay, so `JobDrawer.tsx` and `jobs.tsx` need no edit.
- **D2**: The hand-written stop type is renamed `VisitStop`. `RouteStop` and `DayRoute` then each have one definition, the tRPC-inferred ones in `src/integrations/routes/routes.ts`.
- **D3**: `parseDate`, `toISODate`, `startOfMonth` and all `fmt*`/`relativeTime` functions keep their bodies. The date traps table says why.
- **D4**: `RouteMap` loses its `className` and `basemap` props. No caller or story passes them.

## Open questions

- None.

## Assumptions

| Assumption                                                                                         | User-confirmed?                                                                                                      |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| The calendar only ever maps one crew's stops, so one `color` covers its pins and line              | no; verified, `WeekCalendar.tsx` filters by `activeCrew`, and `calendar.tsx` gives every stop a crew or `UNASSIGNED` |
| `date-fns` 4.4.0 matches today's `addDays`, `startOfWeek` and `previousMonthToDate` on valid dates | no; verified by running both over every day from 2009-12 to 2028-03 in 9 time zones, 0 differences                   |
| `vi.stubEnv('TZ', …)` changes the zone inside a unit test                                          | no; verified on Vitest 5.1.2, the locked version                                                                     |
| `mock-routes.ts` imports nothing from `src/mocks` (#76's comment says it does)                     | no; verified by grep                                                                                                 |
| `diffDays` has no caller                                                                           | no; verified by grep. It stays, because the names are kept                                                           |
| No open PR changes `format.ts` or `crm/RouteMap.tsx`                                               | no; verified against the file lists of all eight                                                                     |

## Design refs

- Mock: none, no visual change.
- Screens: no visual change in the app. Story-only visuals change: crew names in headings, crew dots and badge colours in the calendar stories.

## Order against other work

- **#126**: no shared files. It changes `JobDrawer.tsx` and `docs/jobs/ui.md`, and this plan edits neither, so it can build before or after #126.
- **#76**: land this first. #76 also waits on #126 and a design review. This PR moves `demoLonLat` and `CITY_FRAMES` into `src/mocks/crm-seed.ts`, their only remaining caller, so #76 deletes them with the folder and has nothing else to do here. If #76 lands first, commit 7 deletes them from `route.ts` instead of moving them. Both PRs edit `routes/_authed/calendar.tsx`: #76 the "New job" form, this one the week shaping.
- **#112** (mobile, no issue) edits `WeekCalendar.tsx`, its stories and `jobs.tsx`. It will conflict in the first two.
- **Route Builder**: no file under `src/components/route-builder/**` or `src/integrations/routes/**` is edited. Eleven of its files import `format.ts`; the kept signatures and the tests in commit 2 protect them.

## Layers touched

- [x] UI components, stories, tests, design record text (`docs/calendar/ui.md`)
- [ ] Migration, RLS, `docs/database`, types, middleware, procedures, Sentry: none

Security-gated paths touched: `src/routes/_authed/calendar.tsx`, so `security` gates the merge.

## Changes

### The two maps today

Both wrap `MapView`, so framing, zoom, pin and line styling, basemap, yard tile and the "Not on the map" list are already shared. Neither has popups. Numbers follow list order and count unplaced stops, completed stops are faded, and the path starts and ends at the yard, in both.

| Difference                                  | Calendar                                         | Jobs and drawer                    | In the one component             |
| ------------------------------------------- | ------------------------------------------------ | ---------------------------------- | -------------------------------- |
| Pin text                                    | `1. Ann, 9 AM, <full address>`                   | `1. <street>, ETA 9:05 AM`         | `describe(stop)`                 |
| Unplaced row                                | client, full address                             | street, `ETA 9:05 AM`              | `describe(stop)`                 |
| Time used                                   | start of the window                              | planned ETA, else start            | `describe(stop)`                 |
| Leg minutes                                 | none                                             | shown                              | existing `showLegs`              |
| Box                                         | fills its column, min 320px, 22px radius, border | full width, 16:10, 16px radius     | `fill`                           |
| Colour                                      | first stop's crew                                | `color` prop                       | caller passes `color`            |
| No stops                                    | renders nothing                                  | still renders, for the other crews | `WeekCalendar` doesn't render it |
| Stop order                                  | by start time                                    | by route sequence, then start      | stays in the callers             |
| Selecting, other crews, fixed frame, notice | none                                             | yes                                | existing optional props, unset   |

So the component gains two props, and the calendar's rules stay in the calendar:

```ts
/** Text for a stop. The default is the street and its ETA. */
describe?: (stop: VisitStop) => { pin: string; title: string; detail: string }
/** Fill the parent's height (min 320px) instead of 16:10. */
fill?: boolean
```

`pin` excludes the number; the component adds `${n}. `. With `fill`, the outer div is `flex h-full flex-col gap-3`, the `relative` wrapper adds `flex flex-1 flex-col`, and `MapView` gets the calendar's current classes and `minHeight: 320`.

### Types

- `src/components/crm/route.ts`: rename `RouteStop` to `VisitStop` (`{ job: JobRow, driveFromPrev, eta }`). Split the mapping half of `buildRoute` into `toVisitStops(ordered, yard)`; `buildRoute` sorts, then calls it. The calendar must not call `buildRoute`, because that sort would renumber its stops.
- `src/components/calendar/types.ts`: delete `RouteStop` and `DayRoute`. Add `CalendarDay { date: string; visits: Array<JobRow> }`. `StopStatus` and `StopUpdate` stay, since they are the dialog's own form values.
- New `src/components/calendar/visit.ts` (`types.ts` holds types only): `stopStatus(status)` moved from `calendar.tsx`, `visitAddress(job)` (street, city, region, `Canada`, blanks dropped) and `describeVisit(stop)` for the map.

### Calendar

- `routes/_authed/calendar.tsx`: `weekRoutes` returns `CalendarDay[]` with the same `onRoute` filter, and passes `crews={data?.crews ?? []}`. `updateStop` takes the `JobRow`, and still looks the row up by id so that it compares against fresh data.
- `WeekCalendar.tsx`: new `crews` prop. It resolves each visit's crew exactly as the page does now, including the `#2f7350` default and the `UNASSIGNED` pseudo-crew, which move here. It keeps the sort by `start` and the crew tabs in first-seen order. It renders `<RouteMap fill showLegs={false} describe={describeVisit} color={activeCrew.color} depot={depot} stops={toVisitStops(…)} />` only when the crew has stops. Keep the `activeCrew &&` guards: `activeCrew` is undefined on the live page when the selected day empties after a save, and the stop list is then empty.
- `RouteStopsGrid.tsx`, `RouteStopCard.tsx`, `StopUpdateModal.tsx`: take `JobRow` (the first two also take `color`) and read `clientName`, `serviceNames(job)`, `visitAddress(job)`, `start`, `notes`, `stopStatus(job.status)`.
- `mock-routes.ts`: same addresses, times and counts, returned as `CalendarDay[]` plus one crew. Stories only: headings gain the crew's name, because the crewless branch goes. The page never reached that branch.
- `WeekCalendar.stories.tsx`: every story gets the new `crews` prop, and `UpdateStop` maps the dialog's form values (`status`, `date`, `time`, `durationMinutes`, `notes`) to `JobRow` fields explicitly.
- `calendar/RouteMap.stories.tsx`: build its stops from the new fixtures. `calendar/RouteMap.tsx` takes a `color` prop until commit 6 deletes it.
- New `src/test/job-row.ts`: `jobRow(overrides)`, replacing the literal in `crm/RouteMap.stories.tsx` and shared with `mock-routes.ts` and `RouteMap.test.ts`.

### Dates in `format.ts`

| Function              | After                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------- |
| `addDays`             | `toISODate(shiftDays(parseDate(iso), days))`                                          |
| `diffDays`            | `differenceInCalendarDays(parseDate(a), parseDate(b))`                                |
| `startOfWeek`         | `toISODate(firstOfWeek(parseDate(iso), { weekStartsOn: 1 }))`                         |
| `previousMonthToDate` | `const to = subMonths(parseDate(today), 1)`, then `from: toISODate(firstOfMonth(to))` |

Import the `date-fns` functions under those other names, since they collide with this file's exports.

| Trap                          | Today                                                         | What the obvious swap would do                                                                                                  | Pinned by                                                                     |
| ----------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Invalid date into `toISODate` | returns `NaN-NaN-NaN`                                         | `format()` throws and blanks the screen. Reachable: nine digits in "Days ahead" (`SavedRouteEditor.tsx:189` runs during render) | `addDays('2026-12-21', 999_999_999)`, `addDays('', 1)`                        |
| Timestamp into `parseDate`    | first 10 characters, as a local day                           | `parseISO` converts the instant: `2026-12-21T05:00:00Z` becomes 20 Dec in Calgary                                               | that input, `America/Edmonton`                                                |
| Loose input                   | `2026-02-30` is 2 Mar, `2026-1-5` works, `2026-02` is invalid | `parseISO` rejects the first two and accepts the third                                                                          | one case each                                                                 |
| Years under 100               | `0002` reads as 1902                                          | `parseISO` gives year 2                                                                                                         | `addDays('0002-12-21', 0)`                                                    |
| `startOfMonth`                | text slice: `''` gives `-01`, `2026-02` gives `2026-02-01`    | `NaN-NaN-NaN`, which sorts after every date and breaks the month comparisons in `DeploymentOutlook.tsx:36-40`                   | both inputs                                                                   |
| Week start                    | Monday, so Sunday 20 Dec gives 14 Dec                         | the default is Sunday                                                                                                           | a Sunday, a Monday, and across New Year                                       |
| Daylight saving               | day steps and rounded day counts                              | dividing hours without rounding loses a day                                                                                     | 8 Mar and 1 Nov 2026 in Edmonton, 24 Apr 2026 in Cairo (no midnight that day) |
| Month ends                    | clamped to the shorter month                                  | `subMonths` clamps the same way                                                                                                 | existing tests plus 29 Feb 2028, 31 Mar and 31 Dec                            |
| Today                         | browser's local day                                           | a UTC day is tomorrow in the evening                                                                                            | `todayISO()` with a fake clock, 23:30 in Edmonton                             |
| Display text                  | `Intl`, `en-CA`; an invalid date reads `Invalid Date`         | `format` and `formatDistance` word it differently and throw                                                                     | `fmtDate`, `fmtLongDate`, `fmtWeekday`, `relativeTime` thresholds             |

Known differences, neither reachable: `previousMonthToDate` with a malformed date (its one caller passes `todayISO()`), and `diffDays` across the day Samoa skipped in 2011 (no callers).

### Acceptance criteria

1. `grep -rnE "export (type|interface) (RouteStop|DayRoute)\b" src` finds one line for each name, and there is one `RouteMap.tsx`.
2. Expected values written in commits 2 and 3 are unchanged at the PR head. Only the setup that builds a stop and the render call (component name and the `fill`, `describe`, `color`, `showLegs` props) may change. Commit 3's tests assert the props the stubbed `MapView` receives, the outer div's classes and the unplaced list, never the full HTML string.
3. `git diff origin/main --stat` lists nothing under `route-builder/`, `integrations/`, `JobDrawer.tsx` or `jobs.tsx`.
4. Calendar and Jobs look the same before and after, on desktop and phone.

## Commits

1. `Plan the route model clean-up` (implementer): this file.
2. `Pin the date helpers' behaviour` (implementer): `format.test.ts` only, one case per trap row, with zones set by `vi.stubEnv('TZ', …)` and an assertion that the zone took effect. Passes on the old code.
3. `Pin what each route map draws` (implementer): new `src/components/crm/RouteMap.test.ts`, which stubs `MapView`, renders both maps with `renderToStaticMarkup`, and checks the props `MapView` receives (stops, path, colour, leg labels, yard, classes, style), the outer div's classes and the unplaced list, never the full HTML string. Stories add the calendar box size in its 560 by 480 frame, and a `WeekCalendar` story where a day's only stop moves away and the map goes. Passes on the old code.
4. `Use date-fns for the date maths` (implementer): `format.ts` only.
5. `Give the calendar the jobs stop type` (implementer): the type, calendar, fixture and `src/test/job-row.ts` changes. `calendar/RouteMap.tsx` stays for now, reading `VisitStop` and taking `color`; `WeekCalendar.stories.tsx` and `calendar/RouteMap.stories.tsx` change with it.
6. `Use one route map` (implementer): `describe` and `fill`, D4, delete `calendar/RouteMap.tsx` and its stories, move their cases into `crm/RouteMap.stories.tsx`. The "no stops" case is covered by the commit 3 calendar story.
7. `Move the demo coordinates to the demo store` (implementer): `demoLonLat` and `CITY_FRAMES` go to `crm-seed.ts`; the map stories use literal lon/lat.
8. `Update the calendar record` (implementer): code paths and data notes in `docs/calendar/ui.md`; plan status `implemented`, filed as #84's rules say.

## Unhappy paths

- **Visit with no crew, or a crew missing from the board**: "Unassigned", grey, as now.
- **No location**: keeps its number and is listed under the map.
- **Selected day empties after a save**: no map, "0 stops", empty list, as now.
- **Week still loading**: `weekRoutes` still returns seven empty days until the loaded week matches.
- **Row gone when the dialog saves**: `updateStop` returns false and the dialog stays open.
- **`main` changes `format.ts` or a calendar file before merge**: rerun commits 2 and 3's tests on the merged tree before resolving anything else.

## Out of scope

- The calendar draws the first crew's yard for every crew, and shows window starts where Jobs shows ETAs. Both look like bugs; both stay.
- Hand-written UTC date code elsewhere: `shiftDate` in `integrations/jobs/model.ts`, the validators in `trpc/services.ts` and `trpc/teams.ts`, `dashboard.tsx:215`, `RouteDeploymentMonth.tsx`.
- The repeated `#2f7350` default (audit B-15), and moving files into `src/features` (#80).

## Dependencies not to add

- `@date-fns/tz`, `@date-fns/utc`, another date library, or a DOM test environment for the unit project.

## Verify command

```
devenv shell -- bash -c 'pnpm install --frozen-lockfile && pnpm exec tsc --noEmit && pnpm lint && pnpm check && pnpm exec vitest run && pnpm build'
```

## Verification

- Each of commits 2 to 7 passes `pnpm exec tsc --noEmit` and `pnpm exec vitest run` on its own.
- Running app, as a dispatcher and a worker: Calendar (switch crew, update a stop, a stop with no location), Jobs route view (switch crew, click a pin) and the drawer's Route tab. Run against the local Supabase stack.
- `reviewer`, then `security`. Verdicts go in the PR description.

## Scope-change log

- 2026-12-21: where this plan says `America/Edmonton` for the date tests, they use `America/Denver` (same offsets and change days). CI's Node has newer time zone data that keeps Alberta on UTC-6 after 1 November 2026, which broke the `todayISO` case. No expected value changed.
