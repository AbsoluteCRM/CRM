# Plan: Access control, phase 1 (core: catalog, role bundles, tRPC enforcement)

- **Slug / branch**: `access-control-phase-1` / `feat/access-control` (the
  branch was opened before the plan was split by phase)
- **Design reference**: [access-control.md](access-control.md), the shared
  design for all four phases. Its sections are part of this plan wherever this
  file links them.
- **Tier**: full (schema, auth/tenancy, tRPC)
- **Status**: draft
- **Confidence**: 95%. Every material choice phase 1 builds rests on the
  user's answers (Q1–Q4, the confirmed C1–C12 and D1–D4) or on facts verified
  in the repo and on the remote (the design's
  [Verified facts](access-control.md#verified-facts-repo-and-remote-2026-12-11)).
  The one unconfirmed assumption, that "catalog prices" means
  `services.default_price_cents`, doesn't change phase 1: phase 1 seeds the
  Contractor bundle with `services.price.view` on and `jobs.price.view` from
  `workers_see_prices` (confirmed C11), which reproduces today's behaviour
  under either reading.
- **Plan-mode file**: none (written in a worktree session)

## Original request

As recorded in the design's
[Original request](access-control.md#original-request):

> 1. To "Should workers see coworkers' home locations and catalog prices, and
>    dispatchers see revenue?": "No, yes, Lets use some super fine-grain access
>    control ideas so companies can decide for themselves."
> 2. Then: "Companies can pick if dispatchers can see or not (Same with all
>    roles. Make it use fine-grained ABAC style with RBAC grouping of
>    attributes)"

On 2026-12-11 at 17:15 UTC, answering a post that listed the recommended
options for C1–C12 and D1–D4: "Yes please run the things and get PRs open so I
can merge".

## Goal

Store each company's permission set per role and resolve it on every request,
then move every tRPC gate and the client's role checks from the static `can`
map to the resolved set. Behaviour stays as today for every default role,
except that `client-history` returns no money to dispatchers (the UI already
hides it from them). No RLS policy changes; those are phases 2 and 3.

## Decisions

All decisions are in the design's [Decisions](access-control.md#decisions)
and [Confirmed decisions](access-control.md#confirmed-decisions) tables
(Q1–Q5, C1–C12, D1–D4). The ones phase 1 builds on: Q4 (attributes grouped
into role bundles), C1 (four fixed roles, no custom roles), C2 (no per-member
overrides), C3 (owner holds every key, no row), C5 (two money switches), C9
(four PRs), C10 (worker baseline isn't a key), C11 (`workers_see_prices`
carried into `jobs.price.view`), D1 (Postgres enum), D2 (defaults in SQL), D3
(role names unchanged), D4 (changes apply at next load).

## Open questions

- None for phase 1. The catalog-price reading is asked before phase 2 (see
  the design's [Open questions](access-control.md#open-questions)).

## Assumptions

The design's [Assumptions](access-control.md#assumptions) table applies. For
phase 1:

| Assumption                                                         | User-confirmed?                                                                                         |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| "Catalog prices" means `services.default_price_cents`              | no; phase 1's behaviour is the same under either reading (see Confidence)                               |
| Building now and merging `main` in after PR #126 merges is allowed | no; a sequencing rule from the workflow and the design's [Dependencies](access-control.md#dependencies) |

## Design refs

- Mock: none. Phase 1 changes no screen.
- Screens: none. The settings grid is phase 4.

## Layers touched

- [x] Migration `access_control_core`
- [x] RLS policies / pgTAP tests (policies on the new `organization_roles`
      only; `supabase/tests/access_control_test.sql`)
- [x] `docs/database` (ADR 0020, `rls.md` helpers and accepted definer
      functions, `tables/tenancy.md`, ERD)
- [x] Types (`pnpm db:types`)
- [x] Middleware (`organizationProcedure`, `requireOrgPermission`)
- [x] tRPC procedures (gate mapping; `client-history` money; `organization.access`)
- [x] Routes / loaders (gates only)
- [x] UI components (gates through `useAccess`)
- [x] Stories (only those whose gates change)
- [x] Tests
- [ ] Sentry (no change: procedures are traced by the existing middleware)
- [ ] Design record (no screen changes in phase 1)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/integrations/organization/**`,
`src/server/**` (optimizer runner), `src/routes/**`, `docs/database/rls.md`.
The `security` agent gates the merge.

## Changes

### Schema

- Migration `access_control_core`: as in the design's
  [Data model](access-control.md#data-model-phase-1-migration-access_control_core)
  (enum `permission_key`, `private.permission_catalog`,
  `public.organization_roles` and its RLS, the seed and the new-org trigger,
  `private.has_permission`, `private.my_org_ids_with`, `public.my_org_access`,
  `public.permission_catalog`).

### Middleware and procedures

- As in the design's
  [Enforcement layer 1: tRPC](access-control.md#enforcement-layer-1-trpc),
  including the mapping of today's gates and the `client-history` money
  fields, and [Middleware](access-control.md#middleware).
- New procedure `organization.access` (see the design's
  [Procedures](access-control.md#procedures) table). `teams.directory` and the
  `services.list` price change are phase 2; `roles.*` are phase 4.

### Routes and UI

- As in the design's
  [What the client receives](access-control.md#what-the-client-receives):
  `my_org_access` in the organization context, `useAccess()` with `useRole()`
  kept as an alias, and route and component gates on keys.

### Acceptance criteria

The design's [Acceptance criteria](access-control.md#acceptance-criteria) 1,
6, 8, 9 and 10. Criteria 2–5 and 7 belong to phases 2–4.

## Commits

1. `Add access-control plan` (main agent): the design file (done, with
   `Renumber the access control ADR to 0020`).
2. `Record the access control answers` (main agent): the user's answers and
   this file.
3. `Add permission catalog and role bundles` (main agent): migration, apply,
   rename, `pnpm db:types`, `docs/database` (ADR 0020, `rls.md` helpers,
   `tables/tenancy.md`).
4. `Resolve permissions in tRPC context` (implementer): `init.ts`,
   `requireOrgPermission`, procedure gate mapping, optimizer runner, tests.
5. `Load resolved permissions in the client` (implementer): organization
   context, `useAccess`, gates in routes and components, stories touched.

## Unhappy paths

From the design's [Unhappy paths](access-control.md#unhappy-paths): a missing
role row resolves to an empty set, never to owner; a permission removed
mid-session gives FORBIDDEN on the next call and the refresher reloads
memberships; an enum value is never added and used in one migration; deleting
an org cascades to its `organization_roles` rows.

## Out of scope

- Everything in phases 2–4: column hiding and masking RPCs, billing and other
  policy changes, the L6 peer rule, `worker_route_stops`, the settings grid,
  the access log.
- The design's [Out of scope](access-control.md#out-of-scope) list.

## Dependencies

The design's [Dependencies](access-control.md#dependencies) apply. Build
phase 1 after PR #126 merges, or merge `main` in once it has; regenerate
`src/types/database.ts` after the merge, never hand-merge it. Before
`apply_migration`, compare `list_migrations` with `main` plus this branch plus
open PRs.

## Dependencies not to add

- No authorization library (see the design).

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

pgTAP (`supabase/tests/access_control_test.sql`) is run by the main agent
against the project, per the workflow.

## Verification

The Definition of done from the workflow, plus the phase-1 parts of the
design's [Verification](access-control.md#verification):

- pgTAP: the table-driven default per `(role, key)`; owner true for every
  key; non-member, disabled member and portal-only user false; cross-org and
  multi-org; every enum value has a catalog row; every saved set is closed;
  every org has three role rows.
- Procedure tests per default role plus a customised set, cross-tenant,
  multi-org, and rejection of portal users and non-members; the regression
  table showing allow/deny per procedure per default role equals today's
  `can` results.
- Unit: `PERMISSION_LABELS` covers every key; `canSee` per default bundle
  equals today's `canSee`.
- Running app, signed in as owner, admin, dispatcher and crew lead in
  `absolute-demo`: each sees the same pages as before; the dispatcher sees no
  money; the worker's "My availability" works.
- Advisors: no new warnings beyond the listed definer functions.

## Audit log

_No rounds yet._

## Scope-change log

_None._
