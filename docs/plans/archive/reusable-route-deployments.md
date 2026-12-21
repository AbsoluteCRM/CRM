# Plan for reusable route deployments

- **Slug / branch** `reusable-route-deployments` / `feat/reusable-route-deployments`
- **Tier** Full. The feature spans data, job setup, dispatch, and the Route Builder.
- **Status** Implemented in PR #146. The user approved the audited draft.
- **Confidence** 95%. The user confirmed the deployment, crew, and visit behavior. The current schema and call sites confirm the operational constraints. Product defaults and implementation checks are listed below.
- **Plan-mode file** `docs/plans/reusable-route-deployments.md` (uncommitted draft).

## Original request

> I would like to look at the route builder. For routes, we need to make them more dynamic. The route should have types such as "as_needed" or "recurring" What I am trying to piece together is to make routes "as_needed" for things like snow routes that will always be the same route but only be deployed on snow days.&#x20;
>
> And for lawn care items where there is generally a regular reccurence regime we can make them recurr based on a schedule. I think a calendar format where we can view the months in advance for this would be the way to go. As well as having a toggle button for as_needed routes and reccuring routes. Please provide feedback on what the best way to make this flow work

> I think removing owernership of dates on routes is the way to go. We can create a route, without a set date, and then deploy that route to dates instead. That way it can be deployed whenever needed with or without recurrence.

> Yes, please draft a plan for this.

## Goal

Dispatch can save an ordered list of service jobs, optionally schedule it, see projected runs in a month calendar, and explicitly deploy it onto a date and crew. Snow deploys create visits from standing jobs. Lawn deploys reuse eligible visits or create due visits from the jobs' own schedules. A crew's daily route receives the stops and follows its existing publication workflow.

## Decisions

| Decision               | User direction                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Saved routes and dates | A saved route is undated. It can be deployed manually on any service date, with or without an optional recurrence schedule.     |
| Confirm every run      | “It should wait for a dispatcher to click deploy.” The calendar projects recurring runs months ahead.                           |
| Crew daily capacity    | “Yes one route per crew per day makes sense. We can just add to the route instead of creating new routes if there are changes.” |
| Stops and geography    | “dispatcher maintained but perhaps a suggestion of crew deployment based on region”                                             |
| Snow visit creation    | “Create visits from standing snow jobs (Recommended)”                                                                           |
| Already published      | “Append with explicit confirmation (Recommended)”                                                                               |
| Due lawn visits        | “Create due visits at Deploy (Recommended)”                                                                                     |

## Open questions

- No outstanding product decisions for the draft. Confirm migration parity and run the version-specific Supabase checks during implementation, before any hosted migration.

## Assumptions

| Assumption or default                                                                                                                                                                                     | Basis                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route Builder holds the Saved Routes, Day, and Month views.                                                                                                                                               | Proposed placement, user confirmation pending. Existing scheduling links already target Route Builder, and the separate Calendar has a weekly workflow for workers.                                                 |
| Route cadence supports weekly or every other week on selected weekdays, or monthly on a selected day of the month. Each takes a start date and an optional end date.                                      | Proposed control for seasonal lawn routes, user confirmation pending. A rolling month view uses previous/next month navigation.                                                                                     |
| Standing jobs are set up directly by authorized staff using an existing customer, property, and catalog service. New recurring service jobs support the catalog's weekly, biweekly, and monthly cadences. | Proposed direct office setup, user confirmation pending. The as-needed catalog enum is merged on `origin/main`, but the current job form and approved-request scheduling do not establish standing jobs.            |
| Each saved stop is one job. Editors can keep snow and lawn on separate routes or intentionally combine job kinds.                                                                                         | User confirmed dispatcher-maintained membership. Proposed use of job IDs and support for mixed membership, user confirmation pending. The job kind governs visit eligibility independently of the route's schedule. |
| Skip and Move apply to one projected occurrence. An already deployed run can be adjusted through the daily workflow.                                                                                      | Proposed scope for one-day exceptions, user confirmation pending. Crew/date history and invoicing stay on actual visits.                                                                                            |
| Date selection uses the organization's calendar, including earlier dates, subject to job eligibility and daily-route status.                                                                              | Follows the user's request to deploy whenever needed.                                                                                                                                                               |

## Design references

