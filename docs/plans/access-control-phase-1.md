# Plan: Access control, phase 1 (core: catalog, role bundles, tRPC enforcement)

- **Slug / branch**: `access-control-phase-1` / `feat/access-control`. The
  branch keeps its name, although the plan was later split by phase, because
  draft PR #142, the design file and other open plans (#147, #148) already
  refer to it; renaming it would close #142 and break those references.
- **Design reference**: [access-control.md](access-control.md), the shared
  design for all four phases. Its sections are part of this plan wherever this
  file links them.
- **This file is the one the merge gate reads.** The workflow's merge
  condition 5 (status `implemented`) and the Definition of done for phase 1's
  PR read this file, not the design file, whose status moves only with phase 4. A material edit to a design section this file links, made before phase 1
  merges or while phases 2–4 are planned or built, resets this file (and the
  design file) to `draft` and needs a new audit round, as the workflow's
  [Approval](../process/feature-workflow.md#approval) rule says.
- **Tier**: full (schema, auth/tenancy, tRPC)
- **Status**: draft
- **Confidence**: 85%. The material choices rest on the user's answers (Q1–Q4,
  the confirmed C1–C12 and D1–D4) or on facts verified in the repo and on the
  remote (the design's
  [Verified facts](access-control.md#verified-facts-repo-and-remote-2026-12-11),
  re-checked 2026-12-11 after audit round 1). Not confirmed, each counted:
  - **U1**: phase 1 builds and merges strictly after PR #126 (recommended)
    or uses a pending-types overlay. Changes how phase 1 is built; caps
    confidence below 95% until answered.
  - **U2**: where the running-app check gets Manager, Dispatcher and
    Contractor logins. Changes how phase 1 is verified; caps confidence below
    95% until answered.
  - **D5–D9** (agent defaults added after round 1): each reproduces today's
    behaviour, so a veto changes a detail, not the design.
  - The catalog-price reading: doesn't change phase 1, which seeds the
    Contractor bundle with `services.price.view` on and `jobs.price.view` from
    `workers_see_prices` (confirmed C11), today's behaviour under either
    reading. Asked before phase 2.
  - Building after PR #144 merges is not an assumption: it follows from the
    workflow's migration rules (see [Dependencies](#dependencies)).
- **Approval route**: the user's "Yes please run the things and get PRs open
  so I can merge" (2026-12-11, 17:15 UTC) approved the listed defaults
  (C1–C12, D1–D4) and asked for the work to go ahead. Building starts once
  this plan passes its audit and U1 and U2 are answered; no separate yes is
  needed to build. Applying the migration to the live project still needs the
  user's own yes, asked when the migration is ready.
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
except that `client-history` returns no money (billing fields and visit
prices) to dispatchers; the UI already hides it from them. No RLS policy
changes; those are phases 2 and 3.

## Decisions

All decisions are in the design's [Decisions](access-control.md#decisions)
and [Confirmed decisions](access-control.md#confirmed-decisions) tables
(Q1–Q5, C1–C12, D1–D4). The ones phase 1 builds on: Q4 (attributes grouped
into role bundles), C1 (four fixed roles, no custom roles), C2 (no per-member
overrides), C3 (owner holds every key, no row), C5 (two money switches), C9
(four PRs), C10 (worker baseline isn't a key), C11 (`workers_see_prices`
carried into `jobs.price.view`), D1 (Postgres enum), D2 (defaults in SQL), D3
(role names unchanged), D4 (changes apply at next load).

Agent defaults added after audit round 1, **not yet confirmed** (details in
the design's [Confirmed decisions](access-control.md#confirmed-decisions)):

- **D5**: key `quotes.record_phone_approval` for PR #141's gate; Manager and
  Dispatcher on, Contractor off, Owner always; requires `quotes.view`.
- **D6**: the Settings link shows for every role but Contractor, as today, or
  for any bundle with `settings.manage` or `roles.manage`; the page gates
  itself on `settings.manage`.
- **D7**: `client-history` visit `priceCents` follows `jobs.price.view`.
- **D8**: `availability.review` → `time_off.manage`;
  `availability.setSchedule` → `members.manage`; crews `archive`,
  `archived`, `restore` → `crews.manage`; `crews.delete` → `crews.delete`
  ("Delete crews permanently").
- **D9**: no `organization.access` procedure; the client calls
  `my_org_access` with the browser Supabase client.

## Open questions

- **U1** (blocks the build): build and merge phase 1 strictly after PR #126
  merges (recommended: phase 1 changes five of #126's files), or build now
  with a pending-types overlay like #141's and defer the `rls.md` and
  fake-Supabase edits until #126 merges (needs the user to waive the
  workflow's "never hand-merge `database.ts`" rule for this PR)?
- **U2** (blocks verification): add Manager, Dispatcher and Contractor logins
  to `.env.local` as `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD`,
  `E2E_DISPATCHER_EMAIL` / `E2E_DISPATCHER_PASSWORD` and
  `E2E_WORKER_EMAIL` / `E2E_WORKER_PASSWORD`, matching the seeded
  `absolute-demo` logins (`docs/database/seed.md`, Prerequisites)
  (recommended), or run the app as the owner only and leave the other three
  roles to procedure tests plus a check by the user?
- Confirm or veto D5–D9.

## Assumptions

The design's [Assumptions](access-control.md#assumptions) table applies. For
phase 1:

| Assumption                                                                 | User-confirmed?                                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| "Catalog prices" means `services.default_price_cents`                      | no; phase 1's behaviour is the same under either reading (see Confidence)                        |
| Phase 1 builds and merges strictly after PR #126 merges                    | no; U1                                                                                           |
| The running-app check can sign in as each default role                     | no; U2                                                                                           |
| Phase 1 builds after PR #144 merges and compares `list_migrations` by name | not a user choice: the workflow's Schema rules, given the remote's history (verified 2026-12-11) |
| D5–D9                                                                      | no; agent defaults that reproduce today's behaviour                                              |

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
- [x] tRPC procedures (gate mapping; `client-history` money)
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
  [Data model](access-control.md#data-model-phase-1-migration-access_control_core):
  enum `permission_key` (every key in the catalog, including
  `quotes.record_phone_approval`), `private.permission_catalog`,
  `public.organization_roles` and its RLS, the seed and the new-org trigger,
  `private.has_permission`, `private.my_org_ids_with`,
  `public.my_org_access(p_org uuid default null)`,
  `public.permission_catalog()`.
- Grants, stated explicitly because of `pg_default_acl` (verified): on
  `organization_roles`, `revoke all … from public, anon, authenticated` then
  `grant select … to authenticated`; on `private.permission_catalog`,
  `revoke all … from public, anon, authenticated, service_role`; on
  `has_permission`, `my_org_ids_with`, `my_org_access` and
  `permission_catalog()`, `revoke execute … from public, anon, service_role`
  and `grant execute … to authenticated`; on the private seed and trigger
  functions, `revoke execute … from public, anon, authenticated,
service_role`.
- `docs/database`: ADR 0020 (number re-checked against `main` after #144 and
  #141 merge, since both add ADRs), `rls.md` (new helpers; accepted definer
  functions `has_permission`, `my_org_ids_with`, `my_org_access`,
  `permission_catalog`, the seed trigger), `tables/tenancy.md`
  (`organization_roles`), ERD.

### Middleware and procedures

- As in the design's
  [Enforcement layer 1: tRPC](access-control.md#enforcement-layer-1-trpc),
  including the mapping of today's gates (with D5, D7 and D8) and the
  `client-history` money fields, and [Middleware](access-control.md#middleware).
- `src/integrations/trpc/init.ts`: `organizationProcedure` calls
  `rpc('my_org_access', { p_org: input.organizationId })`; no row is
  FORBIDDEN; adds `ctx.permissions`; `requireOrgPermission(...keys)`.
- `src/integrations/trpc/test/fake-supabase.ts`: today it answers the
  `organization_members` membership select from `fake.memberships`, and every
  RPC with one queued result. Moving `organizationProcedure` to an RPC would
  break every procedure test, so the fake answers `rpc('my_org_access')` from
  `fake.memberships` (owner → every key; other roles → that role's default
  set, from a test fixture checked against the catalog), with a
  `setPermissions(org, keys)` helper for customised sets; other RPCs keep the
  queued result, and `my_org_access` calls are not recorded in `fake.calls`
  so existing call assertions hold.
- `src/server/trusted/optimization-runner.ts`: `resolveMemberPermissions`
  (in `src/server/trusted/`) and `routes.manage`.
- No new procedure (D9). `teams.directory` and the `services.list` price
  change are phase 2; `roles.*` are phase 4.

### Routes and UI

- As in the design's
  [What the client receives](access-control.md#what-the-client-receives):
  `my_org_access` in the organization context, `useAccess()` with `useRole()`
  kept as an alias, and route and component gates on keys: the 22
  `useRole()` call sites in 13 files, `routes/_authed/requests.tsx`, and the
  three direct `can.*` calls (`ServiceAreasSection.tsx:100`,
  `src/integrations/requests/requests.ts:33`,
  `src/integrations/service-areas/serviceAreas.ts:44`).
- `canSee('settings')` keeps today's result (D6).

### Files phase 1 changes

Marked **(#126)** where PR #126 also changes the file, **(#144)** where PR
#144 does, **(#141)** where PR #141 does.

- `supabase/migrations/<version>_access_control_core.sql`,
  `supabase/tests/access_control_test.sql`
- `docs/database/decisions/0020-permission-based-access-control.md`,
  `docs/database/decisions/README.md`, `docs/database/rls.md` **(#126)**,
  `docs/database/tables/tenancy.md` **(#144)**, `docs/database/erd.md`
- `src/types/database.ts` **(#126)** (regenerated, never hand-merged)
- `src/integrations/trpc/init.ts`, `init.test.ts`,
  `src/integrations/trpc/test/fake-supabase.ts` **(#126)**
- Routers and their tests: `availability`, `client-history`, `clients`,
  `crews`, `jobs` **(#126)**, `properties`, `quotes` **(#141)**, `requests`,
  `routes`, `serviceAreas`, `services`, `settings`, `teams`
- `src/server/trusted/optimization-runner.ts` and the new helper
- `src/integrations/organization/permissions.ts` **(#141)**,
  `permissions.test.ts` **(#141)**, `organizations.ts`,
  `organizations.test.ts` **(#141)**, `context.tsx`, `refresh.ts`,
  `use-role.ts`
- Client gates: `src/components/layout/SidePanel.tsx`, `Header.tsx`,
  `src/components/crm/JobDrawer.tsx` **(#126)**,
  `src/components/route-builder/RouteBuilderLive.tsx`,
  `src/components/service-areas/ServiceAreasSection.tsx` (and the comment in
  `ServiceAreasEditor.tsx`), `src/integrations/services/services.ts`,
  `src/integrations/requests/requests.ts`,
  `src/integrations/service-areas/serviceAreas.ts`, and routes `calendar`,
  `clients`, `dashboard`, `jobs`, `requests` **(#141)**, `route-builder`,
  `services`, `settings`, `teams`; stories whose gates change
- `CLAUDE.md` **(#126)**: its line on `requireOrgPermission(permission)`
  "checks `can` from `permissions.ts`" becomes stale; it is updated in this
  PR after #126 merges and `main` is merged in.

### Acceptance criteria

The design's [Acceptance criteria](access-control.md#acceptance-criteria) 1,
6, 8, 9 and 10. Criteria 2–5 and 7 belong to phases 2–4.

## Commits

1. `Add access-control plan` (main agent): the design file (done, with
   `Renumber the access control ADR to 0020`).
2. `Record the access control answers` (main agent): the user's answers and
   this file (done).
3. `Fix access control plan after audit round 1` (main agent): this revision.
4. Merge `main` in after PRs #144 and #126 merge (main agent; U1).
5. `Add permission catalog and role bundles` (main agent): migration, compare
   `list_migrations` by name, apply on the user's yes, rename, `pnpm db:types`,
   `docs/database` (ADR 0020, `rls.md`, `tables/tenancy.md`, ERD).
6. `Resolve permissions in tRPC context` (implementer): `init.ts`,
   `requireOrgPermission`, `fake-supabase.ts`, procedure gate mapping,
   optimizer runner, tests.
7. `Load resolved permissions in the client` (implementer): organization
   context, `useAccess`, gates in routes and components, stories touched,
   `CLAUDE.md` line.

## Unhappy paths

From the design's [Unhappy paths](access-control.md#unhappy-paths): a missing
role row resolves to an empty set, never to owner; a permission removed
mid-session gives FORBIDDEN on the next call and the refresher reloads
memberships; an enum value is never added and used in one migration; deleting
an org cascades to its `organization_roles` rows. Also: `my_org_access` with
a `p_org` the caller isn't an active member of returns no row, which
`organizationProcedure` turns into FORBIDDEN, as today.

## Out of scope

- Everything in phases 2–4: column hiding and masking RPCs, billing and other
  policy changes, the L6 peer rule, `worker_route_stops`, the settings grid,
  the access log, rewiring role literals in SQL functions (including PR
  #141's).
- The design's [Out of scope](access-control.md#out-of-scope) list.
- Any edit to PR #126's branch.

## Dependencies

The design's [Dependencies](access-control.md#dependencies) apply. For phase 1:

1. **PR #144** must merge first. The remote's migration history is #144's 15
   flattened files (`20261210160001` … `20261210160015`) plus
   `20261210165505_visit_completion_photos` (#126) and
   `20261211142218_invite_confirmed_email` (#137), not `main`'s files. After
   #144 merges, merge `main` in, compare `list_migrations` with
   `supabase/migrations/` by name, stop on any unexplained difference, and
   apply `access_control_core` only after the user says yes.
2. **PR #126** must merge first (U1, recommended): phase 1 changes five of its
   files (`src/types/database.ts`, `docs/database/rls.md`,
   `src/integrations/trpc/test/fake-supabase.ts`,
   `src/integrations/trpc/jobs.ts`, `src/components/crm/JobDrawer.tsx`) and
   `CLAUDE.md`. Regenerate types after merging `main`; never hand-merge
   `database.ts`. Alternative only on the user's waiver: a pending-types
   overlay like #141's, with the `rls.md` and fake edits deferred.
3. **PR #141**: phase 1 adds `quotes.record_phone_approval` either way; the
   PR that merges second maps `recordPhoneApproval` to it.
4. **Plan-only PRs #146–#149** reuse today's permission names and
   `requireOrgPermission`; whichever builds after phase 1 uses keys.
5. Merge `main` in again before review and before merge.

## Dependencies not to add

- No authorization library (see the design).

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

pgTAP (`supabase/tests/access_control_test.sql`, plus the existing
`audit_regressions_test.sql`) is run by the main agent against the project,
per the workflow.

## Verification

The Definition of done from the workflow, plus the phase-1 parts of the
design's [Verification](access-control.md#verification):

- pgTAP: the table-driven default per `(role, key)`; owner true for every
  key; non-member, disabled member and portal-only user false; cross-org and
  multi-org; every enum value has a catalog row; every saved set is closed;
  every org has three role rows; `my_org_access(p_org)` returns only that
  org's row and none for a non-member; `authenticated` holds only SELECT on
  `organization_roles`; `anon` can't execute `my_org_access` or
  `permission_catalog`; and `audit_regressions_test.sql` still passes (no
  `private` function executable by PUBLIC).
- Procedure tests per default role plus a customised set, cross-tenant,
  multi-org, and rejection of portal users and non-members; the regression
  table showing allow/deny per procedure per default role equals today's
  `can` results (including `availability.review`, `setSchedule`, the crews
  archive procedures and, if #141 has merged, `quotes.recordPhoneApproval`).
- Unit: `PERMISSION_LABELS` covers every key; `canSee` per default bundle
  equals today's `canSee` for every section, `settings` included (true for
  owner, admin and dispatcher; false for worker).
- Running app, in `absolute-demo`, reading only (phase 1 changes no data
  there): as the owner with `E2E_EMAIL` / `E2E_PASSWORD`, and as Manager,
  Dispatcher and crew lead with the logins the user provides under U2. Each
  sees the same pages as before; the dispatcher sees no money and still sees
  the Settings link, which opens the page's "not allowed" state; the worker's
  "My availability" works. If U2 is answered "owner only", the other three
  roles are left to the user and the PR says so.
- Advisors: no new warnings beyond the listed definer functions.

## Audit log

### Round 1 (`plan-auditor`): needs-changes

| #   | Blocking finding (recurring?)                                                                                                                                                      | Resolution                                                                                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The Verified fact "remote = `main` + #126" is wrong: the remote holds #144's 15 flattened files plus #126's and #137's migrations, and #144 hasn't merged (no)                     | Fixed. Re-checked with `list_migrations` (17 entries). Verified fact corrected; #144 added to Dependencies; phase 1 builds after #144 merges, merges `main` in, compares by name and applies on the user's yes                                     |
| 2   | Phase 1 changes files #126 also changes; `fake-supabase.ts` must change or every procedure test breaks; the sequencing was an unlabelled assumption and Confidence overstated (no) | Fixed. Files listed (checked against #126's file list); `fake-supabase.ts` change specified; merge prerequisite "strictly after #126" recommended, overlay alternative put to the user as U1; Confidence lowered to 85% and counts each assumption |
| 3   | PR #141 commits this work to `quotes.record_phone_approval` and adds role literals (no)                                                                                            | Fixed. Key in the catalog (D5: Manager, Dispatcher on; Contractor off), gate mapping, #141 and #146–#149 under Dependencies; phase 3 rewires `send_quote_as`, `rotate_quote_token_as`, `record_phone_approval`                                     |
| 4   | The design's Settings rule makes `canSee('settings')` false for default dispatchers, unlike today (no)                                                                             | Fixed. D6 keeps today's link for every role but Contractor (or any holder of `settings.manage` / `roles.manage`); the page gates itself; unit test and running-app check match                                                                     |
| 5   | `my_org_access` is specified with no arguments but called with `p_org` (no)                                                                                                        | Fixed. `my_org_access(p_org uuid default null)` in the Data model                                                                                                                                                                                  |

- **Non-blocking (all adopted)**: header states that merge condition 5 and
  the Definition of done read this file and that design edits reset status;
  branch name kept, with the reason; approval route recorded; C11: phase 2's
  retirement migration copies `workers_see_prices` again; the three direct
  client `can.*` calls listed; `availability.review` and `setSchedule`
  mapped (D8); `crews.delete` label fixed and archive procedures mapped to
  `crews.manage` (D8); client-history visit `priceCents` follows
  `jobs.price.view` (D7); explicit grants on `organization_roles` (remote
  `pg_default_acl` checked: `authenticated=rdm` on new `public` tables),
  `anon` revoked on `permission_catalog()`, PUBLIC revoked on every new
  private function; `organization.access` dropped (D9); `CLAUDE.md`'s
  `requireOrgPermission` line updated after #126 merges; running-app logins
  per role (U2); "`useRole()` gates 15 routes" corrected to 22 call sites in
  13 files (8 routes).
- **Unresolved**: none returned. The planner ran one read-only query
  (`pg_default_acl` for `public` and `private`) to ground the grants.
- **Pre-existing**: none recorded.

## Scope-change log

_None._
