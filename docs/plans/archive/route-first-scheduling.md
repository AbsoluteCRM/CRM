# Plan for route-first scheduling

Full tier, feat/route-first-scheduling, implemented at docs/plans/route-first-scheduling.md. Confidence 95% based on dispatcher decisions and verified visit and saved route relationships. Proposed defaults below are approved by user.

## Original request

> In reviewing the recent changes to the route building. We are not where we need to be. We need to move away from the stickyness of the job dates is making the routes unable to deploy in some cases. We need to find a way to recitify this issue. The route building should be a top down workflow. Build routes -> create jobs.

## Goal

Build a reusable route from existing jobs. Its deployment creates a dated route with one visit and stop per applicable job. A job is the service record and a visit is the event crews complete and invoice.

## Decisions

- Default new jobs to awaiting assignment. Keep standalone scheduling. Assign an existing job to one active saved route until removed.
- Snow routes deploy on demand. Lawn routes show the season and generate visits across the selected window. Keep automatic publication and manual deployment on flexible dates. Agreement dates warn and allow override.
- Preserve job frequency. Start biweekly service on the first eligible run with an alternating week option. Add one-time jobs to individual days.
- All data is test data. Defer automatic updates to published runs after adding jobs. Future subcontractor bidding is context only.

## Open questions

None pending beyond plan approval.

## Assumptions

Proposed defaults, not separately confirmed. Keep existing data and offer explicit conversion for legacy jobs. Require an explicit dispatcher decision for agreement exceptions when publishing a window. Preserve the saved route ID, ordered jobs and schedule independently of crew selection. Crew still required at execution.

## Design refs

No mock supplied. Use existing panels in docs/jobs/ui.md and docs/route-builder/ui.md. A sketch is optional.

## Layers touched

Postgres, generated types, tRPC, Jobs and Route Builder, scheduler, tests and database and UI docs. One PR.

## Changes

### Schema

- Forward migration extending jobs with explicit standalone or route scheduling ownership and frequency independent of appointment dates. Backfill existing saved jobs as route managed, others as standalone. Preserve original agreements, history and IDs. Adjust date and recurrence checks, creation triggers, create_route_service_job, job_backlog and schedule_backlog_job. New route jobs need no date, RRULE or visit. Keep standalone scheduling and one-off backlog flows. Exclude route jobs from generate_visits and every independent visit generator including while unassigned.
- Use saved_route_jobs for membership, store phase and first effective nominal run. Enforce one active assignment with an organization and job unique active claim maintained atomically on save, archive and removal. Lock affected jobs in stable order. Preserve archived definitions. Preflight duplicate active memberships before migration, report conflicts for resolution without deleting or silently choosing. Enforce through DB writes as well as picker.
- Explicit standalone conversion previews outstanding visits. Reuse matching untouched open visits once, show and retire surplus untouched future generated visits only on confirmation. Preserve edited, routed, billed, completed and historical work. Require resolution of overlapping protected work before conversion. Apply equivalent safeguards to existing saved jobs before enabling new automation, hold affected schedules pending reconciliation. No bulk wipe.
- Replace route-managed date matching in private.route_preview_core, deployment, projections, outlook, exceptions and automatic publication with one shared rule. Remove source-date selection and job_due_on dependency for these jobs. Key each service by job and original route run date, store actual day separately. As-needed standing service uses event date. Reuse existing occurrence uniqueness, deployment locks and retry records. Recheck stale previews, job status, agreement consent, same-day collisions and protected visits under lock. Commit route, visits, stops and outcome together per run. No duplicate on retry or manual versus automatic race.
- Compute frequency from original schedule in organization time, independent of deployment window, moves or skipped runs. Weekly jobs use first selected route day each week, biweekly every second week from first run or following week, monthly first run of each month. On matching biweekly or monthly routes use each run. Reject insufficient cadence at assignment with actionable explanation. Standing jobs repeat per requested event. Support manual move of any nominal run to any available date, preserving phase. Never silently skip incompatible jobs.
- Keep full season and rolling windows, including existing publication worker. Preview all dates before activation, enqueue every run in inclusive window and report individual outcomes. Manual deployment available alongside automation. Allow explicit approval covering listed out-of-agreement job/run dates for window or single run. Bind consent to org, job, dates and schedule revision, record actor, invalidate on relevant edits. Hold unapproved exceptions for review. Never auto-consent. Arrival windows informational.
- Additions apply to unpublished runs from the next eligible date. Preserve already published days on membership changes, show affected dates and offer existing individual day edits where supported. Removal releases membership without cancelling visits. Guard reassignment against duplicate work.
- Maintain tenant composite FKs, indexes, RLS, restricted RPC grants, locked search paths and role checks. Regenerate src/types/database.ts and update docs/database including scheduling decisions.