- Existing [Route Builder](../../route-builder/ui.md), [Calendar](../../calendar/ui.md), and [Service areas](../../service-areas/ui.md).
- No design mock supplied. Use the existing CRM form, tab, calendar, and accessible list patterns. Record the finished UI in `docs/route-builder/ui.md`, `docs/services/ui.md`, `docs/requests/ui.md` for the portal catalog, `docs/quotes/ui.md` for editor and public views, and `docs/jobs/ui.md` for the visit drawer. Record decisions in `docs/design/decisions.md`. Capture desktop screens and phone variants where a mobile layout exists.

## Layers touched

- [x] Migrations, RLS, pgTAP, database reference, ERD, and generated types
- [x] tRPC procedures, data hooks, Route Builder, and Services UI
- [x] Stories, procedure tests, browser verification, and design record
- [ ] New middleware or instrumentation. Use existing organization middleware and Sentry tRPC instrumentation.

Security review gates the PR because it touches `supabase/migrations/**`, `src/integrations/trpc/**`, `src/routes/**`, and `docs/database/rls.md`.

## Changes

### Schema and data

- Create migrations with the repository toolchain under `saved_route_deployments`. If using a new `job_kind` enum label, commit the `as_needed` label before the migration that uses it. The already merged `service_frequency.as_needed` label is a separate catalog concept.
- Add `saved_routes` with name, optional default crew, and archive timestamp. Add ordered `saved_route_jobs` with one entry per job per route and unique positions. Add optional one-to-one `saved_route_schedules` with cadence, effective dates, and either weekdays with ISO-week anchoring or a day of the month. Omit a monthly projection when the day does not exist that month. Add `saved_route_occurrence_overrides` keyed by original date with skipped or moved disposition. Keep recurrence dates on schedules and exceptions. Keep the public `routes` table for actual crew/day routes and retain `unique (organization_id, crew_id, route_date)`.
- Add `saved_route_deployments` keyed by organization and client request UUID for retry safety. Record saved route, service date, original occurrence date when applicable, actor, original crew, and optional composite daily-route reference. The same transaction records coverage in `saved_route_deployment_visits`: include newly attached and reviewed already-attached visits, and carry forward coverage from a prior receipt when supplementing the same linked daily route. Store this calendar coverage separately from the immutable list of actions taken by the current request. Serialize an occurrence's Deploy and Skip/Move writes on the parent saved route, with at most one active successful result per projected occurrence. An ad hoc deployment has no occurrence key. A manual deployment on a projected date can explicitly select that occurrence in the preview. Keep the original request identity and immutable commit result, including the original route ID, visit IDs, and stop outcomes, separate from nullable live links. Retry with the same actor and input returns that result before stale-preview checks. Reuse of a request UUID with changed inputs returns a conflict. A fresh confirmed deployment can reconnect a changed occurrence or add newly eligible stops. Its receipt becomes the current one only when the transaction succeeds, preserving earlier results for retries and history.
- Derive the calendar's daily status from the linked operational route and check that receipt visits still have stops on it. Show a changed deployment when stops were moved or removed, with a link to the day. Repoint the deployment's daily-route link in `change_route_crew` before the old row is deleted. Keep that RPC as invoker and call an office-checked private write helper for the restricted receipt table. A nullable link that clears on route deletion preserves history and permits a fresh explicit deployment. A receipt's reference to a deleted visit can clear while its stored visit count preserves the record of how many stops were deployed. Archived definitions retain deployment history.
- Follow existing tenant composite foreign keys and foreign-key indexes. Scope all RLS to owner/admin/dispatcher for the new planning tables and restrict direct write access to the intended RPC paths. An authenticated-only public invoker wrapper can delegate writes to private definer functions where column or table grants require it. Every privileged write helper checks `auth.uid()`, the supplied organization, the office role, and tenant ownership of all supplied references. Set an empty `search_path`, qualify names, and restrict execution privileges from `PUBLIC`, `anon`, and `service_role` on the user-facing RPCs. Preserve current RLS on operational routes and worker RPCs. Document these functions in `docs/database/rls.md`, update the table docs and ERD, and regenerate `src/types/database.ts`.

### Job setup and deployment transaction

