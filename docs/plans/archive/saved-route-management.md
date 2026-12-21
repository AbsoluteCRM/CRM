# Plan: Saved route management

- **Slug / branch** `saved-route-management` / `feat/saved-route-management`
- **Tier** Full, UI and tRPC feature
- **Status** implemented
- **Confidence** 96%, based on confirmed flow, layout and calendar decisions and existing planning APIs
- **Plan-mode file** `docs/plans/archive/saved-route-management.md`

## Original request

> To continue on with the recent work on saved routes. Let's create a seperate screen for managing the route. Right now the modal is messy and unclear as the the information being presented. We should create a new screen that displays the route in map form, allows a calendar view for the route to see which dates it has populated, as well as all elements currently featured in the modal.

## Goal

Let dispatchers manage one saved route on a full page and see when it has actually populated the schedule.

## Decisions

| #   | Question | Answer                                                                                                         |
| --- | -------- | -------------------------------------------------------------------------------------------------------------- |
| Q1  | Scope    | Move all existing flows to the separate page, including creation, editing and deployment review.               |
| Q2  | Layout   | Open on ordered stops beside a live numbered map. Separate Calendar and Settings tabs.                         |
| Q3  | Calendar | Distinguish actual, projected, moved, skipped and problem dates. Select days for details and existing actions. |

## Open questions

None.

## Assumptions

| Assumption                                                                                 | User-confirmed?                                       |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| Use existing straight map connectors, stack on phones, and keep the global Month overview. | No, consistent with existing UI                       |
| Calendar reflects saved data. Save before deploying or modifying runs.                     | No, existing operations require persisted definitions |

## Design refs

- No mock. Update Saved routes, Month and deployment review, automatic publication and outlook in docs/route-builder/ui.md. Add management screen, shots and docs/design/decisions.md.

## Layers touched

- [x] tRPC procedures, routes, UI, stories, tests and design record

Security review required for src/integrations/trpc and src/routes. Existing property columns, authentication, RLS and tracing suffice. No migration, generated database types or middleware change.

## Changes

### Procedures

| Procedure              | Input                                    | Output                                                                | Roles allowed         |
| ---------------------- | ---------------------------------------- | --------------------------------------------------------------------- | --------------------- |
| routes.savedDetail     | existing organization and saved route ID | existing detail plus nullable property latitude and longitude per job | existing manageRoutes |
| routes.savedJobOptions | existing organization, cursor and search | same coordinate fields per option                                     | existing manageRoutes |

In src/integrations/trpc/routes.saved.ts extend jobFields, readJob and Zod outputs. Preserve org filters and permissions. Update inferred consumers, new-job mapping and fixtures. Use existing selected property coordinates or refresh options on creation. Keep mutations and calendar contracts unchanged.

### Routes and UI

- Add authenticated sibling file src/routes/_authed/route-builder_.saved.$savedRouteId.tsx at /route-builder/saved/$savedRouteId (UUID or new). Generate route tree. Validate tab, month, selected date, origin (saved or global month with return month), deployment date, occurrenceDate and crewId via Zod. Resolve name from detail. Use manageJobs, useOrgScope, company timezone and crews as in route-builder.tsx, component queries only. Key state by organization and route.
- RoutePlanningViews and SavedRoutesList link New, Manage and Deploy to the page. Preserve list search, filters and pagination controls. Keep global Day and Month. Forward Month deployment and run edits to the page with selected date and run identity, deriving permitted actions from refreshed records. Cancel returns to source. Successful deployment opens Day with existing feedback.
- Refactor SavedRouteEditor into a single persistent draft with header name, Save, Cancel and Deploy for eligible saved definitions. Stops tab pairs reorder/remove, search, pagination, add and inline RouteServiceJobForm with shared MapView. Match pins and rows by job ID, sync selection and order immediately, number before filtering missing points, list unplaced jobs, handle empty and coincident stops. Use responsive stacked layout and keyboard controls.
- Settings contains name, default crew, cadence, dates, weekdays, publication mode and horizon, archive confirmation. Preserve frequency compatibility, alternate weeks, conversion preview, protected visits, agreement exceptions and explicit approvals, publication review and DeploymentOutlook. Reveal validation in its tab. Preserve unsaved edits across tabs, warn before leaving, prevent double submits. Save invalidates scoped queries, opens returned ID on create and refreshes revision on edit. Archive returns to list.
- Reuse RouteDeploymentMonth with route filter before day grouping, counts and agenda. Retain only linked daily routes and outcomes for this definition. Group by effective date, label moved origins, actual draft/published/in progress/completed, coverage, changed, projections, skips and automation states separately. Keep month navigation, today, polling, retry, selected agenda and Day links. New routes explain save first. Dirty drafts label saved calendar and disable run changes.
- Convert RouteDeploymentDialog and Month override modal to inline page panels. Preserve all eligible review, deploy, skip, move, retry and published stop actions, consent, crew and regional checks, preview, conflict resolution, idempotent retry and cache refresh. Revalidate linked selections against current month data before acting. Never auto-submit from URL.

### Acceptance criteria

1. All former saved route management dialogs work on the page, including links from Month and direct reload.
2. Map reflects draft order and selection. Jobs missing locations remain editable.
3. Calendar isolates one route even on shared crew days, differentiates populated and projected dates, and preserves action eligibility.
4. Creation, updates, archive and deployment preserve existing scheduling safeguards on phone and desktop.

## Commits

1. Add saved route management plan (main agent).
2. Expose saved job coordinates and test scoped results (implementer).
3. Move saved route workflows onto a mapped management page and adapt stories (implementer).
4. Complete interaction coverage and record verified screens (implementer, main agent supplies verified shots and archives implemented plan before review).

## Unhappy paths

Show loading, empty and retry states for detail, jobs, calendar, outcomes and preview. Deny unauthorized access and show unavailable for missing, archived or foreign IDs. Reject invalid action context. Clear stale selections on scope change. Keep edits on failure, offer explicit reload on revision conflict, and preserve recovery after partial writes.

## Out of scope

Road routing, optimization, scheduling rule changes and historical reconstruction.

## Dependencies not to add

No new map, calendar or state libraries.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

Apply workflow Definition of done. Extend routes.saved.test.ts with coordinate/null, cross-tenant, multi-org and role checks using dedicated test orgs. Extend RoutePlanning.stories.tsx with play tests for navigation, pin order, missing coordinates, draft retention, save/review, mixed-route isolation, moved dates, run actions and deployment recovery. Verify signed-in pnpm dev with Playwright including refresh, back, dirty navigation and phone layout. Capture 1440×900 and 390×844 at 2x for changed screens. Run reviewer and security gates.

## Scope-change log

_None._
