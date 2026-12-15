# Plan: Saved route automation and unscheduled work

- Slug and branch `saved-route-automation`, `feat/saved-route-automation`
- Full tier across database, API and UI. Status implemented. Confidence 95% on requested outcomes from answers and verified existing job kinds, occurrence keys, schedule and daily route constraints. Proposed defaults below for approval.
- Plan-mode fallback file `docs/plans/saved-route-automation.md`

## Original request

> I would like to continue to work on the saved routes feature. As of now we have merged in the ability to save routes, though I see some issue with this already. When trying to add a service to the route, whether a recurring route, or as needed, the deployment is blocked due to the job not being due on that date. We need to work around this. We can have suggested dates but we need to be able to automatically deploy those routes on an as needed or recurring basis.

## Goal and decisions

1. Dispatch moves the corresponding service occurrence (Thursday to Tuesday), preserving identity and future cadence. Dates are suggestions. Avoid duplicate work.
2. As-needed deployment includes every active in-agreement service. Snow is standing work with no due date or visit until requested. No weather trigger.
3. Add a backlog for unscheduled one-time work and outstanding recurring work. Jobs can exist without visits or crew.
4. Automatically publish recurring runs to the assigned crew for either the full inclusive date range upon save or a rolling lead time chosen per route. Respect job frequency within the route, with manual overrides.
5. Hold a day containing unrelated drafts for dispatcher review. Continue all other dates. Automatically append stops to published days with immediate crew visibility.
6. Match the nearest eligible route date across calendar boundaries while preserving service frequency and preventing duplicates.

## Open questions and assumptions

No open questions. Decisions 1–6 are user-confirmed. Defaults approved with the plan: existing schedules stay manual until enabled, rolling lead 0–365 calendar days, earlier date on equal distance, hold optimized or started days. Manual as-needed retains existing publication review. Changes to a definition affect undeployed dates only. Individual future published runs can be edited independently as described below.

## Design refs and layers touched

No mock supplied. Extend docs/route-builder/ui.md and docs/jobs/ui.md, shots and docs/design/decisions.md. Migration, policies, pgTAP, database docs, generated types, tRPC, authenticated pages, components, stories and tests. Reuse existing middleware and Sentry. Security review required for migrations, tRPC and routes.

## Changes

### Database

Add a forward migration under supabase/migrations following 20261214211748_saved_route_deployments.sql. Update docs/database tables/jobs-visits.md, tables/crews-routing.md, ERD, README, ADR 0005 and rls.md. Regenerate src/types/database.ts via pnpm db:types and reconcile database-client.ts.

- Add explicit unscheduled one-off state with nullable jobs.start_date only for that state. Keep dated inserts and scheduling triggers working. Guard constraints against SQL nulls. Adapt consumers to nullable dates. A locked scheduling RPC transitions once to dated and creates one visit atomically. Standing start/end remain agreement boundaries. Backlog returns active undated one-offs and unassigned scheduled one-off or recurring visits due through org today, including overdue work. Exclude standing agreements, closed, skipped and routed work. Surface missing due recurring occurrences via the same generator rules when not yet materialized, excluding already represented identities.
- Extend saved_route_schedules with validated mode and lead days. Require an active crew for automation and finite end for full range. Persist durable queue/cursor and per-occurrence outcomes with org composite FKs, indexes, unique definition plus original run date per org, revision, reason, attempts and timestamps. Office-only scoped reads, no direct client writes. Save enqueues immediately in transaction. Private pg_cron worker every minute drains bounded batches with skip locked, fair cursors, per-run subtransactions, bounded retry/backoff and visible failures. Enumerate using saved_route_matches and effective move/skip overrides, org-local today through end or today + lead inclusive. Include moved-in dates, exclude past effective dates. Resume after downtime without publishing past dates. Recheck revision, archive, crew, overrides and existing deployments under locks. Invalidate obsolete pending work on edits, preserve deployed history. Manual and automatic runs share idempotency and coverage.
- Refactor private.preview_saved_route and deploy_saved_route into a common resolver and atomic writer. Preserve authenticated office wrappers, active-org inputs and stale preview checks. Private cron entry and internal privileged helpers have fixed search paths, qualified names and no client or service-role execute. Derive org from locked queue work. Enforce identical tenant, agreement, crew, status and publishing invariants in trusted and manual paths. Keep public RPCs invoker with existing permission pattern, revoke public/anon and unnecessary service grants. Lock definition, crew/day, jobs and visits consistently, including alternate dates. Serialize with assignment, generation and publish operations, revalidate after locks and retry races.
- Recurring automatic matching uses original route date and job rule anchored to job start. Assign each due occurrence to the nearest eligible scheduled run by absolute local calendar-day distance across week, month and year boundaries, earlier on ties. Compare adjacent runs across the rolling horizon using the whole series and agreement bounds, independent of processing order. Limit automatic source dates to the series and agreement intersection so old or distant work cannot pile up at endpoints. Skips reserve their slot. Use the effective day for actual service and agreement checks. Off-cycle jobs are explained exclusions. Manual deployments can select a different open suggested occurrence, default nearest eligible within agreement across calendar boundaries, showing original date. Allow explicit override on a recurring run. When no open occurrence remains, show “No remaining service in this agreement” for review and prevent duplicate work. Never silently replace a closed, moved-by-hand or routed occurrence. Retain legacy ambiguity guards. Reuse same-day eligible visits first, preserve occurrence_date, mark exceptions and recalculate windows. Create missing occurrences with original identity even beyond generator horizon. Keep generator/reset idempotent. Multiple due visits for one stop require review. As-needed jobs use standing_service_date uniqueness. One-offs schedule once, moving eligible open visits on manual request. Never repeat fulfilled one-offs. No empty routes.
- Preserve ordered stops and existing deployment links. Hold conflicts atomically per run with actionable reasons. Never auto-publish an existing draft or optimized day. Append eligible stops to published routes, preserve existing work, hold started/completed routes. Reuse publish_route validation and visibility semantics. Support explicit dispatcher review and retry after resolution. For future published runs, confirmed skip, move or stop edits operate only on uniquely attributed untouched stops, respecting status, locks, windows and target conflicts. Preserve unrelated stops and history, remove empty day from crew visibility, retain occurrence exceptions against regeneration and requeue. Hold ambiguous/shared work for review. No automatic rewrite of published series.

