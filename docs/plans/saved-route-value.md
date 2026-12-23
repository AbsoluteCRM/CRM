# Plan: Saved route value

- **Slug / branch**: `saved-route-value` / `feat/saved-route-value`
- **Tier**: full, schema through UI
- **Status**: approved
- **Confidence**: 96%, with pricing, access, periods and persistence confirmed and scheduling and permissions verified in the repo.
- **Plan-mode file**: `docs/plans/saved-route-value.md`

## Original request

> Let us expand on the saved route page we previously built. I would like to add a route value tab to this page.The purpose is for both analytics as well as so that we can subcontract this roue and allow the owner of the contract to view the routes value in contrast with what they wish to subcontract this out for. How it should work roughly is that for each job on the route, we will assign a value (either per visit or monthly value) From that we can derrive a total value of the route. We can then assign a value of what we wish to subcontract this out for with some visualizations for percentage of totla contract, etc.

## Goal

Let the contract owner estimate pre-tax revenue, try a subcontract offer and see how much remains before other costs, inside saved route management.

## Decisions

| #   | Question    | Answer                                                                                                                           |
| --- | ----------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Price       | Default to live pre-tax job price per visit. Allow route-specific per-visit or fixed monthly overrides.                          |
| Q2  | Period      | Select a month or inclusive range of whole months for seasonal totals.                                                           |
| Q3  | Counts      | Estimate scheduled visits including skips and moves. Allow monthly counts per job for exceptions and as-needed work.             |
| Q4  | Offer       | One route-wide flat amount or percentage of revenue.                                                                             |
| Q5  | Access      | Owners and admins only for viewing and editing. Internal comparison only.                                                        |
| Q6  | Monthly     | Full fee for any overlap of job and route dates in the month, even with zero visits.                                             |
| Q7  | Offer scope | Independent offer per exact range. Never allocate a seasonal offer to its months.                                                |
| Q8  | Persistence | Live current saved jobs, prices and schedules. Rates follow route and job, counts follow route, job and month across all ranges. |

## Open questions

None for implementation. Awaiting plan approval in chat.

## Assumptions

| Assumption                                                                                                         | User-confirmed?      |
| ------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Missing agreement or schedule bounds are open. Count an as-needed job from known runs or zero with a manual input. | No, proposed default |
| Start on the current organization month. Allow above-value offers with a warning.                                  | No, proposed default |
| Removing a job clears its overrides. Reordering preserves them.                                                    | No, proposed default |

## Design refs

- Mock absent. Use the comparison and job table proposed in chat, with existing shadcn/ui and Tailwind conventions.
- Update Saved route management in `docs/route-builder/ui.md`, desktop and phone shots and `docs/design/decisions.md`.

## Layers touched

- [x] Migration, RLS, pgTAP, database docs and generated types
- [ ] New middleware or Sentry setup (reuse existing auth and instrumentation)
- [x] tRPC, route search, components, stories, tests and design record

Security review covers supabase/migrations, src/integrations/trpc and src/routes, plus docs/database/rls.md.

## Changes

### Schema

- Create migration `saved_route_value`. In public add saved_route_rates (basis per_visit or monthly and nonnegative cents), saved_route_counts (month start and nonnegative integer visits), saved_route_offers (ordered inclusive month starts, mode and exactly one nonnegative flat cents or percentage as numeric(7,4) per ADR 0004, transported as decimal text and scaled to ten-thousandths of a percentage point for integer calculations), saved_route_value_versions (integer version initially zero). Prefix all primary keys with organization_id and saved_route_id, then job_id for rates, job_id and month for counts, both dates for offers. Composite route FK with cascade, composite job FKs and matching job indexes. Validate month starts, finite supported dates and numeric bounds in SQL and Zod. Use bigint cents with exact string transport and integer arithmetic.
- Route saves delete and reinsert memberships. Use deferred initially deferred composite membership FKs with NO ACTION and a deferred delete trigger checking final membership to clean rates/counts only for departed jobs, including dispatcher saves. Use narrowly scoped private trigger privileges, fixed empty search path, no client execute, document elevated functions in RLS findings. Ensure cleanup runs before deferred checks or explicitly clean removed jobs in the definition transaction before deletion instead. Test real replace, reorder, remove and archive paths.
- Enable RLS, owner/admin only via private.my_org_ids, no direct client writes. Provide authenticated-only public invoker RPC wrappers read_saved_route_value and save_saved_route_value with private checked definer helpers for restricted access. Revoke default public, anon and service_role execute, grant only required authenticated execution. Pin search paths, qualify names, verify auth.uid(), active owner/admin membership and nonarchived route for supplied org inside each helper. Restrict every join and write to org and route, validate current active job membership and payload independently in SQL. Lock route then compare definition revision and financial version on save, atomically apply explicit patch and resets, increment financial version without changing schedule revision. Read a consistent snapshot.
- Before remote apply and type generation reconcile migration history per workflow. Rename migration to remote version. Update docs/database/tables/crews-routing.md, RLS and schema diagrams and regenerate src/types/database.ts.

### Middleware

Reuse requireOrgPermission('viewRevenue'), ctx.org.id and session ctx.supabase. Keep all financial fields separate from shared savedDetail and calendar responses.

