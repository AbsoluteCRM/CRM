# Plan: Mobile UI pass (phone shell + key pages)

- **Slug / branch**: `mobile-ui` / `feat/mobile-ui`
- **Tier**: full (user's choice; touches `src/routes/**` and several UI areas)
- **Status**: audited (round 3 pass)
- **Confidence**: 95%. Nav pattern, bar contents, scope, tier, merge policy and isolation are user answers. Page defects were verified at file:line, and audit round 1 corrected the misreads. The remaining choices are minor agent defaults (D1–D7) that the user may veto.
- **Plan-mode file**: `~/.claude/plans/our-mobile-uis-could-greedy-honey-of-1cc150c6-9bba-4380-8e17-399a6d93acb3.md`

## Original request

> Our mobile UIs could do with some work heres an example of what it looks like now. Do this in a seperate worktree incase you don't finish before our presentation There is a running stack in this dir [screenshot: Calendar at phone width, with the 76px dark sidebar rail taking ~25% of the screen and the week cards squeezed into two columns]

## Goal

On phones (<768px), the app uses the full screen width. A bottom navigation bar with the 5 sections someone needs in the field replaces the left rail. Swiping up on the bar expands it to show the rest. Dashboard, Calendar, Requests and Jobs get a phone layout pass so nothing scrolls sideways or gets squeezed. Tablet and desktop stay as they are. All work happens in a separate git worktree and ends at a PR that is merged through the gate once it passes. `main` and the running stack in `/home/eric/projects/absolutecrm/crm` are not touched.

## Decisions

| #   | Question                 | Answer                                                                                                                   |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Q1  | Phone navigation pattern | "Top 5 on bottom bar, with swipe up to expand." Top = what someone needs on mobile; avoid big-screen tools.              |
| Q2  | Which 5                  | Home (Dashboard), Requests, Calendar, Jobs, Clients. Swipe-up reveals Route Builder, Team, Services, Settings.           |
| Q3  | Scope                    | The shell, plus a phone pass on Dashboard, Calendar, Requests and Jobs. Other pages get only the shell.                  |
| Q4  | Tier                     | Full, `feat/mobile-ui`.                                                                                                  |
| Q5  | Merge                    | Originally: stop at a ready PR. Changed by the user mid-build: "merge to main when done", through the repo's merge gate. |
| Q6  | Isolation                | Separate worktree; leave the running stack in the main checkout alone.                                                   |

Agent defaults (the user may veto them):

- **D1**: The phone breakpoint is `md` (768px). Below it there is a bottom bar and no rail. At `md` and up, the current hover rail is unchanged.
- **D2**: Swipe-up is hand-rolled with pointer events on the whole bar, matching Q1's "swipe up" on the bar.
  - An upward drag of more than ~40px, or an upward flick, that starts anywhere on the bar (icons included) expands the sheet.
  - A tap with movement under ~8px still follows the link.
  - Dragging down on the sheet or tapping the backdrop collapses it.
  - A visible grab handle above the items is a `<button aria-expanded aria-controls>`, so tap and keyboard also work.
  - No new dependency.
- **D3**: The expanded sheet also shows the org name and role card, as in the rail footer. Switching orgs stays in the header.
- **D4**: Role filtering uses `useRole().canSee(section)`.
  - If fewer than 5 primary items are visible, the bar spaces the visible ones evenly.
  - If no "more" items are visible, there is no handle.
  - If nothing at all is visible (role still `null` while loading, or no org), the bar isn't rendered. The bottom clearance padding stays, which is harmless extra scroll.
- **D5**: The Requests item on the bottom bar shows the `useNewRequests().count` badge.
- **D6**: Below `sm`, the Calendar shows the week as a compact 7-column strip of day chips (weekday letter, date number, job count, today ring) instead of a 2-column grid of large cards. The large cards return at `sm` and up.
- **D7**: Page frames, plus `_authed.tsx`'s wrapper and `<main>`, use `h-dvh` instead of `h-screen`. This fixes the iOS Safari toolbar cutting off the bottom of inner-scroll pages, which the bar would otherwise make worse.
- **D8**: `viewport-fit=cover` is not added. It would push the rail and page gutters under the notch in landscape on every route, including the portal and landing page. Without it, the `env(safe-area-inset-bottom)` padding is just 0, and Safari keeps the bar clear of the home indicator itself.

## Open questions

- None.

## Assumptions

| Assumption                                                                                                                                                                                                | User-confirmed? |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| "Phone" means <768px, and tablets keep the rail                                                                                                                                                           | no (D1)         |
| The main agent's worktree is `/home/eric/projects/absolutecrm/crm-mobile-ui` on `feat/mobile-ui` from `origin/main`. Its dev server runs with `PORT=3001 pnpm dev --port 3001` and `.env.local` copied in | no (follows Q6) |
| Clients, Team, Services, Settings, Route Builder and Onboarding need only the shell fix                                                                                                                   | yes (Q3)        |

## Design refs

- Mock: none. The user's screenshot is the "before"; the UI is proposed below.
- Screens:
  - New `docs/app-shell/ui.md` with one section, "Phone navigation" (collapsed and expanded). Shots: `mobile-nav-phone.png` and `mobile-nav-phone-expanded.png`.
  - A "Phone layout" note in `docs/dashboard/ui.md`, `docs/calendar/ui.md` and `docs/requests/ui.md`.
  - A new `## All jobs` section in `docs/jobs/ui.md` (Route, Roles, Layout, States, Interactions, Data, Origin, Code), covering the table at `sm` and up and the card list on phones. The intro line saying the rest of `/jobs` predates the record is updated.
  - New phone shots at 390×844 @2x for the new layouts: `docs/calendar/shots/calendar-phone.png` (day strip and selected-day route), `docs/jobs/shots/all-jobs-phone.png` (card list), and `docs/requests/shots/requests-phone.png` (stepper chips and card list), each embedded in its `ui.md` section.
  - An entry in `docs/design/decisions.md` and a row in the README feature table.
  - Every committed phone shot of an `_authed` screen is re-captured, because the rail is gone at that width (README: "A PR that changes a screen re-captures its shots"): `docs/dashboard/shots/dashboard-phone.png`, `docs/settings/shots/company-profile-phone.png`, `docs/route-builder/shots/published-crew-route-phone.png`, `docs/services/shots/service-add-phone.png`, `service-edit-phone.png`, `docs/quotes/shots/quote-editor-phone.png`, `quote-send-dialog-phone.png`, `staff-conversation-phone.png`, `converted-quote-job-phone.png`, and `docs/requests/shots/schedule-approved-visit-phone.png`. The public customer and portal shots (`customer-*`) are unaffected and not re-captured.

## Layers touched

- [x] Routes (`src/routes/_authed.tsx` layout; markup and class changes in `_authed/dashboard.tsx`, `_authed/jobs.tsx`, `_authed/onboarding.tsx`)
- [x] UI components
- [x] Stories (+ interaction tests)
- [x] Design record
- No changes to migrations, RLS, types, middleware, procedures, `src/integrations/**` or Sentry.

Security-gated paths touched: `src/routes/_authed.tsx`, `src/routes/_authed/dashboard.tsx`, `src/routes/_authed/jobs.tsx`, `src/routes/_authed/onboarding.tsx`. The changes are presentational only, but the `security` agent still gates the merge.

## Changes

### Shell

- **`src/components/layout/navItems.ts`** (new). `NAV` moves out of `SidePanel.tsx` unchanged and still has no Settings entry, so the rail doesn't show Settings twice. New exports:
  - `MOBILE_PRIMARY` = dashboard, requests, calendar, jobs, clients. Each has a `mobileLabel` for the short bar label, and Dashboard's is "Home".
  - `MOBILE_MORE` = route-builder, teams, services, plus a Settings item `{ label: 'Settings', icon: Settings, to: '/settings', section: 'settings' }`.
- **`src/components/layout/SidePanel.tsx`**: imports `NAV`. The spacer and the `<nav>` get `hidden md:block` / `hidden md:flex`. Nothing else changes.
- **`src/components/layout/MobileNav.tsx`** (new, `md:hidden`). It is split in two so it can be tested without the gated org context:
  - `MobileNavView` is presentational. Props: `primary`, `more` (already role-filtered items), `requestBadge`, `org: { name, roleLabel } | null`, `pathname`.
  - `MobileNav` binds `useRole`, `useOrganization`, `useNewRequests` and `useRouterState` to the view.
  - The bar is fixed at the bottom, `z-50`, with a `bg-(--leaf-900)` background and `pb-[env(safe-area-inset-bottom)]`. It holds equal-width `Link`s (icon plus a short label, tap targets of at least 44px) with the rail's lime active pill (`activeProps`).
  - Swiping up on the bar, or tapping the grab handle above the items, opens a sheet over a backdrop (D2). The sheet shows the "more" items as a 2-column grid and the org card (D3). Its `max-h` is capped, and it scrolls internally in landscape.
  - Pointer capture starts only after the ~8px drag threshold, and the click that follows a drag is suppressed, so link taps keep working.
  - The sheet closes on a downward drag, a tap on any item (even the current page's), a backdrop tap, Esc, or a route change. When it opens, focus moves into it, and when it closes, focus returns to the handle.
  - The bar has `touch-action: none`. It sits outside the page's scroll container, so page scrolling is unaffected.
  - Modal (`ui.tsx:706`, `z-[60]`) and drawer (`:768`, `z-[55]`) overlays already sit above `z-50` (verified).
- **`src/routes/_authed.tsx`**: renders `<MobileNav />` next to `<SidePanel />`. `:29` and `:32` change `h-screen` to `h-dvh` (D7).
- **`src/components/layout/Header.tsx:236`**:
  - `pl-[92px]` becomes `pl-3 md:pl-[92px]`, with tighter gaps below `sm`.
  - `Menu` popovers get `max-w-[calc(100vw-1.5rem)]`. Their widths are inline, so the `max-w` caps them.
- **Bottom clearance**, via a shared class string `PHONE_NAV_CLEARANCE = 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0'` exported from `MobileNav.tsx`. It is used by:
  - `src/components/crm/PageShell.tsx:32`, which also changes `h-screen` to `h-dvh` (D7).
  - `src/routes/_authed/onboarding.tsx:189`, which also changes `h-screen` to `h-dvh` and `min-h-[calc(100vh-4rem)]` to `min-h-[calc(100dvh-4rem)]`. This is its own frame, not `PageShell`.
  - Below `sm`, PageShell's title, subtitle and actions stack cleanly.
- **Toasts**: `_authed` uses `<Toaster placement="below-header">` (`Header.tsx:235`, `top-20`), so it doesn't collide with the bar. Only the width is fixed:
  - In `src/lib/toast.tsx`, the `below-header` placement becomes `left-3 right-3 sm:left-auto sm:right-5`, so a `max-w-sm` (384px) toast fits a 390px screen.
  - The default `bottom-*` placement (portal only) is unchanged.

### Key pages

- **Dashboard** (`src/routes/_authed/dashboard.tsx`)
  - `:432` becomes `grid-cols-1 sm:grid-cols-3`. Below `sm`, reset each item's `border-l pl-4` and use a top divider instead.
  - `:656` stat strip becomes `grid-cols-2 sm:grid-cols-3` (it stays `grid-cols-2` when there are 2 stats).
  - Check the crew/worker view at 390px and fix any overflow the same way.
- **Calendar** (`src/components/calendar/WeekCalendar.tsx`)
  - `:164`: below `sm`, the 7-chip day strip (D6) shows. At `sm` and up, the current card grid stays as is.
  - `:258`: the crew `Segmented` keeps its sideways scroll, which is fine for chips.
  - `:281`: the map and stops stay stacked below `xl`. Check `RouteStopsGrid` at 390px.
- **Requests** (`src/components/requests/RequestsPanel.tsx`)
  - `:107` status stepper (`min-w-[900px]`): below `sm` it becomes a `grid-cols-2` chip grid; at `sm` and up it stays a row.
  - `:208` table (`min-w-[760px]`): below `sm`, a card list replaces it (contact, service, status, date). A card tap runs the row's existing handler. At `sm` and up the table stays.
- **Jobs** (`src/routes/_authed/jobs.tsx`)
  - `:285` table (`min-w-[900px]`): below `sm`, a card list replaces it.
    - Each card shows number and client, date, status, team, and the conflict marker (`:311-316`).
    - Price appears only when `access.can('viewRevenue')`, the same gate as the table (`:292-294`, `:352-356`).
    - A card tap opens `JobDrawer` exactly as the row does.
    - Only the table is hidden below `sm`. The "Loading jobs…" text and the `EmptyState` (siblings inside the wrapper) still show. Cards respect `rows.slice(0, limit)`.
  - `:464` `w-44` becomes `w-full sm:w-44`.
  - Check the `:567` `-ml-10` timeline at 390px.
- **Shared** (`src/components/crm/ui.tsx:985`): the photo delete button is always visible on touch: `flex sm:hidden sm:group-hover:flex`.

The card lists reuse each row's data and handlers. They add no queries or procedures. Existing "sample data" labels stay.

### Stories and tests

- The Storybook vitest addon renders at 1200×900 unless a story sets a viewport (`@storybook/addon-vitest/dist/vitest-plugin/test-utils.js:31-33`). Phone stories follow `PublicQuote.stories.tsx:95`, `globals: { viewport: { value: … , isRotated: false } }`. A 390×844 entry is added to `parameters.viewport.options`, because no built-in preset is 390 wide.
- `.storybook/preview.tsx` loads no CSS, so responsive classes only work in stories that import `'#/styles.css'`, as `DashboardWeather.stories.tsx` does. The MobileNav, RequestsPanel and WeekCalendar stories import it.
- Without it, both the table and the card list are in the accessibility tree. Query scoping therefore covers role queries as well as text queries.
- New `src/components/layout/MobileNav.stories.tsx` covers `MobileNavView` at phone viewport, with `play` tests for:
  - the 5 primary items and the badge;
  - a tap on the handle expanding the sheet with the 4 "more" items and the org card;
  - Esc collapsing it;
  - a worker-like props set (fewer items, no handle when `more` is empty);
  - the empty case rendering nothing.
- Existing `RequestsPanel.stories.tsx`: queries that now find duplicates are scoped with `within(canvas.getByRole('table'))`. That covers `getByText('Ava Green')` (`:104`, `:127`) and `getByRole('button', { name: 'Open request from Ava Green' })`. Add one phone-viewport story that asserts the card list (text queries scoped to it) and clicks a card.
- Existing `WeekCalendar.stories.tsx`: queries such as `getByRole('button', { name: /8 jobs/ })` (DaySelected, RouteMapShown, UpdateStop) are scoped to the desktop card grid, or the D6 chips get distinct accessible names. Add a phone story for the day strip.
- The implementer runs the storybook project to find any other duplicate-matching queries and scopes them the same way.

### Acceptance criteria

1. At 390×844, no `_authed` page shows the left rail, and the header's left padding is ≤16px. Dashboard, Calendar, Requests and Jobs have no horizontal page scroll.
2. The bottom bar shows Home, Requests, Calendar, Jobs and Clients, filtered by role. The active item is highlighted, and Requests shows its badge when the count is above 0.
3. Dragging the handle up, or tapping it, expands the sheet to show Route Builder, Team, Services and Settings (filtered by role) and the org card. Dragging down, tapping the backdrop, pressing Esc, or navigating collapses it.
4. Nothing ends up hidden behind the bar: the last element of every `_authed` page, including Onboarding's Continue/Create button, can be scrolled into view above it. `_authed` toasts fit within 390px.
5. At 390px, Dashboard, Calendar, Requests and Jobs have no squeezed 3-column grids, and no tables or steppers that scroll sideways.
6. At 768px and 1440px, the shell and pages look as they do on `main`. The rail is unchanged, and Settings appears once.

## Commits

Setup (main agent):

1. `git fetch origin && git worktree add -b feat/mobile-ui /home/eric/projects/absolutecrm/crm-mobile-ui origin/main`.
2. `cp .env.local` into the worktree, then run `pnpm install --frozen-lockfile` there.
3. Commit the plan, push, and open a draft PR.

Commits:

1. `Add plan for mobile UI pass` (main agent): `docs/plans/mobile-ui.md`.
2. `Add phone bottom navigation with swipe-up sheet` (implementer): `navItems.ts`, `MobileNav.tsx` and its stories, and the changes to `SidePanel`, `_authed.tsx`, `Header`, `PageShell`, `onboarding.tsx` and `toast.tsx` (below-header width only).
3. `Fit dashboard and calendar to phone width` (implementer): includes the WeekCalendar story updates.
4. `Add phone card lists to jobs and requests` (implementer): includes the `ui.tsx` photo button and the RequestsPanel story updates.
5. `Record mobile shell design and phone shots` (main agent, which has `.env.local` and can sign in): `docs/app-shell/ui.md`, the decisions entry, the README row, the `ui.md` notes and the new `## All jobs` section, and every phone shot listed under Design refs (new and re-captured), at 390×844 @2x. Shots use existing demo data only. Never send a real quote or email through Resend to set up a state. `docs/app-shell/ui.md` also notes that Onboarding uses the same frame clearance. Each shot is taken with the TanStack devtools trigger (`__root.tsx:56`, bottom-right in dev) hidden by a style injected in the shot script.

## Unhappy paths

- A role sees fewer than 5 primary items, no "more" items, or no items at all: handled as in D4.
- A swipe that starts on an icon: under ~8px of movement it is a tap and follows the link. A longer upward drag opens the sheet instead (D2).
- A drag that starts on page content: the bar is outside the page's scroll container, so the page scrolls normally.
- A modal or drawer is open: the overlays sit above the bar (z-index verified).
- Empty or loading lists on phones: the Jobs and Requests card lists show the same loading text and empty state as their tables.
- A landscape phone: the sheet's height is capped and it scrolls internally.

## Out of scope

- Phone passes on Clients, Team, Services, Settings, Route Builder and Onboarding beyond the shell fix (Q3). If one of them overflows sideways, it is noted in the PR, not fixed here.
- The public portal and landing pages, and the default `bottom-*` toast placement.
- Gesture libraries, PWA or install work, and moving the dev-only devtools trigger.

## Dependencies not to add

- `vaul`, `framer-motion`, or any gesture or sheet library (D2).

## Verify command

Run in `/home/eric/projects/absolutecrm/crm-mobile-ui` (not the main checkout, per Q6):

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

- The workflow's Definition of done. There are no procedure tests, because no procedures change.
- In the worktree, run `PORT=3001 pnpm dev --port 3001`. With Playwright, check 390×844, 768×1024 and 1440×900. The same injected style that hides the dev-only TanStack devtools trigger (bottom-right) is used here, so it doesn't intercept taps on Clients.
  - Walk Dashboard, Requests, Calendar, Jobs, Clients, Settings and Onboarding.
  - Expand the sheet by tap and by drag, then collapse it by Esc, backdrop and navigation.
  - Open a job and a request from their card lists.
  - Fire a toast.
  - Scroll each page to the bottom and confirm nothing is hidden behind the bar.
- Run the `reviewer`, then `security` (routes are gated). Then, if the merge gate passes (fresh verify, reviewer, security, `main` merged in, plan `implemented`, PR out of draft), `gh pr merge --merge` (Q5, as changed). Otherwise stop and report.

## Audit log

### Round 1 (`plan-auditor`): needs-changes, confidence high

| #   | Blocking finding (recurring?)                                                                                                | Resolution                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1   | The Calendar "week table" at `:258` doesn't exist; it's the crew `Segmented` (no)                                            | Fixed: verified. The Calendar change is now the phone day strip at `:164` (D6); `:258` is left as is. |
| 2   | The toast change targeted the portal-only `bottom-*` placement (no)                                                          | Fixed: the `bottom-*` placement is untouched; the `below-header` width is fitted to 390px.            |
| 3   | Onboarding doesn't use PageShell, so the bar covers its buttons; the zero-items case wasn't specified (no)                   | Fixed: the shared `PHONE_NAV_CLEARANCE` is applied to onboarding; D4 covers zero items.               |
| 4   | Stories render at 1200×900, so a `md:hidden` component can't be tested, and duplicate text breaks RequestsPanel stories (no) | Fixed: phone-viewport stories, `MobileNavView` split, existing queries scoped with `within(table)`.   |
| 5   | Phone shots of other `_authed` screens would still show the rail (no)                                                        | Fixed: every listed phone shot is re-captured in commit 5.                                            |

- **Non-blocking, adopted**:
  - Settings stays out of `NAV`, so the rail doesn't duplicate it.
  - `MobileNavView` is presentational, so `src/integrations/**` is untouched.
  - The main agent takes the shots.
  - Verify runs in the worktree, after `pnpm install`.
  - The devtools trigger is hidden in shots.
  - The dashboard's stacked border is reset.
  - Shot names follow the README.
  - The no-horizontal-scroll part of AC1 is limited to the four key pages.
- **Pre-existing, adopted**: `h-screen` becomes `h-dvh` (D7), a cheap fix that matters on real phones.

### Round 2 (`plan-auditor`): needs-changes, confidence high

| #   | Blocking finding (recurring?)                                                                                        | Resolution                                                                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The All jobs screen has no `ui.md` section, and the new Calendar, Jobs and Requests phone layouts have no shots (no) | Fixed: an `## All jobs` section is added to `docs/jobs/ui.md`, and `calendar-phone.png`, `all-jobs-phone.png` and `requests-phone.png` are named in Design refs and Commit 5. |

- **Non-blocking, adopted**:
  - Stories import `#/styles.css`, and role queries are scoped too (RequestsPanel and WeekCalendar).
  - The D4 padding contradiction is resolved: the padding stays.
  - The Jobs card gates price on `viewRevenue` and shows the conflict marker.
  - `viewport-fit=cover` is dropped (D8).
  - The whole bar takes the swipe (D2).
  - `_authed.tsx` uses `h-dvh`.
  - The devtools trigger is hidden during verification.
  - The dev server runs as `PORT=3001`.
  - Stories use a custom 390 viewport.
  - The impossible "org loading" unhappy path is removed.
- **Pre-existing, noted**: Modal `max-h-[92vh]` (`ui.tsx:713`) on iOS, and the "Shots: pending" notes in calendar and jobs (those desktop shots are not in scope).

### Round 3 (`plan-auditor`): pass, confidence high

- **Non-blocking, adopted**:
  - The unhappy-path wording now matches D2.
  - Pointer capture starts only after the drag threshold.
  - The "Home" label lives in `navItems.ts`.
  - The Jobs card list keeps its loading and empty states and respects the row limit.
  - The sheet closes on any item tap.
  - Shots come from demo data only, with no Resend sends.
  - The Onboarding frame is noted in the app-shell `ui.md`.
  - The phone RequestsPanel story scopes its text queries to the card list.
- **Pre-existing**: the Header notifications menu sits about 2px off-screen at 390px. The tighter phone gaps fix it.

## Scope-change log

- Q5 changed by the user while building: from "stop at a ready PR" to "merge to main when done", through the gate.