### API and UI

Extend src/integrations/trpc/routes.saved.ts save schedule input (mode, leadDays), month outcomes, preview/deploy (job-specific occurrence selections bound into reviewed preview), occurrence override and review/retry by definition, original date and revision. Extend jobs.ts office procedures for paginated backlog, createServiceJob with unscheduled one-time option and schedule by job/occurrence, target date and optional crew via normal assignment checks. Use organizationProcedure, can.manageJobs, session RLS and explicit active org everywhere. No worker backlog access.

Update src/routes/_authed/{route-builder,jobs}.tsx and src/components/route-builder SavedRouteEditor, RouteServiceJobForm, RouteDeploymentDialog, RouteDeploymentMonth and list. Show publication scope and affected dates before enabling, progress, holds, retry, skip/move/edit confirmations and crew visibility warnings. Show suggested vs actual dates and exclusions with override. Jobs backlog tab offers creation and scheduling, optional crew and link to daily routing. Use validated search state, scoped query keys, invalidate jobs/routes/month after writes and refresh pending outcomes. Cover empty/loading/error and narrow screens.

### Acceptance criteria and unhappy paths

Test Sunday matching the following Monday across week, month, year and rolling-window boundaries, ties, immediate crew visibility on published append, Tuesday replacing Thursday once before and after generation, weekly routes alternating biweekly jobs, monthly boundaries, multiple weekdays, snow with zero visits until deployment, repeated clicks, no duplicate billing identities, undated creation and assignment races. Verify both modes, timezone/DST boundaries, retries, edits, archive, skips, moves, published changes, stale preview, draft isolation while next day publishes, invalid crew, malformed input, no eligible stops and concurrency. Verify office roles, worker, portal, nonmember, cross-tenant and multi-org isolation including privileged entry denial.

## Commits

1. Main agent commits approved plan and opens draft PR.
2. Main agent applies migration, commits database docs/tests and regenerates types after remote parity checks.
3. Implementer commits API, UI, stories and tests, then verified design record in isolated worktree. Main agent verifies and records reviews.

## Out of scope and dependencies

No weather integration, automatic billing changes, optimizer redesign or new dependencies.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

Apply full workflow Definition of done including advisors, pgTAP, dedicated procedure test org, route and jobs story play tests, seeded signed-in pnpm dev desktop/mobile checks and shots, fresh reviewer and security gates and final main integration checks.

## Audit log

Round 1 (plan-auditor), needs-changes, high confidence. Escalated the unconfirmed published-day behavior and week boundary to the user. User confirmed both A choices. Resolved by immediate published append and nearest eligible matching across calendar boundaries. Restored confidence after confirmation. Adopted both notes on ADR 0005 and exhausted agreements. No unresolved or pre-existing findings.

Round 2 (plan-auditor) passed with high confidence. No blocking, unresolved or pre-existing findings. Adopted test note under existing duplicate-prevention criteria — move a run onto another run’s date and verify no occurrence theft or duplicate standing visit.

### Review

Round 1 at `c31b23b` required changes. All three findings were fixed in
`20261215154801_saved_route_occurrence_guards.sql` with regression tests.

- A repeat deployment after a manual override could move a second visit. Resolve the same-day visit first and keep its original source date.
- A 62-day search could miss later open work. Continue in bounded pages until a match or the agreement boundary.
- Office updates could reset a one-off and generate a second visit. Record the watermark on the first date assignment through either path.

Round 2 at `0d52956` confirmed the first three fixes and found that a
coverage-only review hid published edits and lost stop ownership. Fixed
by keeping the controls on covered published days and checking original
additions and moves across receipts for that occurrence. Added tests for
the calendar and for moving both stops after appending and re-reviewing.

Round 3 at `f995bc0` passed independent review with medium confidence.
The reviewer confirmed all prior fixes across the full branch, with no
remaining findings. Security passed at the same head with high confidence,
including active membership, queue isolation, RLS, deployment ownership
and privileged execution grants. Neither review left unresolved questions.

The exact verify command passed (97 files, 1,291 tests). CI passed the
disposable pgTAP suite. Both saved-route files also passed in isolated
rollback runs (34 and 24 assertions). Advisors showed no new findings.
Signed-in Playwright verified the publication controls and backlog on
desktop and phone, including the date-free one-time form.

## Scope-change log

None.