- Introduce a live office setup form, reachable while editing a saved route, for a standing or recurring service job. Reuse the existing tenant's client, property, service, and service tax defaults. The form captures service price, duration, instructions, and optional arrival window. Recurring setup also captures the first service date and optional last date. For as-needed work, capture the agreement's effective start date, defaulting to today, and optional end date. Saving a job writes the job, line, and taxes together. Existing one-off trigger behavior continues to apply to one-off jobs.
- Enable `as_needed` as a catalog frequency through Services. Give it a separate catalog filter. Update shared service/quote validators and labels, portal and public quote parsing/rendering, and restrict the legacy demo schedule form to its existing cadence choices. Update the live job-board kind and visit mapping, and show standing-job visit instructions as applying to every visit. Confirm completion or cancellation of a standing job’s visit keeps its agreement active. Preserve one-time request scheduling gates. A standing as-needed job uses the new job kind and starts with no visit. Resolve standing work by chosen service date, even if the saved route occurrence was moved from another date. Under the job lock, reuse a unique eligible visit already scheduled for that day, including an appointment moved there. Count a visit on the chosen route as already attached. Report ambiguous, closed, or differently routed visits as conflicts rather than creating another one. For a new visit, store the chosen service date in a dedicated nullable provenance column with a unique `(organization_id, job_id, provenance_date)` key. Preserve the key if that visit later moves or is cancelled. Use the current job defaults and organization-local arrival windows. Surface a moved or closed visit as a conflict instead of replacing it automatically.
- Resolve recurring work by actual scheduled visit date and original occurrence. Reuse eligible existing scheduled exceptions on the deployment date. For a due occurrence with no visit, materialize exactly that occurrence with the existing occurrence uniqueness and date-window rules. Keep `generated_through` untouched. For a missing nominal monthly Sunday, first look for a legacy occurrence keyed to the following Monday that is not independently due under the stored rule. That is the existing seed deferral pattern. Flag it as already scheduled on a different day and leave the legacy occurrence intact, including when Monday is in the next month. For a missing nominal biweekly date within a legacy job’s materialized range, flag an existing generated occurrence on the same weekday one week before or after that is off-cycle under the stored rule. Older seeds used rolling seven-day blocks, which can shift the parity. Reuse that appointment on its actual day. An absent visit with neither legacy conflict can be materialized regardless of the watermark. A moved or closed existing occurrence blocks recreation. On a moved projected run, use the original date to evaluate due work. Reschedule only eligible, unrouted, unmodified visits to the new day with the existing visit constraints and exception flag. Show the change in the preview. If materializing a missing visit for a moved occurrence, set the original occurrence date and target scheduled date and mark the row as an exception in the same transaction. Surface routed or individually edited visits for the dispatcher to resolve independently.
- Use a bounded exact-day matcher for the weekly, biweekly, and monthly rule forms used by new jobs and the repository's seeded recurring jobs. Honor inclusive input dates and the RRULE weekday or day-of-month, including biweekly parity and months where a requested day does not exist. For existing jobs with other RRULE forms, reuse their materialized eligible visits and show a scheduling warning when the dispatcher needs to arrange a missing visit. Record this bounded exact-day deployment exception in ADR 0005. Preserve the app-side rolling-horizon design for full RRULE expansion. The RPC computes eligibility from stored rules and its own due date using the same matcher as preview, without relying on caller-supplied due dates. Check the supported grammar against repository fixtures and report any additional stored patterns found in a permitted read-only check during implementation. One-off and manually scheduled visits can be reused when eligible on that day. If more than one eligible visit for a job falls on a date, show the ambiguity and require explicit selection.
- Compute recommendations per deployable stop from `properties.service_area_id`, weekday rotation, and default crew, ignoring inactive crews. Share area coverage lookup with existing routing where its current behavior can be preserved. Preselect a single active crew with unanimous coverage, and show coverage counts for mixed or partial coverage. Surface an active saved default as a hint. Dispatch chooses the final crew. Keep existing job-level preferred-crew hints visible where the board already uses them.
- Implement preview and commit from the same authoritative eligibility logic. Preview shows visits to create, reuse, or move, and skipped stops with reasons, including stops already on the target route or assigned elsewhere. Persist the commit through one explicit Deploy RPC. Lock the saved route and target route, and recheck jobs and visits in deterministic order. Compare the current plan with the reviewed preview, including route ID/status, occurrence, date, selected crew, and intended visit actions. A changed preview requires new confirmation. Use existing uniqueness and locking to handle simultaneous creations and assignments. Map both the explicit and database-constraint 23505 duplicate-route outcomes from `create_route` to a stale preview. On a race with another route writer, return a conflict and refresh while rolling back any partial work.
- Reuse `create_route` for depot defaults and roster seeding. Append at the highest existing sequence plus one, in saved order, for draft, optimized, or published routes. Preserve existing stop positions, flag stale optimization through existing inputs, and enforce current active-crew checks. A published-route append requires specific confirmation that the crew will see the additions immediately. A new route is a draft and uses existing Publish. In-progress and completed routes are locked. Existing stops on a different route stay where they are. If there is at least one covered stop, every due stop is already attached to the selected crew’s route, and there are no actionable conflicts, show that in preview and let the dispatcher link the reviewed occurrence to those visits as Already covered. Write only an occurrence receipt and its visit references. Treat off-week stops as expected exclusions. If no stops are eligible, or any actionable conflict remains and there is nothing new to attach, show the unresolved result without creating an empty route or resolving the occurrence.

