# Plan: Customer accounts from the quote email, part 1 (issue #46, opt-in)

- **Slug / branch**: `customer-accounts` / `feat/customer-accounts`. This
  file is the plan for this PR only. The later parts have their own plan
  files, each audited and approved before its PR starts (see
  [Feature map](#feature-map)).
- **Tier**: full. It adds schema, grants, triggers and definer functions,
  changes `client_portal_users` and its RLS, revokes existing portal reads,
  and adds trusted server code, tRPC procedures, public and signed-in
  routes, and auth routing.
- **Status**: draft
- **Confidence**: 55% (unchanged by audit round 2, which fixed defects
  but answered none of the open questions). The core rests on the user's
  answer ("Yes, but disabled and opt-in") and on the hard requirements PR
  #141 hands over, and the facts below were checked in the repo, the open
  branches, the live database (SELECT only) and the `supabase/auth`
  source. But thirteen
  questions that change what customers, staff or companies get are still
  open (see [Open questions](#open-questions)), including how a new
  customer's password is set (Q12), the ownership proof depends on a
  project setting that the live data shows is off (Q10), and the plan
  builds on PRs #144 and #141, which are not merged. **This plan can't be
  approved until the open questions are answered.**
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

The coordinator's summary of what that means: customers can create a
customer (portal) account from the quote email, then accept quotes and see
their quotes, visits and invoices while signed in; the feature is off by
default and each company opts in. That summary is not the user's words, so
what an account shows, and whether accepting happens in it, is
[Q1](#open-questions).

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

The first bullet belongs to the approval plan (part 2). This part covers
the second and third.

The user's standing instruction on process: "As always, PLAN before
implementing."

## Goal

A company that turns on **Customer accounts** in Settings lets its
customers create an account from a quote: the customer opens their quote
link, chooses **Create an account**, gets an email at the address the
company has on file for them, and signs up or signs in with that same,
confirmed address. The account is then linked to that client. Signed in,
the customer sees every company they are a customer of and their quotes
(read only in this part). Staff with the permission see which accounts are
linked to a client, can invite the client's email on file (if Q2 says yes),
and can remove access; the customer can unlink themselves. Every grant,
removal, invitation and client email change is recorded with who did it and
when. Staff of a company can never be portal customers of that company.
While the switch is off (the default), nothing changes anywhere except the
new Settings tab.

This part exposes nothing beyond what it ships: the other portal reads
(visits, jobs, invoices, payments, properties) stay closed until the plan
that ships them is approved and built.

## Feature map

| Part | Plan file                                     | Branch                           | Ships                                                                                                                                                                                         |
| ---- | --------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `docs/plans/customer-accounts.md` (this file) | `feat/customer-accounts`         | Opt-in switch, invitations, join flow, links with audit, email-change guard, staff panel and removal, membership trigger, sign-in routing, account home with quotes (read only), closed reads |
| 2    | `docs/plans/customer-accounts-approval.md`    | `feat/customer-account-approval` | Accept and decline in the account with PR #141's audit trail; drop `approve_quote` / `decline_quote`                                                                                          |
| 3    | `docs/plans/customer-accounts-history.md`     | `feat/customer-account-history`  | Visits and invoices pages; reopen the closed reads with the columns the user chooses (Q5)                                                                                                     |

Each part is its own vertical slice and its own plan, set to `implemented`
in its own PR (merge condition 5). Parts 2 and 3 are drafts now; each is
audited and approved before its branch is created, and either may be
dropped by the user's answer to Q1 or Q6. Whether to split at all is Q6.

## Verified facts (repo, open branches, live database)

- **Migration files.** Line references below are to the files on `main`
  today. PR #144 (`db/flatten-migrations`) folds them into 15 domain files
  (`20261210160001_foundation` … `20261210160015_uploads`; for example
  `20261002014330_clients_properties.sql` becomes
  `20261210160003_clients_properties.sql`), and **the live history is
  already flattened**: the planner's SELECT on
  `supabase_migrations.schema_migrations` (2026-12-11) lists those 15
  versions plus `20261210165505 visit_completion_photos` (#126) and
  `20261211142218 invite_confirmed_email` (#137). PR #141's migration is
  not on the remote yet. #144 also renames five pgTAP files, one of which
  this plan runs (`quote_send_merge_test.sql` → `quote_send_test.sql`);
  test files are named below "or their #144 names".
- `client_portal_users` has columns `organization_id, client_id, user_id,
created_at`; PK `(organization_id, client_id, user_id)`; index
  `(user_id)`; RLS select, insert and delete for owner/admin/dispatcher;
  column INSERT grant on the three ids
  (`20261002014330_clients_properties.sql`:154–166, 236–244). Live: 0 rows
  (planner's SELECT, 2026-12-11). No app code writes it; three pgTAP files
  insert fixture rows as `postgres` (`quote_conversation_test.sql`,
  `r2_image_upload_test.sql`, `services_precipitation_test.sql`). PR
  #141's `quote_approval_guard_test.sql` (lines 415–450 on
  `origin/feat/quote-approval-guard`) inserts rows **as `authenticated`
  staff**: six `throws_ok` cases expecting the member-trigger message, two
  `lives_ok` cases ("staff can still add someone outside the company", "a
  member of another company can be a portal customer here"), and an
  update case (lines 447–450, as `postgres`) that relies on the first
  `lives_ok`'s row. Revoking INSERT breaks those eight assertions (the
  six fail with `permission denied` instead of the trigger's message, the
  two `lives_ok` throw), and the update case then finds no row to update;
  Commit 3 fixes the file.
- `portal_my_quotes` returns `quote_id, client_id, property_id, number,
status, title, message, valid_until, subtotal_cents, tax_cents,
total_cents, sent_at, approved_at` (no organization or currency);
  `portal_my_clients` returns `client_id, organization_id,
organization_name, display_name, email, phone` (no currency). A
  company's currency is `organizations.currency` (`'^[A-Z]{3}$'`, default
  `CAD`), which `portal_token_view_quote` returns as `currency`.
- **Any office user can rewrite `clients.email`**: `grant update (…, email,
…) on public.clients to authenticated` (`20261002014330_clients_properties.sql`:61)
  under the "Office staff can update clients" policy (owner, admin,
  dispatcher), and nothing records the change.
- `private.portal_clients()` (definer, `auth.uid()`) returns the caller's
  `(organization_id, client_id)` pairs, archived clients excluded. Every
  `portal_*` read joins through it. What each returns today:
  - `portal_my_clients` (client email and phone, org name),
    `portal_my_quotes` (non-draft), `portal_quote_lines` (non-draft);
  - `portal_my_properties`: includes `access_notes`
    (`20261002014330_clients_properties.sql`:271);
  - `portal_my_jobs`; `portal_my_visits`: includes `completion_notes`,
    which workers write (`20261002014652_jobs_visits.sql`:659);
  - `portal_my_invoices` and `portal_invoice_lines` (non-draft);
  - `portal_my_payments`: **no draft-invoice filter**
    (`20261007215236_invoices_payments.sql`:974). Today that can't leak a
    draft, because `private.guard_payment_invoice` refuses a payment unless
    the invoice is `sent`/`partially_paid`/`paid` (line 549) and an issued
    invoice never returns to draft (line 106), but the read itself doesn't
    say so.
  - All are executable by `authenticated` (and `service_role` by default).
    No code in `src/` and no pgTAP file calls any of them (grep).
- `approve_quote` / `decline_quote` were created in
  `20261002014522_quotes.sql` and replaced (`create or replace`) in
  `20261018204500_quote_request_link_and_share_tokens.sql`; both read
  through `portal_clients()`. PR #141 revokes both (its D3).
- PR #141 (planned, being built with its defaults: staff posting as
  "Customer" on `/q` blocked, and the old send functions removed in a
  second, contract PR) adds: the enum `quote_approval_channel`
  (`customer_account` reserved for this issue); `quotes.approved_via` /
  `approval_*`; `quote_share_tokens.issued_ip_hash` / `recipient_email` /
  `issued_by`; the service-only `quote_approval_networks`;
  `auditIpHash(headers)` in `src/server/trusted/portal.ts`;
  `requestAudit()` in `src/server/quote-public.ts`, returning
  `{ sessionUserId, ipHash, userAgent }` for a `/q` request (session read
  only when an `sb-…-auth-token` cookie is present);
  `portal_token_view_quote(token_hash, viewer_user_id)` with
  `viewer_is_staff`; ADR 0019; and the trigger
  `private.client_portal_user_not_member()` on `client_portal_users`
  (`42501`, `a team member can't be a portal customer of their own
company`, any membership status).
- PR #137 (`db/invite-confirmed-email`, applied to the remote) makes
  `accept_invitation` require `email_confirmed_at is not null`; its comment
  notes this holds only while email confirmation is on.
- **Hosted "Confirm email" is off.** The coordinator's live check: 23 of
  25 email users were auto-confirmed. The planner's stricter SELECT
  (2026-12-11): 21 of 25 have `email_confirmed_at` within 2 s of
  `created_at` and no `confirmation_sent_at`, which is what auto-confirm
  produces. The user has been told. With it off, "confirmed" proves
  nothing about the mailbox, for #137 and for this plan alike (Q10).
  Turning it on is the user's change to make, not the build's.
- **`GET /auth/v1/settings` reports `mailer_autoconfirm`.** Verified from
  the primary source: `supabase/auth` `internal/api/settings.go` has
  `MailerAutoconfirm bool \`json:"mailer_autoconfirm"\``, filled from
`config.Mailer.Autoconfirm`(lines 37 and 78 on`master`, read
  2026-12-11). D2's check reads that field.
- **Supabase sign-up on an existing unconfirmed email keeps the first
  password.** Verified from the primary source: `supabase/auth`
  `internal/api/signup.go` (`master`, read 2026-12-11), for an existing
  user: if the email is confirmed it returns `UserExistsError`, which the
  handler answers with an obfuscated user (no email sent); otherwise "do
  not update the user because we can't be sure of their claimed identity"
  and, for an unconfirmed email, it resends the confirmation
  (`sendConfirmation`). So a staff member who signs up the client's email
  first holds the password of the account the customer later confirms,
  and a sign-up on an address that already has a confirmed account sends
  nothing. D23 guards the first; the join page's copy covers the second.
- **No password reset or recovery route exists** (`src/routes/`:
  `accept-invite`, `auth.callback`, `sign-in`, `sign-up`, `q`, `portal`,
  `_authed`), and `/auth/callback` is a PKCE callback: it needs the code
  verifier stored in the browser that started the sign-up, so a
  confirmation link opened in another browser confirms the email on
  Supabase's side but signs nobody in there (its failure copy says so).
- **Postgres 17.6** (planner's `select version()`, 2026-12-11), so the
  column-list form `on delete set null (col)` (15+) is available; no
  build-time check is needed.
- Team invitations are the pattern to copy: `organization_invitations`, the
  email link to `/accept-invite?token=…`, sign-up with `emailRedirectTo:
${origin}/auth/callback?token=…` and a hard-coded origin allowlist
  (`src/routes/accept-invite.tsx`:99–100); `src/routes/auth.callback.tsx`
  validates `token` as 64 hex and navigates to `/accept-invite`.
- `/q/$token` calls `createServerFn` handlers in
  `src/integrations/quotes/public.functions.ts` through
  `publicQuoteRequest` (`src/server/quote-public.ts`), which call
  `src/server/trusted/quotes.ts` with the service-role client.
- `protectedProcedure` validates the session with `auth.getUser()`;
  `organizationProcedure` requires an active membership, so it can't serve
  customers. CLAUDE.md requires every domain query to filter by the active
  org as well as RLS; customer procedures have no active org (Q9).
- `_authed.tsx` has a client-only guard; `PageShell` sends a signed-in user
  with no organization to `/onboarding`; `sign-in.tsx` always navigates to
  `/dashboard` (line 35) and reads no search params.
- Company settings live in `organizations.settings` jsonb, written by
  `settings.updateSettings` (owner, admin) through the column UPDATE grant;
  a key there leaves no record of who changed it.
- `permissions.ts` `can` map: `manageClients`, `manageRequests` are
  owner/admin/dispatcher; `manageSettings` owner/admin. PR #142 replaces it
  with `private.has_permission(org, key)`; its phase 3
  (`access_control_policies`) **drops and recreates every policy**,
  including the `client_portal_users` insert and delete policies this plan
  drops (its plan, Schema, phase 3, and the table at its line 357).
- The implemented wave-1 plan (`docs/plans/portal-hardening.md`:149) lists
  a later `db/access-hardening` item "T-02 revoke staff insert on
  `client_portal_users`, `approve_quote`/`decline_quote` refuse staff". No
  branch exists; this part and PR #141 cover it.
- PR #140: clients see only database messages listed in `messages.gen.ts`
  (`pnpm db:messages`). PR #139: pgTAP runs in CI on an empty database;
  tests create their own `@test.local` rows.
- `feat/request-alerts` (plan at `3a8a5c6`) adds
  `src/server/email-config.ts` with `resendConfig()` and a general
  same-origin return path on `/sign-in` through `safeRedirectPath()` in
  `src/lib/safe-redirect.ts` (its A12). D15 states the merged rule both
  plans use, word for word. Its plan (at `749f6e7`, after its audit round 2) cites this plan's email-config decision as D20, which matches.
- ADR numbers claimed: 0017 (#140), 0018 (#139), **0019 by both #141 and
  #144** (`0019-second-flatten.md`), 0020 (#142), 0021 (bulk routing),
  0022 (request alerts). This plan takes **0023**, which may move once
  the 0019 clash is settled: the migration commit takes the next free
  number on `main` then and updates every reference in this file.
- Not checked by the planner: the auth redirect allowlist entries and the
  TanStack Intent skills (no installs in this pass). Each is a build-time
  check under [Verification](#verification).

## Decisions

| #   | Question                                   | Answer (user's words or a faithful summary)                                                                                                                                      |
| --- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-1 | Do customers get accounts?                 | "Yes, but disabled and opt-in." Off by default; each company opts in. (What an account shows is open: Q1.)                                                                       |
| Q-2 | Audit for account approvals (from PR #141) | Required before accounts can approve: `approved_via = 'customer_account'`, IP hash, user agent; `granted_by` on portal access; keep the member trigger (PR #141, user-approved). |
| Q-3 | Staff as customers of their own company    | Never (PR #141's option 2, chosen by the user).                                                                                                                                  |

Agent defaults. Those marked **(Q#)** change what users get and wait on
that open question; the rest are minor and the user may veto them.

- **D1 Opt-in is a stamped column, not a settings key.**
  `organizations.customer_accounts_enabled_at timestamptz` and
  `customer_accounts_enabled_by uuid`; null means off. Written only by
  `set_customer_accounts_enabled_as` (service role, explicit actor, owner
  or admin), which also writes an event, so every switch is recorded and
  the Confirm-email check (D2) can't be skipped through PostgREST.
  Rejected: a key in `organizations.settings`, because any owner or admin
  writes that jsonb directly with no record, and every SQL check would
  parse jsonb. ADR 0023 records this.
- **D2 How ownership of the email is proven.** Three things together: the
  invitation token goes only to the client's email **on file**
  (`clients.email` when sent; never an address anyone types); the account
  accepting it has that same email, **confirmed** by Supabase; and the
  client's email on file still equals the invitation's at acceptance.
  **Precondition (blocking, Q10)**: confirmation only proves the mailbox
  while hosted "Confirm email" is on. Trusted code reads the project's auth
  settings (`GET {VITE_SUPABASE_URL}/auth/v1/settings`, field
  `mailer_autoconfirm`, cached 5 minutes) and fails closed: the switch
  refuses to turn on, invitations aren't sent, and acceptance is refused
  while auto-confirm is on, the field is missing, or the read fails (the
  field is verified in `settings.go`; see Verified facts). No fallback
  trusts a setting it can't read.
- **D3 Self-service from the quote page.** On `/q/$token`, when the company
  has opted in and the quote has a client with an email, a **Create an
  account** card sends the invitation to the email on file (masked). A
  request-only quote has no client until accepted, so the card appears
  after acceptance ("accept and create account"). Hidden for a signed-in
  staff viewer (PR #141 D10), and the database refuses the request when
  the `/q` session user has any membership row in the company (`42501`,
  PR #141's message). Each quote-link invitation records the `/q` session
  user, the IP hash and user agent from `requestAudit()`, and whether the
  IP hash equals a send-time hash of that quote (same-network flag, PR
  #141 D7). Like #141's `approval_same_network`, the flag is null (not
  false) when the request's IP hash is missing or none of the quote's
  links has an `issued_ip_hash`, so "unknown" never reads as "a
  different network".
- **D4 Staff invitations (Q2).** Staff with `managePortalAccess`
  (owner/admin/dispatcher) can send the same invitation from the client
  drawer, to the email on file only, recorded as `requested_by`.
- **D5 Tokens are made by the database** (PR #141 D1 pattern): 32 random
  bytes, only the SHA-256 hex stored, the raw token returned once to
  trusted code, which emails it.
- **D6 Every customer-account write goes through trusted code with an
  explicit user id** (ADR 0019's pattern, extended in ADR 0023): requesting
  an invitation from `/q`, accepting an invitation, and (part 2) deciding
  a quote. The functions are `service_role`-only and take the user id
  from `ctx.user.id` (or `requestAudit().sessionUserId` on `/q`), the IP
  hash and user agent from the request. Reads stay on `ctx.supabase` with
  the `portal_*` RPCs. Leaving a client is a plain `authenticated` definer
  function.
- **D7 `client_portal_users` becomes write-only through functions.** Drop
  the staff INSERT and DELETE policies and revoke the INSERT grant. New
  columns `granted_at`, `granted_by`, `granted_via`, `invitation_id`,
  `account_email`. **`granted_by` is the staff member who sent the
  invitation (null for a quote-link invitation), set by the accepting
  function, not by a trigger from `auth.uid()` as the handover sketched
  (Q8)**: the acceptance runs under the service role, where `auth.uid()`
  is null, so such a trigger would always store null; the customer who
  accepted is recorded as the event's actor.
- **D8 One append-only event log**, `client_portal_events`: switch on/off,
  invitation sent or revoked, access granted, access removed (by staff, by
  the customer, by becoming a team member, by a client email change, by
  account deletion), client email changed, and (part 2) quote decisions.
  Office staff read it without the IP hash. Only definer code inserts.
  Every removal of a link is logged by an after-delete trigger, so a
  cascade (an auth user deleted) leaves a record too, except when the
  client or company itself is deleted (its events go with it): the
  trigger skips logging when either the client row or the organization
  row no longer exists, so a cascading delete never tries to insert an
  event that references a row being deleted (which would abort the
  delete).
- **D9 Switching off keeps links dormant (Q3).** `portal_clients_of()`
  ignores companies that are off; invitations can't be sent or accepted.
  Turning it back on restores the same links; the confirm text says so.
- **D10 Becoming staff ends portal access.** A trigger on
  `organization_members` deletes the user's links in that company (logged,
  reason `became_team_member`). `portal_clients_of()` also excludes any
  company where the user has a membership row in any status, and every
  customer-account function refuses such a user. The acceptance and the
  trigger take the same transaction advisory lock on `(organization_id,
user_id)`, so a team acceptance and a portal acceptance at the same time
  can't both win (see Schema 14). Leaving the team later doesn't restore
  access.
- **D11 Staff elsewhere is fine.** A staff member of company A can be a
  customer of company B; they see a **Customer accounts** item in the
  header menu.
- **D12 Invitations and budgets.** 7-day expiry. Two channels with separate
  budgets per client, so someone holding a forwarded quote link can't
  revoke a staff invitation or use up the staff budget: one live
  invitation per `(client, channel)`; a new one revokes only the earlier
  one of the same channel; quote link at most 1 per 2 minutes and 3 per 24
  hours; staff at most 1 per 2 minutes and 5 per 24 hours (`P0001`,
  `too many account emails were sent for this client. Try again later`).
  Staff removal of access revokes every live invitation of the client.
- **D13 One login per email (Q4).** The account's email must equal the
  invitation's. One login can be linked to clients of any number of
  companies and to several clients of one company.
- **D14 Client email changes (Q7).** A trigger on `clients` records every
  change of `email` (who, when, old and new address) as a
  `client_email_changed` event. When the address really changes, tested
  as `lower(btrim(old.email)) is distinct from lower(btrim(new.email))`
  (so clearing the email to null, or setting one where there was none,
  counts; a change of case or spaces doesn't), and the client has links or
  live invitations, it **first** revokes the live invitations and **then**
  removes the links (each logged, reason `client_email_changed`); the
  customer re-confirms by accepting a new invitation sent to the new
  address. Concurrency with an acceptance is closed by locking, not by
  statement order alone: acceptance takes the client row `for share`
  before it checks the email and before it locks the invitation, so an
  email update and an acceptance on the same client run one after the
  other, and the one that runs second sees the other's result (see Lock
  order under Schema). Chosen over suspending, because a
  link suspended for an address it no longer matches can only be restored
  by a new acceptance anyway (D13), the event log already keeps the old
  link's history, and a suspended state would have to be honoured by every
  portal read and screen. Suspending would let the staff panel show
  "waiting for the customer to re-confirm" on the old row; the panel shows
  the removal event instead.
- **D15 Sign-in routing and the redirect contract.** The merged rule,
  worded the same in the request-alerts plan (`origin/feat/request-alerts`,
  its A12): **"`/account` paths meet the customer-accounts D15 rule; all
  other app paths go through the shared `safeRedirectPath`."**
  `safeRedirectPath` (request alerts) is the base check for every path:
  at most 2048 characters, exactly one leading `/` (not `//`), no
  backslash, whitespace or control character, no `%2f` or `%5c` in any
  letter case, no `.` or `..` segment, plain or `%2e`-encoded (any case),
  and it must resolve to the same origin and path under `new URL`. D15's
  rule for `/account` paths is applied on top of it, so an `/account` path
  must pass both: the path is exactly `/account` or starts with
  `/account/` (so `/accounting` is an ordinary app path, not an `/account`
  one), and it has no scheme; a query (`/account/join?token=…`) is
  allowed. `/account/../x` and `/account/%2e%2e/x` fail both. One helper
  file, `src/lib/safe-redirect.ts`, and one `validateSearch` on
  `/sign-in`: whichever PR merges second adds its half to the first's file
  instead of writing a second one. Navigation is always through the
  router (`navigate({ href, replace: true })`), never `window.location`.
  Where a user lands after sign-in, once both PRs have merged (the same
  order as the request-alerts plan):
  - A valid `/account` redirect wins, for everyone.
  - A valid other redirect wins for a user with an active membership.
  - **For a user with no active membership, D15's routing wins**: a
    non-`/account` redirect is dropped (it would land on an `_authed` page
    that sends them away again); they go to `/account` when
    `customerAccount.summary` has at least one company, otherwise to
    `/dashboard`, whose `PageShell` sends them to `/onboarding` as today.
  - No valid redirect: D15's routing (`/dashboard` for a member; as above
    for a user with no active membership).
    `PageShell`'s "no organization" redirect also goes to `/account` for a
    user with portal companies.
- **D16 Customer area** is a separate layout, `/account`, outside `_authed`
  (no side panel, no organization context), with the same client-only
  guard pattern. The join page is `/account/join?token=…`.
- **D17 Email confirmation redirect** reuses `/auth/callback` with
  `?kind=account&token=…`; the existing invitation flow (no `kind`) is
  unchanged. The Supabase redirect allowlist must accept that URL (a
  running-app check).
- **D18 This part exposes only clients and quotes.** The migration revokes
  `execute` from `authenticated` and `service_role` on
  `portal_my_properties`, `portal_my_jobs`, `portal_my_visits`,
  `portal_my_invoices`, `portal_invoice_lines` and `portal_my_payments`
  (bodies unchanged; nothing calls them), so a linked customer calling
  PostgREST directly gets nothing this part doesn't ship. Part 3 reopens
  them with the columns the user picks (Q5) and a draft filter on
  payments. `approve_quote` / `decline_quote` stay revoked (PR #141) until
  part 2. `service_role` is also revoked on the three reads this part uses
  (they are `auth.uid()`-based).
- **D19 Masking is the same everywhere.** The quote page, the join page,
  emails to staff and error messages show the invitation email masked
  (first character, `•••`, `@domain`). The join page's preview returns no
  full address and doesn't prefill the email field; the database decides
  whether the signed-in account matches.
- **D20 Email sender**: `resendConfig()` from `src/server/email-config.ts`
  (request alerts), returning `{ key, sender, origin } | null` and never
  throwing. If that hasn't merged, this PR adds the file with the same
  contract and whichever merges second keeps one copy. The request-alerts
  plan cites this decision as D20 (same contract).
- **D21 Quote email line**: when the company has opted in, the quote email
  adds "You can also create an account to see all your quotes in one
  place: open the quote and choose Create an account." No second link.
- **D22 Role literals in one place** (for PR #142): role checks call
  `private.can_manage_portal_access(org)` or
  `private.member_can_manage_portal_access(actor, org)`, and the switch's
  owner/admin check lives only in `set_customer_accounts_enabled_as`. If
  #142's phase 3 is on `main` when this migration is written, they call
  `private.has_permission` (and #142's actor-taking variant) instead.
- **D23 Password guard for accounts confirmed during the invitation
  (Q12; recommended option b).** If the account's `email_confirmed_at` is
  later than the invitation's `created_at`, the account became confirmed
  while this invitation was live, which is when a password chosen by
  someone who signed the address up first (before or after the
  invitation was sent) survives (verified, `signup.go`). Acceptance then
  requires the person holding the invitation link to set the password in
  the same step: trusted code checks the invitation (dry run), sets the
  password with the Auth admin API, signs out the account's other
  sessions, then links. A covering rule ("created before the invitation
  and confirmed after it") would miss a sign-up made after the invitation
  was sent, so this rule is wider.
  **The customer picks their own password at sign-up** (round 2 changed
  this; the round-1 design signed up with a hidden random password, which
  left a customer who confirmed in another browser, or lost the session
  before "Choose a password", confirmed with a password nobody knows and
  no reset route). Steps for a new customer:
  1. The join page's **Create an account** form takes a password (8–72
     characters, entered twice) and calls `signUp` with
     `emailRedirectTo: ${origin}/auth/callback?kind=account&token=…`.
  2. "Check your email": "We sent a confirmation link to {masked}. If you
     already have an account with this address, sign in instead." (A
     sign-up on a confirmed address sends nothing, per `signup.go`.)
  3. The link, opened in the same browser, signs them in and returns to
     `/account/join?token=…`. Opened in another browser, the email is
     confirmed but nobody is signed in there; `/auth/callback` with
     `kind=account` says "Your email may be confirmed. Sign in with the
     password you chose, then you'll come back to this invitation" and
     links to `/sign-in?redirect=/account/join?token=…` (an `/account`
     path, D15). The same works if the original tab was closed.
  4. Signed in, the join page calls `acceptInvitation`. When the server
     answers `needs_password` (always, for an account confirmed during
     the invitation), the page shows "Set your password to finish": "To
     keep your account safe, set your password once more. You can use the
     one you just chose." Submitting rotates the password, signs out other
     sessions and links.
  5. After `linked`, the page calls `supabase.auth.refreshSession()`
     before navigating to `/account`, so its access token is newer than
     the link (see the next point).
     **Access tokens issued before the link** (round 2): signing out other
     sessions revokes their refresh tokens, not access tokens already issued
     (valid until they expire, up to the project's JWT expiry). So
     `private.portal_clients()` ignores a link when the caller's JWT `iat` is
     earlier than the link's `granted_at` truncated to the second
     (`to_timestamp((auth.jwt() ->> 'iat')::bigint) >= date_trunc('second',
granted_at)`; a missing `iat` ignores every link). An earlier session's
     token therefore never sees the new link. Residual, recorded: a token
     issued in the same clock second as the link, before it (the sign-out of
     other sessions runs before the link, so such a token would have to be
     minted inside that second); and a customer's other, legitimate devices
     see a new company only after their next token refresh (supabase-js
     refreshes before expiry). `portal_clients_of(p_user_id)` (service-role
     callers with an explicit user) has no JWT and doesn't apply it.
     **Residual, recorded**: if someone pre-registered the address and the
     customer then confirms in another browser, the customer's own password
     was discarded by Supabase, so they can't sign in until a password reset
     exists (none in the app; a follow-up issue). Nothing leaks: a link
     needs both an invitation token (sent only to the mailbox) and a session
     for the account, and the person who knows the old password has no
     token.
     **Tests for option b** (also listed under pgTAP, Procedures and Routes
     and UI): pgTAP: an account confirmed after the invitation gets
     `needs_password` and nothing is written, then links with
     `p_password_rotated` and the event's reason `password_rotated`; one
     confirmed before it links directly; claims with an `iat` before the
     link, or none, see nothing. Procedure tests: `acceptInvitation` with
     `needs_password` and no password changes nothing; with one it calls
     `updateUserById`, then `signOut(…, 'others')`, then the function, in that
     order, and links nothing if either call fails. Stories (`JoinAccount`):
     the sign-up form refuses a password under 8 or over 72 characters and
     two entries that differ, and calls `signUp` with the password and
     `emailRedirectTo` `…/auth/callback?kind=account&token=…`; the "check
     your email" state shows the sign-in-instead line; the "set your password
     to finish" state submits `newPassword`; after `linked` it calls
     `refreshSession()` before navigating. A story for `/auth/callback`'s
     `kind=account` failure state (its sign-in link carries
     `redirect=/account/join?token=…`). Unit tests: `signInTarget` sends a
     user with no membership and that redirect back to the join page.
     Running app: the other-browser check under Verification.
- **D24 Requests are not shown** in the account (Q1); the public request
  page stays the way to ask for work.
- **D25 Composite foreign keys** that may be nulled use the column-list
  form, `on delete set null (quote_id)`, so the not-null
  `organization_id` in the same key isn't nulled (Postgres 15+; the
  project runs 17.6).
- **D26 Types before #126 merges (Q13).** `src/types/database.ts` is held
  by PR #126. Default: run `pnpm db:types` only after #126 merges; until
  then follow PR #141's pending-types pattern
  (`src/types/database-pending.ts`, merged into the client types by
  `src/types/database-client.ts`, as #141's build log records): add this migration's tables, columns, enums
  and functions there (extending #141's file if it is on `main`), and
  delete those entries when the types are regenerated.

## Open questions

**These block approval.** Each changes what customers, staff or companies
get; the plan builds the recommendation until the user answers.

1. **What does an account show, and is it offered or required?** The
   issue's comment asks whether an account shows quotes, requests and
   invoices, and whether it is offered after approval or required for it.
   Recommended: offered, never required. The quote link keeps working
   exactly as today (PR #141), and accepting doesn't need an account. The
   account shows quotes (this part); accepting and declining inside the
   account comes in part 2; visits and invoices in part 3; requests are
   not shown (D24). If the user wants less, part 2 or 3 is dropped.
2. **Staff invitations (D4).** May owner, admin and dispatcher email an
   invitation to the client's email on file from the client drawer?
   Recommended: yes. Alternative: only the customer, from their quote.
3. **Switching off (D9).** Keep links dormant and restore them when
   switched back on, or delete every link? Recommended: dormant.
4. **One login per email (D13).** Must the account email equal the
   client's email on file? Recommended: yes. Linking a login to a client
   with a different address would need a second proof of that mailbox.
5. **Completion notes and access notes (part 3).** `portal_my_visits`
   returns `completion_notes` (workers write them for the office) and
   `portal_my_properties` returns `access_notes` (gate codes and crew
   notes). Show them to customers? Recommended: hide both. This part keeps
   both functions closed (D18) whatever the answer.
6. **The split.** Three parts, each its own plan and PR, each off by
   default; or one PR for everything? Recommended: three, because part 1
   alone is reviewable and changes no money or approval path.
7. **Client email changes (D14).** When an office user changes a client's
   email and the client has linked accounts: remove the links (customer
   re-confirms with a new invitation), suspend them until re-confirmed, or
   only flag them? Recommended: remove. Every change is recorded either
   way.
8. **`granted_by` deviation (D7).** PR #141's handover says "set by
   trigger from `auth.uid()`". Accept recording the inviting staff member
   (null for the quote link) instead, with the customer as the event's
   actor? Recommended: yes, for the reason in D7.
9. **Tenancy exception.** Customer procedures use `protectedProcedure`
   scoped by the caller's portal links, with no active-org filter, which
   CLAUDE.md otherwise requires for domain data. Accept the exception,
   recorded in ADR 0023? Recommended: yes; `portal_clients_of()` is the
   scope, and every customer read goes through it.
10. **Turn on "Confirm email" before part 1 deploys?** The live data shows
    auto-confirm is on (23 of 25 email users auto-confirmed; Verified
    facts). The ownership proof, and PR #137's, rely on confirmation being
    required. The setting (Supabase Auth → Sign In / Providers → Email →
    "Confirm email") is the user's to change; the build never changes it.
    Recommended: yes, turn it on before this part deploys, and keep the
    D2 check so no company can turn customer accounts on while it's off.
    Turning it on also makes every new staff sign-up confirm its email
    first (existing users are unaffected).
11. **Roles.** Owner and admin turn the feature on or off; owner, admin and
    dispatcher see and manage individual access. Recommended: as stated
    (today's grant roles).
12. **How a new customer's password is set (D23).** Supabase keeps the
    first password when an unconfirmed address is signed up twice, and
    the app has no password reset. Options:
    - (a) Add an emailed sign-in link or password-reset flow in this part
      (new route, Supabase `resetPasswordForEmail` or `signInWithOtp`),
      and keep the hidden random password at sign-up. More scope, and the
      reset link is PKCE too (same-browser), so it needs its own
      other-browser handling.
    - (b) **Recommended.** The customer picks their own password at
      sign-up; D23's guard asks them to set it once more when the account
      was confirmed during the invitation, which also replaces any
      password someone set by signing the address up first. Smallest
      change, no project setting changes, and a customer who confirms in
      another browser or closes the tab just signs in with their password
      and reopens the link. Cost: a new customer types a password twice
      (sign-up, then "set your password to finish"). Residual: a customer
      whose address was pre-registered by someone else and who confirms
      in another browser can't sign in until a reset flow exists (no
      data leaks).
    - (c) A confirmation link that works in any browser: change the hosted
      "Confirm signup" email template to a token-hash link and verify it
      with `verifyOtp` on a new page where the password is set. Works
      across browsers, but changes the email template for every sign-up
      in the project (staff included), which is a project setting, and
      adds a route on the auth path.
13. **Generated types while #126 is open (D26).** `src/types/database.ts`
    is #126's file. Recommended: run `pnpm db:types` only after #126
    merges; until then use #141's pending-types file
    (`src/types/database-pending.ts`). Alternative: regenerate on this
    branch and resolve the conflict with #126 by regenerating again after
    whichever merges first.

## Assumptions

| Assumption                                                                                                                                     | User-confirmed?   |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| PR #144 merges first, then PR #141 (expand PR) merges and deploys, then this part starts; #141's contract PR isn't needed for this part        | no                |
| `GET /auth/v1/settings` reports `mailer_autoconfirm` (D2)                                                                                      | verified (source) |
| The project runs Postgres 15 or later (D25)                                                                                                    | verified (17.6)   |
| A staff member using a second, non-member account with the client's real mailbox is the residual risk, audited like #141's private-window case | no                |
| Sign-ups outside this flow (plain `/sign-up`, team invitations) keep GoTrue's first-password behaviour; D23 guards only this flow              | no                |

## Design refs

- Mock: none. UI proposed below.
- Screens: new `docs/customer-accounts/ui.md` (join page, account home,
  quote detail, staff "Customer account" panel, settings tab); update
  `docs/quotes/ui.md` ("Customer quote review": the Create an account card)
  and `docs/settings/ui.md` (new tab). Add a row to the feature table in
  `docs/design/README.md`.

## Layers touched

- [x] Migration (`customer_accounts`)
- [x] RLS policies / grants / pgTAP tests
- [x] `docs/database` (`README.md`, `tables/clients.md`, `tables/quotes.md`,
      `tables/jobs-visits.md`, `tables/billing.md`, `tables/tenancy.md`,
      `erd.md`, ADR 0023 and the decisions index)
- [x] Types (`pnpm db:types` after #126 merges; until then the pending-types
      file, D26 and Q13)
- [x] Middleware (none new: `protectedProcedure` for customers,
      `requireOrgPermission` for staff)
- [x] tRPC procedures (`customerAccount.*`, `clients.portalAccess.*`,
      `settings.customerAccounts.*`)
- [x] Routes / loaders (`/account`, `/account/join`, `/account/quotes/$quoteId`,
      `/auth/callback`, `/sign-in`, `/q/$token` card)
- [x] UI components
- [x] Stories
- [x] Tests
- [x] Sentry (spans on new server functions; no input data)
- [x] Design record (`docs/customer-accounts/ui.md`, shots, quotes and
      settings sections)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/integrations/organization/**`
(`permissions.ts`), `src/lib/**` only for the redirect helper (not
`src/lib/supabase/**`), `src/server/**`, `src/routes/**`. The `security`
agent gates the merge.

Files the build must **not** change (open PR #126): `CLAUDE.md`,
`docs/process/feature-workflow.md`, `docs/database/rls.md`,
`docs/database/decisions/0009*` and `0015*`, `docs/design/decisions.md`,
`docs/jobs/*`, `src/components/crm/JobDrawer.tsx`,
`src/integrations/trpc/jobs.ts`, `jobs.test.ts`,
`src/integrations/trpc/test/fake-supabase.ts`, `src/types/database.ts`
(regenerate only, and only after #126 merges: D26),
`supabase/functions/upload-image/*`. Their updates are
the follow-up in Commits step 9.

## Changes

### Schema: migration `customer_accounts`

One file, `supabase/migrations/<timestamp>_customer_accounts.sql`,
timestamped after the newest migration on `main` (which includes PR
#141's), applied under the name `customer_accounts` and renamed to the
assigned version. Every new function: empty `search_path`, schema-qualified
names, `revoke … from public, anon, authenticated, service_role`, then the
grant listed. Every `raise` message is plain client-safe text (PR #140).

**Lock order** (every function and trigger below takes locks in this
order, so no two of them deadlock): the per-user advisory lock
(`portal_user_lock`), then the client row (`for update` to write
invitations, `for share` to accept; an email update holds it through its
`UPDATE`), then invitation rows, then `client_portal_users` rows.

**1. Enums.** `public.portal_grant_channel`: `staff_invitation`,
`quote_link`. `public.client_portal_event_kind`: `accounts_enabled`,
`accounts_disabled`, `invitation_sent`, `invitation_revoked`,
`access_granted`, `access_removed`, `client_email_changed`,
`quote_accepted`, `quote_declined` (the last two for part 2, added now so
it needs no enum change).

**2. `organizations`**: `customer_accounts_enabled_at timestamptz`,
`customer_accounts_enabled_by uuid` (FK → `auth.users`, on delete set
null; index). No column UPDATE grant (D1). Members read them through the
existing select policy.

**3. `client_portal_invitations`** (standard `id`, `organization_id`,
`created_at`, `updated_at`; `unique (organization_id, id)`):

| Column                         | Type                    | Notes                                                                                 |
| ------------------------------ | ----------------------- | ------------------------------------------------------------------------------------- |
| `client_id`                    | `uuid`                  | Composite FK → `clients`, on delete cascade                                           |
| `email`                        | `text`                  | Lowercase snapshot of `clients.email` at send time; check `email = lower(email)`      |
| `token_hash`                   | `text`                  | Unique; check 64 lowercase hex                                                        |
| `requested_via`                | `portal_grant_channel`  | `staff_invitation` or `quote_link`                                                    |
| `requested_by`                 | `uuid`                  | Staff sender (FK → `auth.users`, set null); null for `quote_link`                     |
| `quote_id`                     | `uuid`                  | Composite FK → `quotes`, `on delete set null (quote_id)`; null for staff              |
| `requested_session_user_id`    | `uuid`                  | `quote_link` only: the `/q` session user, if signed in (FK → `auth.users`, set null)  |
| `requested_ip_hash`            | `text`                  | `quote_link` only: `requestAudit().ipHash`; check 64 hex; hidden from `authenticated` |
| `requested_user_agent`         | `text`                  | `quote_link` only; ≤ 256                                                              |
| `requested_same_network`       | `boolean`               | `quote_link` only: IP hash equals an `issued_ip_hash` of the quote's links            |
| `expires_at`                   | `timestamptz`           | `now() + 7 days`                                                                      |
| `accepted_at`, `accepted_by`   | `timestamptz`, `uuid`   | Set on acceptance (FK → `auth.users`, set null)                                       |
| `revoked_at`, `revoked_reason` | `timestamptz`, `text`   | `superseded`, `access_removed`, `client_email_changed`                                |
| `delivery_status`              | `quote_delivery_status` | Reuses `pending`/`sent`/`failed`                                                      |

Check: `requested_via = 'staff_invitation'` → `quote_id`,
`requested_session_user_id`, `requested_ip_hash`, `requested_user_agent`
are null. Partial unique index: one live (not accepted, not revoked)
invitation per `(organization_id, client_id, requested_via)` (D12).
Indexes on `(organization_id, client_id, requested_via, created_at desc)`
(budgets, panel), `requested_by`, `accepted_by`,
`requested_session_user_id`, `(organization_id, quote_id)`. RLS on; select
for office staff; `revoke all` from `authenticated`, then column SELECT
grants on every column except `token_hash` and `requested_ip_hash`; no
write grants.

**4. `client_portal_users`** (D7):

- Add `granted_at timestamptz not null default now()`, `granted_by uuid`
  (FK → `auth.users`, set null; index), `granted_via portal_grant_channel`,
  `invitation_id uuid` (composite FK `(organization_id, invitation_id)` →
  `client_portal_invitations`, `on delete set null (invitation_id)`;
  index), `account_email text` (check lowercase). Nullable for rows made
  outside the functions (pgTAP fixtures as `postgres`), shown as "Access
  source not recorded".
- Drop policies "Office staff can grant portal access" and "Office staff
  can revoke portal access" (by name, `if exists`, so the order with PR
  #142's phase 3 doesn't matter; #142 is told not to recreate them);
  `revoke insert, delete on public.client_portal_users from
authenticated`. The select policy stays.
- PR #141's `client_portal_user_not_member` trigger stays untouched.
- After-delete row trigger `private.log_portal_access_removed()` (D8):
  logs `access_removed` unless the client row or the organization row no
  longer exists (client or company deletion, whose events cascade; an
  insert there would reference a row being deleted and abort the
  delete). Reason, channel and actor come
  from transaction-local settings (`set_config('app.portal_removal', …,
true)`) set by the functions below; with none set, reason
  `account_deleted` when the auth user is gone (then `user_id` is stored
  null and `account_email` keeps who it was), else `removed_directly`.

**5. `client_portal_events`** (standard `id`, `organization_id`,
`created_at`; no `updated_at`): `kind client_portal_event_kind not null`,
`client_id uuid` (composite FK → clients, cascade; null for switch
events), `user_id uuid` (customer account; FK → `auth.users`, set null),
`account_email text`, `actor_user_id uuid` (FK, set null), `channel text`
(check in `staff`, `quote_link`, `customer_account`, `system`),
`invitation_id uuid`, `quote_id uuid` (composite FKs, `on delete set null
(col)`), `reason text` (≤ 200), `previous_email text`, `new_email text`
(for `client_email_changed`), `user_agent text` (≤ 256), `ip_hash text`
(64 hex). Indexes `(organization_id, client_id, created_at desc)` and on
each FK. RLS: select for office staff; `revoke all` from `authenticated`
and `service_role`, then column SELECT grants to `authenticated` on all
but `ip_hash`. Append-only by privilege: only the table owner (definer
code) inserts; nothing updates or deletes rows except FK cascades from
deleting a client or company.

**6. Helpers** (private, definer, no grants):

- `private.portal_clients_of(p_user_id uuid)`: today's `portal_clients()`
  body for an explicit user, plus the company has
  `customer_accounts_enabled_at is not null` and no `organization_members`
  row exists for `(organization_id, p_user_id)` in any status (D9, D10).
- `private.portal_clients()`: `create or replace` to the rows of
  `private.portal_clients_of((select auth.uid()))` whose link was granted
  no later than the caller's token was issued
  (`to_timestamp((auth.jwt() ->> 'iat')::bigint) >= date_trunc('second',
cpu.granted_at)`; no `iat`, no rows; D23), so the remaining `portal_*`
  reads pick up all three rules unchanged.
- `private.can_manage_portal_access(p_org uuid)` and
  `private.member_can_manage_portal_access(p_actor uuid, p_org uuid)`
  (active owner/admin/dispatcher; D22).
- `private.mask_email(text)`; `private.log_portal_event(…)`;
  `private.portal_user_lock(p_org uuid, p_user uuid)`:
  `pg_advisory_xact_lock(hashtextextended('portal-user:' || p_org || ':' ||
p_user, 0))`.

**7. `set_customer_accounts_enabled_as(p_organization_id uuid,
p_actor_user_id uuid, p_enabled boolean) returns timestamptz`**: definer,
`service_role` only (D1, D2). `P0002` (`organization not found`) unless
the actor is an active owner or admin. Locks the org row; no-op when
unchanged; else sets or clears the two columns (`enabled_by =
p_actor_user_id`) and logs `accounts_enabled` / `accounts_disabled`.
Trusted code calls it only after the Confirm-email check passes (for
enabling; disabling never needs the check).

**8. `create_client_portal_invitation_as(p_organization_id uuid,
p_client_id uuid, p_actor_user_id uuid) returns table (invitation_id uuid,
token text, email text, organization_name text, client_name text,
expires_at timestamptz)`**: definer, `service_role` only (staff form, D4).
`P0002` (`client not found`) unless the actor passes
`member_can_manage_portal_access` and the client is in that company and not
archived. Then the common steps below with channel `staff_invitation`.

**9. `portal_token_request_account_as(p_token_hash text, p_session_user_id
uuid, p_ip_hash text, p_user_agent text) returns table (…same…)`**:
definer, `service_role` only (quote-link form, D3). Resolve the token with
`private.resolve_quote_token(hash, <the statuses portal_token_view_quote
allows>)`; `P0002` (`quote not found`) on any failure; `55000` (`accept
this quote to create an account`) when the quote has no client; `42501`
(PR #141's message) when `p_session_user_id` has any membership row in the
company; `22023` for a malformed IP hash. Then the common steps with
channel `quote_link`, storing the session user, IP hash, truncated user
agent and the same-network flag (null when `p_ip_hash` is null or none of
the quote's links has an `issued_ip_hash`; true or false otherwise, D3).

Common steps: lock the client row; `55000` (`customer accounts are turned
off for this company`) unless opted in; `55000` (`add an email address to
this client first`) unless `clients.email` contains one `@` and is ≤ 254
characters; the channel's D12 budget (`P0001`); revoke the live invitation
of the same channel (`superseded`); insert with `token :=
encode(extensions.gen_random_bytes(32), 'hex')`, `token_hash :=
encode(extensions.digest(token, 'sha256'), 'hex')`, `email :=
lower(btrim(clients.email))`; log `invitation_sent`. Return the raw token
once.

**10. `record_client_portal_invitation_delivery(p_invitation_id uuid,
p_status quote_delivery_status)`**: definer, `service_role` only.

**11. `client_portal_invitation_preview(p_token_hash text) returns
jsonb`**: definer, `service_role` only. For a live, unexpired invitation
of an opted-in company: `{ organization_name, client_name, email_masked,
expires_at }` (no full address, D19); otherwise `P0002`.

**12. `accept_client_portal_invitation_as(p_user_id uuid, p_token_hash
text, p_ip_hash text default null, p_user_agent text default null,
p_password_rotated boolean default false, p_dry_run boolean default false)
returns table (organization_id uuid, client_id uuid, already_linked
boolean, needs_password boolean)`**: definer, `service_role` only (D6).
Reads the invitation by hash without a lock (to learn its org and
client), then, in the lock order: `private.portal_user_lock(org,
p_user_id)`; the client row `for share` (so a concurrent email update
either commits first, and this check sees the new address, or waits until
this acceptance commits, and its trigger then revokes and removes what
this created); the invitation `for update`, re-checking it.

- `22023` (`invitation is invalid or has expired`, #137's wording) unless:
  the invitation exists, isn't accepted or revoked, hasn't expired;
  `auth.users` has `p_user_id` with `email_confirmed_at is not null` and
  `lower(email) = invitation.email`; the client isn't archived and
  `lower(btrim(clients.email)) = invitation.email` (D2).
- `55000` (turned-off message) unless opted in.
- `42501` (PR #141's message) if `p_user_id` has any membership row in the
  company (checked after the lock, D10).
- `22023` for a malformed IP hash; user agent truncated to 256.
- D23: `needs_password := email_confirmed_at > invitation.created_at`. If
  `p_dry_run`, return the row (no writes). If `needs_password` and not
  `p_password_rotated`, return it with nothing written.
- Otherwise insert `client_portal_users` (`granted_via =
invitation.requested_via`, `granted_by = invitation.requested_by`,
  `invitation_id`, `account_email`) `on conflict do nothing`
  (`already_linked` when nothing was inserted); set `accepted_at`,
  `accepted_by`; log `access_granted` (channel `customer_account`, actor =
  the user, IP hash, user agent, reason `password_rotated` when D23
  applied).

**13. `revoke_client_portal_access(p_organization_id uuid, p_client_id
uuid, p_user_id uuid, p_reason text default null)`**: definer,
`authenticated` only. `P0002` (`portal access not found`) unless
`can_manage_portal_access(org)` and the link exists. In the lock order:
locks the client row, revokes the client's live invitations
(`access_removed`), then sets the removal setting (channel `staff`,
reason ≤ 200) and deletes the link (the trigger logs).

**14. Membership trigger** (D10): `after insert or update of user_id on
public.organization_members for each row when (new.user_id is not null)` →
`private.drop_portal_access_for_member()` (definer): takes
`private.portal_user_lock(new.organization_id, new.user_id)`, sets the
removal setting (channel `system`, reason `became_team_member`) and
deletes the user's links in that company. It fires inside PR #137's
`accept_invitation` and `create_organization` without changing them. The
shared lock closes the race: if the portal acceptance holds it first, its
link commits and the trigger's later statement sees and deletes it; if the
trigger holds it first, the acceptance's membership check (a later
statement) sees the committed membership and refuses.

**15. `portal_leave_client(p_organization_id uuid, p_client_id uuid)`**:
definer, `authenticated` only. Deletes the caller's own link (`P0002` if
none; removal setting channel `customer_account`, reason
`left_by_customer`). Works while the company is switched off.

**16. Client email trigger** (D14): `after update of email on
public.clients for each row when (old.email is distinct from new.email)` →
`private.client_email_changed()` (definer): logs `client_email_changed`
(actor `auth.uid()`, channel `staff`, or `system` when null; previous and
new address). If `lower(btrim(old.email)) is distinct from
lower(btrim(new.email))` (so a change to or from null counts): **first**
revoke the client's live invitations (reason `client_email_changed`, each
logged `invitation_revoked`), **then** delete its links (removal setting
reason `client_email_changed`). The `UPDATE` already holds the client row,
so this follows the lock order.

**17. `portal_token_account_offer(p_token_hash text) returns jsonb`**:
definer, `service_role` only. For a live token: `{ available boolean,
reason ('off' | 'no_client' | 'no_email' | 'ok'), email_masked }`;
`P0002` otherwise. Doesn't stamp `viewed_at`. The page hides the card
for a staff viewer using #141's `viewer_is_staff`.

**18. Closed reads** (D18): `revoke execute on function
public.portal_my_properties(), public.portal_my_jobs(),
public.portal_my_visits(date, date), public.portal_my_invoices(),
public.portal_invoice_lines(uuid), public.portal_my_payments() from
authenticated, service_role`; `revoke execute on function
public.portal_my_clients(), public.portal_my_quotes(),
public.portal_quote_lines(uuid) from service_role`.

**19. `portal_my_clients` gains the company's currency.** `drop function
public.portal_my_clients()` and create it again with the same columns plus
`organization_currency text` (`organizations.currency`), same body
otherwise, `revoke … from public, anon, service_role`, `grant execute …
to authenticated`. Nothing calls it today (grep), so the changed return
type breaks no caller. This is how `customerAccount.quotes` and `.quote`
get each quote's company and currency (see Procedures).

### pgTAP

`supabase/tests/customer_accounts_test.sql` (dedicated fixtures, `_tap`
pattern, `@test.local` users, PR #139's rules): companies A and B (opted
in) and C (off); A has owner, admin, dispatcher, worker, a disabled
member and an invited member; customer users: confirmed with the
client's email (confirmed before the invitation), confirmed after the
invitation, confirmed with another email, unconfirmed; a staff member of B.

- Grants: the `_as` functions, preview and delivery are `service_role`
  only; `revoke_client_portal_access` and `portal_leave_client` are
  `authenticated` only; `anon` executes none; `authenticated` can't
  insert or delete `client_portal_users`, can't select `token_hash`,
  `requested_ip_hash` or `ip_hash`, can't write the new tables; the six
  closed reads aren't executable by `authenticated` or `service_role`.
- Switch: owner and admin as actor toggle it and an event appears;
  dispatcher, worker, B's owner, a customer → `P0002`.
- Staff invitation per role (dispatcher ok; worker, B's owner,
  non-member → `P0002`); company C → `55000`; no email → `55000`; the
  token's SHA-256 equals the stored hash.
- Quote-link invitation: live token ok and records session user, IP hash,
  user agent, same-network flag (true for a send-time IP hash, false for
  another, null with no IP hash and null when the quote's links have no
  `issued_ip_hash`); revoked token → `P0002`; client-less
  quote → `55000`; session user who is a member of A (any status) →
  `42501`; session user who is staff of B → ok.
- Budgets: a quote-link request doesn't revoke a live staff invitation; a
  fourth quote-link request in 24 h and a second within 2 minutes →
  `P0001` while staff invitations still go out.
- Accept: matching user confirmed before the invitation → linked with
  `granted_*`, `account_email`, event with IP hash; user confirmed after
  the invitation → `needs_password` and nothing written, then linked with
  `p_password_rotated`; dry run writes nothing; unconfirmed, other email,
  expired, revoked, accepted twice, client email changed since → `22023`;
  switched off → `55000`; disabled or invited member of A → `42501`; staff
  of B → linked; a second invitation for a linked user → `already_linked`.
- Reads (claims carry `iat`): a linked customer sees A's client, with
  A's currency, through `portal_my_clients` and non-draft quotes through
  `portal_my_quotes`, not B's or C's; after A switches off, nothing from
  A; on again, the same rows. With claims whose `iat` is a second before
  the link's `granted_at`, or with no `iat`, nothing (D23).
- Member trigger: the customer accepts a team invitation to A (through
  `accept_invitation`) → A links gone, event `became_team_member`; B links
  remain. In the other order (member first), portal acceptance → `42501`.
- Email trigger: changing a linked client's email logs the change with the
  actor, revokes live invitations and removes links (events); clearing
  the email to null does the same; a case-only or spaces-only change logs
  but removes nothing.
- Removal: dispatcher removes (event, live invitations revoked); worker →
  `P0002`; customer leaves their own link, not someone else's; deleting
  the customer's auth user logs `account_deleted` with the account email;
  deleting the client cascades links, invitations and events; deleting
  company A while it has linked customers succeeds, leaves no A rows in
  the three tables, and B's links and events are untouched.
- Events: `authenticated` and `service_role` can't insert, update or
  delete them.
- The three older files still pass (they insert as `postgres`), and so
  does PR #141's `quote_approval_guard_test.sql` with Commit 3's edit.

### Middleware

None new. Customer procedures use `protectedProcedure`, scoped by the
caller's portal links instead of an active org (Q9; ADR 0023). Staff
procedures use `requireOrgPermission`.

### Permissions

`src/integrations/organization/permissions.ts`: add
`managePortalAccess: (r) => r !== 'worker'` and
`manageCustomerAccounts: (r) => r === 'owner' || r === 'admin'`, each with
a comment naming the PR #142 key:

| Key                                  | Group   | What it allows                                              | A   | D   | W   | Today                        |
| ------------------------------------ | ------- | ----------------------------------------------------------- | --- | --- | --- | ---------------------------- |
| `clients.portal_access.view`         | Clients | See which customer accounts are linked, and their history   | ✓   | ✓   |     | `client_portal_users` select |
| `clients.portal_access.manage`       | Clients | Invite a client's email on file, remove an account's access | ✓   | ✓   |     | `managePortalAccess`         |
| `settings.customer_accounts.manage`✱ | Company | Turn customer accounts on or off                            | ✓   |     |     | `manageCustomerAccounts`     |

`clients.portal_access.view` requires `clients.view`;
`clients.portal_access.manage` requires `clients.portal_access.view`. ✱
dangerous (it lets outside people sign in).

### Trusted and server code

- `src/server/email-config.ts`: `resendConfig()` (D20).
- `src/server/trusted/auth-settings.ts` (new): `emailConfirmationRequired():
Promise<boolean>` reads `GET {VITE_SUPABASE_URL}/auth/v1/settings` with
  the publishable key, returns `mailer_autoconfirm === false`, caches 5
  minutes, returns `false` on any error (fail closed). Unit tests: on,
  off, missing field, network error.
- `src/server/customer-account-email.ts` (new): `accountInvitationMessage
({ organization, clientName, link, expiresAt, timezone, viaQuoteLink })`
  → `{ subject, text, html }` (escaped as the other senders), subject "Set
  up your {organization} customer account"; text says to sign in or create
  an account with this email address, that the link expires in 7 days,
  that only the latest link works, and (quote link) "someone with your
  quote link asked for this; if it wasn't you, ignore this email."
  `sendAccountInvitation(config, …)`: Resend POST with
  `Idempotency-Key: customer-account-<invitationId>`, 10 s timeout, never
  throws, returns `sent` | `failed`.
- `src/server/trusted/customer-accounts.ts` (new):
  - `setCustomerAccounts({ organizationId, actorUserId, enabled })`:
    enabling requires `emailConfirmationRequired()` (else
    `PRECONDITION_FAILED` "Turn on email confirmation for this project
    first"); then `set_customer_accounts_enabled_as`.
  - `issueStaffInvitation({ organizationId, clientId, actorUserId })` and
    `issueQuoteLinkInvitation({ quoteToken, audit })` (audit =
    `requestAudit()`): both require `emailConfirmationRequired()`, call
    the matching function, send the email to the returned address only,
    record delivery, and return `{ emailMasked, delivery }`. The raw token
    never leaves this module.
  - `previewInvitation(token)`.
  - `acceptInvitation({ token, userId, ipHash, userAgent, newPassword,
accessToken })`: requires `emailConfirmationRequired()`; dry run; if
    `needs_password` and no `newPassword`, returns `{ status:
'needs_password' }`; with one, `auth.admin.updateUserById(userId, {
password })`, then signs out the account's other sessions
    (`auth.admin.signOut(accessToken, 'others')`), then accepts with
    `p_password_rotated = true`. Returns `{ status: 'linked' |
'already_linked', organizationId, clientId }`.
  - Error mapping: `P0002` → "This link is no longer valid", `22023` →
    "This invitation is for {masked}. Sign in with that email address,
    confirm it, and open the link again.", `42501` → PR #141's team-account
    text, `55000`/`P0001` → their message, else generic. Tokens are
    validated with `/^[a-f0-9]{64}$/` before hashing.
- `src/server/trusted/quotes.ts`: `getAccountOffer(token)` calls
  `portal_token_account_offer`, parsed with a zod schema in
  `src/integrations/quotes/public.schemas.ts`.
- `src/integrations/quotes/public.functions.ts`: `accountOffer` and
  `requestAccountInvite` through `publicQuoteRequest`, passing
  `requestAudit()` (spans `quote.public.account_offer` /
  `quote.public.account_invite`).
- `src/integrations/customer-accounts/join.functions.ts` (new):
  `previewJoin` (public, token) only; accepting goes through tRPC.
- `src/server/quote-email.ts` `quoteEmailMessage` gains `accountsEnabled`
  (D21).
- `src/lib/safe-redirect.ts` (new, or the request-alerts file if merged
  first, D15): `accountRedirect(value: unknown): string | null` for
  `/account` paths, beside request-alerts' `safeRedirectPath` for every
  other app path, and a `signInTarget({ redirect, hasMembership,
hasPortalCompanies })` that applies D15's landing rule, so it is
  unit-tested without rendering. `accountRedirect` runs only on a value
  `safeRedirectPath` accepted. Unit tests: `//evil`, `/account/../x`,
  `/account/./x`, `/account/%2e%2e/x`, `/account/%2E%2E/x`, `/accounting`
  (an ordinary app path, not an `/account` one), `%2F` and `%2f`, `%5c`
  and `%5C`, backslash, scheme, `/account/join?token=…` accepted; and the landing
  table (member with and without a redirect; no membership with an
  `/account` redirect, with a `/requests…` redirect (dropped), with and
  without portal companies).

### Procedures

Customer procedures (`src/integrations/trpc/customer-account.ts`, router
key `customerAccount`, all `protectedProcedure`, reads via `ctx.supabase`):

| Procedure                          | Input                            | Output                                                                                                                        | Who                          |
| ---------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `customerAccount.summary`          | none                             | `{ companies: [{ organizationId, name, currency, clients: [{ id, name }] }] }`                                                | any signed-in user           |
| `customerAccount.quotes`           | `{ organizationId?, clientId? }` | `portal_my_quotes` rows plus `organizationId`, `organizationName`, `currency`, `clientName`, filtered to the input when given | same                         |
| `customerAccount.quote`            | `{ quoteId }`                    | the same header + lines from `portal_quote_lines`; NOT_FOUND if absent                                                        | same                         |
| `customerAccount.acceptInvitation` | `{ token, newPassword? }` (8–72) | `{ status, organizationId?, clientId? }`                                                                                      | same (trusted, D6, D23)      |
| `customerAccount.leave`            | `{ organizationId, clientId }`   | `{ ok }`                                                                                                                      | same (`portal_leave_client`) |

Staff procedures:

| Procedure                       | Input                                           | Output                                                                                                                 | Roles                                           |
| ------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `clients.portalAccess.list`     | `{ organizationId, clientId }`                  | `{ enabled, accounts: [{ userId, accountEmail, grantedAt, grantedVia, grantedBy }], invitations, events (latest 20) }` | owner, admin, dispatcher (`managePortalAccess`) |
| `clients.portalAccess.invite`   | `{ organizationId, clientId }`                  | `{ emailMasked, delivery }`                                                                                            | same (trusted, actor = `ctx.user.id`); Q2       |
| `clients.portalAccess.revoke`   | `{ organizationId, clientId, userId, reason? }` | `{ ok }`                                                                                                               | same (`ctx.supabase`)                           |
| `settings.customerAccounts.get` | `{ organizationId }`                            | `{ enabled, enabledAt, enabledBy (name), linkedAccounts, emailConfirmationOn }`                                        | owner, admin (`manageCustomerAccounts`)         |
| `settings.customerAccounts.set` | `{ organizationId, enabled }`                   | same as get                                                                                                            | same (trusted, actor = `ctx.user.id`)           |

- **Company and currency of a customer's quote**: `portal_my_quotes` has
  only `client_id`, so `summary`, `quotes` and `quote` call
  `portal_my_clients` (Schema 19: `client_id → organization_id,
organization_name, display_name, organization_currency`) and
  `portal_my_quotes` on `ctx.supabase`, and join them on `client_id`
  (client ids are uuids, unique across companies). A quote whose client
  isn't in the client list (a link removed between the two calls) is
  dropped. Amounts are formatted with that company's currency.
- Every staff query filters by `ctx.organizationId` as well as RLS.
- Procedure tests: per role (owner, admin, dispatcher, worker), non-member
  and portal-only user rejected on staff procedures; cross-tenant (A's
  staff can't list, invite or revoke for B's client; the RPC gets only the
  active org id); multi-org (user in A and B with B active acts on B);
  customer procedures: a user with no links or a staff-only user gets
  empty lists; `acceptInvitation` passes `ctx.user.id`, the IP hash and
  the truncated user agent, never an id from input; with `needs_password`
  and no password it changes nothing; with a password it updates the
  password and signs out other sessions before linking, and links nothing
  if either fails; `set` refuses to enable when confirmation is off;
  errors map as above; `quote` with another customer's id → NOT_FOUND;
  `quotes` for a customer of two companies with different currencies
  returns each quote with its own company's id and currency, and drops a
  quote whose client is missing from `portal_my_clients`.

### Routes and UI

While the switch is off, nothing new renders anywhere except the Settings
tab (acceptance criterion 1).

| Route                      | Screen                     | States                                                                                                                                                                                                                                                                                               |
| -------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/q/$token`                | Create an account card     | not rendered (off, staff viewer); "Accept this quote to create an account" (no client); no email on file; ready; sending; sent to {masked}; rate limited; failed                                                                                                                                     |
| `/account/join`            | Join a company             | loading; invalid or expired; signed out (sign in / create account with a password, email not prefilled); check your email (with "If you already have an account with this address, sign in instead"); signed in with another email; set your password to finish (D23); linking; linked; team refusal |
| `/auth/callback`           | (existing) confirm account | `kind=account` → `/account/join?token=…`; `kind=account` failure: "Your email may be confirmed. Sign in with the password you chose" → `/sign-in?redirect=/account/join?token=…`; the team-invitation flow (no `kind`) unchanged                                                                     |
| `/sign-in`                 | (existing)                 | `?redirect=` per D15; routing per D15                                                                                                                                                                                                                                                                |
| `/account`                 | Your accounts              | loading; no companies; populated: one section per company, its clients and quotes (status, total, date); Leave                                                                                                                                                                                       |
| `/account/quotes/$quoteId` | Quote (read only)          | loading; not found; populated                                                                                                                                                                                                                                                                        |
| `/clients` (drawer)        | Customer account panel     | not rendered while off; no email on file; no accounts; accounts list; invitation pending; invite sent; remove confirm                                                                                                                                                                                |
| `/settings`                | Customer accounts tab      | off; off and email confirmation off (switch disabled, explains why); on (since {date} by {name}, N linked accounts); confirm dialogs on enabling and disabling                                                                                                                                       |

- **`AccountOfferCard`**: "See all your quotes from {organization} in one
  place. We'll email a link to {masked} to set up your account." Button
  **Create an account**. After sending: "Check {masked} for a link. It
  expires in 7 days."
- **`JoinAccount`**: "{organization} invited you"; "Sign in or create an
  account with {masked}." **Create an account** takes the email and a
  password the customer picks (8–72, entered twice; D23 option b) and
  signs up with `emailRedirectTo:
${origin}/auth/callback?kind=account&token=…` and the
  `accept-invite.tsx` origin allowlist. Then "Check your email: we sent a
  confirmation link to {masked}. If you already have an account with this
  address, sign in instead." with a **Sign in** button. After
  confirmation, when the server answers `needs_password`: "Set your
  password to finish. To keep your account safe, set your password once
  more. You can use the one you just chose." After `linked`, it calls
  `refreshSession()` and goes to `/account`. Signed in with another
  email: "You're signed in as {email}. This invitation is for {masked}."
  with Sign out.
- **`AccountLayout`** (`src/routes/account.tsx`): slim header, the
  signed-in email, **Sign out**, **Go to your team** when the user also has
  memberships. Client-only guard → `/sign-in?redirect=/account…`.
- **`CustomerAccountPanel`** (client drawer, only while on): each
  account's email, "Linked {date} · invited by {name}" or "· from the quote
  link", **Remove access** (confirm), **Invite to customer account** (Q2),
  and the latest events, including email changes and removals.
- **Settings → Customer accounts** tab (owner/admin): switch with confirm
  dialogs. Enabling: "Customers can create an account from their quote
  email and see their quotes. Your team can't be customers of this
  company." Disabling: "Customers can't see this company until you turn it
  back on. Their links are kept."
- **Header**: **Customer accounts** menu item when `customerAccount.summary`
  has companies. **`PageShell`**: the "no organization" redirect goes to
  `/account` when it has companies.
- Stories with `play` tests: `AccountOfferCard`, `JoinAccount` (each
  state), `AccountHome`, `AccountQuote`, `CustomerAccountPanel` (each
  state, remove confirm), `CustomerAccountsSettings` (confirm dialogs,
  confirmation-off state), a `ClientDrawer` story with the switch off
  asserting no panel, and the `/auth/callback` page's `kind=account`
  failure state (its sign-in link carries the `/account/join` redirect).

### Docs

- `docs/database/tables/clients.md`: `client_portal_users` columns and
  write rules; `client_portal_invitations`; `client_portal_events`; the
  functions, triggers and grants; opt-in and member rules in
  `portal_clients()`; the email trigger; `portal_my_properties` closed.
- `docs/database/tables/tenancy.md`: the two `organizations` columns and
  the membership trigger.
- `docs/database/tables/quotes.md`, `jobs-visits.md`, `billing.md`: the
  closed reads (D18), and that `portal_my_payments` has no draft filter
  (fixed in part 3).
- `docs/database/erd.md`, `docs/database/README.md` (domain table, a
  Conventions note pointing to ADR 0023).
- `docs/database/decisions/0023-customer-accounts.md` and its index row:
  opt-in per company as a stamped column rather than a settings key (no
  record, jsonb parsing in every check); email-on-file plus
  confirmed-email proof and its Confirm-email precondition; the password
  guard (own password at sign-up, set again when confirmed during the
  invitation, other sessions signed out, links ignored by access tokens
  issued before them) and its residual; links written only by functions; customer writes through trusted
  code with an explicit user id (extends ADR 0019); customer procedures
  scoped by portal links instead of an active org; staff can't be
  customers of their own company; client email changes remove links;
  dormant links when off.

### Acceptance criteria

1. With the switch off (default), nothing new appears on `/q`, in the
   client drawer or in the quote email; the Settings tab is the only new
   screen; invitations can't be created or accepted; `portal_*` reads
   return nothing for that company.
2. Only owner and admin can turn it on or off, and only while email
   confirmation is on for the project; each change is recorded with who
   and when.
3. An invitation goes only to the client's email on file; nobody can type
   the address; the per-channel limits hold, and a quote-link request
   can't revoke a staff invitation.
4. A quote-link request is refused for a signed-in member of the company
   and records the session user, IP hash, user agent and same-network flag.
5. A link is created only when a Supabase-confirmed account whose email
   equals the invitation's and the client's current email accepts it;
   when the account was confirmed after the invitation was created, only
   after the customer sets a new password and other sessions are signed
   out. `granted_by`, `granted_via`, `invitation_id`, `account_email`, IP
   hash and user agent are recorded. An access token issued before the
   link doesn't see it.

   5a. A new customer picks their own password at sign-up (Q12, option b).
   One who confirms the email in another browser, or closes the tab
   before finishing, signs in with that password and is brought back to
   the invitation, which then finishes as in 5. No step leaves a customer
   with a password they never chose.

6. Every change of a client's email is recorded with who and when; a real
   change revokes live invitations and removes links, each recorded.
7. No member of a company (any role or status) can be linked to, or keep a
   link to, that company's clients, including when both happen at once.
8. One login can be linked to clients of several companies and sees each
   company only while it is opted in.
9. Staff with the permission see linked accounts and history, invite (Q2)
   and remove access; workers can't; the customer can leave a client;
   every removal is logged, including an account deletion.
10. A linked customer calling PostgREST directly can read only their
    clients, non-draft quotes and quote lines; the six closed reads and
    `approve_quote`/`decline_quote` are not executable.
11. `/account` paths meet the customer-accounts D15 rule; all other app
    paths go through the shared `safeRedirectPath`. (`safeRedirectPath`
    rejects `%2f` and `%5c` in any case and `.`/`..` segments, plain or
    `%2e`-encoded; an `/account` path must pass it too.) After sign-in,
    once both PRs have merged: a valid `/account` redirect wins; a valid
    other redirect wins for a user with an active membership; for a user
    with none, D15's routing wins (`/account` when they have portal
    companies, else `/dashboard` and from there `/onboarding`); with no
    valid redirect a member lands on `/dashboard`.
12. `authenticated` can't write `client_portal_users`,
    `client_portal_invitations` or `client_portal_events`, and can't read
    any token hash or IP hash.
13. pgTAP, procedure tests, stories, lint, prettier and tsc pass; advisors
    show no new warning beyond the documented definer functions.

## Commits

Order of work: PR #144 (flatten) merges first, then PR #141 (expand PR)
merges and deploys, then this part's branch is updated from `main` and
built. The migration is a later file after #144's 15 files and #141's
migration.

1. `Add customer accounts plan` (planner): this file, with the audit
   revisions.
2. `Add customer accounts migration and database tests` (main agent):
   migration, `customer_accounts_test.sql`, `docs/database` changes, ADR
   0023 (or the next free number on `main` then; see Verified facts).
   Main agent only: compare `list_migrations` with `supabase/migrations/`
   (the remote already has #144's flattened history), `apply_migration`
   named `customer_accounts`, rename, run the pgTAP files listed under
   Verify, run the advisors.
3. `Update the approval guard test for closed portal-access writes` (main
   agent, same push as step 2, before the pgTAP run): edit PR #141's
   `supabase/tests/quote_approval_guard_test.sql` (on `main` by then),
   section "A company's members can't be its portal customers" (lines
   415–450 on `origin/feat/quote-approval-guard`), because
   `authenticated` can no longer insert into `client_portal_users`:
   - the six per-actor `throws_ok` cases (owner, admin, dispatcher adding
     themselves; admin adding a worker; dispatcher adding a disabled
     member; owner adding an invited member) run as `service_role`
     (`set_config('role', 'service_role', true)`), keep the same targets,
     `42501` and the member-trigger message, and their descriptions say
     "the service role can't add {an owner, …}";
   - "staff can still add someone outside the company" becomes a
     `throws_ok` as the dispatcher (`authenticated`): `42501`, `permission
denied for table client_portal_users`, "staff can't add portal access
     directly";
   - the row for the outsider (`…ad1`) is then inserted as `service_role`
     with a `lives_ok` ("the service role adds someone outside the
     company"), because the update case at lines 447–450 relies on it;
   - "a member of another company can be a portal customer here" runs as
     `service_role`;
   - the existing `service_role` and update cases stay as they are.
     The file then prints only `ok` lines. If #141 hasn't merged when this
     branch is built, the build stops (it is a hard dependency).
4. `Add pending types for customer accounts` (main agent; D26, Q13): while
   #126 is open, add this migration's tables, columns, enums and functions
   to `src/types/database-pending.ts` (#141's pattern). After #126 merges
   (and `main` is merged in): `pnpm db:types` inside `devenv shell`, after
   the workflow's migration check, and delete those pending entries.
5. `Add customer account invitations and linking` (implementer): email
   config and sender, auth-settings check, trusted module, public server
   functions, redirect helper, `customerAccount` router,
   `clients.portalAccess`, `settings.customerAccounts`, permissions, unit
   and procedure tests.
6. `Add customer account pages and staff panel` (implementer): routes,
   components, header and `PageShell` routing, sign-in redirect, callback
   `kind` (with its failure copy), stories with play tests.
7. `Regenerate database messages` (implementer, if PR #140 has merged):
   `pnpm db:messages`.
8. `Record customer account screens` (main agent, after the running-app
   check): `docs/customer-accounts/ui.md`, shots, `docs/quotes/ui.md`,
   `docs/settings/ui.md`, `docs/design/README.md` row.
9. `Update docs held by PR #126 for customer accounts` (main agent, in this
   PR only if #126 merged first, after merging `main` in; otherwise a
   tracked follow-up issue opened when this PR merges and a small docs PR
   after #126): `docs/database/rls.md` (policy matrix row for
   `client_portal_users` "S; writes through functions"; the two new
   tables; accepted advisor findings for `revoke_client_portal_access`,
   `portal_leave_client`, `portal_my_clients` (recreated), the
   `service_role` `_as` functions and the triggers; portal user row);
   `docs/database/decisions/0009*` "Amended by 0023";
   `docs/design/decisions.md` (the user's opt-in decision and the answers
   to the open questions); `CLAUDE.md` Project state (one line on customer
   accounts and the tenancy exception). **For the security gate**: when
   #126 is still open at review, the dispatch tells the `security` agent
   that the `rls.md` accepted-advisor entries for this PR's definer
   functions are deferred to that follow-up because `rls.md` belongs to
   #126, and lists them, so their absence isn't read as an undocumented
   definer function.
10. `Mark the customer accounts plan implemented` (main agent): status
    `implemented` in this file; the Definition of done in the PR body.

## Unhappy paths

- **Customer opens the invitation email in another browser**: the join
  page shows sign-in; after sign-in the link is accepted there.
- **Confirmation link opened in another browser, or the original tab
  closed** (D23, option b): Supabase confirms the email, but nobody is
  signed in there. `/auth/callback?kind=account` shows "Your email may be
  confirmed. Sign in with the password you chose" and links to
  `/sign-in?redirect=/account/join?token=…`; after sign-in the join page
  asks the customer to set their password once more (confirmed during the
  invitation) and links. Nothing leaves them with an unknown password.
- **Address already has a confirmed account** (the customer forgot): the
  sign-up sends nothing (`signup.go`), and the "check your email" step
  says "If you already have an account with this address, sign in
  instead".
- **Address pre-registered by someone else, then confirmed in another
  browser**: the customer's own password was discarded by Supabase, so
  sign-in fails; the page says the email or password is wrong. Residual
  until a password reset exists (follow-up issue); nothing is linked or
  shown to the other person, who has no invitation token.
- **Session lost between confirmation and "Set your password"**: sign in
  again with the chosen password and reopen the link; the step repeats.
- **Signed in as another user**: the join page says which (masked) email
  the invitation is for and offers Sign out; nothing is linked.
- **Unconfirmed account**: `22023` maps to "confirm your email first"; the
  page offers to resend the confirmation (Supabase `resend`, `signup`).
- **Someone signed the address up first** (D23): the customer's sign-up
  doesn't change that account's password, but confirmation then happens
  after the invitation, so acceptance asks for a new password, signs out
  every other session, and only then links; access tokens the other
  person already holds don't see the link (`iat` rule).
- **Password update or sign-out fails**: nothing is linked; the page says
  to try again.
- **Email confirmation turned off later**: invitations and acceptance are
  refused ("Customer accounts are unavailable right now"); existing links
  keep working (they were proven while it was on); the Settings tab shows
  the warning.
- **Invitation expired, revoked or superseded**: "This link is no longer
  valid. Ask for a new one from your quote, or contact {organization}."
- **Company switched off between sending and accepting**: refused; nothing
  linked.
- **Client's email changed after sending**: invitations revoked by the
  trigger; acceptance refused; staff can invite the new address.
- **Client's email changed after linking** (including cleared to none):
  links removed and recorded; the customer gets a new invitation at the
  new address.
- **Client's email changed while a customer is accepting**: the
  acceptance holds the client row `for share`, so the two run one after
  the other: either the acceptance sees the new address and is refused,
  or it commits first and the email trigger then revokes the invitation
  and removes the new link (lock order, Schema).
- **Already linked**: success, `already_linked`; the page says so.
- **Member of the company accepts, or joins the team at the same moment**:
  `42501`, or the trigger removes the link (advisory lock, D10).
- **Email provider down or not configured**: the invitation stays
  `failed` (or `pending` on a crash); the card says it couldn't send; a
  later request supersedes it (within budget). Staff get
  `PRECONDITION_FAILED` when not configured.
- **Abuse of the quote card** (repeated clicks, a forwarded link): mail
  only goes to the address on file, at most 3 per client per day on that
  channel; staff invitations are unaffected.
- **Client archived**: hidden from the account (existing rule); invitations
  refused; links kept for if it is restored.
- **Client or company deleted**: links, invitations and events cascade;
  the removal logger skips its event when the client or organization row
  is gone, so the delete isn't aborted.
- **Customer's login deleted**: the link cascades and the trigger logs
  `account_deleted` with the account email.
- **Concurrent invitations**: the client row lock serializes them; the
  partial unique index keeps one live invitation per channel.
- **Staff in a second, non-member account with the client's mailbox**: the
  residual risk, as in PR #141; the audit shows the account email, the
  channel, the inviter or `/q` session, and the same-network flag.
- **Session expires on an account page**: tRPC `UNAUTHORIZED` sends the
  user to `/sign-in?redirect=…`.

## Out of scope

- Accepting or declining in the account (part 2's plan); visits, jobs,
  invoices, payments and properties in the account (part 3's plan).
- Customers editing their profile, email or password inside the account,
  and deleting their login.
- A password reset or emailed sign-in link (Q12 option a). The app has
  none; a follow-up issue covers it, and with it the pre-registered,
  other-browser residual in D23.
- Paying invoices online, invoice PDFs; quote conversation inside the
  account; requesting new work from the account (D24).
- Notifications to staff when a customer links.
- Moving quote and team-invitation senders onto `resendConfig()`.
- The first-password behaviour on sign-ups outside this flow (plain
  `/sign-up`, team invitations); reported to the user as a separate risk.
- Custom per-company permission bundles (PR #142).

## Dependencies not to add

None. `node:crypto`, pgcrypto, `@supabase/ssr`, Resend over `fetch`, and
the existing CRM and shadcn components cover it.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

The main agent also runs, through the Supabase MCP `execute_sql`,
`customer_accounts_test.sql` and every existing file that touches portal
users or quotes, by their names on `main` at build time (their #144 names
where #144 renamed them): `quote_conversation_test.sql`,
`r2_image_upload_test.sql`, `services_precipitation_test.sql`,
`quote_approval_guard_test.sql` **with Commit 3's edit**, and
`quote_send_test.sql` (`quote_send_merge_test.sql` before #144), each
printing only `ok` lines and a final `1..N`, and the security and
performance advisors.

## Verification

The Definition of done from the workflow, plus:

- Before the build (main agent): the TanStack Intent check
  (`pnpm dlx @tanstack/intent@latest list`, loading any matching skill);
  the user's answer to Q10 is applied (by the user). If confirmation is
  still off, the running-app check below expects the switch to refuse.
  (Postgres 17.6 and the `mailer_autoconfirm` field are verified; no
  build-time check.)
- Running app (`pnpm dev`), in a dedicated test org (never
  `absolute-demo`), as the seeded owner: before turning anything on,
  confirm `/q`, the client drawer and a sent quote email show nothing new.
  Turn the switch on; send a quote to a test client with a `@test.local`
  address; open the `/q` link and request an account. The main agent mints
  a token directly with `create_client_portal_invitation_as` through
  `execute_sql` (the email goes nowhere real), creates a confirmed customer
  user with the admin API, opens `/account/join?token=…`, signs in, links,
  and checks `/account` and the quote page. Repeat with a user confirmed
  after the invitation and check the password step.
- **Other-browser confirmation (D23, option b)**: on the join page, sign
  up a new `@test.local` address with a password; confirm it outside the
  browser (admin API `updateUserById(id, { email_confirm: true })`, which
  is what opening the link elsewhere leaves behind); open
  `/auth/callback?kind=account&token=…` without a code and check the
  failure copy and its sign-in link; sign in with the chosen password,
  land back on the join page, set the password, link, and check that the
  old password no longer works and the new one does.
- **Auth redirect allowlist**: the sign-up from the join page sends a
  confirmation whose link returns to
  `/auth/callback?kind=account&token=…` on `localhost:3000` (and, in the
  PR body, a note to check the production URL in the Supabase redirect
  list before enabling it for a company).
- As the owner, confirm the drawer panel shows the account and its source;
  change the client's email and confirm the link is gone with an event;
  re-link, remove it, and confirm `/account` is empty.
- Turn the switch off and confirm the card, panel and account data
  disappear; on again restores them.
- Shots of each screen and state go to `docs/customer-accounts/shots/`.

## Coordination with open work

- **Dependency order: #144, then #141, then this part.**
- **PR #144** (`db/flatten-migrations`): folds `main`'s migrations into 15
  domain files and renames five pgTAP files (`quote_send_merge_test.sql`
  → `quote_send_test.sql` is the one this plan runs). The hosted history
  is already flattened (its repair ran 2026-12-11; the planner's SELECT
  shows the 15 versions plus #126's and #137's). This migration is a later
  file after #144's; file references in this plan are to `main` today and
  map to #144's domain files. #144 also adds ADR 0019, which #141 claims
  too, so this plan's 0023 may move (Verified facts).
- **PR #141** (`feat/quote-approval-guard`): hard dependency (its
  `requestAudit()`, `viewer_is_staff`, member trigger, revoked
  `approve_quote`/`decline_quote`, `src/types/database-pending.ts`). This
  part starts after its expand PR merges and deploys; it doesn't need
  #141's contract PR. Commit 3 edits its `quote_approval_guard_test.sql`,
  whose staff-insert cases this part's revoke breaks; #141's author is
  told.
- **PR #142** (`feat/access-control`): add the three keys above to its
  catalog and mapping table. If #142's phase 3 lands first, this
  migration uses `private.has_permission` and #142's actor-taking variant
  (D22); if this lands first, #142 rewires `can_manage_portal_access`,
  `member_can_manage_portal_access` and the role check in
  `set_customer_accounts_enabled_as`, and **must not recreate** the
  dropped "Office staff can grant/revoke portal access" policies on
  `client_portal_users` (this migration drops them by name with `if
exists`, so either order ends with them gone).
- **PR #140** (`fix/db-error-allowlist`): `pnpm db:messages` after the
  migration.
- **PR #139** (`chore/ci-database-tests`): the pgTAP file follows its
  rules.
- **PR #137** (`db/invite-confirmed-email`): reuses its rule and wording;
  the membership trigger (with the advisory lock) fires inside its
  `accept_invitation` without changing it. Its protection also depends on
  Q10.
- **PR #143** (`fix/captcha-fail-closed`): no change here to
  `src/server/trusted/portal.ts`. No captcha on the account card (fixed
  recipient and per-channel budgets).
- **`feat/request-alerts`**: shares `src/server/email-config.ts` (D20 here;
  its plan cites it as D20, same contract), the `/sign-in` return-path
  helper in `src/lib/safe-redirect.ts` with the merged rule worded the
  same in both plans (D15, criterion 11), and the ADR numbering (0022
  there, 0023 here).
- **PR #126**: file list respected; `src/types/database.ts` regenerated
  only after it merges (D26, Q13); Commits step 9, with the rls.md
  accepted-advisor entries tracked as an issue if #126 is still open, and
  the security agent told they are deferred (Commits step 9).
- **Wave-1 `db/access-hardening`** (planned, no branch): its T-02 item is
  covered by D7 here and PR #141.

## Audit log

### Round 1 (`plan-auditor`): needs-changes

| #   | Blocking finding (recurring?)                                                                                                                                                                                                          | Resolution                                                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The plan said no open question blocks the build at 80% while D4, D9, D13, D20, the split and the roles change what users get; the issue comment's question (what an account shows, offered or required) wasn't asked. (no)             | Fixed: eleven outcome-changing choices are now Open questions with recommendations, Q1 is the issue comment's question, the plan says it can't be approved until they're answered, and confidence is 60%.                                                                                                                                |
| 2   | Ownership rests on `clients.email`, which any office user can rewrite (`20261002014330_clients_properties.sql`:61) with no record; the quote-link invitation records no staff identity. (no)                                           | Fixed: D14 and Schema 16 (trigger records every change; a real change revokes invitations and removes links; suspend vs remove is Q7); D3 and Schema 9 (quote-link invitations record the `/q` session user, IP hash, user agent and same-network flag from `requestAudit()`, and refuse a session user who is a member of the company). |
| 3   | Part 1 creates real links, so linked customers could already call `portal_my_visits` (completion notes), `portal_my_invoices`, `portal_invoice_lines`, `portal_my_payments`, `portal_my_properties` (access notes) via PostgREST. (no) | Fixed: D18 and Schema 18 revoke them (and `portal_my_jobs`) in part 1; part 3 reopens them with the columns Q5 picks and a draft filter on payments. The missing draft filter on `portal_my_payments` is noted (unreachable today because of `guard_payment_invoice` and no return to draft).                                            |
| 4   | Acceptance criterion 1 ("nothing new … in the client drawer" while off) contradicts the drawer panel's off state. (no)                                                                                                                 | Fixed: nothing renders while off; the Settings tab alone mentions it. The UI table, the stories (a drawer story asserting no panel) and Verification (check before turning on) agree.                                                                                                                                                    |
| 5   | One plan for three PRs can't satisfy merge condition 5 without marking unbuilt work implemented. (no)                                                                                                                                  | Fixed: this file is part 1's plan only; parts 2 and 3 moved to `customer-accounts-approval.md` and `customer-accounts-history.md` (drafts, audited and approved before their PRs). Commits are numbered per the template, ending with the status change.                                                                                 |

- **Unresolved, pre-registration**: GoTrue's handling of `signUp` on an
  existing unconfirmed email could not be read from the primary source (no
  GitHub access to `supabase/auth` in this session); a secondary source
  quoting `signup.go` and a user report say the first password is kept.
  Guarded either way by D23 (new password and other sessions signed out
  when the account was confirmed after the invitation was created), which
  is wider than the suggested "created before, confirmed after" rule
  because it also covers a sign-up made after the invitation was sent.
- **Unresolved, Confirm email**: the coordinator's live check suggests
  hosted "Confirm email" is off. Recorded as a blocking precondition (D2:
  the switch refuses to turn on, invitations and acceptance fail closed)
  and as Q10.
- **Non-blocking, adopted**: composite FKs with `on delete set null (col)`
  (D25); a per-user advisory lock shared with the membership trigger that
  runs inside `accept_invitation` (D10, Schema 14); separate invitation
  budgets per channel (D12); PR #142 merge order and "don't recreate the
  dropped policies" (D22, Coordination); the tenancy exception as Q9;
  the rls.md accepted-advisor follow-up tracked (Commits 8); audit events
  for cascaded deletes (after-delete trigger, D8); masking consistent with
  the join page (D19: no full address in the preview, no prefill);
  `/sign-in?redirect=` exact `/account` or `/account/` prefix through the
  router, shared with the request-alerts plan (D15); access notes as Q5
  with completion notes; the TanStack Intent check as a pre-build step;
  ADR 0023's line on the stamped column vs the settings key; the auth
  redirect allowlist as a running-app check.
- **Corrected facts**: `approve_quote`/`decline_quote` were replaced in
  `20261018204500_quote_request_link_and_share_tokens.sql` (the plan said
  never changed); the "confirmation is on" inference from live data is
  replaced by the coordinator's evidence that it is probably off.
- **Pre-existing**: `portal_my_payments` has no draft-invoice filter;
  first-password behaviour applies to every sign-up in the app (reported
  to the user, out of scope here).

### Round 2 (`plan-auditor`): needs-changes

| #   | Blocking finding (recurring?)                                                                                                                                                                                                                                                                                                 | Resolution (fixed / rejected: reason / escalated)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | D23 (round 1) signed new customers up with a hidden random password, so a customer who confirmed the email in another browser, or lost the session before "Choose a password", was left confirmed with a password nobody knows; the app has no reset or recovery route and `/auth/callback` is PKCE (same browser only). (no) | Fixed in the plan, choice escalated to the user as Q12 with options (a) emailed sign-in link or reset flow in this part, (b) customer picks their own password at sign-up and D23's guard asks for a new one when it applies, (c) a confirmation link that works in any browser (token-hash template + `verifyOtp`). The plan builds the recommended (b): D23's steps, the callback's `kind=account` failure copy and sign-in link back to the invitation, Unhappy paths (other browser, closed tab, lost session, already-confirmed address, pre-registered address), criterion 5a, a "Tests for option b" list in D23, stories, and a running-app other-browser check. The pre-registered, other-browser case is a recorded residual until a reset flow exists (Out of scope; no data leaks). |
| 2   | Revoking INSERT on `client_portal_users` from `authenticated` breaks eight assertions in PR #141's `supabase/tests/quote_approval_guard_test.sql` (lines 415–450 on `origin/feat/quote-approval-guard`), and the update case at 447–450 loses its row. (no)                                                                   | Fixed: Commit 3 edits that file (checked against the branch): the six member-trigger cases run as `service_role` with the same targets and message; "staff can still add someone outside the company" becomes a `throws_ok` (`42501`, permission denied) as the dispatcher; the outsider's row is then inserted as `service_role` so the update case keeps its row; "a member of another company can be a portal customer here" runs as `service_role`. The file uses `no_plan()`, so no count changes. The file is in the Verify list "with Commit 3's edit", and the pgTAP section says so.                                                                                                                                                                                                   |
| 3   | The redirect contract with the request-alerts plan wasn't the merged rule: criterion 11 and D15 said "must meet D15's rule" and described `safeRedirectPath` as rejecting only `..`, and which redirect wins after sign-in differed from `origin/feat/request-alerts`. (no)                                                   | Fixed: D15 and criterion 11 now carry the merged rule word for word ("`/account` paths meet the customer-accounts D15 rule; all other app paths go through the shared `safeRedirectPath`."), `safeRedirectPath` is described as request alerts defines it (`%2f`/`%5c` any case, `.`/`..` plain or `%2e`-encoded), an `/account` path must pass both checks, and the order after sign-in matches request alerts: a valid `/account` redirect wins; a valid other redirect wins for users with an active membership; for users with none, D15's routing wins. Unit tests add `/account/./x` and `%2E%2E`.                                                                                                                                                                                        |

- **Non-blocking, adopted**: PR #144 in Coordination and the dependency
  order #144, then #141, then this part (Commits, Assumptions); pgTAP
  files named "or their #144 names" (Verify); the live history recorded as
  already flattened (15 versions `20261210160001`…`20261210160015`, plus
  `20261210165505` and `20261211142218`); ADR 0023 may move because #141
  and #144 both claim 0019 (Verified facts, Commit 2); D14 tests
  `lower(btrim(old.email)) is distinct from lower(btrim(new.email))`, with
  a pgTAP case for clearing the email to null; the email trigger vs
  acceptance race is closed by locking (acceptance takes the client row
  `for share` before it checks the email; Lock order); the after-delete
  logger also skips when the organization row is gone, with a pgTAP case
  deleting a company that has linked customers (D8, Schema 4, pgTAP); the
  access-token residual is closed by ignoring links for JWTs whose `iat`
  is before `granted_at` (D23, Schema 6), with the same-second residual
  recorded; `requested_same_network` is null when either hash is missing,
  like #141's `approval_same_network` (D3, Schema 9, pgTAP); the join
  page's "If you already have an account with this address, sign in
  instead" (D23, UI); `portal_my_clients` gains the company's currency so
  `customerAccount.quotes` gets `organization_id` and `currency` by
  joining on `client_id` (Schema 19, Procedures); D2's
  `mailer_autoconfirm` field (`internal/api/settings.go`) and the
  pre-registration behaviour (`internal/api/signup.go` keeps the existing
  unconfirmed user) are marked verified from the primary source, which
  settles round 1's unresolved item; Postgres 17.6, so the build-time
  check for `on delete set null (col)` is dropped (D25); in
  `customer-accounts-approval.md`, D1 now takes the customer's optional
  line selections (as #141's `portal_token_accept_quote` does) and sets
  `approval_staff_session`; the email-config cross-reference is D20 in
  both plans (request alerts at `749f6e7`); the `rls.md` accepted-advisor
  entries are deferred to the #126 follow-up and the `security` agent is
  told so (Commits step 9); generated types follow #141's pending-types
  pattern until #126 merges, as a user question (D26, Q13); and whether to
  turn on "Confirm email" before this part deploys is the user's question
  (Q10).
- **Unresolved**: none new. The open questions (Q1–Q13) wait on the user.

## Scope-change log

_None._
