# Recurring route dates

Full tier, database through UI. Implemented on feat/recurring-route-dates. Plan at docs/plans/recurring-route-dates.md. Confidence 95% on intended behavior from user decisions and prior approved cadence rules. Exact failing customer example unverified.

## Original request

> previously we were working on making routes deployable on a recurring or as needed basis regardless of the agreed appointment time. This was merged however in testing the routes still do not allow for deployment and are blocked by the agreed appointment times.

> A good addition with the warning would be to display what the outlook of the deployment would be. I should display all of the dates for each service as well as a message stating the deployment strategy along with the service description and frequency

## Goal and decisions

User confirmed recurring routes only, agreement overrides allowed, each service keeps its frequency. Preserve the prior nearest-run rule and earlier ties. Move each original occurrence once onto its route day. Leave arrival times as visit information. Keep as-needed deployment unchanged.

## Open questions and assumptions

No open product questions. Proposed defaults for approval are explicit per-service dispatcher consent beyond agreement dates, no automatic agreement bypass and no extra visits. Use existing Move projected run for date changes. Exact reported cause remains to reproduce. Linked migration history includes all four December 15 migrations.

## Design refs and layers touched

Update docs/route-builder/ui.md and database scheduling docs. Extend existing deployment dialog. No new page, dependency, middleware or permission.

## Changes

### Schema

Add forward migration replacing private.route_sources and private.route_preview_core with unchanged signatures, privileges and locked search paths. First reproduce in supabase/tests/saved_route_automation_test.sql. Current route_sources clips suggestions to schedule dates and drops adjacent service dates at boundaries. Compare each valid agreement occurrence to neighboring cadence runs including virtual neighbors beyond route start/end, preserving phase, date bounds for actual runs and earlier ties. Use bounded search covering supported intervals. Keep original anchor when moved. Verify weekly and biweekly phase across boundaries. Preserve ambiguous multiple-source review.

For linked recurring services only, let a valid explicit sources[jobId] select an original in-agreement occurrence even when deployment falls outside agreement. Validate both agreement bounds and true recurrence server-side. Require separate per-job consent in p_choices.agreementOverrides tied to deployment day. Without consent keep excluded and explain. Automatic runs never supply consent. Recheck existing visit identity, edits, routed/closed status, same-day conflicts and stale preview under existing deployment locks. Preserve original occurrence and future cadence. Verify visit triggers and deploy core accept moves and creates. Preserve retries, membership, tenant checks and unrelated run holds.

### Procedures and UI

src/integrations/trpc/routes.saved.ts and tests extend previewDeployment and deployDefinition with optional bounded job UUID to ISO date consent map forwarded identically with choices and sources. Include consent in stale review and retry identity. RouteDeploymentDialog.tsx shows original suggestion and service day, explains off-cycle exclusions, points to Move projected run and offers outside-agreement warning and confirmation alongside original occurrence selection. Clear consent when date, source or selection changes. Keep overrides accessible when zero eligible. Update stories and component tests.

### Deployment outlook

User requests all dates by service, description, frequency and a strategy message alongside the warning. Show the outlook before saving recurring schedules in SavedRouteEditor.tsx (including automatic publication) and alongside recurring deployment review in RouteDeploymentDialog.tsx even without a warning. Proposed defaults for approval follow.

Explain route days, cadence, how service dates move, and manual, full-range or rolling publication with actual lead and cutoff. Explain the effect and scope of the current override. Group by customer and job, show each ordered job_line_items.description with service name and actual job frequency from kind and rrule. Shared job dates apply to all its lines. Fall back to job title if no lines. List every route date per job with original and planned day, including moved, skipped, excluded, held or published status when known. Highlight the selected change and reasons. Distinguish projections beyond publication from confirmed work. Show no matches explicitly. For finite schedules cover the entire range via bounded month pages. For open schedules start at the selected or first upcoming month with forward navigation and month picker, clearly label the visible range and absence of an end date.

Add office-scoped routes.deploymentOutlook query in routes.saved.ts and a read-only public RPC with restricted execution, explicit organization role and ownership checks, locked search path and generated types. Accept validated proposed schedule, ordered job IDs, crew, optional saved route ID and revision, bounded month and selected run choices. Reuse save validation and extract shared database date resolution so unsaved drafts and deployed schedules agree. Apply existing exceptions according to save semantics and use persisted history for published runs. Use actual preview for selected saved run, clearly label draft projections pending final conflict checks. Never write or enqueue from outlook. Bound queries by existing stop cap and month, batch reads, discard stale responses on edit and label incomplete/loading/error states with retry. No stale outlook during confirmation.

Test editor and warning views on desktop and phone, full range paging, open navigation, rolling cutoff, mixed frequencies and descriptions, changed overrides, skipped and published dates, empty/error states, cross-tenant rejection, zero writes and parity with actual deployments.

### Acceptance criteria and unhappy paths

Prove manual and automatic recurring Thursday to Tuesday create and move, existing timed visit, weekly and fortnightly together over four runs, first and last partial weeks, earlier tie, shifted run, retry without duplicates. Before and after agreement require explicit consent and valid source. Reject forged or stale choices. Test no cross-tenant access, closed and edited visits protected, as-needed suite unchanged. Reproduce in signed-in UI and verify persisted route stops and dates.

## Out of scope

No extra work outside cadence, historical rewrite, automatic override, or change to one-time services.

## Commits and verification

PR #152 contains the plan, database and pgTAP, API and dialog, docs and verification. Supabase MCP applied 20261216163805, 20261216164231 and 20261216170952. The latter two moved the definer into the private schema and limited reservations to eligible visits. Generated types via MCP because the CLI was unavailable. Confirmed in signed-in desktop and phone views and verified two Jan 7 visits persisted on Jan 5, including an agreement override with its 9 a.m. window preserved. The full suite passed 1,298 tests. CI ran pgTAP in a disposable database.

## Verify command

    pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit

## Audit log

Round 1 plan-auditor passed with medium confidence and no blockers. Adopted all notes. Implementer owns ordered commits for plan, regression reproduction and SQL, API and UI, then verification with screenshots in the design record. Preserve review fields through previewResult parsing. Reproduce before SQL changes, tracing ordinary interior dates through the UI and persisted visits as well as boundaries. Escalate any new scope before proceeding.

Round 2 passed with medium confidence and no blockers. Adopted the parity test for a run moved across months whose selected source appears on another projected run. Identify the original occurrence and show it only once as planned work across both pages.

### Review

Round 1 required changes. A selected date without consent wrongly suppressed a later visit. Reproduced with a failing SQL test. The corrected outlook checks the actual reviewed action before reserving a source. Regression tests cover both sides of confirmation and cross-month moves.

Round 2 reviewer passed with medium confidence on 7d81a25. Checked the complete diff, including occurrence identity, date boundaries, role scope and review parity. Security passed with high confidence on the same head. No outstanding findings.

## Scope-change log

User added deployment outlook before approval.
