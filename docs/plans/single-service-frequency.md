# Single service frequency

- **Slug / branch** `single-service-frequency` / `feat/single-service-frequency`
- **Tier** Full, because the change spans schema, API and UI.
- **Status** Implemented
- **Confidence** 95%. The user confirmed the scope and the legacy backfill. Existing catalog, quote and cart code establishes the behavior to preserve.
- **Plan-mode file** `docs/plans/single-service-frequency.md`, uncommitted.

## Original request

> Here's the plan. In this plan, all we want to tackle is migrating from the previous frequency array to a single frequency option. That way we can ensure pricing, billing and service frequency are all in line.

## Goal

Each catalog service has one cadence alongside its existing price and billing unit. The catalog presents one offer, and new catalog-backed quote lines and staff-created drafts for portal requests inherit its cadence.

## Decisions

- The user confirmed that existing multi-frequency services keep the first array entry.
- The user limited this slice to the frequency migration and approved a coordinated maintenance cutover.
- Use the existing enum and the `one_time` default. Keep the quote-line frequency as a snapshot. Custom quote lines continue to use their own frequency.

## Open questions

None.

## Assumptions

| Assumption                                                                        | User-confirmed?                                              |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| The first legacy entry becomes the catalog cadence                                | Yes                                                          |
| Catalog price, billing unit and billing calculations retain their current meaning | Yes, from the scoped request and earlier billing decision    |
| Existing quote snapshots are preserved                                            | No. This follows the existing persisted quote-line contract. |

## Design refs

Use the existing Services form with a single select, a single label in the Services list and portal cards, and the inherited cadence in the quote editor. No mock supplied. Update the affected Services, Requests and Quotes UI records and capture screenshots.

## Layers touched

Migration, existing grant compatibility, database documentation, generated types, tRPC, routes, components, fixtures, seeds, stories, tests and design records. Existing middleware and Sentry instrumentation apply. Security review is required for migrations, tRPC, routes and trusted portal code.

## Changes

### Schema

- Add `services.frequency` using `public.service_frequency`. Backfill the first element in stored order using `unnest(frequencies) WITH ORDINALITY` ordered by ordinality with `LIMIT 1`, with `one_time` for a missing or null first element. Set `NOT NULL` and the `one_time` default. Carry over column-level INSERT and UPDATE grants with existing RLS.
- Replace `public.get_portal` and `public.create_request_quote_draft` before dropping the array in the same transaction. The catalog returns the scalar. New draft lines derived from portal requests use the scalar at staff draft creation, for both cart and legacy single-service requests. Preserve revision copying, function signatures, security attributes, grants and eligibility checks. Cart submission continues storing selected service IDs and order.
- Use a coordinated maintenance window. Before it starts, prepare and smoke-test the branch image and migration against an isolated database, confirm the shared database migration history, and prepare rollback SQL to restore the array, grants and prior RPC bodies. Use a traffic gate independent of the deployed Caddyfile to pause traffic and drain the old app before applying the migration to the shared database. Regenerate types and run the repository review and merge gates with the new app restricted to verification traffic. Deploy the verified merged image, smoke-test the service editor and portal-to-draft flow, and reopen traffic. If cutover fails after the shared migration applies, restore the previous schema and RPCs with a tracked revert migration before reopening the old app. If the feature has yet to merge, record the forward and revert migrations on main through the documented database revert workflow. If the feature has merged, coordinate the tracked revert migration with an application revert on main so the deploy pipeline builds the app against the restored schema. Keep public traffic paused until the matching app and database pass smoke tests. Base any retry on the reconciled history. Preserve the original array values in the rollback preparation. Confirm the maintenance window and deployment access before starting the cutover.
- Update `supabase/seed.sql`, `supabase/seed/seed_recurring_jobs.sql`, catalog fixtures, `supabase/tests/request_portal_cart_test.sql`, `supabase/tests/monthly_service_unit_test.sql`, and the catalog, requests and quotes table documentation under `docs/database/tables/`. Check all live references using `rg`, including the latest definitions of replaced RPCs. Historical migrations remain intact.

### Middleware

Reuse existing service and quote permissions, org scoping, and the trusted portal boundary.

### Procedures

| Procedure                                             | Input and output                                                                                                                                                                                                  | Roles                                           |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `services.list`, `services.create`, `services.update` | Replace array fields with scalar enum in the new app contract                                                                                                                                                     | Existing service permissions                    |
| `quotes.upsertLine`                                   | Resolve current cadence server-side for a new line or service change. Preserve stored cadence for existing lines with the same service. Continue validating custom line frequency. Resolve service in active org. | Existing quote managers                         |
| `get_portal`                                          | Catalog returns cadence                                                                                                                                                                                           | Existing trusted portal caller via service role |
| `quotes.createDraft` → `create_request_quote_draft`   | Staff draft creation derives new quote-line cadence from the resolved service row                                                                                                                                 | Existing authenticated staff roles              |

### Routes and UI

