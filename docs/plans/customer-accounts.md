# Plan: Customer accounts from the quote email (issue #46, opt-in)

- **Slug / branch**: `customer-accounts` / `feat/customer-accounts` (PR 1).
  PR 2 is `feat/customer-account-approval` and PR 3 is
  `feat/customer-account-history`, each built from this plan (see
  [PR split](#pr-split)).
- **Tier**: full. It adds schema, grants and definer functions, changes
  `client_portal_users` and its RLS, adds trusted server code, tRPC
  procedures, public and signed-in routes, and auth routing.
- **Status**: draft
- **Confidence**: 80%. The core behaviour rests on the user's answer
  ("Yes, but disabled and opt-in": customers can create an account from the
  quote email, accept quotes and see their quotes, visits and invoices while
  signed in; off by default; each company opts in) and on the hard
  requirements PR #141 hands over to this issue. The facts below were read
  from the repo, from the open PR branches and from the live database
  (SELECT only, 2026-12-11). Everything else is an agent default (D1 to D24)
  that the user may veto. It stays below 95% because those defaults are not
  user-confirmed, several change what a customer or a company sees (D4 staff
  invitations, D9 dormant links when switched off, D13 one account per
  email, D20 hiding visit completion notes), and because this plan builds on
  PR #141's schema, which is planned but not yet merged.
- **Plan-mode file**: none. Written by a planning subagent in the worktree
  `/home/user/wt-customer-accounts`; the user approves this file in review.

## Original request

The issue (#46, body empty):

> quote email that sends 'accept and create account'

The question put to the user was whether customers should get accounts at
all, what an account shows, and whether it is offered after approval or
required for it (the open questions in the issue's only comment). The
user's answer, as relayed to the planner:

> Yes, but disabled and opt-in.

The coordinator's summary of what that means, which this plan takes as the
scope: customers can create a customer (portal) account from the quote
email, then accept quotes and see their quotes, visits and invoices while
signed in; the feature is off by default and each company opts in.

Hard requirements handed over by PR #141 (`docs/plans/quote-approval-guard.md`
on `origin/feat/quote-approval-guard`, section "Handover to issue #46" and
D3), quoted:

> Issue #46's plan (customer accounts after a quote email, disabled and
> opt-in) must, before any portal account can approve or decline:
>
> - rewrite `approve_quote` / `decline_quote` (or replace them): refuse
>   active members of the quote's company (D4), set `approved_via =
'customer_account'`, record the IP hash (in `quote_approval_networks`)
>   and the user agent, and only then re-grant execute;
> - add `granted_by` (and a granted-at stamp) to `client_portal_users`, set
>   by trigger from `auth.uid()`, and decide whether staff may still insert
>   rows directly or only through a definer function tied to the opt-in;
> - keep the `client_portal_user_not_member` trigger.

The user's standing instruction on process: "As always, PLAN before
implementing."

## Goal

A company that turns on **Customer accounts** in Settings lets its
customers create an account from a quote: the customer opens their quote
link, chooses **Create an account**, gets an email at the address the
company has on file for them, and signs up or signs in with that same,
confirmed address. The account is then linked to that client. Signed in,
the customer sees every company they are a customer of, their quotes
(and, from PR 2, accepts or declines them there), and (PR 3) their visits
and invoices. Staff see which accounts are linked to a client, can invite
the client's email on file, and can remove access; the customer can unlink
themselves. Every grant, removal and account decision is recorded: who
granted it, through which channel, and for decisions the IP hash, user
agent and same-network flag that PR #141 records for link approvals. Staff
of a company can never be portal customers of that company. With the
switch off (the default), nothing changes for the company or its
customers.

## Verified facts (repo, open branches, live database)

- `client_portal_users` has columns `organization_id, client_id, user_id,
created_at`; PK `(organization_id, client_id, user_id)`; index
  `(user_id)`; RLS select, insert and delete for owner/admin/dispatcher;
  column INSERT grant on the three ids
  (`20261002014330_clients_properties.sql`). Live: **0 rows**. No app code
  writes it; three pgTAP files insert fixture rows as `postgres` (only to
  prove portal users are refused elsewhere):
  `quote_conversation_test.sql`, `r2_image_upload_test.sql`,
  `services_precipitation_test.sql`.
- `private.portal_clients()` (definer, `auth.uid()`) returns the caller's
  `(organization_id, client_id)` pairs, archived clients excluded. Every
  `portal_*` read RPC joins through it: `portal_my_clients`,
  `portal_my_properties`, `portal_my_quotes`, `portal_quote_lines`,
  `portal_my_jobs`, `portal_my_visits`, `portal_my_invoices`,
  `portal_invoice_lines`, `portal_my_payments`, plus `approve_quote` and
  `decline_quote`. All are executable by `authenticated` and `service_role`
  (live `proacl`). No code in `src/` calls any of them.
- `portal_my_visits` returns `completion_notes`, which workers write.
- `approve_quote(uuid, uuid[])` / `decline_quote(uuid, text)` (definer,
  `20261002014522_quotes.sql`) have never been changed since; live they are
  executable by `authenticated` and `service_role`. PR #141 revokes both
  (its D3, section (10)).
- `private.quote_before_update` stamps `approved_at = now()` and
  `approved_by_user_id = auth.uid()` on `sent → approved`
  (`20261029170000_quote_client_on_approval.sql`). PR #141 adds: raise
  `23514` when `approved_via` is `staff_phone` or `customer_account` and
  `auth.uid()` is null, and freezes the `approval_*` columns afterwards.
- PR #141 (planned, not merged) adds the enum `quote_approval_channel`
  (`customer_link`, `customer_account` reserved for this issue,
  `staff_phone`), the `quotes.approved_via` / `approval_*` columns and check
  `quotes_approval_fields`, `quote_share_tokens.issued_ip_hash` /
  `recipient_email` / `issued_by`, the service-only
  `quote_approval_networks`, `auditIpHash(headers)` in
  `src/server/trusted/portal.ts`, `portal_token_view_quote(token_hash,
viewer_user_id)` (JSON with `viewer_is_staff`), ADR 0019 (service-role
  RPCs behind staff procedures, explicit actor id re-checked in SQL), and
  the trigger `private.client_portal_user_not_member()` on
  `client_portal_users` (`42501`, message `a team member can't be a portal
customer of their own company`, any membership status, every role).
- PR #137 (`db/invite-confirmed-email`, migration
  `20261211142218_invite_confirmed_email`, **already applied to the
  remote**) makes `accept_invitation` require `auth.users.email_confirmed_at
is not null` and treat an unconfirmed caller like a mismatched email
  (`22023`, `invitation is invalid or has expired`). Its comment notes this
  holds only while email confirmation stays on for the project. Live: 1 of
  25 auth users is unconfirmed, consistent with confirmation being on.
- Team invitations are the pattern to copy: `organization_invitations`
  (`token_hash` unique, `expires_at` default 7 days, `accepted_at`, partial
  unique index on pending `(organization_id, email)`); the email link goes
  to `/accept-invite?token=…`; sign-up passes `emailRedirectTo:
${origin}/auth/callback?token=…` with a hard-coded origin allowlist
  (`https://terraformaflow.com`, `http://localhost:3000`) in
  `src/routes/accept-invite.tsx`; `src/routes/auth.callback.tsx` waits for
  the PKCE exchange and navigates to `/accept-invite`.
- `/q/$token` calls `createServerFn` POST handlers in
  `src/integrations/quotes/public.functions.ts`, wrapped by
  `publicQuoteRequest` (`src/server/quote-public.ts`), which call
  `src/server/trusted/quotes.ts` with the service-role client.
- `protectedProcedure` (`src/integrations/trpc/init.ts`) validates the
  session with `auth.getUser()` and puts `user` on `ctx`; `ctx.headers`
  carries the request headers. `organizationProcedure` requires an active
  membership, so it can't serve customers.
- `_authed.tsx` has a client-only guard; `PageShell` sends a signed-in user
  with no organization to `/onboarding`; `sign-in.tsx` always navigates to
  `/dashboard`. A customer who signs in today would land in company
  onboarding.
- Company settings live in `organizations.settings` jsonb (keys today:
  `brand_color`, `business_hours`, `default_payment_terms_days`,
  `online_requests`, `service_areas`, `visit_horizon_weeks`), written by
  `settings.updateSettings` (`manageSettings`: owner, admin) through the
  column UPDATE grant on `settings`. A key there is freely writable by any
  owner/admin and leaves no record of who changed it.
- `src/integrations/organization/permissions.ts` `can` map; `manageClients`
  and `manageRequests` are owner/admin/dispatcher; `manageSettings` is
  owner/admin. PR #142's plan replaces `can` with `public.permission_key`
  (dotted keys), `private.has_permission(org, key)`, and a pgTAP test that
  no public function body keeps a role literal. Its catalog lists
  `clients.manage` as "Create, edit, archive clients and properties; portal
  access".
- PR #140 (`fix/db-error-allowlist`): clients see a database message only
  if it is listed in `messages.gen.ts`; `pnpm db:messages` regenerates it
  and a staleness test fails CI until it is rerun after a new `raise`.
- PR #139 (`chore/ci-database-tests`): pgTAP runs in CI on an empty local
  database rebuilt from `supabase/migrations/`; tests may not depend on rows
  they didn't create; fixture users are `@test.local` rows in `auth.users`.
- `feat/request-alerts` (local plan) adds `src/server/email-config.ts`
  with `resendConfig()` returning `{ key, sender, origin } | null` (never
  throws), used for mail an anonymous visitor triggers.
- ADR numbers: 0017 (#140), 0018 (#139), 0019 (#141), 0020 (#142), 0021
  (bulk routing), 0022 (request alerts). This plan takes **0023**.
- Remote migrations = `main` + `visit_completion_photos` (PR #126) +
  `invite_confirmed_email` (PR #137), as expected.

## Decisions

| #   | Question                                   | Answer (user's words or a faithful summary)                                                                                                                                      |
| --- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Do customers get accounts?                 | "Yes, but disabled and opt-in." Customers can create an account from the quote email, accept quotes and see quotes, visits and invoices signed in. Off by default; per company.  |
| Q2  | Audit for account approvals (from PR #141) | Required before accounts can approve: `approved_via = 'customer_account'`, IP hash, user agent; `granted_by` on portal access; keep the member trigger (PR #141, user-approved). |
| Q3  | Staff as customers of their own company    | Never (PR #141's option 2, chosen by the user).                                                                                                                                  |

Agent defaults (the user may veto any of them):

- **D1 Opt-in is a stamped column, not a settings key.** New
  `organizations.customer_accounts_enabled_at timestamptz` and
  `customer_accounts_enabled_by uuid`; null means off. Written only by
  `set_customer_accounts_enabled(org, enabled)` (owner/admin), which also
  writes an event row, so every switch is recorded. Rejected: a key in
  `organizations.settings`, because any owner/admin can write that jsonb
  directly with no record, and every SQL check would parse jsonb.
- **D2 How ownership of the email is proven.** Two things together, as for
  team invitations after PR #137: the invitation token arrives only at the
  client's email **on file** (`clients.email` at the time it is sent; never
  an address anyone types), and the account accepting it must have that
  same email, **confirmed** by Supabase. Accepting also re-checks that the
  client's email on file still equals the invitation's email, so changing
  the client's email cancels outstanding invitations.
- **D3 Self-service from the quote page.** On `/q/$token`, when the company
  has opted in and the quote has a client with an email, a **Create an
  account** card sends the invitation to the email on file (shown masked,
  `j•••@example.com`). A request-only quote has no client until it is
  accepted, so its card says "Accept this quote to create an account" and
  appears after acceptance (that is the issue's "accept and create
  account"). Hidden for a signed-in staff viewer (PR #141 D10).
- **D4 Staff can also invite** from the client page: **Invite to customer
  account** sends the same invitation to the client's email on file
  (permission `managePortalAccess`, owner/admin/dispatcher, the roles that
  can grant portal access today). Recorded as `granted_by` = that staff
  member. Alternative: self-service only.
- **D5 Tokens are made by the database** (PR #141 D1 pattern): the
  invitation function generates 32 random bytes, stores only the SHA-256
  hex, and returns the raw token once to trusted code, which emails it.
  Staff procedures and the UI never see it.
- **D6 Every customer-account write goes through trusted code with an
  explicit user id** (ADR 0019's pattern, extended in ADR 0023): accepting
  an invitation, accepting or declining a quote. The functions are
  `service_role`-only, take `p_user_id` from `ctx.user.id` (validated by
  `auth.getUser()` in `protectedProcedure`), the IP hash from
  `auditIpHash(ctx.headers)` and the user agent from the request, so a
  caller can't forge the audit fields through PostgREST. Reads stay on
  `ctx.supabase` with the existing `portal_*` RPCs (`auth.uid()`). Leaving
  a client is a plain `authenticated` definer function (no audit input
  needed beyond `auth.uid()`).
- **D7 `client_portal_users` becomes write-only through functions.** Drop
  the staff INSERT and DELETE policies and revoke the INSERT grant; staff
  keep SELECT. New columns: `granted_at` (not null default `now()`),
  `granted_by` (staff who sent the invitation; null for self-service),
  `granted_via` (`staff_invitation` or `quote_link`), `invitation_id`,
  `account_email` (the confirmed email that matched). They are nullable for
  rows made outside the functions (pgTAP fixtures as `postgres`), which the
  UI shows as "Access source not recorded". `granted_by` is set by the
  accepting function from the invitation, not from `auth.uid()` as the
  handover sketched, because the grant is made by the customer's
  acceptance; the staff member who caused it is the inviter.
- **D8 One append-only event log**, `client_portal_events`: switch on/off,
  invitation sent, access granted, access removed (by staff, by the
  customer, or because they became a team member), quote accepted or
  declined in an account. Office staff read it (without the IP hash, by
  column grants, as `quote_share_tokens` hides `token_hash`); nobody can
  write it except the definer functions.
- **D9 Switching off keeps links dormant.** `private.portal_clients()`
  ignores companies that are off, invitations can't be sent or accepted,
  and account decisions are refused. Turning it back on restores the same
  links. The switch's confirm text says so. Alternative: delete every link
  when switched off.
- **D10 Becoming staff ends portal access.** A trigger on
  `organization_members` (insert, or update of `user_id`) deletes that
  user's portal links in that company and logs `access_removed` with
  reason `became_team_member`. `portal_clients()` also excludes any company
  where the caller has a membership row in any status (defence in depth),
  and every customer-account function refuses such a user with PR #141's
  `42501` message. Leaving the team later doesn't restore access; a new
  invitation does.
- **D11 Staff elsewhere is fine.** A staff member of company A can be a
  customer of company B (rls.md already allows it). They see a **Customer
  accounts** item in the header menu.
- **D12 Invitations**: 7-day expiry; only the newest per client works
  (sending one revokes the previous); at most one email per client every 2
  minutes and 5 per 24 hours, counted on the invitations table under a
  lock on the client row (`P0001`, `too many account emails were sent for
this client. Try again later`).
- **D13 One login per email.** The account's email must equal the
  invitation's, so a person whose clients at two companies have different
  emails needs two logins (or asks a company to update the email on file).
  One login can be linked to clients of any number of companies, and to
  several clients of one company.
- **D14 Client email changed after linking**: existing links stay; the
  staff panel flags an account whose email no longer matches the client's
  email on file. Alternative: remove the link automatically (it would cut
  off a customer whose address the company just corrected, and wouldn't
  undo anything already done).
- **D15 Sign-in routing**: after sign-in, a user with no active membership
  but with at least one portal link goes to `/account`; others go to
  `/dashboard` as today. `PageShell`'s "no organization" redirect checks
  the same and goes to `/account` instead of `/onboarding` for customers.
  `/sign-in` accepts `?redirect=` limited to paths starting with
  `/account`.
- **D16 Customer area** is a separate layout, `/account`, outside `_authed`
  (no side panel, no organization context), with the same client-only guard
  pattern. The join page is `/account/join?token=…`.
- **D17 Email confirmation redirect** reuses `/auth/callback` (already in
  the Supabase redirect allowlist) with `?kind=account&token=…`; the
  existing invitation flow (no `kind`) is unchanged.
- **D18 Account approvals mirror the link** (PR 2): the same effects and
  rules as `portal_token_accept_quote` (optional lines cleared, request
  status synced, expiry by org-local date), `approved_via =
'customer_account'`, `approved_by_user_id` = the customer's user id,
  user agent, same-network flag and an IP-hash row in
  `quote_approval_networks`. No optional-line selection (the link has none).
- **D19 `approve_quote` / `decline_quote` are dropped** in PR 2 (replaced by
  new names, PR #141 D15 style), and PR #141's pgTAP assertion on them is
  changed to "doesn't exist".
- **D20 Visit completion notes are not shown to customers** (PR 3):
  `portal_my_visits` is recreated without `completion_notes`, because
  workers write them for the office. Alternative: keep them (they were in
  the original portal design).
- **D21 Quote email line**: when the company has opted in, the quote email
  adds one sentence: "You can also create an account to see all your
  quotes in one place: open the quote and choose Create an account." No
  second link in the email.
- **D22 Email sender**: `resendConfig()` from `src/server/email-config.ts`
  (request alerts). If request alerts hasn't merged when PR 1 is built,
  PR 1 adds that file with the same contract and whichever merges second
  keeps one copy. A missing config makes the public card say "We couldn't
  send the email right now" and the staff button a `PRECONDITION_FAILED`.
- **D23 Role literals in one place** (for PR #142): every new role check
  calls `private.can_manage_portal_access(org)` (owner/admin/dispatcher)
  or, for the switch, `private.has_org_role(org, '{owner,admin}')` inside
  `set_customer_accounts_enabled` only, so #142 rewires two spots.
- **D24 Masking**: the quote page and the join page show the invitation
  email masked (first character, `•••`, domain), since a forwarded quote
  link shouldn't reveal the address in full.

## Open questions

None block the build: each choice that changes the outcome is an agent
default above with its alternative. The ones most worth the user's look,
with the recommendation:

- D4 staff invitations (recommend yes).
- D9 dormant links when switched off (recommend dormant).
- D13 one login per email (recommend yes; flexible linking needs a second
  proof of the mailbox).
- D20 hide visit completion notes (recommend hide).

## Assumptions

| Assumption                                                                                                                                     | User-confirmed? |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| The coordinator's summary of "Yes, but disabled and opt-in" (accounts can accept quotes, see quotes/visits/invoices)                           | no (relayed)    |
| PR #141 merges (and is deployed) before PR 1 of this plan starts                                                                               | no              |
| Supabase email confirmation stays on for the project (D2 depends on it, as #137 does)                                                          | no              |
| Owner/admin decide the switch; owner/admin/dispatcher manage individual access (today's grant roles)                                           | no              |
| Three PRs, each shippable and off by default, are acceptable                                                                                   | no              |
| A staff member using a second, non-member account with the client's real mailbox is the residual risk, audited like #141's private-window case | no              |

## Design refs

- Mock: none. UI proposed below.
- Screens: new `docs/customer-accounts/ui.md` (join page, account home,
  quote detail, visits, invoices, staff "Customer account" panel, settings
  tab); update `docs/quotes/ui.md` ("Customer quote review": the Create an
  account card) and `docs/settings/ui.md` (new tab). Add a row to the
  feature table in `docs/design/README.md`.

## PR split

Each PR is end to end (migration, `docs/database`, types, procedures, UI,
stories, tests, design record), and the feature stays off until a company
turns it on.

| PR  | Branch                           | Ships                                                                                                                                                                                     |
| --- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `feat/customer-accounts`         | Opt-in switch, invitations (quote page and staff), join flow, links with audit, staff access panel and removal, membership trigger, sign-in routing, account home with quotes (read only) |
| 2   | `feat/customer-account-approval` | Accept and decline in the account with the audit trail; drop `approve_quote` / `decline_quote`; approval source shows the account                                                         |
| 3   | `feat/customer-account-history`  | Visits and invoices pages; `portal_my_visits` without completion notes                                                                                                                    |

PR 2 and PR 3 each start from `main` after the previous one merged, and
each carries a Scope-change entry in this file if the build changes the
design. Their own commits are listed below.

## Layers touched

- [x] Migration (`customer_accounts`, `customer_account_approval`,
      `customer_account_history`)
- [x] RLS policies / grants / pgTAP tests
- [x] `docs/database` (`README.md`, `tables/clients.md`, `tables/quotes.md`,
      `tables/jobs-visits.md`, `tables/tenancy.md`, `erd.md`, ADR 0023 and the
      decisions index)
- [x] Types (`pnpm db:types`; regenerate only)
- [x] Middleware (none new: `protectedProcedure` for customers,
      `requireOrgPermission` for staff)
- [x] tRPC procedures (`customerAccount.*`, `clients.portalAccess.*`,
      `settings.customerAccounts.*`)
- [x] Routes / loaders (`/account`, `/account/join`, `/auth/callback`,
      `/sign-in`, `/q/$token` card)
- [x] UI components
- [x] Stories
- [x] Tests
- [x] Sentry (spans on new server functions; no input data)
- [x] Design record (`docs/customer-accounts/ui.md`, shots, quotes and
      settings sections)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/integrations/organization/**`
(`permissions.ts`), `src/server/**`, `src/routes/**`. The `security` agent
gates each merge.

Files the build must **not** change (open PR #126): `CLAUDE.md`,
`docs/process/feature-workflow.md`, `docs/database/rls.md`,
`docs/database/decisions/0009*` and `0015*`, `docs/design/decisions.md`,
`docs/jobs/*`, `src/components/crm/JobDrawer.tsx`,
`src/integrations/trpc/jobs.ts`, `jobs.test.ts`,
`src/integrations/trpc/test/fake-supabase.ts`, `src/types/database.ts`
(regenerate only), `supabase/functions/upload-image/*`. Their updates are
follow-ups (Commits, PR 1 step 9).

## Changes

### Schema, PR 1: migration `customer_accounts`

One file, `supabase/migrations/<timestamp>_customer_accounts.sql`,
timestamped after the newest migration on `main` (which includes PR
#141's), applied under the name `customer_accounts` and renamed to the
assigned version. Every new function: empty `search_path`, schema-qualified
names, `revoke … from public, anon, authenticated, service_role`, then the
grant listed. Every `raise` message is plain client-safe text (PR #140).

**1. Enums.** `public.portal_grant_channel`: `staff_invitation`,
`quote_link`. `public.client_portal_event_kind`: `accounts_enabled`,
`accounts_disabled`, `invitation_sent`, `access_granted`,
`access_removed`, `quote_accepted`, `quote_declined` (the last two used
from PR 2; added now so PR 2 needs no enum migration).

**2. `organizations`**: `customer_accounts_enabled_at timestamptz`,
`customer_accounts_enabled_by uuid` (FK → `auth.users`, on delete set
null; index). No column UPDATE grant (D1). Members read them through the
existing select policy.

**3. `client_portal_invitations`** (new; standard `id`, `organization_id`,
`created_at`, `updated_at`):

| Column                       | Type                    | Notes                                                                            |
| ---------------------------- | ----------------------- | -------------------------------------------------------------------------------- |
| `client_id`                  | `uuid`                  | Composite FK → `clients`, on delete cascade                                      |
| `email`                      | `text`                  | Lowercase snapshot of `clients.email` at send time; check `email = lower(email)` |
| `token_hash`                 | `text`                  | Unique; check 64 lowercase hex                                                   |
| `requested_via`              | `portal_grant_channel`  | `staff_invitation` or `quote_link`                                               |
| `requested_by`               | `uuid`                  | Staff user (FK → `auth.users`, set null); null for `quote_link`                  |
| `quote_id`                   | `uuid`                  | The quote whose link asked; composite FK → `quotes`, set null; null for staff    |
| `expires_at`                 | `timestamptz`           | `now() + 7 days`                                                                 |
| `accepted_at`, `accepted_by` | `timestamptz`, `uuid`   | Set on acceptance (FK → `auth.users`, set null)                                  |
| `revoked_at`                 | `timestamptz`           | Set when a newer one is sent, or by staff removal of access                      |
| `delivery_status`            | `quote_delivery_status` | Reuses `pending`/`sent`/`failed`                                                 |

Check: `requested_via = 'staff_invitation'` → `quote_id is null` (one
way only, because deleting a quote sets a link invitation's `quote_id` to
null).
Partial unique index: one live (not accepted, not revoked) invitation per
`(organization_id, client_id)`. Indexes on `(organization_id, client_id,
created_at desc)` (rate limit and staff panel), `requested_by`,
`accepted_by`, `(organization_id, quote_id)`. RLS on; select for office
staff; `revoke all` from `authenticated` then column SELECT grants on every
column except `token_hash`; no write grants.

**4. `client_portal_users`** (D7):

- Add `granted_at timestamptz not null default now()`, `granted_by uuid`
  (FK → `auth.users`, set null; index), `granted_via portal_grant_channel`,
  `invitation_id uuid` (composite FK → `client_portal_invitations`, set
  null; index), `account_email text` (check lowercase).
- Drop policies "Office staff can grant portal access" and "Office staff
  can revoke portal access"; `revoke insert, delete on
public.client_portal_users from authenticated`. The select policy stays.
- PR #141's `client_portal_user_not_member` trigger stays untouched.

**5. `client_portal_events`** (D8; standard `id`, `organization_id`,
`created_at`, no `updated_at`): `kind client_portal_event_kind not null`,
`client_id uuid` (composite FK → clients, cascade; null for switch
events), `user_id uuid` (the customer's account; FK → `auth.users`, set
null), `actor_user_id uuid` (who did it; FK, set null), `channel text`
(check in `staff`, `quote_link`, `customer_account`, `system`),
`invitation_id uuid`, `quote_id uuid` (composite FKs, set null), `reason
text` (check length ≤ 200), `user_agent text` (≤ 256), `ip_hash text`
(check 64 hex). Indexes `(organization_id, client_id, created_at desc)`
and on each FK. RLS: select for office staff; `revoke all` from
`authenticated` and `service_role`, then column SELECT grants to
`authenticated` on all but `ip_hash`. Append-only by privilege: no role
but the table owner (the definer functions) can insert, and nothing
updates or deletes rows except the FK cascades from deleting a client or
organization.

**6. Helpers** (private, definer, no grants except where noted):

- `private.portal_clients_of(p_user_id uuid)`: today's
  `portal_clients()` body for an explicit user, plus: the organization has
  `customer_accounts_enabled_at is not null`; and no
  `organization_members` row exists for `(organization_id, p_user_id)` in
  any status (D9, D10).
- `private.portal_clients()`: `create or replace` to
  `select * from private.portal_clients_of((select auth.uid()))`, so every
  existing `portal_*` RPC picks up the opt-in and member rules unchanged.
- `private.can_manage_portal_access(p_org uuid)`: `has_org_role(p_org,
'{owner,admin,dispatcher}')` (D23).
- `private.mask_email(text)`: first character, `•••`, `@domain`.
- `private.log_portal_event(…)`: inserts one `client_portal_events` row.

**7. `set_customer_accounts_enabled(p_organization_id uuid, p_enabled
boolean) returns timestamptz`**: definer, `authenticated` only. `P0002`
(`organization not found`) unless `has_org_role(org, '{owner,admin}')`.
Locks the org row; no-op when unchanged; else sets or clears the two
columns (`enabled_by = auth.uid()`) and logs `accounts_enabled` /
`accounts_disabled` (`channel = 'staff'`). Returns the new
`enabled_at`.

**8. `create_client_portal_invitation_as(p_organization_id uuid,
p_client_id uuid, p_actor_user_id uuid, p_quote_token_hash text)
returns table (invitation_id uuid, token text, email text,
organization_name text, client_name text, expires_at timestamptz)`**:
definer, `service_role` only. Exactly one caller form:

- Staff (`p_actor_user_id` not null, `p_quote_token_hash` null): `P0002`
  (`client not found`) unless the actor has an active owner/admin/dispatcher
  membership in `p_organization_id` (explicit query; ADR 0019) and the
  client is in that org and not archived.
- Quote link (`p_quote_token_hash` not null, the two ids null): resolve
  with `private.resolve_quote_token(hash, <the statuses
portal_token_view_quote allows>)`; `P0002` (`quote not found`) on any
  failure; the client is the quote's `client_id`; `55000` (`accept this
quote to create an account`) when it is null.
- Anything else: `22023` (`invalid invitation request`).

Then, in order: lock the client row; `55000` (`customer accounts are
turned off for this company`) unless opted in; `55000` (`add an email
address to this client first`) unless `clients.email` is a plausible
address (contains one `@`, ≤ 254 characters); the D12 limits (`P0001`);
revoke the live invitation of this client; insert the new one with
`token := encode(extensions.gen_random_bytes(32), 'hex')`, `token_hash :=
encode(extensions.digest(token, 'sha256'), 'hex')`, `email :=
lower(btrim(clients.email))`; log `invitation_sent` (channel `staff` or
`quote_link`, actor). Return the raw token once.

**9. `record_client_portal_invitation_delivery(p_invitation_id uuid,
p_status quote_delivery_status)`**: definer, `service_role` only; sets
`delivery_status` on a live invitation (`sent` or `failed`).

**10. `client_portal_invitation_preview(p_token_hash text) returns
jsonb`**: definer, `service_role` only. For a live, unexpired invitation
of an opted-in company: `{ organization_name, client_name, email_masked,
email, expires_at }`. `email` is returned for the join page to prefill the
sign-in field read-only (the holder of the token got it at that mailbox);
otherwise `P0002`.

**11. `accept_client_portal_invitation_as(p_user_id uuid, p_token_hash
text, p_ip_hash text default null, p_user_agent text default null)
returns table (organization_id uuid, client_id uuid, already_linked
boolean)`**: definer, `service_role` only (D6). Locks the invitation.

- `22023` (`invitation is invalid or has expired`, #137's wording and
  code) unless: the invitation exists, isn't accepted or revoked, hasn't
  expired; `auth.users` has `p_user_id` with `email_confirmed_at is not
null` and `lower(email) = invitation.email`; and the client is not
  archived and `lower(btrim(clients.email)) = invitation.email` (D2).
- `55000` (turned-off message) unless opted in.
- `42501` (PR #141's message) if `p_user_id` has any membership row in the
  org (D10; the trigger would also refuse the insert).
- `22023` for a malformed `p_ip_hash`; user agent truncated to 256.
- Insert `client_portal_users` (`granted_via = invitation.requested_via`,
  `granted_by = invitation.requested_by`, `invitation_id`, `account_email`)
  `on conflict do nothing`; `already_linked` when nothing was inserted.
  Set `accepted_at`, `accepted_by`. Log `access_granted` (channel
  `customer_account`, actor = the user, IP hash, user agent).

**12. `revoke_client_portal_access(p_organization_id uuid, p_client_id
uuid, p_user_id uuid, p_reason text default null)`**: definer,
`authenticated` only. `P0002` (`portal access not found`) unless
`can_manage_portal_access(org)` and the link exists. Deletes it, revokes
the client's live invitation, logs `access_removed` (channel `staff`,
reason ≤ 200).

**13. `portal_leave_client(p_organization_id uuid, p_client_id uuid)`**:
definer, `authenticated` only. Deletes the caller's own link (`P0002` if
none); logs `access_removed` (channel `customer_account`, reason
`left_by_customer`). Works while the company is switched off too, so a
customer can always leave.

**14. Membership trigger** (D10): `after insert or update of user_id on
public.organization_members for each row when (new.user_id is not null)` →
`private.drop_portal_access_for_member()` (definer): delete
`client_portal_users` for `(new.organization_id, new.user_id)` and log
`access_removed` per deleted row (channel `system`, reason
`became_team_member`). This runs inside `accept_invitation` (PR #137's
function, unchanged) and `create_organization`.

**15. `portal_my_clients`**: unchanged columns; it already reads through
`portal_clients()`. No new "my companies" function: the account home
groups `portal_my_clients()` rows by organization.

**16. `portal_token_account_offer(p_token_hash text) returns jsonb`**:
definer, `service_role` only. For a live token (the statuses
`portal_token_view_quote` allows): `{ available boolean, reason ('off' |
'no_client' | 'no_email' | 'ok'), email_masked }`; `P0002` otherwise. It
doesn't stamp `viewed_at`. Kept separate from PR #141's
`portal_token_view_quote` so that function's body isn't copied here. The
page hides the card for a staff viewer using #141's `viewer_is_staff`.

### Schema, PR 2: migration `customer_account_approval`

**1. `private.quote_before_update`** (`create or replace`, copying the
body as it is on `main` then, i.e. PR #141's, and its contract PR's if
that has merged): for `sent → approved` with `approved_via =
'customer_account'`, require `new.approved_by_user_id is not null` and
keep it (don't overwrite with `auth.uid()`, which is null under the
service role); `23514` otherwise. `staff_phone` keeps PR #141's rule
(signed-in caller). Only definer code can set `approved_by_user_id` (no
column grant), so this doesn't open a write path.

**2. `portal_account_accept_quote_as(p_user_id uuid, p_quote_id uuid,
p_ip_hash text default null, p_user_agent text default null) returns
void`**, `service_role` only:

- Find the quote through `private.portal_clients_of(p_user_id)` and lock
  it; `P0002` (`quote not found`) otherwise (this also covers a switched-off
  company, an archived client and a member).
- `42501` (PR #141 D4 message) if the user has any membership row in the
  quote's org (explicit, so the error is the clear one).
- `22023` (#137's wording) if the user's email is no longer confirmed.
- `55000` unless `status = 'sent'` (`this quote is no longer waiting for
approval`) and not expired by org-local date (`this quote has expired`).
- Effects as `portal_token_accept_quote` (D18): clear optional selections;
  update `status = 'approved'`, `approved_via = 'customer_account'`,
  `approved_by_user_id = p_user_id`, `approval_user_agent`,
  `approval_staff_session = false` (members are refused), and
  `approval_same_network` (PR #141 D7 rule against the quote's
  `issued_ip_hash`es); insert into `quote_approval_networks` when
  `p_ip_hash` is set; `sync_request_status`; log `quote_accepted`
  (channel `customer_account`, IP hash, user agent).

**3. `portal_account_decline_quote_as(p_user_id uuid, p_quote_id uuid,
p_reason text default null, p_ip_hash text default null, p_user_agent text
default null) returns void`**, `service_role` only: same lookup and
refusals; `sent` only; sets `declined`, `declined_reason` (≤ 1000);
`sync_request_status`; logs `quote_declined` with the same audit fields
(the event log is the decline audit; PR #141 adds no decline columns).

**4. Drop** `public.approve_quote(uuid, uuid[])` and
`public.decline_quote(uuid, text)` (D19).

### Schema, PR 3: migration `customer_account_history`

- `drop function public.portal_my_visits(date, date)` and recreate it
  without `completion_notes` (D20), same grants (`authenticated` only;
  revoke `service_role`, which it has today by default).
- No other change: `portal_my_jobs`, `portal_my_invoices`,
  `portal_invoice_lines`, `portal_my_payments` already read through
  `portal_clients()`. Their `service_role` default grant is revoked too
  (they are `auth.uid()`-based and the service role has no use for them).

### pgTAP

`supabase/tests/customer_accounts_test.sql` (PR 1; dedicated fixtures,
`_tap` pattern, `@test.local` users, PR #139's rules): orgs A (opted in)
and B (opted in) and C (off); A has owner, admin, dispatcher, worker, a
disabled member and an invited member; customer users: confirmed with the
client's email, confirmed with another email, unconfirmed with the
client's email; a staff member of B.

- Grants: the `_as` functions, preview and delivery are `service_role`
  only; `set_customer_accounts_enabled`, `revoke_client_portal_access`,
  `portal_leave_client` are `authenticated` only; `anon` executes none;
  `authenticated` can't insert or delete `client_portal_users`, can't
  select `token_hash` or `ip_hash`, can't write either new table.
- Switch: owner and admin toggle and an event row appears; dispatcher,
  worker, B's owner, a customer → `P0002`.
- Invitation: staff form per role (dispatcher ok; worker, B's owner,
  non-member → `P0002`); quote-link form with a live token, a revoked
  token, a client-less quote (`55000`); company C → `55000`; client
  without email → `55000`; the token's SHA-256 equals the stored hash; a
  second invitation revokes the first; the sixth in 24 h and a second
  within 2 minutes → `P0001`.
- Accept: matching confirmed user → linked with `granted_*`,
  `account_email`, event with IP hash; unconfirmed, other email, expired,
  revoked, accepted twice, client email changed since → `22023`; company
  switched off → `55000`; disabled or invited member of A → `42501`;
  staff of B → linked (D11); accepting again with a second invitation →
  `already_linked`.
- Reads: a linked customer sees A's client through `portal_my_clients` and
  `portal_my_quotes` (non-draft only), not B's or C's clients; after A
  switches off, nothing from A; after switching on again, the same rows.
- Member trigger: the customer accepts a team invitation to A (through
  `accept_invitation`) → their A links are gone and an event says
  `became_team_member`; links to B remain.
- Removal: dispatcher removes (event, live invitation revoked); worker →
  `P0002`; customer leaves their own link, not someone else's.
- Events: `authenticated` and `service_role` can't insert, update or
  delete them; deleting the client cascades.
- Existing fixtures in the three older files still pass (they insert as
  `postgres` and only assert refusals).

`supabase/tests/customer_account_approval_test.sql` (PR 2): accept and
decline per refusal above; audit columns set; `quote_approval_networks`
row; same-network flag true when the IP hash equals the send-time hash;
`approved_by_user_id` = customer; trigger refuses `customer_account`
without an approver; a concurrent second decision → `55000`;
`approve_quote`/`decline_quote` no longer exist (and PR #141's
`quote_approval_guard_test.sql` assertion is changed to
`to_regprocedure(...) is null`).

`supabase/tests/customer_account_history_test.sql` (PR 3): visits without
notes, only linked clients, cancelled excluded; invoices non-draft only;
switched-off company hidden.

### Middleware

None new. Customer procedures use `protectedProcedure` (any signed-in
user; scope comes from the caller's portal links, not an active
organization, recorded in ADR 0023). Staff procedures use
`requireOrgPermission`.

### Permissions

`src/integrations/organization/permissions.ts`: add
`managePortalAccess: (r) => r !== 'worker'` and
`manageCustomerAccounts: (r) => r === 'owner' || r === 'admin'`, each
with a comment naming the PR #142 key. Keys PR #142 needs in its catalog:

| Key                                  | Group   | What it allows                                              | A   | D   | W   | Today                        |
| ------------------------------------ | ------- | ----------------------------------------------------------- | --- | --- | --- | ---------------------------- |
| `clients.portal_access.view`         | Clients | See which customer accounts are linked, and their history   | ✓   | ✓   |     | `client_portal_users` select |
| `clients.portal_access.manage`       | Clients | Invite a client's email on file, remove an account's access | ✓   | ✓   |     | `managePortalAccess`         |
| `settings.customer_accounts.manage`✱ | Company | Turn customer accounts on or off                            | ✓   |     |     | `manageCustomerAccounts`     |

Requires: `clients.portal_access.view` requires `clients.view`;
`clients.portal_access.manage` requires `clients.portal_access.view`. The
✱ marks it dangerous (it lets outside people sign in). In SQL, #142 swaps
the body of `private.can_manage_portal_access` and the one role check in
`set_customer_accounts_enabled`; the explicit-actor check in
`create_client_portal_invitation_as` needs #142's actor-taking variant
(the same one #141's `send_quote_as` needs).

### Trusted and server code

- `src/server/email-config.ts`: `resendConfig()` (D22).
- `src/server/customer-account-email.ts` (new): `accountInvitationMessage
({ organization, clientName, link, expiresAt, timezone, viaQuoteLink })`
  → `{ subject, text, html }` (escaped as the other senders), subject
  "Set up your {organization} customer account"; text says to sign in or
  create an account with this email address, that the link expires in 7
  days, that only the latest link works, and (when `viaQuoteLink`) "someone
  with your quote link asked for this; if it wasn't you, ignore this
  email." `sendAccountInvitation(config, { invitationId, email, message })`:
  Resend POST with `Idempotency-Key: customer-account-<invitationId>`,
  10 s timeout, never throws, returns `sent` | `failed`.
- `src/server/trusted/customer-accounts.ts` (new):
  - `issueAccountInvitation(input)` with `{ organizationId, clientId,
actorUserId }` or `{ quoteToken }` → admin `rpc
('create_client_portal_invitation_as')`, validates the row, sends the
    email to the returned `email` only, then
    `record_client_portal_invitation_delivery`. Returns `{ emailMasked,
delivery }`. The raw token never leaves this module.
  - `previewInvitation(token)`, `acceptInvitation({ token, userId, ipHash,
userAgent })`.
  - PR 2: `decideQuoteInAccount({ userId, quoteId, decision, reason,
ipHash, userAgent })`.
  - Error mapping: `P0002` → "This link is no longer valid", `22023` → "This
    invitation is for {masked}. Sign in with that email address, confirm
    it, and open the link again.", `42501` → PR #141's team-account text,
    `55000`/`P0001` → their message, anything else → generic. Tokens are
    validated with `/^[a-f0-9]{64}$/` before hashing.
- `src/server/trusted/quotes.ts`: `getAccountOffer(token)` calls
  `portal_token_account_offer` (Schema item 16) and parses it with a zod
  schema in `src/integrations/quotes/public.schemas.ts`.
- `src/integrations/quotes/public.functions.ts`: `accountOffer` and
  `requestAccountInvite` server functions through `publicQuoteRequest`
  (Sentry span names `quote.public.account_offer` /
  `quote.public.account_invite`).
- `src/integrations/customer-accounts/join.functions.ts` (new):
  `previewJoin` (public, token) and nothing else public; accepting goes
  through tRPC (it needs the session).
- `src/server/quote-email.ts` `quoteEmailMessage` gains `accountsEnabled`
  (D21); `deliver()` reads `customer_accounts_enabled_at` with the
  organization it already loads.

### Procedures

Customer procedures (`src/integrations/trpc/customer-account.ts`, router
key `customerAccount`, all `protectedProcedure`, reads via `ctx.supabase`):

| Procedure                           | Input                                | Output                                                                                | Who                                |
| ----------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------- |
| `customerAccount.summary`           | none                                 | `{ companies: [{ organizationId, name, clients: [{ id, name }] }] }`                  | any signed-in user (empty if none) |
| `customerAccount.quotes`            | `{ organizationId?, clientId? }`     | quotes from `portal_my_quotes`, filtered to the input when given                      | same                               |
| `customerAccount.quote`             | `{ quoteId }`                        | header from `portal_my_quotes` + lines from `portal_quote_lines`; NOT_FOUND if absent | same                               |
| `customerAccount.acceptInvitation`  | `{ token }`                          | `{ organizationId, clientId, alreadyLinked }`                                         | same (trusted, D6)                 |
| `customerAccount.leave`             | `{ organizationId, clientId }`       | `{ ok }`                                                                              | same (`portal_leave_client`)       |
| PR 2 `customerAccount.acceptQuote`  | `{ quoteId }`                        | refreshed quote                                                                       | same (trusted, D6)                 |
| PR 2 `customerAccount.declineQuote` | `{ quoteId, reason? }` (≤ 1000)      | refreshed quote                                                                       | same (trusted, D6)                 |
| PR 3 `customerAccount.visits`       | `{ from?, to? }` (dates, ≤ 400 days) | `portal_my_visits` rows with job title                                                | same                               |
| PR 3 `customerAccount.invoices`     | none                                 | `portal_my_invoices`                                                                  | same                               |
| PR 3 `customerAccount.invoice`      | `{ invoiceId }`                      | header + `portal_invoice_lines` + its payments                                        | same                               |

Staff procedures:

| Procedure                       | Input                                           | Output                                                                                                                     | Roles                                           |
| ------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `clients.portalAccess.list`     | `{ organizationId, clientId }`                  | `{ accounts: [{ userId, accountEmail, grantedAt, grantedVia, grantedBy, emailMatches }], invitation, events (latest 20) }` | owner, admin, dispatcher (`managePortalAccess`) |
| `clients.portalAccess.invite`   | `{ organizationId, clientId }`                  | `{ emailMasked, delivery }`                                                                                                | same (trusted, actor = `ctx.user.id`)           |
| `clients.portalAccess.revoke`   | `{ organizationId, clientId, userId, reason? }` | `{ ok }`                                                                                                                   | same (`ctx.supabase`)                           |
| `settings.customerAccounts.get` | `{ organizationId }`                            | `{ enabled, enabledAt, enabledBy (name), linkedAccounts (count) }`                                                         | owner, admin (`manageCustomerAccounts`)         |
| `settings.customerAccounts.set` | `{ organizationId, enabled }`                   | same as get                                                                                                                | same (`ctx.supabase` rpc)                       |

- Every staff query filters by `ctx.organizationId` as well as RLS.
- `quotes.get` (PR 2): for `customer_account` approvals, adds
  `approval.accountEmail` from `client_portal_users.account_email`
  (active-org filter), or "a removed customer account" when the link is
  gone.

Procedure tests: per-role (owner, admin, dispatcher, worker), non-member
and portal-only user rejected on staff procedures; cross-tenant (org A's
staff can't list, invite or revoke for org B's client; RPC receives only
the active org id); multi-org (user in A and B with B active acts on B);
customer procedures: a user with no links gets empty lists, a staff-only
user gets empty lists, `acceptInvitation` passes `ctx.user.id`, the IP
hash and the truncated user agent and never an id from input; errors map
as above; `quote` with another customer's id → NOT_FOUND.

### Routes and UI

| Route                      | Screen                     | States                                                                                                                                                                                                  |
| -------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/q/$token`                | Create an account card     | hidden (off, staff viewer); "Accept this quote to create an account" (no client); no email on file; ready; sending; sent to {masked}; rate limited; failed                                              |
| `/account/join`            | Join a company             | loading; invalid or expired link; signed out (sign in / create account, email prefilled read-only); check your email (confirmation); signed in with another email; linking; linked; team-member refusal |
| `/auth/callback`           | (existing) confirm account | `kind=account` → `/account/join?token=…`; failures as today                                                                                                                                             |
| `/sign-in`                 | (existing)                 | `?redirect=/account…`; routing per D15                                                                                                                                                                  |
| `/account`                 | Your accounts              | loading; no companies ("You don't have any customer accounts yet"); populated: one section per company, its clients, quotes (status, total, date)                                                       |
| `/account/quotes/$quoteId` | Quote (read only in PR 1)  | loading; not found; populated; PR 2: Accept / Decline with the same copy as `/q`, pending, error, decided                                                                                               |
| `/account/visits` (PR 3)   | Upcoming and past visits   | loading; empty; populated (next 60 days and last 90 days)                                                                                                                                               |
| `/account/invoices` (PR 3) | Invoices and payments      | loading; empty; populated; overdue badge; invoice detail                                                                                                                                                |
| `/clients` (drawer)        | Customer account panel     | off ("Turn on customer accounts in Settings"); no email; no accounts; accounts list with flags; invite sent; remove confirm                                                                             |
| `/settings`                | Customer accounts tab      | off; on (since {date} by {name}, N linked accounts); confirm dialog on enabling and on disabling                                                                                                        |

- **`AccountOfferCard`** (`src/components/customer-accounts/`): "See all
  your quotes from {organization} in one place. We'll email a link to
  {masked} to set up your account." Button **Create an account**. After
  sending: "Check {masked} for a link. It expires in 7 days."
- **`JoinAccount`**: header "{organization} invited you"; body "Use
  {email} to sign in or create an account. You'll see your quotes{, visits
  and invoices} from {organization}." Sign-up uses
  `emailRedirectTo: ${origin}/auth/callback?kind=account&token=…` with the
  same origin allowlist as `accept-invite.tsx`. Signed in with another
  email: "You're signed in as {email}. This invitation is for {masked}."
  with Sign out.
- **`AccountLayout`** (`src/routes/account.tsx`): a slim header with the
  product name, the signed-in email, **Sign out**, and **Go to your team**
  when the user also has memberships (D11). Client-only guard redirects to
  `/sign-in?redirect=/account…`.
- **`CustomerAccountPanel`** in the client drawer: each account's email,
  "Linked {date} · invited by {name}" or "· from the quote link", a
  warning when the email differs from the client's email on file (D14),
  **Remove access** (confirm: "{email} will no longer see this client's
  quotes, visits or invoices."), **Invite to customer account** ("We'll
  email {client email on file}. They sign in with that address.").
- **Settings → Customer accounts** tab (owner/admin): switch with a
  confirm dialog. Enabling: "Customers can create an account from their
  quote email and see their quotes, visits and invoices. Your team can't
  be customers of this company." Disabling: "Customers can't sign in to
  see this company until you turn it back on. Their links are kept."
- **Header** (`src/components/layout/Header.tsx`): **Customer accounts**
  menu item when `customerAccount.summary` has companies.
- **`PageShell`**: the "no organization" redirect asks
  `customerAccount.summary` and goes to `/account` when it has companies
  (D15).
- Stories with `play` tests: `AccountOfferCard`, `JoinAccount` (each
  state), `AccountHome`, `AccountQuote` (read only; PR 2 decisions),
  `CustomerAccountPanel` (each state, remove confirm), `CustomerAccountsSettings`
  (confirm dialogs), PR 3 `AccountVisits`, `AccountInvoices`.

### Docs

- `docs/database/tables/clients.md`: `client_portal_users` new columns and
  write rules; `client_portal_invitations`; `client_portal_events`; the
  functions and grants; opt-in and member rules in `portal_clients()`.
- `docs/database/tables/tenancy.md`: the two `organizations` columns and
  the membership trigger.
- `docs/database/tables/quotes.md` (PR 2): account approval and decline;
  `approve_quote`/`decline_quote` removed.
- `docs/database/tables/jobs-visits.md` (PR 3): `portal_my_visits` without
  notes.
- `docs/database/erd.md`, `docs/database/README.md` (domain table, a
  Conventions note pointing to ADR 0023).
- `docs/database/decisions/0023-customer-accounts.md` (new) and its index
  row: opt-in per company; email-on-file plus confirmed-email proof; links
  written only by functions; customer writes through trusted code with an
  explicit user id (extends ADR 0019 from staff to customer procedures);
  customer procedures scoped by portal links instead of an active org;
  staff can't be customers of their own company; dormant links when off.

### Acceptance criteria

1. With the switch off (default), nothing new appears on `/q`, in the
   client drawer or in the quote email; invitations can't be created or
   accepted; `portal_*` reads return nothing for that company.
2. Only owner and admin can turn it on or off; each change is recorded with
   who and when.
3. An invitation goes only to the client's email on file, and only the
   newest one works; nobody can type the address; the limits in D12 hold.
4. A link is created only when a Supabase-confirmed account whose email
   equals the invitation's (and the client's current email) accepts it;
   `granted_by`, `granted_via`, `invitation_id`, `account_email`, IP hash
   and user agent are recorded.
5. No member of a company (any role or status) can be linked to, or keep a
   link to, that company's clients; becoming a member removes the links and
   logs why.
6. One login can be linked to clients of several companies and sees each
   company only while that company is opted in.
7. Staff with the permission see linked accounts and history, invite and
   remove access; workers can't; the customer can leave a client.
8. After sign-in, a customer-only user lands on `/account`; staff land on
   `/dashboard`; staff who are also customers can reach both.
9. `authenticated` can't write `client_portal_users`,
   `client_portal_invitations` or `client_portal_events`, and can't read any
   token hash or IP hash.
10. (PR 2) A linked customer accepts or declines a sent, unexpired quote in
    the account; the quote records `approved_via = 'customer_account'`, the
    customer as approver, the user agent and the same-network flag, and the
    IP hash in `quote_approval_networks`; members are refused; staff see
    "Approved in the customer account {email}".
11. (PR 3) The customer sees their visits (no completion notes) and
    non-draft invoices with payments.
12. pgTAP, procedure tests, stories, lint, prettier and tsc pass; advisors
    show no new warning beyond the documented definer functions and the
    "RLS enabled, no policies"-style entries.

## Commits

PR 1 (`feat/customer-accounts`):

1. `Add customer accounts plan` (planner): this file.
2. `Add customer accounts migration and database tests` (main agent):
   migration, `customer_accounts_test.sql`, `docs/database` changes, ADR 0023. Then **main agent only**: compare `list_migrations` with
   `supabase/migrations/`, `apply_migration` named `customer_accounts`,
   rename, run every pgTAP file that touches portal users or quotes through
   `execute_sql`, run the advisors.
3. `Regenerate database types` (main agent): `pnpm db:types` inside `devenv
shell` (after the migration check in the workflow).
4. `Add customer account invitations and linking` (implementer): email
   config and sender, trusted module, public server functions,
   `customerAccount` router, `clients.portalAccess`, `settings.customerAccounts`,
   permissions, unit and procedure tests.
5. `Add customer account pages and staff panel` (implementer): routes,
   components, header and `PageShell` routing, sign-in redirect, callback
   `kind`, stories with play tests.
6. `Regenerate database messages` (implementer, if PR #140 has merged):
   `pnpm db:messages`.
7. `Record customer account screens` (main agent or implementer after the
   running-app check): `docs/customer-accounts/ui.md`, shots,
   `docs/quotes/ui.md`, `docs/settings/ui.md`, `docs/design/README.md` row.
8. Status `implemented` in this file, Definition of done in the PR body.
9. Follow-ups on PR #126's files, in this PR only if #126 merged first
   (merge `main` in), else a small docs PR right after: `docs/database/rls.md`
   (policy matrix row for `client_portal_users` now "S; writes through
   functions", the two new tables, accepted definer findings for
   `set_customer_accounts_enabled`, `revoke_client_portal_access`,
   `portal_leave_client`, the `service_role` `_as` functions; portal user
   row updated); `docs/database/decisions/0009*` "Amended by 0023";
   `docs/design/decisions.md` (the user's opt-in decision); `CLAUDE.md`
   Project state (one line on customer accounts).

PR 2 (`feat/customer-account-approval`): plan scope-change check;
migration and test (main agent, applied as above, including the edit to
PR #141's test file); types; `customerAccount.acceptQuote`/`declineQuote`,
trusted decision code, `quotes.get` account email (implementer); account
quote page decisions and `ApprovalSource` account copy, stories;
`db:messages`; design record; docs (`quotes.md`, rls.md follow-up).

PR 3 (`feat/customer-account-history`): migration and test (main agent);
types; `customerAccount.visits`/`invoices`/`invoice` and pages
(implementer); stories; design record; docs.

## Unhappy paths

- **Customer opens the email in another browser**: the join page shows
  sign-in; after sign-in the link is accepted there. Confirmation emails
  opened elsewhere land on `/auth/callback`'s existing failure copy, adapted
  for accounts ("Sign in, then open the account link again").
- **Signed in as another user**: the join page says which email the
  invitation is for and offers Sign out; nothing is linked.
- **Unconfirmed account**: `22023` maps to "confirm your email first"; the
  page offers to resend the confirmation (Supabase `resend`, type
  `signup`).
- **Invitation expired, revoked or superseded**: "This link is no longer
  valid. Ask for a new one from your quote, or contact {organization}."
- **Company switched off between sending and accepting**: refused with the
  turned-off message; nothing linked.
- **Client's email changed after sending**: refused (`22023`); staff can
  invite the new address.
- **Already linked**: success, `alreadyLinked: true`, the page says so.
- **Member of the company accepts**: `42501`, PR #141's team-account text.
- **Customer later joins the team**: links removed by the trigger; their
  `/account` no longer shows the company.
- **Email provider down or not configured**: the invitation row stays with
  `delivery_status = 'failed'` (or `pending` on a crash); the card says it
  couldn't send; a later request revokes it and sends a new one (subject to
  D12). Staff get `PRECONDITION_FAILED` when not configured.
- **Abuse of the quote card** (repeated clicks, a forwarded link): mail
  only ever goes to the address on file, at most 5 per client per day.
- **Client archived**: hidden from the account (existing rule); invitations
  refused; links kept for if it is restored.
- **Client deleted**: links, invitations and events cascade.
- **Event log and deletes**: no API role can change events; deleting a
  client or a test organization cascades to them, so cleanup still works.
- **Concurrent invitations**: the client row lock serializes them; the
  partial unique index keeps one live invitation.
- **(PR 2) Concurrent account and link decisions**: both lock the quote;
  the second gets `55000` (account) or `P0002` (link).
- **(PR 2) Staff in a second, non-member account**: allowed if they control
  the client's mailbox (the residual risk, as in PR #141); the audit shows
  the account email, how it was linked and by whom invited, and the
  same-network flag.
- **Session expires on the account page**: tRPC `UNAUTHORIZED` sends the
  user to `/sign-in?redirect=…`.

## Out of scope

- Customers editing their profile, email or password inside the account
  (Supabase's own reset flow only), and deleting their login.
- Paying invoices online (ADR 0008 work), invoice PDFs.
- Quote conversation inside the account (the emailed link keeps it).
- Optional-line selection when accepting.
- Requesting new work from the account (the public request page exists).
- Notifications to staff when a customer links or decides in an account.
- Moving quote and invitation senders onto `resendConfig()`.
- Company branding of the account pages beyond the company name.
- Custom per-company permission bundles (PR #142).

## Dependencies not to add

None. `node:crypto`, pgcrypto, `@supabase/ssr`, Resend over `fetch`, and
the existing CRM and shadcn components cover it.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

The main agent also runs, through the Supabase MCP `execute_sql`, the new
pgTAP file of the PR and every existing file that touches portal users or
quotes (`quote_conversation_test.sql`, `r2_image_upload_test.sql`,
`services_precipitation_test.sql`, `quote_approval_guard_test.sql`,
`quote_send_merge_test.sql`), each printing only `ok` lines and a final
`1..N`, and the security and performance advisors.

## Verification

The Definition of done from the workflow, plus:

- Running app (`pnpm dev`), in a dedicated test org (never
  `absolute-demo`): as the seeded owner, turn the switch on; send a quote to
  a test client whose email is a `@test.local`-style address the main agent
  controls through the Auth admin API; open the `/q` link, request an
  account; the main agent reads the invitation token only by minting one
  directly with `create_client_portal_invitation_as` through `execute_sql`
  (the email itself goes nowhere real), creates a confirmed customer user
  with the admin API, opens `/account/join?token=…`, signs in, links, and
  checks `/account`. Shots of each screen and state go to
  `docs/customer-accounts/shots/`.
- As the owner, confirm the drawer panel shows the account and its source,
  remove it, and confirm `/account` is empty.
- Turn the switch off and confirm the card, panel button and account data
  disappear; on again restores them.
- (PR 2) Accept a quote from the account and check the staff approval
  source; decline another.
- TanStack Intent check (`pnpm dlx @tanstack/intent@latest list`) run by
  the main agent before the build (not run by the planner).

## Coordination with open work

- **PR #141** (`feat/quote-approval-guard`): hard dependency. PR 1 starts
  after it merges and deploys; PR 2 rewrites the trigger body #141 (and its
  contract PR) wrote, so whichever lands later copies the other's body.
  PR 2 edits #141's `quote_approval_guard_test.sql` assertion on
  `approve_quote`/`decline_quote`. The `customer_account` enum value and
  `quote_approval_networks` are reused as designed.
- **PR #142** (`feat/access-control`): add the three keys above to its
  catalog and mapping table; rewire `private.can_manage_portal_access`,
  the role check in `set_customer_accounts_enabled`, and the explicit-actor
  check in `create_client_portal_invitation_as`. Its "no role literal in
  public function bodies" test flags the last two until then.
- **PR #140** (`fix/db-error-allowlist`): `pnpm db:messages` after each
  migration here (new messages listed under Schema).
- **PR #139** (`chore/ci-database-tests`): the new pgTAP files follow its
  rules and run in its CI job.
- **PR #137** (`db/invite-confirmed-email`): reuses its rule and wording;
  the membership trigger fires inside its `accept_invitation` without
  changing it.
- **PR #143** (`fix/captcha-fail-closed`): touches
  `src/server/trusted/portal.ts`, where #141 adds `auditIpHash`; no change
  here to that file. No captcha on the account card (D12's per-client limit
  and the fixed recipient cover abuse).
- **`feat/request-alerts`**: shares `src/server/email-config.ts` (D22) and
  the ADR numbering (0022 there, 0023 here).
- **PR #126**: file list respected; follow-ups in Commits step 9.

## Audit log

_No audit rounds yet._

## Scope-change log

_None._