### Middleware

Reuse authenticated manageJobs and manageRoutes contexts. Derive organization and actor server-side. Preserve existing worker access.

### Procedures

Update src/integrations/trpc/jobs.ts creation and backlog inputs for scheduling mode, optional agreement bounds and frequency. In routes.saved.ts filter savedJobOptions before pagination, retain current selections, return phase and conflicts in savedDetail, validate assignment and conversion in saveDefinition. Extend deploymentOutlook, previewDeployment and deployDefinition with dated window, warnings and explicit consent. Keep overrides, retries and publication status consistent. Validate Zod inputs and outputs and reject stale or foreign IDs.

### Routes and UI

- /jobs and RouteServiceJobForm default to Awaiting assignment with Standalone option. Show unassigned jobs without visits. Keep one-time scheduling available in Day without changing the template.
- /route-builder SavedRouteEditor shows unassigned compatible jobs, ordered selections, frequency, alternating week control and next dates. Explain release and unchanged published days. Show first deployment, last date, crew, complete service outlook, warning acknowledgement and progress in deployment UI. Month distinguishes projected, published and held runs. Invalidate affected jobs, options, saved, month and day queries after mutations. Include empty, loading, error and accessible mobile states.

### Acceptance criteria

- Create without appointment, verify no visit before deployment, exclusive assignment under concurrent saves, release on removal/archive, standalone unaffected.
- Four Wednesday runs produce four weekly visits and two per biweekly job on opposite phases. Moving week two across a month and retrying creates no extras. Test monthly, multi-day, skipped, season end, rolling extension and manual override.
- Two snow events create two visits per standing job. Retry creates none. Day-only addition appears once. Verify warnings, consent expiry, protected work, conversion, midseason changes, worker completion and billing linkage.

## Commits

Plan, migration and generated types, API and tests, UI and docs, verification and review fixes.

## Unhappy paths

Test cross-tenant and worker denials, empty runs, invalid windows, stale edits, partial window failures with safe per-run retries and simultaneous publication. Preserve prior successful runs.

## Out of scope

Automatic backfill of published days, database reset, marketplace publication, bidding, subcontractor access and external sharing.

## Dependencies not to add

No new libraries or services.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

Run workflow definition of done including migration and rollback-only SQL regression tests in supabase/tests, advisors, API tests in routes.saved.test.ts and jobs.test.ts, desktop and mobile browser checks, CI, reviewer and security gates. Verified on the PR checkout. All 1,307 tests across 97 files, lint, formatting and TypeScript passed.

## Audit log

Round 1 (plan-auditor) passed with high confidence. No blockers, unresolved questions or pre-existing findings. Checked membership, protected work, access, recurrence, retries and publication. Non-blocking implementation notes recorded for verification. Test a midweek addition after the first selected weekday against the next eligible week. Verify dispatchers can confirm reconciliation and resume via publication controls. Implementer owns each commit after the planner commits this plan. Keep migration and generated types backward compatible through the API and UI rollout and check each step independently.

### Review

Round 1 reviewer requested changes. Fixed the published move collision check to ignore retired visits. Added a database guard against new one-time template memberships while permitting removal of legacy ones. Both cases have rollback regression tests. Round 2 confirmed both fixes and requested an approval history for published moves. Added the affected jobs, approver, dates and revision to moveApprovals with a regression test. Round 3 reviewer passed at f83a139 with medium confidence and no remaining findings. Security passed the same commit with high confidence and no findings. The final documentation commit records these verdicts.

## Scope-change log

Deferred automatic backfill and marketplace work per user context.

## Implementation checks

Supabase MCP applied 20261221164612, 20261221165946, 20261221171959 and 20261221174357. Generated public types through MCP because the CLI was unavailable. The only remote-only migration was the appointment photos work on PR #126. Advisors show no new warnings. The hosted preflight found two distinct assignments, no existing recurring visits on assigned jobs and 18 active twice-weekly legacy jobs. Unsupported frequencies remain standalone so conversion cannot silently reduce service.

The isolated browser organization published May 5, 12, 19 and 26 with a dated approval for May 5 and visit counts of four, two and two. Signed-in phone creation produced an awaiting snow job without an appointment. The signed-in Month view and rollback test each moved May 12 to May 13 and kept the two later runs unchanged. Database suites also cover retries, held publication and service conversion.
