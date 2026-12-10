# Scheduling, routing, optimizer

## Summary

- Crew rosters for a day (`route_members`) are copied once, when the route is created, and nothing ever updates them. After a member moves crews, or a crew is archived, workers lose sight of work they are now assigned to, and former members keep seeing the old crew's routes, with client names, phones and addresses (S-01, high).
- Disabled crews, part of the crew lifecycle feature, break dispatch. If one eligible visit's crew is disabled, "Generate drafts" fails for the whole date (S-02, high). In the Jobs drawer, a disabled crew can still be picked; choosing one strips the visit's current crew and then fails (S-04, med).
- An optimizer result overwrites stop reorders made while the run was in progress. The Route Builder does not freeze edits during a run, and `apply_optimization_results` compares only the set of stops, not their order (S-03, high).
- Cancelled and skipped visits stay on routes. On the Jobs board, "Optimize" then fails every time with "The route changed". The Route Builder shows these visits as live stops and the optimizer schedules time for them (S-05, med).
- RLS gaps and seams: a dispatcher can permanently delete crews through PostgREST (S-07). Performance only counts visits assigned through the Jobs drawer (S-06). The "All jobs" list is silently cut off at 1,000 rows (S-08). Gaps in stop sequences make "append" land before the last stop (S-09).
- Audit incidentals: all three in my area are confirmed (A-09 `shiftDate`/`orgTimezone`, A-14 `reorderRoute` partial writes, calendar `updateStop` notes). Recurring-visit generation (`generate_visits`) has no caller in the app, and no app path creates a recurring job, so recurrence is dormant.

## Bugs

### S-01 Day rosters (`route_members`) never follow crew membership changes: workers miss their routes, ex-members keep access

- Severity: high
- Where: supabase/migrations/20261002014945_routing.sql:183-201 (`route_seed_members`, runs only `after insert on routes`); supabase/migrations/20261014180000_crew_builder_mutations.sql:7-24 (`move_crew_member` touches only `crew_members`); src/integrations/trpc/crews.ts:110-127 (`archive` deletes only `crew_members`); supabase/migrations/20261007215337_worker_api.sql:16-30 (`private.worker_routes()` grants access by `route_members`).
- Trigger:
  - (a) A dispatcher generates draft routes or creates and publishes routes for next week, or the Jobs drawer creates published routes. Then in Team, Crew builder, they move worker W from crew A to crew B, or add a new hire to crew B. W's Jobs and Calendar pages (`worker_my_routes`) still show crew A's routes and none of crew B's. W cannot start or complete crew B's visits (`worker_lock_visit` checks `route_members`).
  - (b) The dispatcher archives crew A. Its members are removed from `crew_members`, but every future published route of crew A keeps them in `route_members`, so they keep reading those visits' client name, phone, address and access notes through `worker_route_stops`.
- Expected / Actual: the roster for a future or unstarted route follows the crew's members, or the UI shows the difference and offers to fix it. Actually the roster is frozen at insert time. No app UI can edit `route_members` (grep: no writes in src/). The worker Jobs board also says the default roster stands in for workers (jobs.ts:305-311). Workers therefore see crew B's member list while the RPCs return crew A's routes.
- Evidence: `route_seed_members` runs only after insert on routes. No trigger exists on `crew_members`. `worker_routes()` joins `route_members` with `r.status in ('published','in_progress','completed')`.
- Fix direction: in `move_crew_member` and archive, or with a trigger on `crew_members`, re-sync `route_members` for the crew's routes dated today or later that are not in progress or completed. The unique `(member_id, route_date)` constraint still applies. Alternatively, add roster editing to the Route Builder. A fix changes what workers see, so the security gate applies.
- Confidence: high

### S-02 "Generate drafts" fails for the whole date when any eligible visit's crew is disabled