### Procedures

In src/integrations/trpc/routes.saved.ts add to savedRoutesRouter, with shared Zod contracts and pure calculations in src/integrations/routes/route-value.ts.

| Procedure         | Input                                                                                               | Output                                                                                                                       | Roles allowed |
| ----------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------- |
| routes.savedValue | organizationId, savedRouteId, startMonth, endMonth                                                  | revisions, ordered jobs with live and overridden rates, monthly eligibility and scheduled and overridden counts, exact offer | owner/admin   |
| routes.saveValue  | same scope, expected revisions, changed rates, monthly counts and exact offer, explicit null resets | new version                                                                                                                  | owner/admin   |

- Sum job_line_items.amount_cents per job before joining runs. Periodic invoicing still prices one visit. Flag missing lines as unpriced, distinguish explicit zero. Use current active saved_route_jobs. For fixed fees intersect inclusive job start/end and schedule start/end with each calendar month, independent of runs.
- In a route-filtered set query mirror private.saved_route_month projections and current deployment precedence. Include moves into range from outside, exclude skips and moves out. For projections apply private.saved_route_matches and private.route_due using nominal date, private.route_frequency, alternate and first_run. Honor agreement dates and approved exceptions on service day. For current deployed runs use distinct covered job visits from current receipts including ad hoc runs, exclude removed stops and avoid double counting projections. Bucket by service month. Show missing coverage for manual correction. A manual count replaces that month's estimate including zero. Reset restores projection.
- Validate UUIDs, ordered first-of-month dates, unique patch keys, in-period counts and exact amounts. Bound individual reads to 12 months with chunking for longer selections, consistent revision checks plus matching fingerprints of live prices, eligibility and scheduling inputs across chunks and exact original range offer lookup independent of chunks. Reject inconsistent chunks and refetch. Never truncate results.

### Routes and UI

| Route                                        | Screen                                                                                                                              | States                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| /route-builder/saved/$savedRouteId?tab=value | Route Value beside Calendar in SavedRouteEditor.tsx, search validation in src/routes/_authed/route-builder_.saved.$savedRouteId.tsx | loading, unavailable, empty, incomplete, populated, saving, error, stale |

- Only mount and fetch for saved routes and viewRevenue. Fall back to Stops on unauthorized deep links. Use useTRPC queryOptions and mutationOptions with org, route and range keys. Invalidate all affected ranges on save, pricing and schedule changes via saved-routes.ts and job mutations. Refresh on tab entry. Clear private cached state on access loss or session switch.
- RouteValueTab.tsx shows month selectors, revenue, offer, retained amount and share, accessible labeled split bar and monthly revenue breakdown. Editable job rows become cards on phones. Show rate source, basis, visits by month, subtotal, override/reset and as-needed guidance. Show which edits affect other periods. Offer mode controls authoritative input, with live derived counterpart. Save and discard separately from route settings. Guard dirty changes on navigation, period and tab changes, preserve existing route drafts and require saving or discarding definition changes before editing values.

### Acceptance criteria

1. Four $75 visits and a $300 monthly job yield $600. A 70% offer pays $420 and retains $180 (30%). Round percentage payout once on period total to nearest cent, half up. Verify 33.3333% of $30,000 pays $9,999.99. Flat payout stays fixed as revenue changes.
2. One overlapping day with no runs earns a full monthly rate. Disjoint dates earn zero. Skip, cross-month move, alternate week, first_run, already published and manual zero fixtures reconcile across months.
3. Season totals equal monthly sums. Editing one monthly count updates both views while offers remain independent. Overrides never change job billing, visits or invoices.
4. Only active owners/admins can access values, including via direct RPC. Two simultaneous saves yield one conflict and no partial changes.

## Commits

1. Main agent commits approved plan and opens draft PR.
2. Main agent adds migration and pgTAP, updates database docs, then regenerates types in separate commits.
3. Implementer adds procedures and calculation tests, then tab, invalidation, responsive stories and interaction tests in isolated worktree.
4. Main agent verifies app, records design and shots, archives implemented plan and updates links before review.

## Unhappy paths

- Unset offer differs from zero. Show unavailable shares at zero revenue, signed retained amount and warning for overrun, no misleading chart. Flag incomplete totals for missing prices. Reject negative, malformed or overflowing inputs.
- Preserve drafts on failed saves. Offer reload on conflicts and prevent silent overwrite. Handle lost permission, removed jobs and archived routes without displaying stale private data.

## Out of scope

External sharing, subcontractor assignment, payouts, billing changes, realized profit and frozen history.

## Dependencies not to add

No new chart, currency or date libraries.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

Follow the full workflow Definition of done. Use dedicated test orgs for procedure and pgTAP coverage of cross-tenant, multi-org, owner/admin, dispatcher, worker, portal, inactive and nonmember cases, direct writes and RPCs. Test all acceptance examples, invalid ranges, reset, rounding, long ranges, dirty navigation and mobile interactions with Vitest and Storybook play tests. Run advisors and pgTAP, verify desktop and phone in signed-in pnpm dev, capture shots. Record audit, reviewer and security verdicts and checklist in the single PR.

## Scope-change log

_None._