### Middleware and procedures

Add office procedures under the existing routes router in `src/integrations/trpc/routes.ts` or a sibling module that it composes, plus job setup in `src/integrations/trpc/jobs.ts`. Use `requireOrgPermission('manageJobs')`, the request's `ctx.supabase`, explicit `ctx.organizationId` filters, ISO-date and UUID validation, and bounded month and stop queries. New RPCs must also enforce authorization on direct calls.

| Procedure                      | Input                                                                                                         | Output                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `routes.savedList`             | Name filter, route type, list cursor                                                                          | Saved route summaries, schedule and stop counts                                    |
| `routes.savedDetail`           | Saved route ID                                                                                                | Editable route, ordered jobs, and schedule                                         |
| `routes.saveDefinition`        | Optional saved route ID and expected revision, name, default crew, ordered job IDs, schedule                  | Saved route ID and current revision                                                |
| `routes.archiveDefinition`     | Saved route ID and expected revision                                                                          | Archived definition                                                                |
| `routes.savedJobOptions`       | Search and cursor                                                                                             | Selectable jobs with customer, property, and service                               |
| `routes.deploymentMonth`       | Month start                                                                                                   | Bounded month's projections, exceptions, deployments, and dated daily routes       |
| `routes.setOccurrenceOverride` | Saved route ID, original occurrence date, expected revision, Skip/Move/Restore and optional date              | Occurrence state                                                                   |
| `routes.previewDeployment`     | Saved route ID, date, optional occurrence and crew, explicit choices for ambiguous visits                     | Crew suggestions, operational route status, stop actions, and confirmation payload |
| `routes.deployDefinition`      | Preview inputs, verification payload, request UUID, published-append confirmation                             | Daily route ID, deployed visits, and per-stop results                              |
| `jobs.createServiceJob`        | Customer/property/service IDs, kind, applicable dates and schedule, price, duration, instructions, and window | Job selectable in the saved route editor                                           |

All new procedures allow owner, admin, and dispatcher. Existing billing, job completion, and worker APIs use the same visit and stop records. Validate procedure outputs and map database conflicts to retryable preview errors with existing tRPC conventions.

### Routes and UI