- `src/routes/_authed/services.tsx` uses one selector and renders one cadence. Apply existing required-field and error states.
- `src/components/quotes/QuoteEditor.tsx` displays the inherited or stored cadence for catalog-backed lines and keeps the custom-line selector. Keep existing price and season editing behavior.
- `src/server/trusted/portal.ts` and portal components consume and display the single catalog frequency. Update affected stories and mocks.

### Acceptance criteria

1. Legacy arrays collapse deterministically to their first entry and new services accept exactly one valid cadence.
2. A new catalog-backed quote line and a staff-created draft from a portal cart persist the catalog cadence server-side. A crafted quote input cannot choose a different cadence for a new catalog-backed line.
3. Previously saved quote lines retain their own frequency after catalog changes or unrelated edits. Custom lines remain editable.
4. Price, billing unit, season and approved quote terms are preserved. Seeds can be loaded against the final schema.
5. The deployed app has no live array dependency, and the maintenance cutover includes a verified restore path.

## Commits

1. Record the approved plan (main agent).
2. Add the scalar migration and database documentation (main agent).
3. Adopt scalar cadence across application, seed and test surfaces, and update the design record (implementer). The main agent regenerates types before this work and hands off the generated diff for inclusion in the same buildable commit as its TypeScript callers. Prepare and verify the full branch against an isolated database before the shared database cutover. Check regenerated shared types against the branch before review.

## Unhappy paths

- Reject invalid enum values and cross-organization service IDs under existing access checks.
- Use the catalog frequency at the server-side quote line creation or staff draft creation boundary. Catalog edits never rewrite saved quotes.
- Keep backfill, RPC updates and array removal transactional. Use the prepared rollback if rollout fails.

## Out of scope

Recurring dispatch, seasonal booking, weather triggers, dynamic pricing, alternate portal purchase cadences, and billing calculation changes.

## Dependencies not to add

No new runtime dependencies.

## Verify command

```sh
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

Apply the workflow Definition of done. Verify legacy arrays, scalar creation and updates, maintenance cutover and rollback rehearsal, fresh seed load, portal checkout through staff draft creation, legacy single-service requests and quote revision copying, catalog-backed and custom quote editing, and quote snapshot preservation. Run relevant pgTAP and advisors. Cover roles and tenant boundaries in procedure tests. Capture the Services editor, portal catalog and quote editor in the running app.

## Audit log

Round 1 found two blockers. The portal quotes are populated at staff draft creation, and compatibility cleanup depended on a post-merge deployment while the repository requires database review before merge. The plan now targets draft creation and uses the approved maintenance cutover. It also explicitly includes the two affected pgTAP suites.

Round 2 found that catalog and draft RPC roles needed separate entries, generated types had to land with the revised TypeScript callers, and rollback needed to reconcile the remote migration history. The plan also accounts for legacy array storage order and documents the affected request and quote tables. Round 3 verified the migration-history fix and found two further cases: multidimensional arrays and an app rollback after merge. The draft now uses ordered unnesting and coordinates a post-merge application revert with the database revert. Rehearse a stale browser tab across cutover and verify that reloading restores the current form. The workflow’s three audit rounds are complete. The user directed implementation after disclosure that the final amendments had not been re-audited. Record this as the approval override.

### Implementation review

The first review identified outstanding screenshots, the design decision record,
and the plan status. This revision records the implementation and adds the three
running-app screenshots and the design decision. The second review found that
uppercase service UUID input could reset an existing line cadence. Quote edits
now normalize service IDs, with a regression test for saved cadence.

Local verification passed TypeScript, lint, formatting, build, all 1,182 tests
with Geoapify disabled and two browser workers, and all 625 pgTAP tests.
Local advisors reported no issues. A populated seed loaded successfully. The
upgrade and rollback were rehearsed with legacy arrays in a rolled-back
transaction. Browser verification covered the Services editor, portal checkout
and staff draft creation. The service types were generated from the migrated
local schema, retaining unrelated hosted generator metadata. Production type
generation later matched the committed file byte for byte after formatting.

The independent reviewer and security reviewer passed the corrected
implementation at `9f3662f`. The reviewer noted that the desktop captures
use a taller viewport and omit the desktop suffix. All three captures are
linked from their UI records. Security found no new issues. Existing direct
Data API access for authorized draft-line editors retains the prior column
grants.

### Production cutover

On December 10, 2026, the user confirmed there were no app deployments using
the database. The migration was applied with the Supabase CLI to the
production project using its committed version, `20261210000000`. The
production history matched all 49 branch migrations after the push. The
legacy arrays were captured before the push. All 23 service cadences matched
the backfill, all 52 saved quote-line frequencies were unchanged, and the
production portal RPC returned the scalar contract. The advisors reported no
new findings. All 625 production pgTAP assertions passed across three runs.
The hosted test launcher needed a transaction-local switch to the existing
`postgres` role. The optimizer test copy scoped its fixture lookups to its
test organization to avoid matching pre-existing routes. Neither adjustment
changed the repository tests or persisted database state. Application
deployment and production browser testing did not apply. The running-app
checks used the isolated local database.

## Scope-change log

The user narrowed the initial dispatch discussion to replacing the catalog frequency array with a single value.