- Severity: high
- Where: supabase/migrations/20261103150000_generate_draft_routes.sql:181-197 (classification checks only `archived_at`), :244-246 (`create_route`); supabase/migrations/20261103120000_route_builder_rpcs.sql:29-33 (`create_route` checks only `archived_at`); supabase/migrations/20261030200000_crew_lifecycle.sql:12-32 (`guard_route_crew_active` raises 55000 on insert for a disabled crew).
- Trigger: an owner disables crew A (Team, Disable). A visit on date D belongs to crew A in one of two ways: the job's `preferred_crew_id` is A (set whenever someone assigns the crew in the Jobs drawer, jobs.ts:685-691), or the property's service area, or that weekday's rotation, is owned by A. Crew A has no route on D. A dispatcher opens the Route Builder for D and presses "Generate drafts".
- Expected / Actual: those visits should come back unassigned with a reason (`crew_inactive`) and every other crew's visits should be placed. Actually `create_route` inserts, the guard raises 55000 "this crew is inactive", and the single transaction rolls back. No visit on D is placed for any crew, and the user sees CONFLICT "this crew is inactive". Separately, when the disabled crew already has a draft route on D, new visits are appended to it, against "takes no new work".
- Evidence: the classification uses `pc.archived_at is not null as pref_archived` and `oc.archived_at is not null as owner_archived`. `disabled_at` is not read anywhere in the function. supabase/tests/generate_draft_routes_test.sql has no disabled-crew case.
- Fix direction: treat `disabled_at is not null` like archived in the classification (a new reason code, which also needs the UI's reason labels), and have `create_route` reject disabled crews with P0002/55000 up front.
- Confidence: high

### S-03 An optimizer result silently overwrites stop reorders made while the run was in progress

- Severity: high (lost user edits; only needs a run of a few seconds or more)
- Where: supabase/migrations/20261103180000_optimizer_apply_results.sql:212-221 (the "changed" test compares sorted stop-id sets only); src/server/trusted/optimization-runner.ts:304-328 (inputs read at the start, applied later); src/components/route-builder/RouteBuilder.tsx:864 (`frozen = !route.editable || pending`; an active run does not freeze anything).
- Trigger: a dispatcher presses Optimize for date D. While the run is queued or running (VROOM and OSRM calls of up to 10 minutes), the same or another dispatcher reorders stops on one of those routes with the up/down arrows or by dragging (`reorder_route_stops`, or `move_route_stop` within the route), or with the Jobs board's reorder. The run then finishes.
- Expected / Actual: the route counts as `changed` and is skipped, and the manual order stands. Actually the set of stop ids is unchanged, so `apply_optimization_results` rewrites every stop's `sequence` and planned times to the solver's order and marks the route `optimized`. The manual order is lost and nothing tells the user. Changes to the visits' time windows made during the run are also ignored.
- Evidence: `select array_agg(rs.id order by rs.id) into v_cur ...; if v_cur is distinct from v_new then 'changed'`. Neither sequence nor `updated_at` is compared.
- Fix direction: have the runner pass, for each route, what it saw: sequence per stop, or the route's `updated_at` plus a stop fingerprint. `apply_optimization_results` then skips the route as `changed` when the current rows differ. Optionally freeze editing in the UI while `isActiveRun`. Update `optimizer_apply_results_test.sql`.
- Confidence: high

### S-04 Jobs drawer: assigning a disabled crew, or moving a routed visit's date, leaves partial state behind an error

- Severity: med
- Where: src/integrations/trpc/jobs.ts:645-683 (`assignCrew`: delete the stop, then `addStop`), :602-628 (`reschedule`: update the visit, whose trigger deletes the stop, then `addStop`), :149-175 (`loadCrewsAndMembers` does not select `disabled_at`, so the UI cannot tell disabled crews apart); src/components/crm/JobDrawer.tsx:391,393-398,456-460.
- Trigger:
  - (a) A dispatcher opens a visit on crew B's route and picks crew A in the Crew dropdown. Crew A is disabled and has no route that day, and the dropdown still lists it. The `route_stops` delete commits, then the route insert raises 55000. The toast shows "this crew is inactive", and the visit is now unassigned (removed from crew B).
  - (b) A dispatcher changes the Date of a visit on crew A's route, A is disabled, and A has no route on the new date. The visit's date update commits and the trigger removes the stop. `addStop` then fails. The drawer resets the date input to the old date (`else setDate(job.date)`), but the database holds the new date with no crew.
- Expected / Actual: the action is all or nothing, and disabled crews are not offered. Actually it is applied in part, with a misleading error.
- Evidence: the code order quoted above. Each supabase-js call is its own transaction. The guard is `guard_route_crew_active`.
- Fix direction: move assign and reschedule into SQL functions (the db/ feature A-14 proposes), or at least check the target crew's status before writing. Return `disabled_at` in `JobCrew` and filter the dropdown.
- Confidence: high

### S-05 Cancelled and skipped visits stay on routes: Jobs-board Optimize always fails, and the Route Builder and optimizer treat them as live stops

- Severity: med
- Where: src/integrations/trpc/jobs.ts:529-546 (`cancel` only updates the status; no trigger on visits removes the stop), :741-750 (`reorderRoute` requires `stops` to equal every stop on the route); src/routes/_authed/jobs.tsx:408-414,465-469,575-590 (`dayRows` excludes cancelled and skipped visits; `canOptimize` checks only `dayRows`); src/integrations/trpc/routes.ts:30-31 (`VISIT_FIELDS` has no visit status); supabase/migrations/20261103180000_optimizer_apply_results.sql:75-91 (`optimizer_inputs` does not filter by visit status).
- Trigger: a dispatcher cancels one visit on crew A's route for today, then opens Jobs, "Routes & dispatch", and presses Optimize.
- Expected / Actual: the remaining stops are reordered. Actually the procedure throws CONFLICT "The route changed. Refresh and try again." every time, because the cancelled stop is in `byVisit` but not in `input.stops`. Refreshing does not help. In the Route Builder the cancelled visit appears as an ordinary stop, since the status is not fetched. The VROOM optimizer gives it service time and a planned arrival, which pushes later ETAs back.
- Evidence: the code quoted above. `grep` finds no `after update of status` trigger on visits.
- Fix direction: decide whether cancel, skip or no-show should take the visit off its route (see Questions). Otherwise, have `reorderRoute` and the Jobs page include closed stops, add `status` to `VISIT_FIELDS` and show it, and exclude closed visits in `optimizer_inputs`.
- Confidence: high

### S-06 The Performance tab counts only visits whose job's `preferred_crew_id` was set from the Jobs drawer, so Route Builder dispatch counts for nothing

- Severity: med
- Where: src/integrations/trpc/teams.ts:39-104 (attributes by `jobs.preferred_crew_id`); src/integrations/trpc/jobs.ts:684-692 (the only code that sets it); `add_route_stop`, `generate_draft_routes` and `schedule_approved_request` never set it.
- Trigger: a dispatcher schedules an approved request (`schedule_approved_request`, which creates the job with no preferred crew). The app then sends them to the Route Builder, where the visit is added to crew A's route and completed. Then the Team Performance tab is opened.
- Expected / Actual: crew A's members show the completed job and hours. Actually they show 0. Also, every member is credited with the crew's full totals based on today's membership, so a worker who joined yesterday gets 90 days of the crew's work.
- Evidence: `const crewId = v.jobs.preferred_crew_id; if (!crewId) continue`.
- Fix direction: attribute by `route_stops → routes.crew_id`, or better by `route_members` or time entries for each member. This changes the figures shown.
- Confidence: high

### S-07 A dispatcher can permanently delete crews (and any route) through PostgREST, bypassing `delete_crew` and `delete_route`

- Severity: med
- Where: supabase/migrations/20261002014414_crews.sql:69-71 (policy "Office staff can delete crews" includes dispatcher); supabase/migrations/20261002014117_foundation.sql:28-41 (authenticated keeps DELETE on every table); supabase/migrations/20261030200000_crew_lifecycle.sql:66-80 (`delete_crew` requires owner or admin); routing.sql:383-385 (routes DELETE policy for office staff) versus `delete_route` (draft and empty only).
- Trigger: a dispatcher, signed in, calls `DELETE /rest/v1/crews?id=eq.<crew>` with their session and the publishable key. The crew is deleted if it has no routes (`routes.crew_id` is ON DELETE RESTRICT), and its `crew_members` cascade. Likewise `DELETE /rest/v1/routes?id=eq.<published route>` deletes a published or in-progress route with its stops and roster.
- Expected / Actual: permanent crew deletion is owner and admin only (crews.ts:13-14, `delete_crew`), and routes are deleted only through `delete_route`. Actually RLS allows both to a dispatcher.
- Evidence: the policies quoted above. The comment in foundation.sql says "authenticated keeps SELECT and DELETE (still filtered by RLS)".
- Fix direction: restrict the crews DELETE policy to `{owner,admin}`, or revoke DELETE and keep only the RPC. Review the routes and `route_stops` DELETE policies against the RPC rules (the Jobs drawer does need to delete stops). This is security-gated.
- Confidence: high on the policy; med that a direct API call counts as in scope (it is, under the brief's attacker model)

### S-08 Jobs "All" (and "Upcoming") silently drops visits past 1,000 rows, oldest kept

- Severity: med
- Where: src/integrations/trpc/jobs.ts:195-212 (no range bounds for `all`, ascending order, no paging); src/routes/_authed/jobs.tsx:72-81, 196-198 (UI sorts newest first); supabase/config.toml:18 `max_rows = 1000`.
- Trigger: an org with more than 1,000 non-unscheduled visits. A dispatcher picks "All".
- Expected / Actual: every visit, or paging, or a notice. Actually PostgREST returns the 1,000 oldest by `scheduled_date`, so the newest visits, which matter most, are missing with no notice. The status counts are wrong too. The `routes` query has the same limit.
- Fix direction: page, or bound the range and say so. Order descending for "all".
- Confidence: high (assumes the hosted `max_rows` matches config.toml; check in the dashboard)

### S-09 After a stop is removed outside the RPCs, "add to end" and "move to end" land before the last stop

- Severity: low–med
- Where: supabase/migrations/20261207234847_allow_published_route_additions.sql:48-55 and route_builder_rpcs.sql:237-263 (the position is clamped to `count(*)+1` and stops with `sequence >= v_pos` are shifted, which assumes sequences 1..n); gaps come from `visit_rescheduled_unroute` (route_stop_race_fix.sql:28-41), `jobs.assignCrew`'s direct delete (jobs.ts:664-668), and visit deletes cascading.
- Trigger: draft route with stops X(1), Y(2), Z(3). In the Jobs drawer the dispatcher moves Y to another date, and the trigger deletes Y, leaving X(1), Z(3). In the Route Builder they add visit V to this route (append), or move a stop from another route to it (`to.stops.length + 1`). Here v_count=2 and v_pos=3, so Z shifts to 4 and V goes in at 3. Order: X, V, Z.
- Expected / Actual: V is appended last. Actually it is placed before the last stop. The same applies when moving a stop within a route with gaps (move X to position 2: X becomes 2 and Z stays 3, so nothing changes).
- Fix direction: renumber (close gaps) in `visit_rescheduled_unroute` and in the Jobs-board delete, or compute positions from `row_number()` in the RPCs.
- Confidence: high (traced by hand; not run)

### S-10 Calendar stop update: a worker's notes are dropped and a success toast shows whether or not the save worked

- Severity: low–med (audit incidental, confirmed)
- Where: src/routes/_authed/calendar.tsx:108-134 (notes saved only when `manage`; `complete(row.id, '')` drops the notes); src/components/calendar/WeekCalendar.tsx:117-131 (toasts "moved to…", "marked…" or "updated" at once, before the async save resolves); src/components/calendar/StopUpdateModal.tsx:121-133 (the Notes field stays editable for workers).
- Trigger: a worker opens a stop, types notes, and marks it Completed. Or a dispatcher moves a stop to a date where the save fails (S-04).
- Expected / Actual: the notes are saved, as completion notes for a worker, or the field is disabled. Success shows only after the save. Actually the notes are discarded, "marked completed" or "updated" appears, and on failure an error toast follows a success toast.
- Fix direction: save the worker's notes as `completion_notes` through `complete`, or disable the field. Make `onUpdateStop` async and toast after it settles.
- Confidence: high

### S-11 "Today" and Route Builder times use the browser's timezone; Jobs and Calendar times use the org's

- Severity: low
- Where: src/components/crm/format.ts:43-45 (`todayISO` local); used by jobs.tsx:90,162,396, calendar.tsx:95, teams.tsx:99,522, RouteBuilderLive.tsx:61, Availability.tsx; src/components/route-builder/RouteBuilder.tsx:1139-1145 and optimize-format.ts:13-19 (browser-local clock) versus the server's `localDateTime(…, org timezone)` in jobs.ts:96-121.
- Trigger: an org in America/Toronto and a dispatcher whose laptop is set to America/Vancouver. Between 21:00 and 24:00 Pacific, the Jobs "Today", Calendar and Route Builder default to yesterday's date in the org's zone. Route Builder ETAs read three hours earlier than the same stop's time on Jobs and Calendar.
- Fix direction: put the org timezone in the organization context and compute today and format times with it.
- Confidence: high (an edge case for single-zone Canadian orgs)

### S-12 Archiving a crew hides its upcoming routes from the Jobs board while they stay live

- Severity: low
- Where: src/integrations/trpc/jobs.ts:151-158 (crews with `archived_at is null` only); src/routes/_authed/jobs.tsx:398-403 (Routes tab lists only crews with members); CrewBuilder.tsx:397-444 (the archive modal does not warn about upcoming routes, unlike the delete modal).
- Trigger: archive a crew that has published routes next week. On Jobs, those visits show as "assigned" to a crew that is not listed. The Routes tab cannot select it, and the drawer's Crew select shows "Unassigned". Workers still see them (S-01).
- Fix direction: warn in the archive modal using `crew_history.upcomingRoutes`, or block archiving while future routes exist.
- Confidence: med

### S-13 Smaller items

- low: on the Jobs drawer, `assignCrew` onto a day where the crew already has a **draft** Route Builder route adds the stop to the draft. The visit shows "assigned", but the crew never sees it until someone publishes (jobs.ts:344-372 reuses any existing route).
- low: an `optimized` route whose stops were all removed cannot be deleted (`delete_route` accepts draft only) or published (publishing needs stops). It blocks that crew's date until stops are re-added (route_builder_rpcs.sql:389-397; approved_request_dispatch.sql:158-166).
- low: `reset_job_schedule` has no `kind = 'recurring'` check. Called on a one-off job (office staff, direct RPC) it deletes the job's single unrouted visit for today or later, and `generate_visits` never recreates it (review_fixes.sql:63-109).
- low: `awayOn` looks up to 120 days ahead, but time off is loaded only for today through today+DAYS_SHOWN+60, so for longer leave the "back on" date is wrong (availability-utils.ts:147-163; teams.tsx:100).
- low: `zonedInstant` resolves a wall time inside the spring-forward gap one hour early (02:30 becomes 01:30 MST), while Postgres `visit_window` resolves it one hour late (03:30). Repro: /tmp/claude-0/s/542298950376/scratchpad/bugs/repro/tz.mjs. Negligible in practice.
- low: `jobs.addStop` computes `max(sequence)+1` and inserts without a lock, so two concurrent assigns to the same route get a deferred unique violation and a raw CONFLICT.

## Audit incidental bugs: confirmed / refuted

- A-09 `shiftDate` ×3: **confirmed equivalent** for YYYY-MM-DD input (all use UTC date arithmetic: model.ts:172-176, teams.ts:21-25, services.ts:23-28). The `orgTimezone` fallback is **confirmed**: client-history.ts:43-54 ignores `error` and returns `America/Edmonton`. A transient error shifts `localToday` and every `localDateTime` and `zonedInstant` (jobs board times, `reschedule` windows, `reorderRoute` arrivals) for orgs in other zones. `reschedule` would then write a wrong `window_start`, which is a silent data error.
- A-14 `jobs.reorderRoute` partial failure: **confirmed** (jobs.ts:751-775: 2·N independent updates; a failure midway leaves stops at 1000+). Related partial states in `assignCrew` and `reschedule`: see S-04.
- B incidental "calendar `updateStop` drops notes for non-managers but shows the toast": **confirmed**, and also the success toast shows before, and regardless of, the save result (S-10).

## Unresolved

- Hosted schema parity: `20261030120000_time_off_day_off_and_clear.sql` is a marker saying production had no `clear_time_off` as of 2026-11-06. I could not check that `20261130180000_clear_time_off` and `20261207234847_allow_published_route_additions` are applied. To settle it, run `list_migrations`, then `select proname from pg_proc where proname in ('clear_time_off','schedule_approved_request')`.
- S-08 depends on the hosted PostgREST `max_rows`. Check it with Dashboard, API settings, or by requesting `select count(*)` against a >1,000-row board.
- S-07: whether direct PostgREST calls by signed-in staff are in the threat model. The brief says yes; the fix is security-gated.

## Questions for the user (intended behavior)

1. When a visit is cancelled, skipped or no-show, should it leave its route automatically? This affects S-05, worker lists and optimizer timing.
2. Should moving a member between crews update rosters of routes already created (draft and published, future dates)? Which statuses should be left alone (in progress)? (S-01)
3. Is a disabled crew meant to keep receiving stops on routes it already has, or no new work at all? (S-02, S-04)
4. Recurring jobs: nothing in the app creates them or calls `generate_visits`, and `schedule_approved_request` refuses recurring quotes. Is recurrence deliberately out of scope for now? If so, the season windows, end dates and regeneration logic are untested in practice.
5. Should the Jobs-drawer crew assignment publish to the crew immediately (it creates published routes) even when the Route Builder has a draft for that day? (S-13 first item)

## Flows traced

- Jobs board: `board` (office and worker paths), `reschedule` (date, time, duration, routed versus unrouted), `assignCrew`, `addStop` (route creation and publish), `reorderRoute` and the Jobs "Optimize" button (`optimizeOrder`), `cancel` and `complete`, through the triggers `visit_before_update`, `visit_rescheduled_unroute` and `guard_route_stop_date`.
- Route Builder: `routes.list`, `availableVisits`, `create`, `assignCrew` (`change_route_crew`), `addStop` (draft and published), `moveStop`, `reorderStops`, `removeStop`, `delete`, `publish`, `generateDrafts` (`generate_draft_routes`, rotations, archived and disabled crews).
- Optimizer: `optimizer_inputs` → `startOptimization` (membership recheck, stale-run reaping, one-active index) → `planRoutes` (locked, unplaceable, legs or no legs) → VROOM parse → `apply_optimization_results` (changed and locked checks) → `isOptimizationStale`; the UI freezing during a run.
- Crew lifecycle: `setActive`, `archive`, `restore`, `history` (`crew_history`), `delete` (`delete_crew`), `moveMember`, `setLead`; the RLS on crews, `crew_members` and routes; `route_members` seeding and the worker RPC access built on it.
- Availability: `timeOff`, `request`, `record`, `clear` (`clear_time_off` split and trim), `review`, `cancel`, `setSchedule`; `dayState`, `awayOn` and `compactDays`; the "No regular (work) days" labels (cosmetic, already in C-14).
- Approved-request dispatch: `scheduleVisit` → `schedule_approved_request` (idempotent converted path, validation, one-off visit via `job_create_one_off_visit` and `visit_window`) → Route Builder hand-off; `linkedJob`; syncing the request status through `sync_request_status`.
- Recurrence: `generate_visits` and `reset_job_schedule` (definer versions in review_fixes) and their callers (none in src).
- Timezones: `localToday`, `localDateTime`, `zonedInstant` (DST repro), the `shiftDate` copies, `format.ts` `parseDate`/`todayISO`, WeekCalendar week anchors, Route Builder and optimize-format clocks.
- Calendar: `weekRoutes`, `updateStop` (manager and worker), the WeekCalendar save and toasts.
- Team performance (`teams.performance`) attribution.