| Entry point                   | Behavior and states                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/route-builder` Day          | Existing daily board remains the route for `?date=…&visit=…` scheduling links. Show the result after Deploy and open the corresponding day and crew route.                                                                                                                                                                                                                                      |
| `/route-builder` Saved routes | All, As needed, Recurring filters based on whether a definition has a schedule. Create or edit a named list with ordered service jobs, optional crew hint, and optional cadence. Include keyboard and touch ordering, office job setup, empty, loading, saved, stale edit, archived, and load/error states.                                                                                     |
| `/route-builder` Month        | Previous, next, and today in the organization time zone, with a day agenda on narrow screens. Show Projected, Skipped, Draft, Published, In progress, Completed, Already covered, and Changed where applicable. Open the daily board from dated routes. A projected entry opens Deploy or its one-day exception controls. Off-date deployments identify any explicitly linked moved occurrence. |
| Deployment review             | Choose date and crew, see regional coverage and append status, then review per-stop actions. No feasible stops, locked route, stale preview, failed deploy, already assigned, and explicit published-append confirmation each get an actionable state.                                                                                                                                          |
| `/services`                   | As needed frequency option and display, with compatibility across surfaces that consume catalog frequency.                                                                                                                                                                                                                                                                                      |

Add optional view/month search parameters in `src/routes/_authed/route-builder.tsx` and components and stories under `src/components/route-builder/`. Reuse `RouteBuilderLive` and `src/integrations/routes/routes.ts` for daily queries and invalidate saved routes, month data, relevant route dates, and job boards after mutations. Use the existing form and alert components and the installed date utilities. Keep authenticated queries in the components under the current SSR setup.

### Acceptance criteria

1. Save an undated snow route with its own ordered jobs. Viewing it or switching months creates zero routes or visits. Explicit deployments on two different snow days each create the expected visits and reuse the saved stop order.
2. Save a weekly or biweekly seasonal lawn route and page several months ahead. All unhandled runs are projections only. Deploying a projected day creates a due missing visit, reuses one already scheduled, leaves off-week jobs outside the run, and preserves moved and cancelled exceptions. A monthly schedule projects one run in a month containing its selected day, and skips months without that day.
3. Choosing the same crew/day appends only new eligible visits to the existing daily route, in saved order. Published additions require explicit consent and become visible through existing worker reads. A locked route or stale preview changes nothing. A double click or lost response creates one result.
4. Region-based suggestions use the date's rotation and explain coverage. Dispatch can override them. Mixed coverage and missing area data allow manual selection. Disabled and archived crews cannot be selected or submitted.
5. A projected occurrence can be skipped, restored, or moved without rewriting the series. Previewing a moved lawn run uses the original due date. A manual off-date deployment can be independent. Edits to a definition affect later deploys. Existing actual routes and worker views read the actual visits.
6. Current day links, publication, crew changes, service-area route generation, optimization staleness, and worker app flows continue to work. RLS and procedures isolate organizations and permit only office roles in the new planning flows.

## Commits

1. Main agent commits `Record reusable route deployment plan` after approval on the fresh feature branch and opens a draft PR targeting `main`.
2. Main agent creates and verifies the migrations, then commits the database reference. Following the hosted-parity workflow, the main agent regenerates the types and commits them together with the minimum service, quote, and job type compatibility changes, so the new enum widths compile in that commit.
3. Implementer ships the service frequency controls, job setup, route planning procedures, and transactional integration tests, then the Route Builder views, stories, and design record. Keep each commit buildable.
4. Main agent records verification and review verdicts and completes the PR through the repository merge gates.

## Unhappy paths

- Empty route, no matching jobs, no due visits, inactive service agreements, moved/closed visits, overlapping schedules, and duplicate/ambiguous visits each have explicit results. Deployment only writes the reviewed eligible subset.
- Concurrent edits, publication between preview and click, an operational route status change, a worker starting a visit, and scheduler or optimizer changes get a fresh preview or a safe retry. Exercise database contention with distinct sessions and check for duplicate visits, duplicate routes, reordered stops, and rollback.
- Role or active organization changes, malicious reference IDs, and stale browser cache cannot cross tenant boundaries. Preserve input and show actionable errors after a failed request. The request UUID is generated per preview confirmation and reused for retries.
- A removed stop, replaced route ID, or deleted daily route updates calendar state from live assignment data. Archived definitions remain available in history without new projected runs.

## Out of scope

- Weather-triggered deployment, automatic draft creation, auto-publication, and automatic stop membership from service regions.
- Mixed-quote conversion, full recurrence automation and backfill, bulk rescheduling, and a second route for a crew on the same day.
- An overhaul of the separate weekly `/calendar` page, billing, optimizer, or worker app.

## Dependencies not to add

- No new runtime or development packages. Use the existing CRM components, date utilities, database functions, and test harnesses.

## Verify command

```sh
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit && git diff --check origin/main...HEAD
```

## Verification

- Run the Definition of done and the verify command at the PR head, and rerun after incorporating current `main`. Confirm local/hosted migration parity with the approved project before hosted application and type generation. The repository config names the Supabase MCP server. The current session does not expose it. Verify access before the approved hosted stage.
- Run `supabase test db` and `supabase db advisors --local` with a disposable local Supabase replay, plus hosted advisors under the repository workflow. Test same-crew/day concurrency, receipt retries, overlaps between moved and ad hoc standing work, deployed coverage after a second append and removal of an earlier stop, lock/publish races, date/weekly anchors/DST, supported recurrence parity, legacy monthly Sunday-to-Monday and biweekly rolling-block fixtures with no duplicate off-cycle visit, a valid earlier date and a locked earlier route, exception preservation, tax and duration defaults, rollback after partial writes, and direct RPC/table authorization. Use a dedicated test organization.
- Procedure tests cover owner, admin, dispatcher, worker, portal/non-member, cross-tenant, and active multi-org scoping. Stories exercise filters, calendar navigation, ordering, mixed crew coverage, and both append confirmations. In the signed-in app, run Snow and Lawn from catalog and job setup through preview, deploy, and publish, then check crew visibility and capture design screenshots. Capture a mobile month agenda as well as the desktop month layout.

## Audit log

### Round 1 (`plan-auditor`), needs changes, high confidence

| Finding                                                                     | Resolution                                                                                                  |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| All-already-assigned projections had no state change                        | Confirming Already covered records the reviewed visit references without adding stops.                      |
| Exact-day matching conflicted with the rolling-generation ADR               | The database change explicitly updates ADR 0005 and limits SQL matching to the supported deployment subset. |
| Retries depended on mutable route and visit references                      | The receipt keeps the immutable request identity and commit response independently of live calendar links.  |
| Regenerated types would widen unions before the application could read them | Minimum type compatibility and generated types share a buildable commit.                                    |
| The proposed today-or-later rule conflicted with deploy-on-any-date         | Apply normal service-date eligibility and route locks. Date selection includes earlier dates.               |

Non-blocking notes adopted on the actual three-column daily-route uniqueness constraint, the restricted receipt relink, catalog/portal/quote compatibility, and assumption confirmations. No unresolved or pre-existing findings were reported.

### Round 2 (`plan-auditor`), pass, high confidence

The auditor verified the five Round 1 resolutions against the revised plan. The second review added explicit monthly projections, legacy Sunday-to-Monday and biweekly parity handling, and coverage that survives subsequent appends. It also verified standing-job overlap behavior, the published-append confirmation, and the design record destinations.

- **Non-blocking** Consider the supplemental seed's internal-notes marker when tracing legacy fixture rows. Cover both directions of the off-cycle week in verification.
- **Unresolved** None. Hosted migration parity remains an implementation gate.
- **Pre-existing** Two seed paths can materialize dates that differ from the nominal RRULE. The plan covers both legacy patterns.
- **Checked clean** Scope and user decisions, schema and RLS model, visit and route lifecycle, retry and append races, existing worker actions, commit ordering, and the verification plan.

- The final code and security reviews both passed at `086e2ed`. The rollout commit only renames the already reviewed migrations, regenerates database types, and records verification.

## Scope-change log

- Planning moved from route types to reusable definitions with optional recurrence. Dispatch explicitly deploys every run, and the target is the crew's existing daily route whenever one already exists.

## Local implementation evidence

The saved-route migrations ran in a disposable Postgres database restored from
the local CRM schema. The existing and new pgTAP suites passed. The new suite
covers exact-date creation, legacy schedule exceptions, retry, role filtering,
published consent, and rollback before writing when the preview becomes stale.
A concurrent PostgREST check created one crew route and appended the second
request's visit after refreshing its preview.

A signed-in office user used the Route Builder to set up snow and weekly lawn
work, save both routes, deploy and publish the snow route, and append the
projected lawn run to the published crew route with explicit confirmation.
The screenshot record uses that local test organization.

After PR #144 merged, hosted history matched current `main` plus the known
appointment-photos migration from PR #126. Supabase applied
`20261214211745_as_needed_job_kind.sql` followed by
`20261214211748_saved_route_deployments.sql`. Hosted checks confirmed RLS and
read-only grants on all six planning tables and authenticated-only execution
on the seven public planner functions. The hosted security advisor count
remained at 49 with zero route-feature findings. The performance advisor
added seven informational unused-index notices for the newly deployed tables.
Database types were regenerated from the hosted public schema.

### Implementation review follow-ups

- First review caught lost coverage after a stop deletion, missing controls for adding stops to a deployed run, ambiguous same-day visit selection, and a coverage label that hid the daily route's live status. The follow-up preserves missing coverage, reopens eligible runs, asks dispatch to select the visit, and displays both statuses.
- The next review caught cancelled visits counting as covered and background refreshes claiming a newer revision for an older draft. The follow-up checks visit status first and keeps the draft tied to the revision it opened. Archived routes retain their history without a deploy action.
- The third review found that a changed recurrence could leave an invalid deployment action on a historical receipt. The month response now reports whether the current schedule still supports reviewing that occurrence. A review action remains available for eligible occurrences and valid ad hoc deployments.

- The review after incorporating PR #144 found two additional recurrence cases. Deployment reuses materialized visits for legacy recurrence rules and preserves appointments with individually edited instructions. The final route pgTAP suite has 34 passing assertions.
