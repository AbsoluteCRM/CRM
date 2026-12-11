# Plan: Company-configurable access control (permissions per role)

- **Slug / branch**: `access-control`. This file is the design reference for
  all four phases; each phase has its own plan file and branch (see
  [Phases](#phases-and-prs)). Phase 1:
  [access-control-phase-1.md](access-control-phase-1.md) on
  `feat/access-control`.
- **Tier**: full (schema, RLS, auth/tenancy, tRPC, UI)
- **Status**: draft. This file moves to `audited` and `approved` with phase
  1's plan, whose audit covers it, and to `implemented` in the PR that ships
  phase 4. Each phase's own status is in its plan file. A material edit to
  this file while phases 2–4 are planned or built resets this file and every
  phase plan that links the edited section to `draft`, and needs a new audit
  round, as the workflow's [Approval](../process/feature-workflow.md#approval)
  rule says.
- **Confidence**: 85%. The direction (fine-grained attributes grouped into
  per-company role bundles, every role configurable, the three defaults) rests
  on the user's answers, and the user confirmed the recommended option for
  every [confirmed decision](#confirmed-decisions) (C1–C12) and agent default
  (D1–D4) on 2026-12-11. Not confirmed, and counted here (see
  [Assumptions](#assumptions) and [Open questions](#open-questions)): the
  order phase 1 builds in relative to PR #126 (U1), where the running-app
  check gets a login for each role (U2), the catalog-price reading (before
  phase 2), and the agent defaults D5–D9. U1 and U2 would change how phase 1
  is built and verified, so confidence stays below 95% until the user answers
  them.
- **Plan-mode file**: none (written in a worktree session; the user approves
  this file in the PR review)

## What changes for a company

In plain terms, before any of the technical design:

- **Every company decides what each role can see and do.** Settings > Users &
  roles becomes an editable grid: one column per role (Manager, Dispatcher,
  Contractor) and one row per area (Clients, Quotes, Jobs, Billing, Team, and
  so on). Each area opens to show its individual switches, such as "See
  invoices and payments", "See catalog prices" or "See coworkers' home
  location".
- **The Owner always has everything** and can't be locked out. Owners are the
  only ones who can change the grid unless they hand that right to Managers.
- **Nothing changes on day one except three safer defaults:**
  1. Contractors (workers) no longer see coworkers' home locations (or their
     phone and email, which the app never showed them anyway).
  2. Contractors keep seeing catalog prices, as today.
  3. Dispatchers don't see revenue: invoices, payments, balances, client
     lifetime value, or job prices on the schedule. The screens already hide
     these from dispatchers; now the data stops reaching them too. A company
     that wants dispatchers to see money turns those switches on.
- **Managers can no longer remove or demote other Managers** unless the Owner
  allows it. They can still invite new Managers.
- **Risky switches ask for confirmation** (for example letting a role see all
  billing or manage the team), and every change to the grid is recorded with
  who made it and when.
- **The rules hold everywhere**: the screens, the server, and the database
  itself, so a switch that is off can't be bypassed by calling the API
  directly.

## Original request

The user's words, in order, as relayed to this session:

> 1. To "Should workers see coworkers' home locations and catalog prices, and
>    dispatchers see revenue?": "No, yes, Lets use some super fine-grain access
>    control ideas so companies can decide for themselves."
> 2. Then: "Companies can pick if dispatchers can see or not (Same with all
>    roles. Make it use fine-grained ABAC style with RBAC grouping of
>    attributes)"

Earlier in the same session, on the plans: "Plans look good. Begin working",
and on process: "As always, PLAN before implementing."

On 2026-12-11 at 17:15 UTC, answering a post that listed the recommended
options for C1–C12 and D1–D4: "Yes please run the things and get PRs open so I
can merge".

How that answer is used: it approves the listed defaults (C1–C12, D1–D4) and
asks for the work to go ahead. It is read as the approval to build each phase
once that phase's plan passes its audit, so no separate yes is needed to
start building. It is not read as a yes to apply a migration to the live
project: each phase's `apply_migration` waits for the user's own yes, asked
when the migration is ready (see [Dependencies](#dependencies)).

## Goal

Replace the static `can` map in
`src/integrations/organization/permissions.ts` with **fine-grained
permissions** (attributes per resource, field and action, such as
`billing.view`, `members.home_location.view`, `services.price.view`,
`quotes.send`, `routes.publish`) that are **grouped into role bundles** (the
four existing roles), with each company able to change every role's bundle.
The same resolved permission set is enforced in three layers: tRPC
procedures, RLS policies and security-definer RPCs, and column-level hiding
for sensitive fields. It resolves security-sweep findings L1, L2, L3 and L6.

## Decisions

| #   | Question                                      | Answer (user's words or a faithful summary)                                                                                                    |
| --- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Should workers see coworkers' home locations? | "No." Default off for workers, changeable per company.                                                                                         |
| Q2  | Should workers see catalog prices?            | "Yes." Default on for workers, changeable per company.                                                                                         |
| Q3  | Should dispatchers see revenue?               | "Companies can pick if dispatchers can see or not." Default **off** (safer, and matches what the UI shows dispatchers today), confirmed in C5. |
| Q4  | How configurable?                             | "Same with all roles. Make it use fine-grained ABAC style with RBAC grouping of attributes."                                                   |
| Q5  | Other behaviour on migration                  | Stays as today by default (from the brief), apart from Q1–Q3 and the L1/L6 fixes below.                                                        |

### Confirmed decisions

Agent recommendations that the user confirmed on 2026-12-11 (17:15 UTC),
answering a post that listed them: "Yes please run the things and get PRs open
so I can merge". Each row's recommended option is the decision; the
alternative was not chosen.

| #   | Decision                                      | Confirmed (recommended option)                                                                                                                                                                                                                                                                                                                                                                  | Alternative                                                                                                                         |
| --- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Custom roles (e.g. "Crew lead", "Bookkeeper") | **Later.** Now: each company edits the permission sets of the four fixed roles. The table is shaped so custom roles are an additive change (a `role_id` on members) in a later plan.                                                                                                                                                                                                            | Custom roles now: touches every `org_role` check, invitations, the role picker and `guard_member_change`; roughly doubles the work. |
| C2  | Per-member overrides                          | **Later** (out of scope).                                                                                                                                                                                                                                                                                                                                                                       | Now: adds a second resolution layer and UI on each profile.                                                                         |
| C3  | Owner configurable?                           | **No.** The owner always holds every permission and its column in the grid is locked. This is the lockout guard.                                                                                                                                                                                                                                                                                | Configurable owners need a separate "super-owner" guard; no benefit found.                                                          |
| C4  | Coworkers' **phone and email** for workers    | **Off by default** (`members.contact.view`). L1 lists them with home location; the worker UI ("My availability") never shows them, so no visible change.                                                                                                                                                                                                                                        | On by default (status quo of the API, not the UI).                                                                                  |
| C5  | "Revenue" for dispatchers                     | Off by default as **two switches**: `billing.view` (invoices, payments, balances, client lifetime value) and `jobs.price.view` (job prices on the schedule, dashboard revenue, service revenue).                                                                                                                                                                                                | One combined switch.                                                                                                                |
| C6  | L6 (admins remove admins)                     | A non-owner can change, disable or remove a member only if that member's role gives **strictly less** access than their own, unless they hold `members.manage_peers` (owner-only by default). Inviting or promoting to a role whose access is **equal or less** stays allowed, so Managers can still invite Managers as today. Nobody can assign a role with access they don't have themselves. | Block admin invites of admins too (a behaviour change).                                                                             |
| C7  | Who edits the grid                            | `roles.manage`, owner-only by default and grantable. A holder can't edit their own role, can only edit a role whose access is within their own, and can only grant what they hold.                                                                                                                                                                                                              | Owner-only, not grantable.                                                                                                          |
| C8  | Price-blind dispatching at the database       | `jobs.price.view` is enforced in procedures, not RLS, for **job lines**: anyone who can edit job lines (`jobs.manage`) can read their amounts through the API. Invoices, payments and catalog prices are enforced in the database.                                                                                                                                                              | Move job line amounts behind an RPC as well (large: every job and quote editor reads them).                                         |
| C9  | Rollout                                       | **Four PRs**, each shippable (see [Phases](#phases-and-prs)). The settings UI ships last, so no switch appears before every layer enforces it.                                                                                                                                                                                                                                                  | Three PRs (the caller's sketch), with all RLS work in one PR: larger and harder to review.                                          |
| C10 | Worker baseline                               | Not switchable: a member on a published route always sees and works their own stops, clocks in and out, adds visit photos, requests their own time off and sees their own profile. Every switch adds to this.                                                                                                                                                                                   | Make the baseline switchable (lets a company lock a worker out of their own route by mistake).                                      |
| C11 | `workers_see_prices` company setting          | **Retired** into `jobs.price.view` on the Contractor role. Migration carries the current value (off in all 5 orgs today, verified).                                                                                                                                                                                                                                                             | Keep both (two controls for one thing).                                                                                             |
| C12 | Audit log                                     | Record every role-permission change and every member role or status change; keep indefinitely (low volume); visible to `roles.manage` holders in a "Recent changes" panel.                                                                                                                                                                                                                      | Grid changes only; or a retention window.                                                                                           |

Agent defaults (minor), confirmed by the user in the same answer:

- **D1**: Permission keys are a Postgres enum `public.permission_key`, so
  `pnpm db:types` puts them in `src/types/database.ts` and `tsc` fails if the
  TypeScript labels miss one.
- **D2**: Default bundles, "requires" links and the "dangerous" flag live in
  SQL (one place, used by RLS, the seed and the update RPC). TypeScript holds
  only labels, descriptions and grouping, typed as
  `Record<PermissionKey, …>`.
- **D3**: Role names in the UI stay as today (`admin` = Manager, `worker` =
  Contractor).
- **D4**: A permission change reaches other signed-in users at their next
  load or on their next FORBIDDEN (the existing 30-second refresher); no
  realtime push.

Agent defaults added after audit round 1 (minor; **not yet confirmed**; each
reproduces today's behaviour, and the user may veto any of them):

- **D5**: A key `quotes.record_phone_approval` for PR #141's
  `requireOrgPermission('recordPhoneApproval')` (today `r !== 'worker'`).
  Defaults: Manager and Dispatcher on, Contractor off, Owner always. Requires
  `quotes.view`; not dangerous.
- **D6**: The Settings link shows for the same members as today (every role
  but Contractor), and also for any member whose bundle holds
  `settings.manage` or `roles.manage`. The Settings page gates itself on
  `settings.manage`, as it does today, so a default Dispatcher still sees the
  link and then the page's "not allowed" state.
- **D7**: In `client-history.history`, each visit's `priceCents` is a job
  price, so it follows `jobs.price.view` (like the board), not
  `billing.view`. Today the clients page shows it only with `viewRevenue`.
- **D8**: Gate details the round-1 audit found unmapped: `availability.review`
  → `time_off.manage`; `availability.setSchedule` → `members.manage` (it
  writes `organization_members` work hours); `crews.archive`, `restore` and
  `archived` → `crews.manage` (as today); `crews.delete` → `crews.delete`,
  labelled "Delete crews permanently".
- **D9**: No `organization.access` procedure. The client reads
  `my_org_access` through the browser Supabase client, as it reads
  memberships today, so a procedure would have no caller.

## Open questions

- **U1** (blocks phase 1's build): phase 1 changes five files that PR #126
  also changes. Build and merge phase 1 strictly after #126 merges
  (recommended), or build now with a pending-types overlay as PR #141 does
  and defer the `rls.md` and fake-Supabase edits (needs the user's waiver of
  the workflow's "never hand-merge `database.ts`" and one-PR rules)? See
  [Dependencies](#dependencies).
- **U2** (blocks phase 1's verification): the running-app check needs a
  login for Manager, Dispatcher and Contractor, but `.env.local` documents only
  `E2E_EMAIL` / `E2E_PASSWORD`. Recommended: the user adds
  `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD`, `E2E_DISPATCHER_EMAIL` /
  `E2E_DISPATCHER_PASSWORD` and `E2E_WORKER_EMAIL` / `E2E_WORKER_PASSWORD`
  for the seeded `absolute-demo` logins (`docs/database/seed.md`
  Prerequisites). Alternative: the owner login only, with the other roles
  covered by procedure tests and checked by the user.
- Confirm or veto the agent defaults D5–D9.
- To ask before phase 2: does "catalog prices" mean the service catalog's
  prices only, as assumed below? If the user meant prices on a worker's route
  stops, the Contractor default for `jobs.price.view` flips to on, a change
  from today.

## Assumptions

| Assumption                                                                                                                         | User-confirmed?                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "No, yes" answers home locations (no) and catalog prices (yes), in the order asked                                                 | yes (as relayed in the brief)                                                                                                                                                                                                                        |
| Dispatcher revenue default off                                                                                                     | yes (C5, 2026-12-11)                                                                                                                                                                                                                                 |
| Phase 1 builds and merges strictly after PRs #144 and #126 merge (see [Dependencies](#dependencies))                               | no: #144 follows from the workflow's migration rules; #126 is U1, a user question                                                                                                                                                                    |
| The running-app check can sign in as each default role                                                                             | no: U2, a user question                                                                                                                                                                                                                              |
| Agent defaults D5–D9                                                                                                               | no: each reproduces today's behaviour; listed for the user to confirm or veto                                                                                                                                                                        |
| "Catalog prices" means `services.default_price_cents`; per-job prices on a worker's route stops are the separate `jobs.price.view` | no: not among the listed defaults. The confirmed C11 keeps route-stop prices for Contractors at today's value (off in all 5 orgs) and the catalog keeps `services.price.view` on for them, so what is built doesn't depend on it; ask before phase 2 |

## Verified facts (repo and remote, 2026-12-11)

- `can` in `permissions.ts` has 12 static role checks; `requireOrgPermission`
  in `init.ts` calls `can[permission](ctx.role)`. Procedures also call `can.*`
  directly (`jobs.ts` board/visit/start/complete, `services.ts` usage) and
  `src/server/trusted/optimization-runner.ts` checks `can.manageJobs` with the
  service-role client.
- The client builds `Organization.permissions` from the role in
  `organizations.ts` (`permissionsFor(role)`). `useRole()` has 22 call sites
  in 13 files: 8 routes (`calendar`, `clients`, `dashboard`, `jobs`,
  `route-builder`, `services`, `settings`, `teams`), 4 components
  (`JobDrawer`, `Header`, `SidePanel`, `RouteBuilderLive`) and the hook
  `src/integrations/services/services.ts`. `routes/_authed/requests.tsx`
  reads `permissions.includes('manageRequests')`. Three client modules call
  `can.*` directly with the role: `ServiceAreasSection.tsx:100`
  (`can.manageServiceAreas`), `src/integrations/requests/requests.ts:33`
  (`can.manageRequests`) and `src/integrations/service-areas/serviceAreas.ts:44`
  (`can.viewServiceAreaCoverage`).
- `canSee` (`permissions.ts:73-81`) is true for every section for any role
  but worker, so a dispatcher sees the Settings link (`SidePanel.tsx:130`);
  `routes/_authed/settings.tsx:114` then gates the page with
  `can('manageSettings')`.
- `pg_default_acl` on the remote gives `authenticated` `rdm` (select,
  delete, maintain) on new `postgres`-owned tables in `public`, and execute on
  new functions in `public` to `authenticated` and `service_role`.
  `supabase/tests/audit_regressions_test.sql` asserts that no `private`
  function is executable by PUBLIC and that `anon` can execute no `public`
  function.
- Remote `pg_policies`: every tenant policy uses `private.my_org_ids()` with a
  role literal (`{owner,admin,dispatcher}`, `{owner,admin}`) or none (all
  staff). 23 functions call `private.has_org_role` with a role literal
  (`send_quote`, `create_invoice_for_visits`, `record_time_off`,
  `delete_crew`, `generate_draft_routes`, `optimizer_inputs`,
  `publish_route`, `authorize_image_upload`, `save_service_area`, …).
- **L1**: `organization_members` select policy is all staff
  (`my_org_ids()`), and `authenticated` has table-level SELECT, so a worker
  can read every coworker's `email`, `phone`, `home_location`, `rating`,
  `jobs_completed`, `hours_worked`. `useTeamMembers()`
  (`src/integrations/teams/teams.ts`) reads `email, phone` from the browser
  for every role. 13 of 43 members have a `home_location`.
- **L2**: `services.list` is `organizationProcedure` and selects
  `default_price_cents`; the services select policy is all staff.
- **L3**: `client-history.ts` `summaries` and `history` are gated by
  `manageClients` (office) and return lifetime value, balances and invoice
  totals; RLS lets dispatchers select `invoices`, `invoice_line_items`,
  `invoice_visits`, `invoice_line_item_taxes` and `payments`.
- **L6**: `guard_member_change` protects only owner rows; the members
  update/delete policies are `{owner,admin}`, so an admin can demote, disable
  or remove another admin.
- Every trigger that reads invoice tables (`guard_invoice_visit`,
  `visit_before_update`, `guard_payment_*`, `recalc_*`) is `security
definer`, so narrowing billing RLS doesn't weaken them. Exception:
  `private.visit_completion_photo_uploader` (PR #126) is invoker and reads
  `invoice_visits`; this plan keeps `invoice_visits` readable to schedule
  viewers, so it is unaffected.
- No `select('*')` exists in `src/`, so column-level SELECT revokes
  (ADR 0009's caveat) don't break existing reads by wildcard. Each reader of a
  withheld column is listed under Changes.
- Remote data: 5 orgs; 43 members (7 owners, 3 admins, 3 dispatchers, 30
  workers); `workers_see_prices` is on in 0 orgs.
- Remote migrations (`list_migrations`, 2026-12-11) are not `main`'s: they
  are PR #144's 15 flattened files (`20261210160001_foundation` …
  `20261210160015_uploads`), plus `20261210165505_visit_completion_photos`
  (PR #126) and `20261211142218_invite_confirmed_email` (PR #137). #144
  (`db/flatten-migrations`) is open and unmerged, so `main`'s
  `supabase/migrations/` still holds the pre-flatten files. PR #141's
  `20261211170000_quote_approval_guard` is not on the remote yet.
- PR #141 (`feat/quote-approval-guard`, draft) adds `can.recordPhoneApproval`
  (`r !== 'worker'`) and `requireOrgPermission('recordPhoneApproval')` on
  `quotes.recordPhoneApproval`. Its migration adds role literals:
  `send_quote_as` and `rotate_quote_token_as` check
  `m.role in ('owner', 'admin', 'dispatcher')`, and `record_phone_approval`
  calls `has_org_role(…, '{owner,admin,dispatcher}')`.

## Design refs

- Mock: none. UI proposed under [Settings UI](#settings-ui-phase-4). The user
  may sketch it in Claude Design first; the mock would go in the design record.
- Screens: `docs/settings/ui.md` gains "Users & roles: permissions";
  `docs/team/ui.md` notes what the Team page shows per permission.

## Design

### Model: attributes grouped into role bundles

- **Permission** (the ABAC attribute): a key `<resource>.<field or
action>`, e.g. `members.home_location.view`. Keys are the values of the
  Postgres enum `public.permission_key`.
- **Bundle** (the RBAC grouping): each company has one row per non-owner role
  in `public.organization_roles` holding that role's permission set.
- **Owner**: implicit full set; no row; not editable.
- **Requires**: some keys need others (`billing.manage` requires
  `billing.view`; every `*.manage` requires its `*.view`). Sets saved must be
  closed under "requires"; the UI ticks and unticks dependents.
- **Dangerous**: some keys need an explicit confirmation when granted.
- **Scope** is expressed as separate keys where it matters (`jobs.view_all`
  vs the baseline own-route access; `time_off.view_all` vs own), rather than
  a condition language. Conditions such as "own crew only" are later work.

### Permission catalog and defaults

A = Manager (admin), D = Dispatcher, W = Contractor (worker). The owner has
everything. ✱ = dangerous (confirm on grant). "Today" is the behaviour the
default reproduces.

| Group         | Key                            | What it allows                                                                                | A   | D   | W   | Today / note                                          |
| ------------- | ------------------------------ | --------------------------------------------------------------------------------------------- | --- | --- | --- | ----------------------------------------------------- |
| Company       | `settings.manage`              | Edit company profile, hours, online requests                                                  | ✓   |     |     | `manageSettings`                                      |
|               | `billing.subscription.manage`✱ | Plan and subscription                                                                         |     |     |     | `manageBilling` (owner only)                          |
|               | `roles.manage`✱                | Edit this grid; see the access log                                                            |     |     |     | new; owner only (C7)                                  |
| Team          | `members.view`                 | Team page: everyone's name, role, status, work hours, certifications                          | ✓   | ✓   |     | `viewTeam`; workers get "My availability"             |
|               | `members.contact.view`         | Coworkers' email and phone                                                                    | ✓   | ✓   |     | **changed for W** (C4, L1)                            |
|               | `members.home_location.view`   | Coworkers' home location                                                                      | ✓   | ✓   |     | **changed for W** (Q1, L1)                            |
|               | `members.performance.view`     | Jobs, hours and ratings (Performance tab)                                                     | ✓   | ✓   |     | `viewTeam`                                            |
|               | `members.manage`✱              | Invite, change role or access, certifications, remove                                         | ✓   |     |     | `manageTeam`                                          |
|               | `members.manage_peers`✱        | Change or remove members whose access equals or exceeds yours                                 |     |     |     | **changed for A** (C6, L6)                            |
|               | `members.pay.manage`✱          | Pay rates                                                                                     | ✓   |     |     | `member_pay_rates` RLS                                |
|               | `time_off.view_all`            | Everyone's time off (own is baseline)                                                         | ✓   | ✓   |     | `time_off` select                                     |
|               | `time_off.manage`              | Record, approve, clear time off for others                                                    | ✓   |     |     | `record/review/clear_time_off`                        |
| Crews         | `crews.view`                   | Crews and who is on them                                                                      | ✓   | ✓   | ✓   | crews select                                          |
|               | `crews.manage`                 | Build crews, assign members                                                                   | ✓   | ✓   |     | `manageCrews`                                         |
|               | `crews.delete`                 | Delete crews permanently (archive and restore are `crews.manage`)                             | ✓   |     |     | `delete_crew`, `manageTeam`                           |
| Clients       | `clients.view`                 | Clients, contacts, properties, service history                                                | ✓   | ✓   |     | `manageClients` (reads)                               |
|               | `clients.manage`               | Create, edit, archive clients and properties; portal access                                   | ✓   | ✓   |     | `manageClients` (writes)                              |
| Requests      | `requests.view`                | Online requests                                                                               | ✓   | ✓   |     | `manageRequests`                                      |
|               | `requests.manage`              | Change status, schedule approved requests                                                     | ✓   | ✓   |     | `manageRequests`, `schedule_approved_request`         |
| Quotes        | `quotes.view`                  | Quotes and their conversation                                                                 | ✓   | ✓   |     | `manageRequests`                                      |
|               | `quotes.manage`                | Create and edit drafts, post messages                                                         | ✓   | ✓   |     | `create_quote_draft`, `post_quote_message`            |
|               | `quotes.send`                  | Send, pull back, rotate the client link                                                       | ✓   | ✓   |     | `send_quote`, `pull_back_quote`, `rotate_quote_token` |
|               | `quotes.record_phone_approval` | Record a customer's approval given by phone (PR #141)                                         | ✓   | ✓   |     | `recordPhoneApproval` (D5)                            |
| Jobs          | `jobs.view_all`                | The whole schedule (own routes are baseline)                                                  | ✓   | ✓   |     | `manageJobs` board branch                             |
|               | `jobs.manage`                  | Create, edit, reschedule; start or complete any visit; attachments                            | ✓   | ✓   |     | `manageJobs`                                          |
|               | `jobs.price.view`              | Job prices on the schedule, dashboard revenue, revenue per service, prices on own route stops | ✓   |     |     | `viewRevenue`; W from `workers_see_prices` (C11)      |
| Routes        | `routes.manage`                | Build, auto-assign, optimize routes                                                           | ✓   | ✓   |     | `manageJobs`, `generate_draft_routes`                 |
|               | `routes.publish`               | Publish routes to crews                                                                       | ✓   | ✓   |     | `publish_route`                                       |
| Catalog       | `services.view`                | Services: name, duration, colour, season                                                      | ✓   | ✓   | ✓   | services select                                       |
|               | `services.price.view`          | Catalog prices                                                                                | ✓   | ✓   | ✓   | Q2 (L2 becomes a setting)                             |
|               | `services.manage`              | Add and edit services                                                                         | ✓   |     |     | `manageServices`                                      |
|               | `taxes.view`                   | Tax rates                                                                                     | ✓   | ✓   |     | tax select                                            |
|               | `taxes.manage`                 | Add and edit tax rates                                                                        | ✓   |     |     | tax writes                                            |
| Service areas | `service_areas.view`           | Service areas and regions                                                                     | ✓   | ✓   | ✓   | select                                                |
|               | `service_areas.coverage.view`  | Property counts per area                                                                      | ✓   | ✓   |     | `viewServiceAreaCoverage`                             |
|               | `service_areas.manage`         | Draw and edit areas                                                                           | ✓   |     |     | `manageServiceAreas`                                  |
| Billing       | `billing.view`                 | Invoices, payments, balances, client lifetime value                                           | ✓   |     |     | **changed for D** (Q3, L3)                            |
|               | `billing.manage`✱              | Create, issue, void invoices; record payments                                                 | ✓   |     |     | invoice/payment writes                                |
| Time tracking | `timesheets.view`              | Everyone's shifts and visit times                                                             | ✓   | ✓   |     | select                                                |
|               | `timesheets.manage`            | Edit shifts and visit times                                                                   | ✓   | ✓   |     | writes                                                |

Requires (closed sets): every `*.manage`, `*.send`, `*.publish` requires the
group's `*.view`; `members.contact.view`, `members.home_location.view`,
`members.performance.view`, `members.manage` require `members.view`;
`members.manage_peers` and `members.pay.manage` require `members.manage`;
`jobs.manage` and `routes.*` require `jobs.view_all`; `jobs.price.view`
requires nothing, because a Contractor bundle may hold it alone (prices on
their own route stops);
`services.price.view` requires `services.view`;
`quotes.record_phone_approval` requires `quotes.view`; `billing.manage` requires
`billing.view`; `clients.manage` requires `clients.view`;
`service_areas.coverage.view` requires `service_areas.view` and
`clients.view` (it counts properties).

### Data model (phase 1 migration `access_control_core`)

```sql
create type public.permission_key as enum (/* the keys above */);

-- Static catalog: semantics only; labels live in TypeScript.
create table private.permission_catalog (
  key public.permission_key primary key,
  requires public.permission_key[] not null default '{}',
  dangerous boolean not null default false,
  default_roles public.org_role[] not null   -- never contains 'owner'
);

create table public.organization_roles (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  role public.org_role not null check (role <> 'owner'),
  permissions public.permission_key[] not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (organization_id, role)
);
```

- RLS on `organization_roles`: select for `roles.manage` or `settings.manage`
  holders (`private.my_org_ids_with(…)`); writes only through the phase-4
  RPCs. Because `pg_default_acl` gives `authenticated` `rdm` on new `public`
  tables (see [Verified facts](#verified-facts-repo-and-remote-2026-12-11)),
  the migration states every grant explicitly:
  `revoke all on public.organization_roles from public, anon, authenticated;`
  then `grant select on public.organization_roles to authenticated;`
  (`service_role` keeps its default, for the optimizer runner). Members learn
  their own set through `my_org_access()`. `private.permission_catalog` gets
  `revoke all … from public, anon, authenticated, service_role`.
- Seed: one row per existing org × (admin, dispatcher, worker) from
  `default_roles`, plus `jobs.price.view` on the worker row where
  `settings.workers_see_prices` is true. A `security definer` trigger
  `after insert on organizations` seeds new orgs the same way.
- `private.has_permission(p_org uuid, p_perm permission_key) returns boolean`
  and `private.my_org_ids_with(p_perm permission_key) returns setof uuid`:
  `stable security definer set search_path = ''`; join the caller's active
  membership to `organization_roles` on `(organization_id, role)`; an owner
  matches every key. Policies use the array form
  `organization_id = any (array(select private.my_org_ids_with('billing.view')))`
  (one InitPlan per statement, index condition on `organization_id`, as
  `rls.md` requires). Each is
  `revoke execute … from public, anon, service_role` and
  `grant execute … to authenticated`.
- `public.my_org_access(p_org uuid default null)`: `stable security definer
set search_path = ''`; returns `(organization_id, organization_name,
member_id, role, permissions permission_key[])` for each active membership
  of `auth.uid()`, or only the membership in `p_org` when it is given (no row
  when the caller isn't an active member there); owner gets
  `enum_range(null::permission_key)`; a missing role row gives `'{}'`.
  `revoke execute … from public, anon, service_role`;
  `grant execute … to authenticated`.
- `public.permission_catalog()`: `stable security definer set search_path =
''`, because the catalog table is closed to API roles; returns the catalog
  rows (no tenant data, so no membership check; listed in `rls.md`'s accepted
  definer functions); `revoke execute … from public,
anon, service_role`; `grant execute … to authenticated` (the
  `audit_regressions_test.sql` invariant that `anon` executes no `public`
  function).
- Private helpers the migration adds (the seed function and the new-org
  trigger function `private.seed_organization_roles()`) get
  `revoke execute … from public, anon, authenticated, service_role`, so the
  invariant that no `private` function is executable by PUBLIC holds.
- New enum values are added in their own migration before any use
  (`ALTER TYPE … ADD VALUE` can't be used in the transaction that adds it),
  together with a backfill of `organization_roles` from `default_roles`.

### Enforcement layer 1: tRPC

- `organizationProcedure` calls `rpc('my_org_access', { p_org })` (the same
  function filtered to one org; no row → FORBIDDEN, as a missing membership is
  today) instead of its membership select, and adds `ctx.permissions: ReadonlySet<PermissionKey>`
  next to `ctx.role` and `ctx.memberId`. The result is memoised per org on the
  request context, so a batched HTTP request resolves once.
- `requireOrgPermission(...keys: PermissionKey[])` checks all keys against
  `ctx.permissions`; FORBIDDEN otherwise (same message).
- Direct `can.*(ctx.role)` calls become `ctx.permissions.has(…)`:
  `jobs.board` branch → `jobs.view_all`; prices → `jobs.price.view`;
  `services.usage` revenue → `jobs.price.view`.
- `optimization-runner.ts` (service role) resolves the caller's set with a
  trusted helper `resolveMemberPermissions(admin, orgId, userId)` that reads
  the caller's active `organization_members` row and the matching
  `organization_roles` row (an owner gets every value of the generated
  `permission_key` enum; a missing row gives an empty set), and requires
  `routes.manage`.
- Mapping of today's gates:

| Today                     | Becomes                                                                                                                                             |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `viewRevenue`             | `billing.view` (client money, `client-history`), `billing.manage` (`recordPayment`), `jobs.price.view` (board, visit, usage)                        |
| `manageJobs`              | `jobs.view_all` (board branch, `services.usage`), `jobs.manage` (mutations), `routes.manage` (`routes.ts`, optimizer)                               |
| `manageClients`           | `clients.view` (lists, `history`, `summaries` counts) / `clients.manage` (writes, `locate`, `setLocation`)                                          |
| `manageRequests`          | `requests.view` / `requests.manage`; quotes router → `quotes.view` / `quotes.manage` / `quotes.send`                                                |
| `recordPhoneApproval`     | `quotes.record_phone_approval` (PR #141's `quotes.recordPhoneApproval`; D5)                                                                         |
| `manageCrews`             | `crews.manage` (every crews procedure but `delete`, including `archive`, `archived`, `restore`)                                                     |
| `manageServices`          | `services.manage`                                                                                                                                   |
| `manageServiceAreas`      | `service_areas.manage`                                                                                                                              |
| `viewServiceAreaCoverage` | `service_areas.coverage.view`                                                                                                                       |
| `manageTeam`              | `members.manage` (teams, `availability.setSchedule`), `time_off.manage` (availability `record`, `clear`, `review`), `crews.delete` (`crews.delete`) |
| `viewTeam`                | `members.performance.view` (`teams.performance`); Team page → `members.view`                                                                        |
| `manageSettings`          | `settings.manage`                                                                                                                                   |
| `manageBilling`           | `billing.subscription.manage`                                                                                                                       |

- `client-history.summaries` and `history` return money fields
  (`lifetimeCents`, `balanceCents`, invoice `totalCents`/`balanceCents`,
  payments) only with `billing.view`; otherwise those fields are `null` and
  the invoices and payments lists are empty, so the UI shows "—" rather than
  a misleading $0. Each visit's `priceCents` in `history` is a job price and
  is `null` without `jobs.price.view` (D7); the clients page's
  `access.can('viewRevenue')` around it becomes `jobs.price.view`.
- Client code that calls `can.*` with the role moves to `useAccess().can`:
  `ServiceAreasSection.tsx:100` → `service_areas.manage`,
  `src/integrations/requests/requests.ts:33` → `requests.view`,
  `src/integrations/service-areas/serviceAreas.ts:44` →
  `service_areas.coverage.view`; `routes/_authed/requests.tsx`'s
  `permissions.includes('manageRequests')` → `requests.view`. The
  implementer re-greps for `can\.` and `permissions.includes` before deleting
  the map; `tsc` fails on any it misses, since `can` is deleted.

### Enforcement layer 2: RLS and definer RPCs

- Every tenant policy's role literal is replaced by the permission that
  governs it (phases 2 and 3). The full mapping:

| Table(s)                                                          | Select                                                       | Insert / update / delete                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------- |
| organization_members                                              | all staff (rows); columns: see layer 3                       | `members.manage` + `guard_member_change`          |
| organization_invitations                                          | `members.manage`                                             | `members.manage` + escalation trigger             |
| member_pay_rates                                                  | `members.pay.manage`                                         | `members.pay.manage`                              |
| time_off                                                          | `time_off.view_all` or own                                   | RPCs: `time_off.manage` / own                     |
| organizations                                                     | all staff                                                    | `settings.manage`                                 |
| clients, client_contacts, properties, client_portal_users         | `clients.view`                                               | `clients.manage`                                  |
| services                                                          | `services.view` (price: layer 3)                             | `services.manage`                                 |
| tax_rates, service_default_taxes                                  | `taxes.view`                                                 | `taxes.manage`                                    |
| quotes, quote lines and taxes, quote_share_tokens, quote_messages | `quotes.view`                                                | `quotes.manage`; RPCs `quotes.send`               |
| requests, request_items                                           | `requests.view`                                              | `requests.manage`                                 |
| jobs, job lines and taxes, visits, attachments, visit photos      | `jobs.view_all`                                              | `jobs.manage`                                     |
| crews, crew_members                                               | `crews.view`                                                 | `crews.manage`; `delete_crew` `crews.delete`      |
| routes, route_members, route_stops, optimization_runs             | `jobs.view_all`                                              | `routes.manage`; `publish_route` `routes.publish` |
| service_regions, service_areas, service_area_rotations            | `service_areas.view`                                         | `service_areas.manage`                            |
| invoices, invoice_line_items, invoice_line_item_taxes, payments   | `billing.view`                                               | `billing.manage`                                  |
| invoice_visits (no money columns)                                 | `jobs.view_all`                                              | `billing.manage`                                  |
| shifts, visit_time_entries                                        | `timesheets.view`                                            | `timesheets.manage`                               |
| storage `org-files` (office folder rules)                         | per folder: `clients.view` / `jobs.view_all` / `quotes.view` | matching `*.manage`                               |

- Definer and invoker RPCs that call `has_org_role(org, '{…}')` switch to
  `private.has_permission(org, '<key>')` with the key from the table above
  (e.g. `send_quote` → `quotes.send`, `create_invoice_for_visits` →
  `billing.manage`, `generate_draft_routes`/`optimizer_inputs` →
  `routes.manage`, `authorize_image_upload` logo branch → `settings.manage`).
  Role literals written as `m.role in (…)` count too: PR #141's
  `send_quote_as` and `rotate_quote_token_as` (service role, actor passed in)
  check the actor's set for `quotes.send` through a variant that takes the
  user id (`private.member_has_permission(p_org, p_user, p_perm)`), and its
  `record_phone_approval` → `quotes.record_phone_approval`.
  `worker_*` RPCs keep their route-roster scoping (the baseline);
  `worker_route_stops` returns `price_cents` only with `jobs.price.view`
  instead of reading `workers_see_prices`.
- `has_org_role` and `my_org_ids(roles)` stay defined (trusted code and
  history), but a pgTAP test asserts no policy or `public` function body in
  the app references a role literal any more, apart from the owner guards.
- **L6** in `guard_member_change` (invoker trigger, `authenticated` only):
  for a non-owner actor, (a) on UPDATE or DELETE, the target's current role
  set must be a strict subset of the actor's set unless the actor holds
  `members.manage_peers`; (b) on INSERT or UPDATE of `role`, the new role's
  set must be a subset of the actor's set (no escalation). The owner rules
  and "nobody changes their own role or status" stay. A matching invoker
  trigger on `organization_invitations` applies (b) to invitations, since
  `accept_invitation` runs as definer and skips the member guard.

### Enforcement layer 3: column-level hiding

RLS is row-level, so sensitive columns are withheld by column privileges and
read through masking RPCs (the ADR 0011 pattern), not views (a definer view
is an advisor finding; an invoker view still needs the column grant).

| Field(s)                                                        | Permission                   | Mechanism                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `organization_members.email`, `phone`                           | `members.contact.view`       | `revoke select` on the table from `authenticated`, re-grant SELECT on every other column; read through `public.member_directory(p_org)` (definer, membership check, masks to null unless self or permission)                                                       |
| `organization_members.home_location`                            | `members.home_location.view` | same; returned as `home_lat`/`home_lng`                                                                                                                                                                                                                            |
| `organization_members.rating`, `jobs_completed`, `hours_worked` | `members.performance.view`   | same (self always sees their own)                                                                                                                                                                                                                                  |
| `services.default_price_cents`                                  | `services.price.view`        | revoke column SELECT; `public.service_catalog(p_org)` (definer, masks price). `services.create`/`update` stop returning the column and echo the written value (the writer holds `services.manage`, which requires `.view`; price is granted to every default role) |
| invoices, payments, invoice lines and taxes                     | `billing.view`               | row-level (RLS above): whole rows                                                                                                                                                                                                                                  |
| client lifetime value, balances                                 | `billing.view`               | derived from billing rows in `client-history`; procedure nulls them (layer 1) and RLS returns no rows                                                                                                                                                              |
| job line amounts, board prices, dashboard and service revenue   | `jobs.price.view`            | procedure strips (layer 1); not hidden from `jobs.manage` holders at the DB (C8)                                                                                                                                                                                   |
| worker route-stop price                                         | `jobs.price.view`            | inside `worker_route_stops`                                                                                                                                                                                                                                        |

Readers of withheld columns that move to the RPCs (from grep; the
implementer re-greps before the revoke): `useTeamMembers()`
(`src/integrations/teams/teams.ts`, email/phone), `teams.performance`
(rating), `jobs.loadCrewsAndMembers` (rating), `services.list`/`create`/
`update` (`SERVICE_COLUMNS`), and `src/integrations/services/services.ts`.
`src/server/trusted/portal.ts` uses the service role and is unaffected.
Column privileges apply to every role, owners included, so these reads move
for everyone.

### What the client receives

- `OrganizationProvider` replaces its three `organization_members` selects
  with `rpc('my_org_access')`. `Organization.permissions` becomes
  `Array<PermissionKey>` from the server, not `permissionsFor(role)`.
- `useRole()` is kept as a thin alias of a new `useAccess()` returning
  `{ role, can(key), canSee(section) }`; `canSee` derives sections from keys
  (Clients → `clients.view`; Requests → `requests.view`; Services →
  `services.manage` or `jobs.view_all`; Route builder → `routes.manage`;
  Settings → any role but worker, or `settings.manage` or `roles.manage`,
  so a default Dispatcher keeps the link and the page gates itself on
  `settings.manage` as today (D6); Team page → `members.view`, otherwise
  "My availability").
- The static `can` map and `permissionsFor` are deleted; TypeScript keeps
  `PERMISSION_LABELS: Record<PermissionKey, {group, label, description}>`.
- After `roles.update` succeeds the editor reloads memberships; other users
  pick changes up on next load or FORBIDDEN (D4).

### Guardrails

1. Owner holds every key, has no editable row, and the owner column is locked
   (C3). `ensure_org_has_owner` already keeps one active owner, so settings
   and `roles.manage` are always reachable.
2. `roles.manage` editors can't edit their own role, can only edit a role
   whose current set is within theirs, and can only grant keys they hold
   (C7).
3. Saved sets must be closed under "requires"; otherwise BAD_REQUEST naming
   the missing keys.
4. Granting a dangerous key needs `confirmDangerous: true`; otherwise
   PRECONDITION_FAILED with the list, which the UI turns into a confirm
   dialog.
5. Optimistic concurrency: the update carries the row's `updated_at`; a stale
   value is CONFLICT ("Someone else changed this role. Reload to see it.").
6. Every grid change and every member role or status change writes
   `organization_access_log` (C12).
7. The baseline worker access is not a key and can't be removed (C10).

## Phases and PRs

Each PR is a vertical slice that ships on its own. This file is the shared
design for all four. Each phase has its own plan file with its own Status,
Audit log and review record, so one phase can reach `implemented` (a merge
condition) without marking the later ones: phase 1 is
[access-control-phase-1.md](access-control-phase-1.md), and phases 2–4 get
`access-control-phase-<n>.md` when each starts. Branches:
`feat/access-control` (1), `feat/access-control-data` (2),
`feat/access-control-rls` (3), `feat/access-control-settings` (4).

1. **Core: catalog, storage, resolution, tRPC enforcement.** Migration
   `access_control_core` (enum, catalog, `organization_roles`, seed and
   trigger, `has_permission`, `my_org_ids_with`, `my_org_access`,
   `permission_catalog`). tRPC context and `requireOrgPermission` on resolved
   sets; every gate mapped; client on `my_org_access`; optimizer runner.
   Behaviour identical to today except `client-history` money (billing fields
   and visit prices) for dispatchers (already hidden in the UI). No policy
   changes.
2. **Sensitive data (L1, L2, L3, L6).** Migration `access_control_data`:
   column revokes and `member_directory` / `service_catalog`; billing-table
   policies on `billing.view` / `billing.manage`; `invoice_visits` on
   `jobs.view_all`; `guard_member_change` peer and escalation rules plus the
   invitation trigger; `worker_route_stops` on `jobs.price.view`; retire
   `workers_see_prices` (docs and settings schema comment). Because a company
   could change `workers_see_prices` between phase 1's seed and phase 2, the
   retirement migration copies the setting into each Contractor row again
   (adding `jobs.price.view` where it is true) in the same migration that
   stops reading it (C11).
3. **All remaining policies and RPC checks** on permissions (the table in
   layer 2, including storage, PR #126's photo policy and functions, and PR
   #141's `send_quote_as`, `rotate_quote_token_as` and
   `record_phone_approval` if it has merged).
   After this, every key is enforced in the database.
4. **Settings UI and audit.** Migration `access_control_admin`:
   `organization_access_log`, `update_role_permissions`,
   `reset_role_permissions` (definer, guardrails 2–6), member role/status
   audit trigger. Procedures `roles.*`; the editable grid; stories; design
   record.

## Layers touched

- [x] Migration (`supabase/migrations/…`), phases 1–4
- [x] RLS policies / pgTAP tests
- [x] `docs/database` (`rls.md`, `tables/tenancy.md`, `tables/catalog-tax.md`,
      `tables/billing.md`, ERD, new ADR 0020 "Permission-based access
      control")
- [x] Types (`pnpm db:types`)
- [x] Middleware (`organizationProcedure`, `requireOrgPermission`)
- [x] tRPC procedures
- [x] Routes / loaders (gates only)
- [x] UI components
- [x] Stories
- [x] Tests
- [ ] Sentry (no change: procedures are traced by the existing middleware)
- [x] Design record (`docs/settings/ui.md`, shots, `docs/design/decisions.md`)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/integrations/organization/**`,
`src/server/**` (optimizer runner), `src/routes/**`, `docs/database/rls.md`.
The `security` agent gates every phase.

## Changes

### Schema

- Phase 1 `access_control_core`: as in [Data model](#data-model-phase-1-migration-access_control_core).
- Phase 2 `access_control_data`: column privileges on `organization_members`
  and `services`; `member_directory(p_org uuid)` and
  `service_catalog(p_org uuid)` (definer, `is_org_member` check → 42501,
  revoked from `public`, `anon`, `service_role`); billing policies;
  `guard_member_change` replaced; `guard_invitation_role` trigger;
  `worker_route_stops` replaced.
- Phase 3 `access_control_policies`: drop and recreate each policy listed in
  layer 2 (same names where the meaning is unchanged); replace role checks in
  the functions listed under Verified facts; storage policies.
- Phase 4 `access_control_admin`:
  `organization_access_log (id, organization_id, actor_member_id, kind
('role_permissions' | 'member_role' | 'member_status'), role, member_id,
added permission_key[], removed permission_key[], old_value text,
new_value text, created_at)`, select for `roles.manage`, no API writes;
  `update_role_permissions(p_org, p_role, p_permissions, p_expected_updated_at,
p_confirm_dangerous)` and `reset_role_permissions(p_org, p_role,
p_expected_updated_at, p_confirm_dangerous)`, definer, lock the org row;
  audit trigger on `organization_members`.
- New definer functions get entries in `rls.md`'s accepted advisor findings.

### Middleware

- `src/integrations/trpc/init.ts`: `organizationProcedure` resolves
  `{ memberId, role, permissions }`; `requireOrgPermission(...keys)`.
- `src/integrations/organization/permissions.ts`: `PermissionKey` from the
  generated enum, `PERMISSION_LABELS`, `PERMISSION_GROUPS`, `canSee` from
  keys; delete `can`, `roleCan`, `permissionsFor`.
- `src/integrations/organization/{context.tsx,organizations.ts,refresh.ts,use-role.ts}`:
  load through `my_org_access` with the browser Supabase client (no tRPC
  procedure; D9).

### Procedures

| Procedure                 | Input                                                                                                                | Output                                                                | Allowed                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------- |
| every existing procedure  | unchanged                                                                                                            | unchanged, money fields nullable where noted                          | per the mapping table               |
| `teams.directory` (new)   | `organizationId`                                                                                                     | members with masked contact, home, performance                        | any member (masking per key)        |
| `services.list`           | unchanged                                                                                                            | `default_price_cents: number \| null`                                 | any member (price per key)          |
| `roles.list` (phase 4)    | `organizationId`                                                                                                     | roles with sets, `updatedAt`, catalog (requires, dangerous, defaults) | `roles.manage` or `settings.manage` |
| `roles.update` (phase 4)  | `organizationId, role: admin\|dispatcher\|worker, permissions: PermissionKey[], expectedUpdatedAt, confirmDangerous` | role row                                                              | `roles.manage`                      |
| `roles.reset` (phase 4)   | `organizationId, role, expectedUpdatedAt, confirmDangerous`                                                          | role row                                                              | `roles.manage`                      |
| `roles.history` (phase 4) | `organizationId, cursor?`                                                                                            | access log page (actor name, change, time)                            | `roles.manage`                      |

### Settings UI (phase 4)

| Route                           | Screen                                                    | States                                                                                                                                     |
| ------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `/settings` tab "Users & roles" | Permission grid replacing today's static `RolesTab` table | loading; error with retry; read-only (`settings.manage` without `roles.manage`); editable; dirty with Save / Discard bar; saving; conflict |

- Columns: Owner (locked, "All access"), Manager, Dispatcher, Contractor.
  Rows: the groups above, each with a tri-state cell (all / some / none) that
  expands to its keys as switches with one-line descriptions.
- Turning a key on ticks what it requires; turning one off unticks what
  depends on it, with an inline note.
- Save with dangerous grants opens a confirm dialog listing them in plain
  words ("Dispatchers will see all invoices and payments").
- "Reset to defaults" per role column, with a diff preview.
- "Recent changes" side panel from `roles.history`.
- Unsaved edits block navigation (the tab already uses `useBlocker`).
- Copy under the grid: "Changes apply to people's next page load."

### Acceptance criteria

1. After phase 1, every procedure's allow/deny result per default role equals
   today's, except dispatchers get `null` money (billing fields and visit
   `priceCents`) from `client-history`; and `canSee` per default role equals
   today's for every section, Settings included.
2. A worker calling PostgREST directly with their JWT gets `42501` selecting
   `organization_members.home_location`, `email`, `phone`, `rating`; through
   `member_directory` those fields are null for coworkers and present for
   themselves.
3. With defaults, a dispatcher selects 0 rows from `invoices` and `payments`;
   after a company grants `billing.view` to Dispatcher, the same dispatcher
   sees the org's invoices (and not another org's).
4. With defaults, a worker's `services.list` includes prices; after the
   company removes `services.price.view` from Contractor, prices are null in
   the procedure and the column is unreadable directly.
5. An admin can't demote, disable or remove another admin (42501, FORBIDDEN in
   the UI) unless the owner granted `members.manage_peers`; an admin can still
   invite an admin; a dispatcher holding `members.manage` can't invite an
   admin.
6. The owner always passes every check; no API call can remove a key from the
   owner or edit the owner row.
7. A `roles.manage` holder can't edit their own role or grant a key they
   lack; non-closed sets are rejected; dangerous grants without confirmation
   are rejected; stale `expectedUpdatedAt` is CONFLICT; each successful change
   writes one access-log row.
8. Permissions follow the active org: a user who is Manager in org A and
   Contractor in org B gets B's set when B is active.
9. A new organization gets the three default bundles.
10. Every `permission_key` value has a catalog row, a TypeScript label, and a
    pgTAP check of its default per role.

## Commits

Phase 1's commits are listed in
[access-control-phase-1.md](access-control-phase-1.md#commits). Phases 2–4
list theirs in their own plan files when each starts, in the same order
(migration by the main agent, then code by the implementer, then the design
record).

## Unhappy paths

- **Membership resolved but role row missing** (seed bug): treat as an empty
  set, never as owner; pgTAP asserts every org has three rows.
- **Permission removed mid-session**: next call is FORBIDDEN; the refresher
  reloads memberships; open drafts stay.
- **Two editors save the same role**: CONFLICT on `updated_at`.
- **Invalid key from an old client**: enum cast fails → BAD_REQUEST.
- **Editing the owner or own role, escalation, unclosed set, unconfirmed
  dangerous grant**: refused with a specific message (guardrails).
- **A column reader missed in phase 2**: PostgREST returns `42501`; caught by
  per-role procedure tests and the running-app check; `dbError` maps it to a
  readable error, not a blank screen.
- **Enum value added and used in one migration**: forbidden by the phase
  checklist; the new value gets its own migration.
- **Org deleted**: `organization_roles` and the log cascade.
- **Phase gap** (a company sets a key that a later phase enforces): can't
  happen, because the UI to set keys ships in phase 4.

## Out of scope

- Custom roles and per-member overrides (C1, C2).
- Conditions such as "only my crew's jobs" or "only my region".
- Masking client contact details on workers' route stops (they need them to
  do the work).
- Realtime push of permission changes.
- Portal users (clients) and the public request portal.
- Owner configurability (C3).

## Dependencies

Open PRs this work depends on or must line up with, read on 2026-12-11:

- **PR #144 (`db/flatten-migrations`, open, not draft)** replaces `main`'s
  migration files with 15 domain files, and those 15 versions are already the
  remote's history (see [Verified facts](#verified-facts-repo-and-remote-2026-12-11)).
  It also edits `docs/database/tables/tenancy.md`, which phase 1 edits.
  Phase 1 builds after #144 merges: merge `main` in, then compare
  `list_migrations` with `supabase/migrations/` by name (expected extra
  remote entries: only those of other open PRs, such as #126 and #137 until
  they merge); stop and tell the user about any other difference.
- **PR #126 (Nick, `feat/appointment-completion-photos`, draft)** changes
  five files phase 1 also changes: `src/types/database.ts`,
  `docs/database/rls.md`, `src/integrations/trpc/test/fake-supabase.ts`,
  `src/integrations/trpc/jobs.ts` and `src/components/crm/JobDrawer.tsx`
  (plus `CLAUDE.md`, whose `requireOrgPermission` line phase 1 makes stale).
  It adds migration `20261210165505_visit_completion_photos` (already on the
  remote) with the policy "Office staff can view visit completion photos" and
  functions `private.visit_completion_photo_uploader` (invoker, reads
  `organization_members` and `invoice_visits`) and
  `worker_visit_completion_photos` (`has_org_role(…,'{worker}')`).
  **Merge prerequisite (recommended, U1):** phase 1 builds and merges strictly
  after #126 merges, because it touches five of #126's files; regenerate types
  after merging `main`, never hand-merge `database.ts`. The alternative (build
  now with a pending-types overlay like #141's `src/types/database-pending.ts`,
  and leave the `rls.md` and fake-Supabase edits until #126 merges) needs the
  user's waiver and is asked as U1. Phase 3 converts #126's policy and
  checks; phase 2 keeps `invoice_visits` readable to schedule viewers so
  #126's uploader check is unaffected. Phase 1's PR never edits #126's
  branch.
- **PR #141 (`feat/quote-approval-guard`, draft)** adds
  `can.recordPhoneApproval` and `requireOrgPermission('recordPhoneApproval')`,
  which commits this work to the key `quotes.record_phone_approval` (D5), and
  adds role literals in `send_quote_as`, `rotate_quote_token_as` and
  `record_phone_approval`. Phase 1 adds the key and its catalog row either
  way. If #141 merges first, phase 1 maps its gate when it merges `main` in;
  if phase 1 merges first, #141 switches its gate to the key when it merges
  `main` in. Phase 3 rewires its three functions.
- **Plan-only PRs #146–#149** (`feat/reusable-route-deployments`,
  `feat/request-alerts`, `feat/customer-accounts`, `feat/bulk-routing`) write
  gates as `requireOrgPermission('manageJobs')`, `manageRequests`,
  `manageSettings`, `manageClients`, and #148 proposes new permissions
  (`manageCustomerAccounts`, `managePortalAccess`). Whichever of them builds
  after phase 1 merges uses permission keys, and any new permission becomes
  an enum value in its own migration with a catalog row. Whichever builds
  before phase 3 adds its role literals to phase 3's conversion list (#147
  names four such spots; #148's D22 expects phase 3's actor-taking
  `private.member_has_permission`).
- **Other open PRs that touch the same gates**: #136
  (`fix/request-status-guard`, `requests.setStatus`), #137
  (`db/invite-confirmed-email`, `accept_invitation`, migration
  `20261211142218_invite_confirmed_email` already on the remote; phase 2's
  invitation trigger must sit alongside it), #112 (`feat/mobile-ui`, page
  gates). Merge `main` before each phase's review.
- Before each phase's `apply_migration`, compare `list_migrations` with
  `main` plus the branch plus open PRs by name, per the workflow, and apply
  only after the user says yes to applying that migration.

## Dependencies not to add

- No authorization library (CASL, Casbin, Oso, etc.): the model is a set
  lookup, and the database must enforce it anyway.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

pgTAP (`supabase/tests/access_control_test.sql` and the phase files) is run
by the main agent against the project, per the workflow.

## Verification

The Definition of done from the workflow, plus:

- **pgTAP** (each phase adds to `supabase/tests/access_control_test.sql`):
  - table-driven: for every `(role, key)` the default `has_permission` result
    matches `default_roles`; owner true for every key; non-member, disabled
    member and portal-only user false;
  - cross-org: a grant in org A gives nothing in org B; a multi-org user gets
    each org's set;
  - catalog: every enum value has a catalog row; every saved set is closed;
  - phase 2: column `42501`s per role; `member_directory` and
    `service_catalog` masking before and after toggles; billing RLS per role
    before and after a grant; `guard_member_change` peer and escalation cases;
    invitation trigger; `worker_route_stops` price per toggle;
  - phase 3: no policy or app function references a role literal (query on
    `pg_policies` and `pg_proc`), and one allow and one deny case per
    converted table;
  - phase 4: every guardrail of `update_role_permissions`, and one log row per
    change.
- **Procedure tests** (fake Supabase, `src/integrations/trpc/test`): for each
  router, per default role (owner, admin, dispatcher, worker) plus a
  customised set (dispatcher with `billing.view`; worker without
  `services.price.view`), cross-tenant, multi-org, and rejection of portal
  users and non-members. A phase-1 regression table asserts allow/deny per
  procedure per default role equals today's `can` results (generated from the
  old map before it is deleted).
- **Unit**: `PERMISSION_LABELS` covers every key (type and runtime); `canSee`
  per default bundle equals today's `canSee` for every section, including
  `settings` (true for owner, admin and dispatcher; false for worker; D6).
- **Stories with play tests** (phase 4): `PermissionGrid` default, read-only,
  dependency auto-tick and untick, dangerous confirm, owner column locked,
  conflict error, reset preview; `AccessLog` empty and populated.
- **Running app**: signed in as the seeded owner, admin, dispatcher and crew
  lead in `absolute-demo` (logins: `E2E_EMAIL` / `E2E_PASSWORD` for the
  owner; the other three as the user answers U2): dispatcher sees no money
  anywhere and still sees the Settings link, which opens the page's "not
  allowed" state; worker's
  "My availability" works; toggle `billing.view` for Dispatcher, reload as
  dispatcher, see invoices; shots for `docs/settings/ui.md`.
- **Advisors**: no new warnings beyond the listed definer RPCs.

## Audit log

Audit and review rounds are recorded in each phase's plan file; phase 1's
audit covers this design, and its log in
[access-control-phase-1.md](access-control-phase-1.md#audit-log) is the one
that counts.

### Round 1 (`plan-auditor`, via phase 1): needs-changes

Five blocking findings, all fixed in this file and the phase-1 file: the
remote migration history (PR #144) and Dependencies; the files PR #126 shares
with phase 1 and the merge prerequisite (U1); PR #141's
`quotes.record_phone_approval` key and role literals (D5); the Settings link
for dispatchers (D6); `my_org_access(p_org uuid default null)`. Every
non-blocking note was adopted; see the phase-1 log for each resolution.

## Scope-change log

_None._
