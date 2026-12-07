# Add last-minute jobs to published routes

- **Slug / branch**: `published-route-additions` / `feat/published-route-additions`
- **Tier**: Full, spanning a database function and Route Builder.
- **Status**: Approved
- **Confidence**: 96%. The follow-up narrows the requested operation to adding jobs after publication. The existing UI, RPC, and worker read path support that scope.
- **Plan file**: `docs/plans/published-route-additions.md`

## Original request

> I need to make it so that routes are editable after they have been published. They should always be editable even when they are published.

> I just want to be able to add to routes after they have been published so that we can add jobs to routes last minute

## Goal and decisions

Let office staff with existing route-management permissions append a scheduled, unrouted visit from Available jobs to a route in Published status. The route stays published and crews see the stop the next time their schedule loads.

## Open questions and assumptions

No open questions.

| Assumption                                                                                             | User-confirmed?                                          |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| Scope is adding last-minute jobs after publishing.                                                     | Yes                                                      |
| Published maps to the existing `published` status.                                                     | No, inferred from the request and verified status values |
| Append follows the existing Add button behavior. Crew visibility uses the existing schedule read path. | No, existing behavior verified in the repo               |

## Design refs

Reuse the existing Available jobs button and drag-and-drop on Route Builder. Update the route-builder Decisions, Locked state, drag interaction, and Schedule links and publication sections, and record the implemented behavior and screenshot in `docs/route-builder/ui.md` and its shots directory.

## Layers touched

Migration, pgTAP, database docs, Route Builder, stories, and design record. The migration is security-gated. Reuse the existing tRPC contract and auth middleware. Regenerate the database types after applying the migration.

## Changes

### Database

- Add a migration replacing `public.add_route_stop(uuid, uuid, uuid, integer)` with its existing invoker security, explicit search path, locking, and validation. Add `published` to its allowed route statuses. For published routes ignore the optional position, use one plus the highest existing sequence (or 1 when empty), and skip resequencing so routes with gaps retain every existing stop sequence. Draft and optimized routes retain position handling.
- Preserve the route status and publication metadata. The route's existing crew membership gives the added visit visibility through the worker RPCs. Keep the existing grants and RLS. Update `docs/database/tables/crews-routing.md`.

### Procedures

Reuse `routes.addStop` with organization ID, route ID, visit ID, and optional position, returning the stop ID. It continues to use `manageRoutes` and the existing Supabase RPC. Reuse optimistic board updates and rollback, with a published append branch in `applyAdd` that mirrors the RPC position and preserves existing stop sequences.

### Route Builder

- Keep the editable flag for existing modifications. Derive add eligibility from that flag or Published status in `src/components/route-builder/RouteBuilder.tsx`. Enable the Add button, update selection feedback, publication confirmation and route affordances, and accept Available jobs drags on published cards.
- Distinguish visit and routed-stop drag types during drag-over. Revalidate the payload and route on drop. Published routes accept Available jobs only.
- Add interaction coverage alongside the existing Route Builder stories for button and drag additions, the retained restrictions, and failure rollback.

### Acceptance criteria

1. Add an available job to a published route by button or by dragging it from Available jobs. Its stop appears last and the route still shows Published after reload.
2. The assigned crew sees the added job on schedule reload and can work the stop using its existing controls.
3. Other route operations retain their current eligibility. In-progress and completed routes retain their current restrictions.

## Commits

1. Plan published route additions (main agent).
2. Allow appending stops to published routes (main agent). Author the migration, validate locally, compare migration histories, apply through the repo migration workflow, rename to the applied version, update database docs, and regenerate types before handing off the code.
3. Enable published route additions in Route Builder (implementer). Include the UI, stories, and design record.

## Unhappy paths

Route and visit locks serialize racing additions and retain existing duplicate detection. Existing org and date guards reject cross-tenant and wrong-day requests. Unschedulable, missing, stale or already-routed visits fail through the existing error path and refresh the board after rollback. Completed or in-progress targets are rejected by the RPC. The transaction rolls back on failure.

## Out of scope

Moving, reordering or removing existing stops on published routes, route metadata edits, deletion, automation and optimization changes, and push notifications.

## Dependencies not to add

No new dependencies.

## Verify command

```bash
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

Run the workflow Definition of Done. Extend `supabase/tests/route_builder_rpcs_test.sql` to cover published append with a gapped sequence and an explicit position, unchanged publication metadata and sequence, permission and validation regressions, and continued rejection on in-progress and completed routes. Verify worker visibility through the existing worker RPC from a seeded crew account, and capture the dispatcher UI in the running app. Run local pgTAP and database advisors on the test environment.

## Audit log

- Round 1 needed changes. Fixed both blocking findings by assigning migration and type regeneration to the main agent and recording which assumptions the user confirmed. Adopted the non-blocking findings about gapped sequences and updating Route Builder documentation.
- Round 2 passed. The auditor rechecked the add-only scope, migration steps, worker visibility, append semantics, and verification. Adopted the publication confirmation and documentation wording notes.

## Scope-change log

The follow-up narrows general editing to adding last-minute jobs.

## Implementation handoff

- Code review and security review passed on the change. Deployed function grants and advisors are pending.
- TypeScript, lint, formatting, and all 1,158 Vitest tests passed. All 62 Route Builder pgTAP assertions passed in disposable Supabase Postgres, including rostered worker visibility.
- Hosted migration history is missing `20261030200000_crew_lifecycle.sql`, which is present on `main`. The hosted apply, migration version rename, type regeneration, advisors, and live application verification with screenshot are pending reconciliation. The PR remains a draft.
