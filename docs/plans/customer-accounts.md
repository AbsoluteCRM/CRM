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
- **Confidence**: 60%. The core rests on the user's answer ("Yes, but
  disabled and opt-in") and on the hard requirements PR #141 hands over,
  and the facts below were checked in the repo and the open branches. But
  eleven questions that change what customers, staff or companies get are
  still open (see [Open questions](#open-questions)), the ownership proof
  depends on a project setting that the live data suggests is off
  (Q10), and the plan builds on PR #141, which is not merged. **This plan
  can't be approved until the open questions are answered.**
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

- `client_portal_users` has columns `organization_id, client_id, user_id,
created_at`; PK `(organization_id, client_id, user_id)`; index
  `(user_id)`; RLS select, insert and delete for owner/admin/dispatcher;
  column INSERT grant on the three ids
  (`20261002014330_clients_properties.sql`:154–166, 236–244). Live: 0 rows
  (planner's SELECT, 2026-12-11). No app code writes it; three pgTAP files
  insert fixture rows as `postgres` (`quote_conversation_test.sql`,
  `r2_image_upload_test.sql`, `services_precipitation_test.sql`).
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
- **Hosted "Confirm email" is probably off.** The coordinator checked the
  live project: 21 of 24 email users have `email_confirmed_at` within 2 s
  of `created_at` and no `confirmation_sent_at`, which is what auto-confirm
  produces. The user has been told. With it off, "confirmed" proves nothing
  about the mailbox, for #137 and for this plan alike (Q10).
- **Supabase sign-up on an existing unconfirmed email keeps the first
  password.** Not settled from the primary source: GitHub API access to
  `supabase/auth` is not enabled in this session. A secondary source
  quoting `internal/api/signup.go` (guardlayer.io, "Supabase signUp returns
  a user with the wrong password") shows the unconfirmed-duplicate branch
  resends the confirmation and does not update the user ("do not update
  the user because we can't be sure of their claimed identity"), and a
  user report in supabase discussion #29327 says the same. So a staff member
  who signs up the client's email first holds the password of the account
  the customer later confirms. D23 guards against it either way.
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
- `feat/request-alerts` (plan committed at `adabaf2`) adds
  `src/server/email-config.ts` with `resendConfig()`. The coordinator says
  its revision adds a general same-origin return path on `/sign-in`; the
  committed plan doesn't have it yet, so D15 states the shared contract.
- ADR numbers taken: 0017 (#140), 0018 (#139), 0019 (#141), 0020 (#142),
  0021 (bulk routing), 0022 (request alerts). This plan takes **0023**.
- Not checked by the planner: the Postgres version (D25 needs 15+ for
  `on delete set null (col)`), whether `GET /auth/v1/settings` reports
  `mailer_autoconfirm` (D2), the auth redirect allowlist entries, and the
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
  while auto-confirm is on or the read fails. If the build finds that
  endpoint doesn't report it, the build stops and the plan goes back to
  the user (no fallback that trusts a setting it can't read).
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
  #141 D7).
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
  client or company itself is deleted (its events go with it).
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
  `client_email_changed` event. When the address really changes (not only
  case or spaces) and the client has links or live invitations, it revokes
  the live invitations and **removes** the links (each logged, reason
  `client_email_changed`); the customer re-confirms by accepting a new
  invitation sent to the new address. Chosen over suspending, because a
  link suspended for an address it no longer matches can only be restored
  by a new acceptance anyway (D13), the event log already keeps the old
  link's history, and a suspended state would have to be honoured by every
  portal read and screen. Suspending would let the staff panel show
  "waiting for the customer to re-confirm" on the old row; the panel shows
  the removal event instead.
- **D15 Sign-in routing.** After sign-in, a user with no active membership
  but at least one portal link goes to `/account`; others to `/dashboard`.
  `PageShell`'s "no organization" redirect goes to `/account` for such a
  user. `/sign-in?redirect=` accepts only the exact path `/account` or a
  path starting with `/account/`, with no `//`, backslash, scheme or
  encoded slash, and no `..` segment, and navigates with the router
  (`navigate({ to })`), never `window.location`. Shared contract with the request-alerts plan's
  same-origin return path: whichever PR merges second reuses the first's
  validator (one helper, e.g. `src/lib/safe-redirect.ts`) and keeps the
  stricter rule for `/account`.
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
  (request alerts). If that hasn't merged, this PR adds the file with the
  same contract and whichever merges second keeps one copy.
- **D21 Quote email line**: when the company has opted in, the quote email
  adds "You can also create an account to see all your quotes in one
  place: open the quote and choose Create an account." No second link.
- **D22 Role literals in one place** (for PR #142): role checks call
  `private.can_manage_portal_access(org)` or
  `private.member_can_manage_portal_access(actor, org)`, and the switch's
  owner/admin check lives only in `set_customer_accounts_enabled_as`. If
  #142's phase 3 is on `main` when this migration is written, they call
  `private.has_permission` (and #142's actor-taking variant) instead.
- **D23 Password guard for accounts confirmed during the invitation.** If
  the account's `email_confirmed_at` is later than the invitation's
  `created_at`, the account became confirmed while this invitation was
  live, which is when a password chosen by someone who signed the address
  up first (before or after the invitation was sent) survives. Acceptance
  then requires the customer to choose a new password in the same step:
  trusted code checks the invitation (dry run), sets the password with the
  Auth admin API, signs out the account's other sessions, then links. To
  keep this to one password for a new customer, the join page's **Create
  an account** signs up with a random password the browser never shows,
  and asks for the real one after confirmation. A covering rule
  ("created before the invitation and confirmed after it") would miss a
  sign-up made after the invitation was sent, so this rule is wider.
- **D24 Requests are not shown** in the account (Q1); the public request
  page stays the way to ask for work.
- **D25 Composite foreign keys** that may be nulled use the column-list
  form, `on delete set null (quote_id)`, so the not-null
  `organization_id` in the same key isn't nulled (Postgres 15+).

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
10. **Turn on "Confirm email".** The live data suggests auto-confirm is on
    (Verified facts). The ownership proof, and PR #137's, rely on
    confirmation being required. Turn on Supabase Auth → Email → "Confirm email" before this part
    deploys? Recommended: yes, and keep the D2 check so the switch can't be
    turned on while it's off. Turning it on also makes new staff
    sign-ups confirm their email first.
11. **Roles.** Owner and admin turn the feature on or off; owner, admin and
    dispatcher see and manage individual access. Recommended: as stated
    (today's grant roles).

## Assumptions

| Assumption                                                                                                                                     | User-confirmed? |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| PR #141 (expand PR) merges and deploys before this part starts; its contract PR isn't needed for this part                                     | no              |
| `GET /auth/v1/settings` reports `mailer_autoconfirm` (D2; checked at build, else back to the user)                                             | no              |
| The project runs Postgres 15 or later (D25; checked at build)                                                                                  | no              |
| A staff member using a second, non-member account with the client's real mailbox is the residual risk, audited like #141's private-window case | no              |
| Sign-ups outside this flow (plain `/sign-up`, team invitations) keep GoTrue's first-password behaviour; D23 guards only this flow              | no              |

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
- [x] Types (`pnpm db:types`; regenerate only)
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
(regenerate only), `supabase/functions/upload-image/*`. Their updates are
the follow-up in Commits step 8.

## Changes

### Schema: migration `customer_accounts`

One file, `supabase/migrations/<timestamp>_customer_accounts.sql`,
timestamped after the newest migration on `main` (which includes PR
#141's), applied under the name `customer_accounts` and renamed to the
assigned version. Every new function: empty `search_path`, schema-qualified
names, `revoke … from public, anon, authenticated, service_role`, then the
grant listed. Every `raise` message is plain client-safe text (PR #140).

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
  logs `access_removed` unless the client row no longer exists (client or
  company deletion, whose events cascade). Reason, channel and actor come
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
- `private.portal_clients()`: `create or replace` to
  `select * from private.portal_clients_of((select auth.uid()))`, so the
  remaining `portal_*` reads pick up both rules unchanged.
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
agent and the same-network flag.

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
Takes `private.portal_user_lock(org, p_user_id)`, then locks the
invitation.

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
`can_manage_portal_access(org)` and the link exists. Sets the removal
setting (channel `staff`, reason ≤ 200), deletes the link (the trigger
logs), revokes the client's live invitations (`access_removed`).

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
new address). If `lower(btrim(old.email))` differs from
`lower(btrim(new.email))`: revoke the client's live invitations (reason
`client_email_changed`, each logged `invitation_revoked`) and delete its
links (removal setting reason `client_email_changed`).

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
  user agent, same-network flag; revoked token → `P0002`; client-less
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
- Reads: a linked customer sees A's client through `portal_my_clients` and
  non-draft quotes through `portal_my_quotes`, not B's or C's; after A
  switches off, nothing from A; on again, the same rows.
- Member trigger: the customer accepts a team invitation to A (through
  `accept_invitation`) → A links gone, event `became_team_member`; B links
  remain. In the other order (member first), portal acceptance → `42501`.
- Email trigger: changing a linked client's email logs the change with the
  actor, revokes live invitations and removes links (events); a case-only
  change logs but removes nothing.
- Removal: dispatcher removes (event, live invitations revoked); worker →
  `P0002`; customer leaves their own link, not someone else's; deleting
  the customer's auth user logs `account_deleted` with the account email;
  deleting the client cascades links, invitations and events.
- Events: `authenticated` and `service_role` can't insert, update or
  delete them.
- The three older files still pass (they insert as `postgres`).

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
- `src/lib/safe-redirect.ts` (new, or the request-alerts helper if merged
  first): `accountRedirect(value: unknown): string | null`, returning the
  path only when D15 allows it, with unit tests for `//evil`,
  `/account/../x`, `/accounting`, `%2F`, backslash and scheme inputs.

### Procedures

Customer procedures (`src/integrations/trpc/customer-account.ts`, router
key `customerAccount`, all `protectedProcedure`, reads via `ctx.supabase`):

| Procedure                          | Input                            | Output                                                                                | Who                          |
| ---------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------- |
| `customerAccount.summary`          | none                             | `{ companies: [{ organizationId, name, clients: [{ id, name }] }] }`                  | any signed-in user           |
| `customerAccount.quotes`           | `{ organizationId?, clientId? }` | `portal_my_quotes` rows, filtered to the input when given                             | same                         |
| `customerAccount.quote`            | `{ quoteId }`                    | header from `portal_my_quotes` + lines from `portal_quote_lines`; NOT_FOUND if absent | same                         |
| `customerAccount.acceptInvitation` | `{ token, newPassword? }` (8–72) | `{ status, organizationId?, clientId? }`                                              | same (trusted, D6, D23)      |
| `customerAccount.leave`            | `{ organizationId, clientId }`   | `{ ok }`                                                                              | same (`portal_leave_client`) |

Staff procedures:

| Procedure                       | Input                                           | Output                                                                                                                 | Roles                                           |
| ------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `clients.portalAccess.list`     | `{ organizationId, clientId }`                  | `{ enabled, accounts: [{ userId, accountEmail, grantedAt, grantedVia, grantedBy }], invitations, events (latest 20) }` | owner, admin, dispatcher (`managePortalAccess`) |
| `clients.portalAccess.invite`   | `{ organizationId, clientId }`                  | `{ emailMasked, delivery }`                                                                                            | same (trusted, actor = `ctx.user.id`); Q2       |
| `clients.portalAccess.revoke`   | `{ organizationId, clientId, userId, reason? }` | `{ ok }`                                                                                                               | same (`ctx.supabase`)                           |
| `settings.customerAccounts.get` | `{ organizationId }`                            | `{ enabled, enabledAt, enabledBy (name), linkedAccounts, emailConfirmationOn }`                                        | owner, admin (`manageCustomerAccounts`)         |
| `settings.customerAccounts.set` | `{ organizationId, enabled }`                   | same as get                                                                                                            | same (trusted, actor = `ctx.user.id`)           |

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
  errors map as above; `quote` with another customer's id → NOT_FOUND.

### Routes and UI

While the switch is off, nothing new renders anywhere except the Settings
tab (acceptance criterion 1).

| Route                      | Screen                     | States                                                                                                                                                                                          |
| -------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/q/$token`                | Create an account card     | not rendered (off, staff viewer); "Accept this quote to create an account" (no client); no email on file; ready; sending; sent to {masked}; rate limited; failed                                |
| `/account/join`            | Join a company             | loading; invalid or expired; signed out (sign in / create account, email not prefilled); check your email; signed in with another email; choose a password (D23); linking; linked; team refusal |
| `/auth/callback`           | (existing) confirm account | `kind=account` → `/account/join?token=…`; failures as today                                                                                                                                     |
| `/sign-in`                 | (existing)                 | `?redirect=` per D15; routing per D15                                                                                                                                                           |
| `/account`                 | Your accounts              | loading; no companies; populated: one section per company, its clients and quotes (status, total, date); Leave                                                                                  |
| `/account/quotes/$quoteId` | Quote (read only)          | loading; not found; populated                                                                                                                                                                   |
| `/clients` (drawer)        | Customer account panel     | not rendered while off; no email on file; no accounts; accounts list; invitation pending; invite sent; remove confirm                                                                           |
| `/settings`                | Customer accounts tab      | off; off and email confirmation off (switch disabled, explains why); on (since {date} by {name}, N linked accounts); confirm dialogs on enabling and disabling                                  |

- **`AccountOfferCard`**: "See all your quotes from {organization} in one
  place. We'll email a link to {masked} to set up your account." Button
  **Create an account**. After sending: "Check {masked} for a link. It
  expires in 7 days."
- **`JoinAccount`**: "{organization} invited you"; "Sign in or create an
  account with {masked}." Create an account signs up with a random
  password (D23) and `emailRedirectTo:
${origin}/auth/callback?kind=account&token=…` with the
  `accept-invite.tsx` origin allowlist; after confirmation, "Choose a
  password" when the server answers `needs_password`. Signed in with
  another email: "You're signed in as {email}. This invitation is for
  {masked}." with Sign out.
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
  confirmation-off state), and a `ClientDrawer` story with the switch off
  asserting no panel.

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
  guard; links written only by functions; customer writes through trusted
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
   hash and user agent are recorded.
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
11. After sign-in, a customer-only user lands on `/account`; staff on
    `/dashboard`; `?redirect=` accepts only `/account` paths.
12. `authenticated` can't write `client_portal_users`,
    `client_portal_invitations` or `client_portal_events`, and can't read
    any token hash or IP hash.
13. pgTAP, procedure tests, stories, lint, prettier and tsc pass; advisors
    show no new warning beyond the documented definer functions.

## Commits

1. `Add customer accounts plan` (planner): this file, with the audit
   revisions.
2. `Add customer accounts migration and database tests` (main agent):
   migration, `customer_accounts_test.sql`, `docs/database` changes, ADR 0023. Main agent only: check the Postgres version, compare
   `list_migrations` with `supabase/migrations/`, `apply_migration` named
   `customer_accounts`, rename, run the pgTAP files listed under Verify,
   run the advisors.
3. `Regenerate database types` (main agent): `pnpm db:types` inside
   `devenv shell`, after the workflow's migration check.
4. `Add customer account invitations and linking` (implementer): email
   config and sender, auth-settings check, trusted module, public server
   functions, redirect helper, `customerAccount` router,
   `clients.portalAccess`, `settings.customerAccounts`, permissions, unit
   and procedure tests.
5. `Add customer account pages and staff panel` (implementer): routes,
   components, header and `PageShell` routing, sign-in redirect, callback
   `kind`, stories with play tests.
6. `Regenerate database messages` (implementer, if PR #140 has merged):
   `pnpm db:messages`.
7. `Record customer account screens` (main agent, after the running-app
   check): `docs/customer-accounts/ui.md`, shots, `docs/quotes/ui.md`,
   `docs/settings/ui.md`, `docs/design/README.md` row.
8. `Update docs held by PR #126 for customer accounts` (main agent, in this
   PR only if #126 merged first, after merging `main` in; otherwise a
   tracked follow-up issue opened when this PR merges and a small docs PR
   after #126): `docs/database/rls.md` (policy matrix row for
   `client_portal_users` "S; writes through functions"; the two new
   tables; accepted advisor findings for `revoke_client_portal_access`,
   `portal_leave_client`, the `service_role` `_as` functions and the
   triggers; portal user row); `docs/database/decisions/0009*` "Amended by
   0023"; `docs/design/decisions.md` (the user's opt-in decision and the
   answers to the open questions); `CLAUDE.md` Project state (one line on
   customer accounts and the tenancy exception).
9. `Mark the customer accounts plan implemented` (main agent): status
   `implemented` in this file; the Definition of done in the PR body.

## Unhappy paths

- **Customer opens the email in another browser**: the join page shows
  sign-in; after sign-in the link is accepted there. A confirmation email
  opened elsewhere lands on `/auth/callback`'s failure copy, adapted
  ("Sign in, then open the account link again").
- **Signed in as another user**: the join page says which (masked) email
  the invitation is for and offers Sign out; nothing is linked.
- **Unconfirmed account**: `22023` maps to "confirm your email first"; the
  page offers to resend the confirmation (Supabase `resend`, `signup`).
- **Someone signed the address up first** (D23): the customer's sign-up
  doesn't change that account's password, but confirmation then happens
  after the invitation, so acceptance asks for a new password, signs out
  every other session, and only then links.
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
- **Client's email changed after linking**: links removed and recorded;
  the customer gets a new invitation at the new address.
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
- **Client or company deleted**: links, invitations and events cascade.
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
- Customers editing their profile, email or password inside the account
  (Supabase's own reset flow only), and deleting their login.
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
users or quotes (`quote_conversation_test.sql`, `r2_image_upload_test.sql`,
`services_precipitation_test.sql`, `quote_approval_guard_test.sql`,
`quote_send_merge_test.sql`), each printing only `ok` lines and a final
`1..N`, and the security and performance advisors.

## Verification

The Definition of done from the workflow, plus:

- Before the build (main agent): the TanStack Intent check
  (`pnpm dlx @tanstack/intent@latest list`, loading any matching skill);
  `select version()` (Postgres 15+, D25); `GET /auth/v1/settings` reports
  `mailer_autoconfirm` (D2), and the user's answer to Q10 is applied. If
  confirmation is still off, the running-app check below expects the
  switch to refuse.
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

- **PR #141** (`feat/quote-approval-guard`): hard dependency (its
  `requestAudit()`, `viewer_is_staff`, member trigger, revoked
  `approve_quote`/`decline_quote`). This part starts after its expand PR
  merges and deploys; it doesn't need #141's contract PR.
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
- **`feat/request-alerts`**: shares `src/server/email-config.ts` (D20), the
  `/sign-in` return-path helper (D15) and the ADR numbering.
- **PR #126**: file list respected; Commits step 8, with the rls.md
  accepted-advisor entries tracked as an issue if #126 is still open.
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

## Scope-change log

_None._
