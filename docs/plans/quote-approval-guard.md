# Plan: Quote approval guard (security sweep M4)

- **Slug / branch**: `quote-approval-guard` / `feat/quote-approval-guard`
- **Tier**: full. It changes schema, functions and grants, trusted server
  code, tRPC procedures, the public `/q/$token` route and staff UI.
- **Status**: built; plan audit round 5 is the clean round (pass, no
  blocking findings). The user approved building with the recommended
  defaults on 2026-12-11 (see "Open questions and decisions"). Not
  `implemented` until the merge precondition below holds and Commits step 4
  is done.
- **Confidence**: 90%. The approach (option 2) is the user's choice, and the
  facts below were read from the repo and from the live database
  (`pg_get_functiondef`, `pg_proc.proacl`, `information_schema` grants, read
  only on 2026-12-11). The user answered both open questions (Q-E: block
  staff posting as "Customer"; the window: keep the two-step order). The
  agent defaults (D1 to D16) stand as written. **Confidence is capped below
  95% by D1**: a service-role call behind a staff procedure (ADR 0019), an
  exception to the CLAUDE.md tenancy rule, which the user's go-ahead did not
  name. It is also capped by the Assumptions rows still marked unconfirmed.
- **Merge precondition (D1)**: the user approves D1 by name, and that
  approval (their words and the date) is logged in Decisions. Until then
  the PR stays a draft, Status stays short of `implemented`, and the merge
  gate is not met, whatever the reviewer and security gate return. Once D1
  is approved, ADR 0019's Status and its row in
  `docs/database/decisions/README.md` change from Proposed to Accepted,
  with the date. If the user rejects D1, stop and re-plan: that is a scope
  change, not a fix.
- **Plan-mode file**: none. Written by a planning subagent in the worktree
  `/home/user/wt-quote-approval-guard`.
- **Two PRs (expand, then contract)**: this PR adds the new functions beside
  the old ones and moves the app to them. A second small PR,
  `db/quote-approval-guard-contract`, drops the old signatures after this one
  is merged and deployed (see "Contract PR"). **M4's caller-chosen-hash path
  (`send_quote(uuid, text)` and `rotate_quote_token(uuid, text)` callable by
  `authenticated`) stays open until the contract PR is applied.**

## Original request

The finding (security sweep M4), as relayed to the planner:

> staff can record a quote as "approved by the customer". Staff receive the
> customer's quote token when sending; `send_quote` and `rotate_quote_token`
> accept a caller-chosen token hash; and staff can insert themselves into
> `client_portal_users`. So a staff member can open /q/<token> and approve as
> if they were the customer.

The options, as put to the user (the coordinator's wording):

> 1. Each approval records where it came from, and the quote shows "approved
>    from a staff session" when that applies.
> 2. Block staff, plus the audit trail: the server always makes the link
>    itself, approving refuses a signed-in staff member of that company, and
>    staff can't add themselves as portal customers. Staff record a phone
>    approval with a separate "approved by phone" button that is labeled as
>    staff-recorded. A staff member in a private browser window can still get
>    through, but the audit trail shows it.

The user's answer:

> 2.

The user's standing instructions on the timeline: "Work on all our
outstanding issues and get PRs open for me to review. As always, PLAN before
implementing." and "Plans look good. Begin working". Separately, the user
wants GitHub issue #46 (customer accounts after a quote email) built but
disabled and opt-in; that is a later, separate plan, and it is the feature
that will need portal accounts (see D3 and "Handover to issue #46").

## Goal

A staff member can no longer approve or decline a quote as the customer from
a signed-in session, can no longer choose or learn the link token through the
API (once the contract PR lands), and can no longer register as a portal
customer of their own company. Portal-account approval, which no shipped
feature uses, is switched off until issue #46 rebuilds it with its own audit
trail. Every new approval records how it was made (customer link or
staff-recorded phone approval) with an audit trail: a keyed hash of the
approver's IP (kept away from staff), a truncated user agent, whether a
signed-in account of that company was present, whether the approval came
from the same network the link was sent from, and, for phone approvals, the
staff member and a note. Staff get a "Mark approved by phone" action that
runs the same downstream effects as a customer approval (optional lines
cleared, client linked or created, request status synced, ready for Schedule
visit). The staff quote view shows how each quote was approved.

## Verified facts (repo and live database)

- `send_quote(uuid, text)` and `rotate_quote_token(uuid, text)` are
  `security definer`. Live `proacl`: `send_quote` executable by
  `authenticated`; `rotate_quote_token` by `authenticated` and
  `service_role`. Both insert whatever `token_hash` the caller passes. So a
  staff member can call them directly through PostgREST with a hash of a
  token they chose, and then knows the raw link.
- `src/integrations/trpc/quotes.ts` `deliver(ctx: OrgCtx, …)` makes the
  token in Node (`generateQuoteToken` in `src/server/quote-email.ts`) and
  calls the two RPCs through `ctx.supabase`. The raw token goes only into
  the email; staff procedures don't return it. `OrgCtx` in
  `src/integrations/trpc/scope.ts` is `{ supabase, organizationId }` only.
  The procedure's real `ctx` also carries `user` (from
  `protectedProcedure`) and `headers` (from `createTRPCContext`, filled from
  the fetch `Request` in `src/routes/api.trpc.$.tsx`); `requests.ts` already
  uses `hashClientIp(ctx.headers)`.
- `/q/$token` doesn't use tRPC. It calls `createServerFn` POST handlers in
  `src/integrations/quotes/public.functions.ts` from the browser, wrapped by
  `publicQuoteRequest` (`src/server/quote-public.ts`), which call
  `src/server/trusted/quotes.ts` with the service-role client:
  `portal_token_get_quote`, `portal_token_approve(text, uuid[])`,
  `portal_token_decline(text, text)`. Because these are same-origin POSTs
  from the browser, the request carries the Supabase session cookies; the
  "SSR tRPC link sends no cookies" gap doesn't apply here.
  `createSupabaseServerClient()` (reads cookies through `getCookies`) works
  inside a server function. `getRequestHeaders` is declared by the installed
  `@tanstack/start-server-core` (`dist/esm/request-response.d.ts`).
- `portal_token_*` are `service_role`-only. They know nothing of who is
  signed in. `approved_by_user_id` is stamped from `auth.uid()` by
  `private.quote_before_update`, so it is null for link approvals.
- `approve_quote(uuid, uuid[])` and `decline_quote(uuid, text)` are definer
  functions executable (live `proacl`) by `authenticated` and
  `service_role`. They admit any user listed in `client_portal_users` for
  the quote's client. **No code calls them**: `git grep` over `src`,
  `supabase/tests`, `supabase/seed.sql` and `scripts` on this branch and on
  every open PR branch (#112, #126, #136 to #149) finds them only in
  migrations and the generated `src/types/database.ts`.
- `client_portal_users`: RLS insert policy "Office staff can grant portal
  access" lets owner/admin/dispatcher insert any `user_id`, their own or a
  second account they control. Column INSERT grants on
  `organization_id, client_id, user_id`; no `granted_by` column. No app code
  writes it; only pgTAP fixtures do (`quote_conversation_test.sql`,
  `services_precipitation_test.sql`, `r2_image_upload_test.sql`), and each
  inserts a user who has no membership in that org. Live: 0 rows.
- So, today, a dispatcher can add a second account as a portal user, call
  `approve_quote` as it (no `approved_via`, no IP, nothing marks it as
  staff), and delete the row again (the delete policy allows it). The audit
  trail of option 2 can't see that path; D3 closes it.
- 14 quotes are approved or converted live. 2 of them have an
  `approved_by_user_id` that is an active owner of the QA org
  `quote-delivery-qa-…`, so a staff-attributed approval has already happened
  in QA.
- Downstream of a customer approval (`portal_token_approve`): clear optional
  selections, attach a client with `private.client_for_request` (locks the
  request, advisory lock per org+email, may create a client), set status
  `approved`, `private.sync_request_status`. Dispatch is the staff
  `schedule_approved_request` RPC, which needs `quotes.status = 'approved'`,
  `requests.status = 'approved'` and a non-null `client_id`. No job is
  created on approval.
- `quotes` grants: `authenticated` has table SELECT (foundation default
  privileges keep SELECT and DELETE), RLS limits it to owner/admin/
  dispatcher of the org; UPDATE of `status` and `declined_reason` was
  revoked in `20261018204500`, so staff can't set `approved` directly. Any
  new `quotes` column is therefore readable by office staff unless it lives
  in another table. `quote_share_tokens` instead uses `revoke all` plus
  column SELECT grants. Precedent for a service-only side table:
  `optimization_run_payloads` ("a separate table, not revoked columns, so
  `select *` keeps working").
- The seed re-dates approvals with `update public.quotes set approved_at =
…` as the database owner after `portal_token_approve`
  (`supabase/seed.sql` ~line 945). The current trigger doesn't guard
  `approved_at` after the approval.
- Permissions: `src/integrations/organization/permissions.ts` `can` map
  (camelCase keys); quote procedures use
  `requireOrgPermission('manageRequests')` (owner, admin, dispatcher). Open
  PR #142 (`feat/access-control`) replaces `can` with dotted keys in a
  `public.permission_key` enum (`quotes.view`, `quotes.manage`,
  `quotes.send`, …), maps each old `can` key to new keys, and switches
  every `has_org_role(org, '{…}')` in SQL to `private.has_permission(org,
key)`, with a pgTAP test that no public function body keeps a role
  literal.
- IP hashing: `hashClientIp` in `src/server/trusted/portal.ts` HMACs
  `rateLimitSubject(ip)` (IPv6 → /64) with `PORTAL_IP_HMAC_KEY` and throws
  when the key or `X-Real-IP` is missing. Production sets `X-Real-IP` in
  Caddy from Cloudflare's `CF-Connecting-IP` (docs/deploy.md).
- Production uses the same Supabase project as development and every
  worktree. Deploys: `.github/workflows/deploy.yml` builds on every push to
  `main` and rolls the server only when the repo variable
  `DEPLOY_ENABLED` is `true`.
- Every open PR branch (#112, #126, #136 to #149) calls the five current
  signatures (`send_quote(uuid,text)`, `rotate_quote_token(uuid,text)`,
  `portal_token_get_quote(text)`, `portal_token_approve(text,uuid[])`,
  `portal_token_decline(text,text)`) from `src/` and from pgTAP, because
  they inherit them from `main`. Dropping them would break those branches'
  tests and dev servers and the deployed app.
- The new names chosen in D15 (`send_quote_as`, `rotate_quote_token_as`,
  `portal_token_view_quote`, `portal_token_accept_quote`,
  `portal_token_decline_quote`, `record_phone_approval`) are unused in
  `public` and `private` (live `pg_proc`).
- `src/types/database-client.ts` `NullableArgs` maps one function name to
  argument names and uses `Functions[TFn]['Args']` with `Omit`/`Pick`. An
  overloaded name makes the generated `Args` a union, which those mapped
  types collapse to the common keys.
- `src/integrations/trpc/errors.ts` maps `P0002` → NOT_FOUND, `55000` →
  CONFLICT, `42501` → FORBIDDEN, `23514`/`22023` → BAD_REQUEST. Open PR #140
  (`fix/db-error-allowlist`) shows clients only messages listed in a
  generated `messages.gen.ts`, regenerated with `pnpm db:messages`, and a
  staleness test fails CI until it is rerun after a new `raise`.
- ADR numbers: 0016 is the last on `main`. PR #140 takes 0017 and PR #139
  takes 0018 (both built), so this PR takes 0019, and PR #142's plan moves
  to 0020.
- Live migration history (reported by the main agent, 2026-12-11): the
  flattened set from PR #144 (`20261210160001` … `20261210160015`) plus
  `20261210165505` and `20261211142218`. Until #144 merges, that differs
  from `supabase/migrations/` on `main` and on this branch, so the
  `list_migrations` compare in Commits step 4 expects that set, not a
  file-for-file match.

## Decisions

| #   | Question         | Answer (user's words or a faithful summary)                                                                                                                                                                                    |
| --- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q1  | Which fix for M4 | "2." Block staff, plus the audit trail: server-made links, approval refuses a signed-in staff member of that company, staff can't be portal customers, a separate staff-labeled "approved by phone" action. Includes option 1. |
| Q2  | Residual risk    | Accepted by choosing option 2: a staff member in a private window can still approve through a link they hold; the audit trail must show it.                                                                                    |
| Q3  | Permission model | The user wants fine-grained, company-configurable permissions in general (timeline). For this plan: a new, separate key that maps one to one to PR #142's catalog, so that work can make it configurable.                      |

Agent defaults (the user may veto any of them; none is a question):

- **D1 Token minting** (was Q-A): the database makes the token. New
  `send_quote_as` and `rotate_quote_token_as` take no hash, generate 32
  random bytes (`extensions.gen_random_bytes`), store only the SHA-256 hex,
  and return the raw token once. They are `service_role`-only and take the
  acting staff member's id explicitly, re-checking in SQL that the id is an
  active owner/admin/dispatcher of the org. The tRPC procedure checks the
  permission and calls them through trusted code, so the raw token reaches
  only server code and the email. The explicit actor check replaces
  `auth.uid()`. Rejected alternative: keep sending callable by
  `authenticated` and return the SQL-made token to the caller; simpler and
  keeps ADR 0009's per-request client, but a staff member calling PostgREST
  directly would get a working link without needing email access.
- **D2 Who is "staff"**: any `active` member of the quote's organization, any
  role including worker. Members of other orgs are customers like anyone
  else. Invited or disabled members aren't refused but are flagged.
- **D3 Portal-account approval is switched off.** No shipped feature uses
  portal accounts (see Verified facts), and the path can't be audited: a
  dispatcher can add a second account they control and approve as it.
  Revoke execute on `approve_quote` and `decline_quote` from
  `authenticated` and `service_role` (bodies unchanged) until a
  portal-account feature exists. Issue #46's plan must re-open the path
  with its own audit trail (see "Handover to issue #46"). The
  `customer_account` enum value is kept for that work.
- **D4 Staff refusal** applies to accepting and declining on the link. Error
  `42501`, message `team accounts can't accept or decline their own
company's quotes` (plain text, so it fits PR #140's allowlist). Trusted
  code matches SQLSTATE and message.
- **D5 Session check on `/q`**: only when a Supabase session cookie is
  present (name matching `/^sb-.+-auth-token(?:\.\d+)?$/`, whole or
  chunked; the PKCE `-code-verifier` cookie doesn't count), call
  `auth.getUser()` server-side. A failed or invalid session is treated as
  no session (the same as a private window, and still audited). A missing
  session is not reported to Sentry; other failures are (e3d92e5).
- **D6 IP hash**: new `auditIpHash(headers)` beside `hashClientIp` in
  `src/server/trusted/portal.ts`: HMAC-SHA256 with `PORTAL_IP_HMAC_KEY` over
  `'quote-audit:' + rateLimitSubject(ip)` (domain-separated from the
  request-portal rate limit), from `X-Real-IP`. It returns `null` instead of
  throwing when the key or header is missing, so an approval never fails on
  audit config, and has no `local-dev` fallback. No raw IP is stored.
- **D7 "Same network" flag**: the sender's IP hash is stored on each issued
  link; an approval whose IP hash equals the hash on any link of that quote
  sets `approval_same_network = true`. This is how a private-window staff
  approval from the office shows up. The UI words it as "worth checking",
  not as proof.
- **D8 Link recipient snapshot**: each issued link records `issued_by` and
  `recipient_email`, so a link sent to a changed (for example, a staff)
  address stays visible after the client's email is changed back.
- **D9 Legacy approvals** keep `approved_via` null and show "Approval source
  not recorded". No backfill guesses. Approvals made by the old functions
  between applying this migration and deploying the app also stay null
  (see D16).
- **D10 Staff viewing `/q`**: a signed-in active member sees a banner instead
  of Accept/Decline, and the view doesn't stamp `viewed_at` (it would
  otherwise look like the customer opened it).
- **D11 Who may "Mark approved by phone"** (was Q-B): owner, admin and
  dispatcher (the people who can send quotes). Alternative: owner and admin
  only.
- **D12 Required note** (was Q-C): required, 1–500 characters ("Who
  approved, and when"), stored on the quote. Alternative: optional.
- **D13 Customer sees phone approvals** (was Q-D): yes. The customer's link
  says "Approved by phone: {company} recorded your approval on {date}", so
  a false entry is visible to the customer.
- **D14 Where the audit columns live**: on `quotes`, readable by office
  staff through the existing table SELECT grant and RLS: `approved_via`,
  `approval_note`, `approval_user_agent`, `approval_staff_session`,
  `approval_same_network`. These are the trail option 2 asks the company to
  see, and staff can't write them (no column grants, plus the immutability
  trigger). The approver's IP hash goes in a service-only side table,
  `public.quote_approval_networks` (the `optimization_run_payloads`
  pattern), because it is a pseudonymous network identifier of the
  customer that staff don't need (they see the derived flag), it is
  comparable across quotes, and its counterpart `issued_ip_hash` is already
  hidden from staff by column grants. Revoking one `quotes` column instead
  would mean revoking table SELECT and re-granting every column, which
  breaks `select('*')` readers.
- **D15 New names, not overloads**: the new functions get new names
  (`send_quote_as`, `rotate_quote_token_as`, `portal_token_view_quote`,
  `portal_token_accept_quote`, `portal_token_decline_quote`). Same-name
  overloads would resolve through PostgREST by argument names (workable,
  but one optional argument away from "could not choose the best candidate
  function"), would turn the generated `Args` into unions that
  `NullableArgs` can't map, and would make positional SQL calls in seed and
  pgTAP depend on argument counts. New names also make the contract
  migration a plain drop and make leftover callers easy to find with `rg`.
- **D16 Expand, then contract**: this PR's migration only adds (new
  functions, columns, table, triggers, revokes on the unused
  portal-account RPCs). The five old signatures, and
  `portal_token_post_message` (Q-E), keep their bodies and grants, so
  deployed `main` and every other worktree keep working and
  nothing gets worse. The requirement that every `sent → approved` declares
  `approved_via` moves to the contract migration too, because the old
  `portal_token_approve` (still called by deployed `main` and other
  branches) doesn't set it.

## Open questions and decisions

One item is open: D1 (below). Everything else is answered. The
coordinator asked the user (2026-12-11) whether to build with the plan's
recommended defaults: block staff posting as "Customer" (yes), and the
two-step order for removing the old send functions (yes). The user's
answer, verbatim:

> Yes please run the things and get PRs open so I can merge

- **Q-E Staff posting as "Customer" from `/q`** (answered: block it): a
  signed-in active member of the quote's company can't post in the
  customer's conversation on the link. A new
  `portal_token_post_customer_message` refuses them the same way as D4 (see
  (13) under Schema), the trusted code and server function pass the session
  user, and `/q` hides the composer behind the staff banner. Built in this
  PR (Scope-change log).
- **The window until the contract PR** (answered: keep the two-step order):
  the old `send_quote(uuid, text)` and `rotate_quote_token(uuid, text)` stay
  callable by signed-in staff until the contract PR drops them; this PR's
  migration doesn't revoke them.
- **Open: D1 is not yet approved by name.** The user approved the build
  with the recommended defaults but did not name D1 (service-role minting
  behind a staff procedure, ADR 0019). It is built as planned. Merging waits for the
  user's approval of D1 by name, logged in Decisions (header, "Merge
  precondition (D1)").

## Assumptions

The user's go-ahead on 2026-12-11 ("Yes please run the things and get PRs
open so I can merge") answered a question about building with the plan's
recommended defaults. It names two choices (Q-E and the window); the agent
defaults it accepts only as defaults the user didn't veto. A row is
"yes" only when the user named it; "default" when the go-ahead covers it as
an unvetoed agent default; "no" otherwise, with the reason.

| Assumption                                                                                                                                                        | User-confirmed?                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1 service-role minting behind a staff procedure (ADR 0019) is acceptable                                                                                         | no: an exception to a written CLAUDE.md rule, so the go-ahead's defaults don't cover it; approval by name is the merge precondition (header)                               |
| Option 2 covers both accepting and declining on `/q` (D4)                                                                                                         | default (2026-12-11 go-ahead)                                                                                                                                              |
| Workers count as staff for the refusal (D2)                                                                                                                       | default (2026-12-11 go-ahead)                                                                                                                                              |
| Switching off the unused portal-account approval until issue #46 is within option 2 ("staff can't add themselves as portal customers") (D3)                       | default (2026-12-11 go-ahead)                                                                                                                                              |
| M4's direct-PostgREST hash path staying open between this PR and the contract PR is acceptable; it exists today and the contract PR follows as soon as this ships | yes (2026-12-11, asked by name)                                                                                                                                            |
| An IP-hash comparison is an acceptable "audit trail shows it" for private-window approvals (D7); there's no other signal without tracking                         | default (2026-12-11 go-ahead)                                                                                                                                              |
| A staff member who is also a genuine customer of their own company approves through another staff member's phone approval                                         | no: a consequence of D2 and D4 that the question put to the user didn't mention                                                                                            |
| `PORTAL_IP_HMAC_KEY` is set in production (it already is required for the request portal)                                                                         | no: a fact about the production environment that no answer of the user's covers; checked at deploy (follow-up: a one-time Sentry warning when it is unset, see Follow-ups) |

## Design refs

- Mock: none. UI proposed below.
- Screens: `docs/quotes/ui.md`: new section "Approval source and phone
  approval"; update "Customer quote review" for the staff banner and the
  phone-approved state.

## Layers touched

- [x] Migration (`supabase/migrations/<ts>_quote_approval_guard.sql`; the
      contract PR adds `<ts>_quote_approval_guard_contract.sql`)
- [x] RLS policies / grants / pgTAP tests
- [x] `docs/database` (`README.md`, `tables/quotes.md`, `tables/clients.md`,
      `erd.md`, ADR 0019 and the decisions index)
- [x] Types (`pnpm db:types`; must be redone after PR #126 merges)
- [ ] Middleware (none: existing `requireOrgPermission`)
- [x] tRPC procedures (`quotes.send`, `quotes.retryDelivery`, `quotes.get`,
      new `quotes.recordPhoneApproval`)
- [x] Routes / server functions (`/q/$token` wrappers, and
      `src/routes/q/$token.tsx` itself: the conversation's `readOnlyNote`
      for team accounts)
- [x] UI components
- [x] Stories
- [x] Tests
- [x] Sentry (spans already wrap the server functions; failed session
      checks are captured, except a missing session)
- [x] Design record (`docs/quotes/ui.md`, shots)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/integrations/organization/permissions.ts`,
`src/server/**`, `src/routes/**` (`q/$token.tsx` passes `readOnlyNote` to
the conversation; its server functions live in `src/integrations/quotes/`).
The `security` agent gates the merge.

Files this plan must **not** change (open PR #126): `CLAUDE.md`,
`docs/process/feature-workflow.md`, `docs/database/rls.md`,
`docs/design/decisions.md`, `src/components/crm/JobDrawer.tsx`,
`src/integrations/trpc/jobs.ts`, `jobs.test.ts`,
`src/integrations/trpc/test/fake-supabase.ts`. `src/types/database.ts` is
regenerated, not hand-edited (see Commits).

## Changes

### Schema: migration `quote_approval_guard` (expand)

One new file, `supabase/migrations/<timestamp>_quote_approval_guard.sql`,
timestamped after the newest migration on `main` at the time it's written
(after any flattening another thread lands), applied under the name
`quote_approval_guard` and renamed to the version `apply_migration`
assigns. Every new function: empty `search_path`, schema-qualified names,
explicit `revoke … from public, anon, authenticated, service_role` then the
grant listed. Every `raise` message is plain client-safe text (PR #140's
convention).

**This migration drops nothing and changes no existing function body or
grant except the two revokes in (10) and the trigger in (3).** The five old
signatures and `portal_token_post_message` stay as they are until the
contract PR.

**1. Enum** `public.quote_approval_channel`: `customer_link`,
`customer_account` (reserved for issue #46; nothing sets it yet),
`staff_phone`.

**2. `quotes` columns** (all nullable, no defaults, none granted for INSERT
or UPDATE to `authenticated`; readable by office staff through the existing
table SELECT grant and RLS, see D14):

| Column                   | Type                     | Meaning                                                                                                      |
| ------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `approved_via`           | `quote_approval_channel` | How it was approved. Null for approvals made by the old functions (before this PR is deployed)               |
| `approval_note`          | `text`                   | Staff note for phone approvals; check `char_length(btrim(...)) between 1 and 500`                            |
| `approval_user_agent`    | `text`                   | Approver's user agent, truncated to 256 characters (link approvals); check `char_length <= 256`              |
| `approval_staff_session` | `boolean`                | Link approvals: the browser was signed in to an account with a non-active (invited/disabled) membership here |
| `approval_same_network`  | `boolean`                | Link approvals: approver IP hash equals the sender IP hash of any link of this quote; null when unknown      |

Check `quotes_approval_fields`:

- `approved_via is null` → all `approval_*` columns null;
- `approved_via = 'staff_phone'` → `approval_note` not null; user agent,
  session and network columns null;
- `approved_via in ('customer_link', 'customer_account')` →
  `approval_note` null.

The check deliberately doesn't require `approved_by_user_id`: its FK is
`on delete set null`, so such a check would block deleting a staff user.
The trigger below requires a signed-in caller at approval time instead.

`approved_by_user_id` keeps its meaning: the staff member for
`staff_phone`, null for `customer_link` (no `auth.uid()` under the service
role).

**2b. `public.quote_approval_networks`** (new, service-only, D14):
`organization_id uuid not null`, `quote_id uuid not null`, `ip_hash text
not null check (ip_hash ~ '^[0-9a-f]{64}$')`, `created_at timestamptz not
null default now()`; primary key `(organization_id, quote_id)`; FK
`(organization_id, quote_id)` → `quotes (organization_id, id)` on delete
cascade. RLS on, no policies; `revoke all … from anon, authenticated,
service_role`. Only `portal_token_accept_quote` (definer, owner `postgres`)
writes it; nothing updates it. A table comment says why it is separate.

**3. `private.quote_before_update`** (`create or replace`, today's body
plus):

- on `sent → approved`: raise `23514` if `new.approved_via` is
  `staff_phone` or `customer_account` and `auth.uid()` is null (those
  paths must have a signed-in caller). A null `approved_via` is still
  allowed here (D16; the contract migration forbids it).
- on every other update: raise `55000` if any of `approved_via`,
  `approval_note`, `approval_user_agent`, `approval_staff_session`,
  `approval_same_network` changes, so the trail can't be edited later
  (even by definer code or the owner role).
- `approved_at` and `approved_by_user_id` are **not** in that list: no
  API role can write them (column grants), and the seed's `update
public.quotes set approved_at = …` as the owner must keep working.

**4. `quote_share_tokens` columns**: `issued_by uuid` (FK → `auth.users`,
on delete set null; index `(issued_by)` per the FK-index convention),
`recipient_email text` (the address the link was emailed to, from
`private.quote_recipient_email` at send time), `issued_ip_hash text` (check
`~ '^[0-9a-f]{64}$'`). Column SELECT grants to `authenticated` for
`issued_by` and `recipient_email` (alongside the existing ones), not for
`issued_ip_hash` or `token_hash`. Rows from the old functions and legacy
rows stay null.

**5. `send_quote_as`** (new; `send_quote(uuid, text)` is untouched):

```
public.send_quote_as(p_organization_id uuid, p_quote_id uuid,
                     p_actor_user_id uuid, p_issued_ip_hash text default null)
returns table (token_id uuid, token text)
security definer; grant execute to service_role only
```

- `P0002` (`quote not found`) unless `p_actor_user_id` has an `active`
  `organization_members` row in `p_organization_id` with role
  owner/admin/dispatcher (explicit query; `has_org_role` reads
  `auth.uid()`, which is null here), and the quote is
  `(p_organization_id, p_quote_id)` (locked `for update` as today).
- A malformed `p_issued_ip_hash` is rejected by the column's check
  (`23514`) at the token insert, after selections were normalized, so the
  whole call rolls back. The rollback test in `quote_send_merge_test.sql`
  uses this in place of its duplicate-hash trick, which can't be forced
  once the database picks the token.
- The rest copies today's `send_quote` body (request lock, `draft` only,
  `valid_until`, recipient, at least one line, optional selections
  cleared, supersede the previous sent revision, `sent`,
  `sync_request_status`).
- Token: `v_token := encode(extensions.gen_random_bytes(32), 'hex')`;
  insert `token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex')`,
  `issued_by = p_actor_user_id`, `recipient_email = recipient`,
  `issued_ip_hash = p_issued_ip_hash`. Return `(id, v_token)`. The raw token
  is never stored. Its hash matches Node's
  `createHash('sha256').update(token)` over the same hex string, so the
  existing `tokenHash()` in trusted code keeps working.

**6. `rotate_quote_token_as`** (new; `rotate_quote_token(uuid, text)`
untouched): same parameters, return shape and actor check as
`send_quote_as`; otherwise today's rotate body (sent only, lock live token,
must not be expired, revoke it, new token with `delivery_attempts + 1` and
the same `expires_at`), plus the three new token columns.

**7. `portal_token_view_quote`** (new; `portal_token_get_quote(text)`
untouched): `(p_token_hash text, p_viewer_user_id uuid)`, service role
only. Today's `portal_token_get_quote` body plus: `viewer_is_staff` =
`p_viewer_user_id` is an active member of the quote's org; when true,
`viewed_at` is not stamped. JSON adds `viewer_is_staff`, `approved_via` and
`approved_at` (only for approved/converted quotes; D13).

**8. `portal_token_accept_quote`** (new; `portal_token_approve(text,
uuid[])` untouched):

```
public.portal_token_accept_quote(p_token_hash text, p_selected_optional_line_ids uuid[],
  p_session_user_id uuid, p_ip_hash text default null, p_user_agent text default null)
returns void; service_role only
```

After `resolve_quote_token(…, '{sent}')` (which locks the quote):

- `42501` (D4 message) if `p_session_user_id` is an active member of the
  token's org. Nothing changes.
- `22023` for a malformed `p_ip_hash`.
- Then today's effects (clear/apply optional selection, client via
  `client_for_request`, `sync_request_status`), with the status update also
  setting `approved_via = 'customer_link'`,
  `approval_user_agent = left(nullif(btrim(p_user_agent), ''), 256)`,
  `approval_staff_session` (session user has a non-active membership row in
  that org; false when no session), `approval_same_network` (null when
  `p_ip_hash` is null or no link of the quote has an `issued_ip_hash`; else
  whether any matches); and, when `p_ip_hash` is not null, an insert into
  `quote_approval_networks`.

**9. `portal_token_decline_quote`** (new; `portal_token_decline(text,
text)` untouched): `(p_token_hash text, p_reason text, p_session_user_id
uuid)`, service role only, today's decline body with the same staff
refusal first. No decline audit columns (out of scope).

**10. `approve_quote` / `decline_quote`** (portal accounts, D3):
`revoke execute … from authenticated, service_role`. Bodies and signatures
unchanged; only the owner can run them. A comment on each function says it
is disabled until issue #46 and why. After the contract migration requires
`approved_via` (C2), the unchanged `approve_quote` would raise `23514` if it
were ever re-granted without a rewrite: it fails closed.

**11. `record_phone_approval`** (new):

```
public.record_phone_approval(p_organization_id uuid, p_quote_id uuid, p_note text)
returns uuid; security definer; grant execute to authenticated only
```

- `P0002` (`quote not found`) unless `private.has_org_role(
p_organization_id, '{owner,admin,dispatcher}')` and the quote is in that
  org (locked `for update`).
- `55000` (`this quote is no longer waiting for approval`) unless
  `status = 'sent'`; `55000` (`this quote has expired`) if `valid_until` is
  before the org-local date (same rule as the link).
- `23514` (`add a note of 1 to 500 characters`) unless `btrim(p_note)` is
  1–500 characters (D12).
- Effects, in the same order and with the same locks as
  `portal_token_accept_quote`: clear optional selections (empty selection,
  same as the customer page), `client := coalesce(q.client_id,
private.client_for_request(org, q.request_id))`, update status to
  `approved` with `client_id`, `approved_via = 'staff_phone'`,
  `approval_note = btrim(p_note)` (the trigger stamps `approved_at` and
  `approved_by_user_id = auth.uid()`), then `sync_request_status`. The live
  link stays live, so the customer sees the approval and can keep chatting.
- Returns the quote id. It's a definer function callable by
  `authenticated` with an explicit role check, so it needs an entry in the
  accepted advisor findings in `docs/database/rls.md` (follow-up, below).

**12. `client_portal_users` guard**: trigger `before insert or update` →
`private.client_portal_user_not_member()` (`security definer`, empty
`search_path`, no grants): raise `42501` (`a team member can't be a portal
customer of their own company`) if `new.user_id` has any
`organization_members` row (any status) in `new.organization_id`. It
applies to every role, `service_role` and the owner included. Live data
and the three pgTAP fixtures have no conflicting rows. The staff INSERT
policy and its missing `granted_by` stay as they are: with (10), a portal
row grants no approval power, so a dispatcher adding a second account gains
only read access the dispatcher already has. Issue #46 must add
`granted_by` and its audit before portal accounts can approve again (see
"Handover to issue #46").

**13. `portal_token_post_customer_message`** (new, Q-E;
`portal_token_post_message(text, text, uuid)` untouched):
`(p_token_hash text, p_body text, p_client_message_id uuid,
p_session_user_id uuid)`, returns the same table, service role only.
Today's `portal_token_post_message` body, with a staff refusal right after
`resolve_quote_token`: `42501` (`team accounts can't post as the customer on
their own company's quotes`) if `p_session_user_id` is an active member of
the token's org. Nothing is written. The contract PR drops the old
signature with the other five.

### pgTAP

New `supabase/tests/quote_approval_guard_test.sql` (dedicated fixtures,
`begin … rollback`, `_tap` pattern from `supabase/tests/README.md`): two
orgs A and B; A has owner, admin, dispatcher, worker, a disabled member and
an invited member; B has an owner; a portal-only user; a request-only quote
and a client quote in A.

- Grants: `send_quote_as`, `rotate_quote_token_as`,
  `portal_token_view_quote`, `portal_token_accept_quote`,
  `portal_token_decline_quote`, `portal_token_post_customer_message`
  executable by `service_role` only;
  `record_phone_approval` by `authenticated` only; `approve_quote` and
  `decline_quote` executable by neither `authenticated` nor `service_role`;
  `anon` executes none. Expand guard: the five old signatures and
  `portal_token_post_message` still exist
  (`to_regprocedure(...) is not null`) with their current grants (the
  contract PR flips this assertion).
- `quote_approval_networks`: `authenticated` and `service_role` have no
  privilege on it (`has_table_privilege`).
- Minting: actor = A's worker, B's owner, a non-member, or a mismatched org
  → `P0002`; actor = A's dispatcher → returns a 64-hex token whose SHA-256
  equals the stored hash; `issued_by`, `recipient_email`, `issued_ip_hash`
  set; malformed ip hash → `23514` and the quote is still a draft with its
  optional selection and total restored. Rotate: same matrix, new token
  differs, old one revoked.
- Link accept: session = each active A member (owner, admin, dispatcher,
  worker) → `42501`, quote still `sent`, request status unchanged; session
  = B's owner → approved (cross-tenant staff is a customer here); session =
  A's disabled member → approved with `approval_staff_session = true`; no
  session, same IP hash as the sender → `customer_link`,
  `approval_same_network = true` and a `quote_approval_networks` row;
  different hash → false; null hash → null and no row; user agent of 400
  characters stored as 256; the request-only quote gets a client and the
  request becomes `approved`.
- Link decline: active A member → `42501`; no session → declined.
- Customer message (Q-E): active A member → `42501` and no message row;
  B's owner and no session → posted as `customer`; `service_role` only.
- `portal_token_view_quote`: staff viewer → `viewer_is_staff` true and
  `viewed_at` stays null; customer → stamped; `approved_via` present after
  approval.
- Portal accounts: the portal-only user calling `approve_quote` or
  `decline_quote` as `authenticated` → `42501` (insufficient privilege);
  quote unchanged.
- `client_portal_users`: A's owner/admin/dispatcher inserting themselves or
  another A member (active, invited or disabled) → `42501`; inserting the
  portal-only user → ok; B's owner added as a portal user of A → ok;
  `service_role` inserting an A member → `42501`.
- `record_phone_approval`: owner, admin, dispatcher succeed (each on its own
  fixture quote); worker, B's owner (cross-tenant), non-member, portal user
  → `P0002`; `anon`/`service_role` lack execute; draft/declined/approved →
  `55000`; past `valid_until` → `55000`; blank or 501-character note →
  `23514`; request-only quote → client created, request `approved`,
  `approved_via = 'staff_phone'`, `approved_by_user_id` = caller; then
  `schedule_approved_request` as A's dispatcher creates the job and visit
  (dispatch works after a phone approval).
- Trigger: as `postgres`, `update quotes set status = 'approved'` without
  `approved_via` → still allowed in this PR (D16); with `approved_via =
'staff_phone'` and no `auth.uid()` → `23514`; changing `approval_note`
  on an approved quote → `55000`; changing `approved_at` on an approved
  quote → succeeds (the seed relies on it); the check constraint rejects
  `staff_phone` without a note; deleting the phone approver's auth user
  succeeds and leaves `approved_by_user_id` null.

Update existing tests to call the new functions (no behavior change
intended): `quote_send_merge_test.sql` (replace "service role cannot
impersonate staff send" with "authenticated cannot mint links" and "service
role needs an active office actor", and move its two grant assertions on
`public.send_quote(uuid,text)`, lines 34 and 35, to the `_as` signatures or
into the expand guard in `quote_approval_guard_test.sql`, so no test on
`main` names the old signatures once this merges), `quote_request_link_test.sql`,
`quote_conversation_test.sql`, `quote_line_frequency_test.sql`. They pass
the actor id and hash the returned token for `portal_token_*`, and post
customer messages through `portal_token_post_customer_message` (Q-E). Other
branches keep calling the old functions, which still exist.

### Seed

`supabase/seed.sql`: call `send_quote_as(v_org, v_q, v_owner, null)` and use
the returned `token` (hash it with `extensions.digest` for
`portal_token_accept_quote`/`portal_token_decline_quote`); pass
`p_session_user_id => null` and user agent `'seed'`. The following
`update public.quotes set approved_at = …` stays and works (see (3)).
Update the header comment that names these calls.

### Middleware

None. `requireOrgPermission` and `ctx.user` already exist.

### Permissions

`src/integrations/organization/permissions.ts`: add `recordPhoneApproval:
(r: OrgRole) => r !== 'worker'` (D11), with a comment that it becomes
`quotes.record_phone_approval` under PR #142's catalog and that the
database checks the same roles in `record_phone_approval`. A separate key
lets the configurable-permissions work change it without touching
`manageRequests`. See "Coordination with PR #142".

### Trusted and server code

- `src/server/trusted/portal.ts`: `auditIpHash(headers): string | null`
  (D6). Unit tests: same /64 gives the same hash; no key → null; no header →
  null; differs from `hashClientIp` for the same IP.
- `src/server/trusted/quotes.ts`:
  - `issueQuoteLink({ organizationId, quoteId, actorUserId, retry,
issuedIpHash })` → admin `rpc('send_quote_as' |
'rotate_quote_token_as')`; validates the row (`token_id` uuid, `token`
    64 hex) and returns `{ data: { tokenId, token }, error }` so the
    procedure maps errors with `dbError` as it does today.
  - `getPublicQuote(token, viewerUserId)` calls `portal_token_view_quote`
    with `p_viewer_user_id`.
  - `decidePublicQuote(token, decision, reason, audit)` with
    `audit = { sessionUserId, ipHash, userAgent }`; calls
    `portal_token_accept_quote` / `portal_token_decline_quote`, passing
    `p_session_user_id` to both and `p_ip_hash`/`p_user_agent` to accept.
  - After deciding, it re-reads the quote with
    `getPublicQuote(token, audit.sessionUserId)`, so the view after a
    decision applies the same staff and `viewed_at` rule.
  - `check()`: SQLSTATE `42501` with the D4 message throws
    `Error('Team accounts cannot decide')`.
- `src/server/quote-public.ts`:
  - `requestAudit()`: reads `getRequestHeaders()`; `userAgent` from
    `user-agent`; `ipHash = auditIpHash(headers)`; `sessionUserId` = the
    `auth.getUser()` id from `createSupabaseServerClient()`, called only
    when a cookie name matches `/^sb-.+-auth-token(?:\.\d+)?$/` (a whole
    or chunked session cookie, not the PKCE code verifier); any error →
    null, and `Sentry.captureException` unless it is a missing session
    (`isAuthSessionMissingError`), as built in e3d92e5.
  - `publicQuoteRequest` maps `Team accounts cannot decide` to the message
    "You're signed in to this company's team account. Customers accept or
    decline from their own link. If the customer approved by phone, an
    owner, admin or dispatcher can record it on the quote in the CRM."
    (`ok: false, unavailable: false`).
- `src/integrations/quotes/public.functions.ts`: `getQuote`, `approve`,
  `decline` pass `requestAudit()` values through; `postMessage` passes the
  session user (Q-E). `listMessages` is unchanged.
- `postPublicMessage(token, body, clientMessageId, sessionUserId)` calls
  `portal_token_post_customer_message`; SQLSTATE `42501` with the Q-E
  message throws `Error('Team accounts cannot post')`, which
  `publicQuoteRequest` maps to "You're signed in to this company's team
  account. Only the customer can post here; reply from the quote in the
  CRM." (`ok: false, unavailable: false`).
- `src/integrations/quotes/public.schemas.ts`: `publicQuoteSchema` adds
  `viewer_is_staff: z.boolean()`, `approved_via:
z.enum(['customer_link','customer_account','staff_phone']).nullable()`,
  `approved_at: z.string().nullable()`.
- `src/server/quote-email.ts`: remove `generateQuoteToken` (no caller left)
  and its test; keep the `/^[a-f0-9]{64}$/` guard in `sendQuoteEmail`.
- `src/types/database-client.ts` `NullableArgs`: add
  `send_quote_as: 'p_issued_ip_hash'`,
  `rotate_quote_token_as: 'p_issued_ip_hash'`,
  `portal_token_view_quote: 'p_viewer_user_id'`,
  `portal_token_accept_quote: 'p_session_user_id' | 'p_ip_hash' |
'p_user_agent'`, `portal_token_decline_quote: 'p_session_user_id' |
'p_reason'`. Distinct names keep each entry a single, non-union `Args`
  (D15).

### Procedures

| Procedure                     | Input                               | Output                                                 | Roles allowed                                    |
| ----------------------------- | ----------------------------------- | ------------------------------------------------------ | ------------------------------------------------ |
| `quotes.send` (changed)       | `{ organizationId, quoteId }`       | `{ id, deliveryStatus }` (unchanged; never the token)  | owner, admin, dispatcher (`manageRequests`)      |
| `quotes.retryDelivery` (chg.) | `{ organizationId, quoteId }`       | same                                                   | same                                             |
| `quotes.get` (changed)        | `{ organizationId, quoteId }`       | adds `approval` (below) and `delivery.recipient_email` | same                                             |
| `quotes.recordPhoneApproval`  | `{ organizationId, quoteId, note }` | `{ id }`                                               | owner, admin, dispatcher (`recordPhoneApproval`) |

- **How the actor and headers reach `deliver()`**: `scope.ts`'s `OrgCtx`
  stays as it is (other helpers keep the narrow type). `quotes.ts` adds
  `type DeliverCtx = OrgCtx & { user: { id: string }; headers: Headers }`
  and changes `deliver(ctx: DeliverCtx, quoteId, retry)`. The `send` and
  `retryDelivery` mutations already pass their full `ctx`, which has
  `user` from `protectedProcedure` and `headers` from `createTRPCContext`
  (the fetch `Request`'s headers), so the call sites type-check unchanged.
- `deliver()` calls `issueQuoteLink` with `actorUserId: ctx.user.id`,
  `organizationId: ctx.organizationId`, `issuedIpHash:
auditIpHash(ctx.headers)`, instead of `ctx.supabase.rpc`. The rest
  (config and recipient checks before minting, email, delivery recording)
  is unchanged. This is the new service-role use from a tRPC procedure,
  recorded in `docs/database/README.md` and ADR 0019 (Commits, step 3).
- `quotes.get` adds to `QUOTE_COLUMNS`: `approved_by_user_id, approved_via,
approval_note, approval_user_agent, approval_staff_session,
approval_same_network`, and to `DELIVERY_COLUMNS`: `recipient_email`. It
  looks up the display name of `approved_by_user_id` in
  `organization_members` (active-org filter plus RLS) and returns
  `approval: { via, at, by: name | null, note, userAgent, staffSession,
sameNetwork } | null`. The IP hash isn't on `quotes`, so it can't be
  selected.
- `recordPhoneApproval`: input `note: z.string().trim().min(1).max(500)`;
  `ctx.supabase.rpc('record_phone_approval', { p_organization_id:
ctx.organizationId, p_quote_id, p_note })`; errors through `dbError`
  (`P0002` → NOT_FOUND, `55000` → CONFLICT, `23514` → BAD_REQUEST, as
  `src/integrations/trpc/errors.ts` maps them today).

Procedure tests (`src/integrations/trpc/quotes.test.ts`, existing mock
style; not `test/fake-supabase.ts`):

- `send`/`retryDelivery`: the admin RPC (`send_quote_as` /
  `rotate_quote_token_as`) gets `p_actor_user_id = user.id`,
  `p_organization_id` = active org, the IP hash from `X-Real-IP`; no
  `ctx.supabase.rpc` token call; the response never contains the token; a
  minting error sends no email; multi-org user with org B active → org B's
  id; worker → FORBIDDEN, no RPC.
- `recordPhoneApproval`: owner, admin, dispatcher → RPC called with the
  active org; worker → FORBIDDEN, no RPC; non-member and portal-only user
  (no membership row) → FORBIDDEN; multi-org user with org B active → RPC
  gets org B's id, never the other; cross-tenant quote id → `P0002` →
  NOT_FOUND; blank or 501-character note → BAD_REQUEST, no RPC.
- `get`: maps each channel, resolves the staff name, legacy (null) →
  `approval: null` fields.
- `src/server/trusted/quotes.test.ts` and
  `src/integrations/quotes/public.functions.test.ts`: accept/decline call
  the new function names with the session id, IP hash and truncated user
  agent; staff refusal maps to the team-account message and isn't reported
  as "unavailable"; no session cookie → `getUser` not called; `getUser`
  error → null session.

### Routes and UI

| Route                        | Screen                                  | States                                                                                                                                                   |
| ---------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/requests` (request drawer) | Quote builder view (`RequestWorkspace`) | sent: "Mark approved by phone" button (permitted roles only); dialog idle, pending, error; approved/converted: approval source panel per channel; legacy |
| `/q/$token`                  | Customer quote review (`PublicQuote`)   | staff viewer: banner, no Accept/Decline; approved by phone: customer-facing note; staff refusal error message (race: signed in after load)               |

- **`PhoneApprovalDialog`** (new, `src/components/quotes/`), built on the CRM
  `Modal`, `Btn`, `TextArea` like `SendQuoteDialog`:
  - Title "Record a phone approval?"
  - Body: "Use this only when the customer approved quote {number}
    ({total}) by phone or in person. It's saved as recorded by you, labeled
    "Staff-recorded" here and on the customer's link, and it can't be
    undone."
  - Field "Who approved, and when" (required, 500 max), e.g. "Jane Doe, call
    on Dec 11 at 2 pm".
  - Buttons "Record approval" (primary, disabled until the note is valid or
    while pending) and "Cancel". Errors stay in the dialog; the note is kept.
- **Button**: in `BuilderView`'s header actions next to "Back to quotes",
  only for `status === 'sent'` and when `permissions` includes
  `recordPhoneApproval` (threaded from `src/routes/_authed/requests.tsx`
  into `RequestWorkspace`). After success, invalidate `quotes` and
  `requests` (as `refresh()` does) so "Schedule visit" appears.
- **`ApprovalSource`** (new): shown under the header badges for
  approved/converted quotes.
  - `customer_link`: "Approved by the customer from their emailed link ·
    {date time}". Warnings (attention tone) when `sameNetwork`: "Approved
    from the same network this quote was sent from. Worth checking with the
    customer if that's unexpected."; when `staffSession`: "This browser was
    signed in to a former or invited team account."
  - `customer_account`: "Approved by the customer in their portal account"
    (nothing produces it until issue #46; rendered so the type is total).
  - `staff_phone`: "Staff-recorded" badge, "Recorded by phone by {name} ·
    {date time}", the note. A deleted user (FK set to null) shows "a former
    team member".
  - null: "Approval source not recorded (approved before approval tracking
    began)."
  - Delivery details show "Link emailed to {recipient_email}" for links
    issued after this change.
- `useQuoteBuilder` (`src/integrations/quotes/quotes.ts`) gains
  `recordPhoneApproval(note) => Promise<boolean>` and its pending/error
  state, like `pullBack`.
- **`PublicQuote`**: when `viewer_is_staff`, replace the decision block with
  an info panel: "You're signed in to {organization}'s team account.
  Customers accept or decline from their own link. If the customer
  approved by phone, an owner, admin or dispatcher can record it on the
  quote in the CRM." (Workers can't see Mark approved by phone, so the copy
  names the roles that can.)
  The conversation stays readable, and its composer is replaced by a note
  that only the customer can post here (Q-E). When approved and `approved_via =
'staff_phone'`: "Approved by phone: {organization} recorded your approval
  on {date}. If that's not right, send a message below." (D13).

Stories with `play` tests (all under `src/components/`):

- `quotes/PhoneApprovalDialog.stories.tsx`: `NoteRequired`,
  `RecordsTrimmedNote`, `Pending`, `ErrorKeepsNote`, `Cancel`.
- `quotes/ApprovalSource.stories.tsx`: `CustomerLink`,
  `CustomerLinkWorthChecking`, `CustomerAccount`, `StaffPhone`,
  `StaffPhoneFormerMember`, `Legacy`.
- `quotes/PublicQuote.stories.tsx`, the staff and phone states:
  `TeamAccountViewer` (banner, no Accept or Decline), `ApprovedByPhone`
  (the customer's phone-approval text), `TeamAccountRefused` (the server's
  team-account error shown in the alert).
- `quotes/QuoteConversation.stories.tsx`: `ReadOnlyForTeamAccount` (Q-E:
  the note replaces the composer, no Message field or Send button).
- `requests/RequestWorkspace.stories.tsx`, where the button lives:
  `SentRecordPhoneApproval` (a sent quote with the permission: record a
  phone approval, see Staff-recorded and the note, the button gone, and,
  since d319893, exactly one Totals heading and one Quote messages list
  after the re-render) and `SentWithoutPermission` (no button).
- Fixtures updated for the new fields, with no new stories:
  `quotes/QuoteEditor.stories.tsx`, `quotes/QuoteHooks.stories.tsx`,
  `requests/RequestDetail.stories.tsx`.

### Docs

- `docs/database/README.md`: a Conventions bullet, **Service-role RPCs
  behind staff procedures**: a staff tRPC procedure may call a
  `service_role`-only definer function through `src/server/trusted/` when
  the result must not reach the caller (here: the raw quote link token).
  Such a function takes the acting user's id explicitly and re-checks the
  membership and role in SQL, because `auth.uid()` is null under the
  service role; the procedure still checks the permission first. First use:
  `send_quote_as` and `rotate_quote_token_as`. It is an exception to ADR
  0009's per-request-client rule, so it is recorded in a new ADR (next
  bullet) and the Conventions bullet links it. (PR #140 adds another
  Conventions bullet; keep both on merge.)
- `docs/database/decisions/0019-service-role-rpcs-behind-staff-procedures.md`
  (new): amends ADR 0009 with the rule above, why the raw link token must
  not reach the staff caller, the conditions (explicit actor id, membership
  and role re-checked in SQL, permission checked first in the procedure,
  `service_role` only), and the first use. Its row goes in
  `docs/database/decisions/README.md`. ADR 0009's own status line is a
  #126 file, so its "Amended by 0019" note waits for #126 to merge
  (Out of scope).
- `docs/database/tables/quotes.md`: channel enum, new columns and check,
  trigger rules, `quote_approval_networks`, the new functions and grants,
  the old signatures marked "deprecated, dropped by
  `quote_approval_guard_contract`", `approve_quote`/`decline_quote` marked
  disabled until issue #46, `record_phone_approval`; remove "approving user
  is not recorded" wording.
- `docs/database/tables/clients.md`: the `client_portal_users` guard and
  the missing `granted_by` (left to issue #46).
- `docs/database/erd.md`: new token and quote columns, the new table.
- `docs/database/seed.md`: the seed's quote links come from
  `send_quote_as`, and approvals and declines go through
  `portal_token_accept_quote` / `portal_token_decline_quote`.

### Acceptance criteria

1. The app mints links only through `send_quote_as` /
   `rotate_quote_token_as`, which `authenticated` can't execute and which
   take no hash; staff procedures and staff UI never receive a raw token.
   (The old `send_quote(uuid, text)` / `rotate_quote_token(uuid, text)`
   remain callable until the contract PR; its acceptance criteria close
   that.)
2. A signed-in active member (any role) of the quote's company gets the
   team-account message on `/q` accept or decline, and the quote and
   request are unchanged. A member of another company can accept.
3. `approve_quote` and `decline_quote` can't be executed by
   `authenticated` or `service_role`.
4. No one (including `service_role`) can add a member of a company as a
   portal user of that same company.
5. Every approval made through the new code has `approved_via`; link
   approvals store an IP hash in `quote_approval_networks` (when
   configured, never readable by `authenticated`), a truncated user agent,
   the staff-session flag and the same-network flag; no raw IP is stored
   anywhere.
6. Owner, admin and dispatcher can record a phone approval with a note;
   workers can't see or call it; the quote becomes approved with the client
   linked or created and the request `approved`; Schedule visit works next.
7. The staff quote view shows the approval source for each channel and
   flags same-network and staff-session approvals; the customer link shows
   phone approvals.
8. A staff member opening `/q` while signed in doesn't stamp `viewed_at`.
9. The audit columns can't be changed after the approval; `approved_at`
   can still be re-dated by the owner role (seed).
10. Applying the migration breaks nothing on deployed `main` or on other
    branches: the six old signatures (the five in Verified facts and
    `portal_token_post_message`) keep their bodies and grants.
11. A signed-in active member of the quote's company can't post in the
    customer's conversation on `/q` (Q-E): the server refuses it and the
    page hides the composer behind the staff banner.
12. pgTAP (new and updated files), procedure tests, stories, lint, prettier
    and tsc pass; the advisors show no new warning other than the
    documented `record_phone_approval` definer entry and the "RLS enabled,
    no policies" info for `quote_approval_networks`.

## Commits

1. `Add quote approval guard plan` (planner): this file. Done.
2. `Revise quote approval guard plan after audit round 1` (planner) and
   `Revise quote approval guard plan after audit round 2` (main agent):
   done; a third revision records round 3, a fourth the round 4
   fixes, and a fifth round 5 and its notes.
3. `Add quote approval guard migration and database tests` (main agent):
   the migration file, the new pgTAP file, the four updated pgTAP files,
   `supabase/seed.sql`, and the `docs/database` changes under Docs. Done
   as files; applying them is step 4.
4. Apply the migration and replace the pending types (**main agent only**,
   before merge; not done yet). Until then `src/types/database-pending.ts`
   stands in for the generated types (Scope-change log). In this order:
   1. Compare `list_migrations` with `supabase/migrations/`. Until PR #144
      merges, expect the live history in Verified facts (the flattened
      #144 set `20261210160001` … `20261210160015`, plus `20261210165505`
      and `20261211142218`) and nothing else; anything more or less stops
      the step and goes to the user.
   2. `apply_migration` named `quote_approval_guard`. The migration only
      adds (D16), so this is safe for deployed `main` and every other
      worktree.
   3. Rename `supabase/migrations/20261211170000_quote_approval_guard.sql`
      to the version the tool assigned, and update every reference that
      `git grep 20261211170000` finds outside this plan: today two in
      `docs/database/tables/quotes.md` and one in
      `docs/database/tables/clients.md`. The header comment of
      `src/types/database-pending.ts` also names it, but that file goes in
      step 6.
   4. Run every quote pgTAP file through `execute_sql` (and, from one other
      open branch's checkout, its `quote_send_merge_test.sql` to confirm
      the old signatures still pass), then the security and performance
      advisors.
   5. `pnpm db:types` inside `devenv shell`. `src/types/database.ts` is
      #126's file, so **redo this after #126 merges** (merge `main` in,
      regenerate, never hand-merge).
   6. Delete `src/types/database-pending.ts` and its merge in
      `src/types/database-client.ts` (the pending imports, `WithColumns`,
      the `Tables` override, the `PendingFunctions` merge and the
      `quote_approval_channel` entry in `Enums`). Callers already read the
      types through `database-client.ts`, so no other file changes.
   7. `pnpm typecheck`: any difference between the pending and the
      generated types shows here. Fix the callers, never the generated
      file.
5. `Mint quote links in the database and guard customer decisions`
   (implementer): trusted code, `quote-public.ts`, public server functions
   and schemas, `database-client.ts`, `quotes.send`/`retryDelivery`/`get`
   with `DeliverCtx`, remove `generateQuoteToken`, unit and procedure
   tests. Done (e4f1e57, with review fixes in 74fadc0, f4ef96b, e3d92e5).
6. `Add phone approval and approval source to quotes` (implementer):
   permission key, `quotes.recordPhoneApproval`, hook, `PhoneApprovalDialog`,
   `ApprovalSource`, `RequestWorkspace`/`requests.tsx` wiring,
   `PublicQuote` states, stories with play tests. Done (a88e2fa, with
   review fixes in d319893, 222e162, 66002ca).
7. `Record quote approval screens` (main agent or implementer after the
   running-app check): `docs/quotes/ui.md` section and shots. Not done:
   it waits on step 4, because the running app needs the migration
   applied.
8. `Regenerate database messages` (whichever of this PR and PR #140 merges
   `main` second): `pnpm db:messages` and commit `messages.gen.ts`, so the
   new `raise` messages (D4, (11), (12)) are listed. #140's staleness test
   enforces it.
9. Follow-ups that touch PR #126's files, done in this PR only if #126 has
   merged first (merge `main` in), otherwise as a small docs PR right after:
   `docs/database/rls.md` (accepted advisor finding for
   `record_phone_approval`; `send_quote_as`/`rotate_quote_token_as`
   service-role with an explicit actor; `approve_quote`/`decline_quote`
   disabled; `client_portal_users` guard in the policy matrix;
   `quote_approval_networks` in the service-role-only row of the policy
   matrix and in the accepted "RLS enabled, no policies" advisor finding) and
   `docs/design/decisions.md` (the user's option-2 decision and the
   phone-approval labeling).

Q-E's parts go with the commit of their layer: its function in step 3,
its trusted code and server function in step 5, and the `/q` composer in
step 6.

No step here takes the PR out of draft or marks the plan `implemented`
until the user has approved D1 by name and it is logged in Decisions
(header, "Merge precondition (D1)").

## Contract PR (`db/quote-approval-guard-contract`)

A second, small PR. Full tier (it changes schema and grants), with its own
plan file `docs/plans/quote-approval-guard-contract.md` written from the
steps below and audited as usual. It closes M4's caller-chosen-hash path.

**Start only when all hold** (the main agent checks and records each in
that plan):

1. This PR is merged to `main`.
2. The deploy of that merge is live: the `deploy.yml` run for the merge
   commit succeeded with `DEPLOY_ENABLED = true`, or `DEPLOY_ENABLED` is off
   and no server runs an older build (ask the user if unsure).
3. No open PR branch calls the old names:
   `git grep -nE "'(send_quote|rotate_quote_token|portal_token_get_quote|portal_token_approve|portal_token_decline|portal_token_post_message)'|public\.(send_quote|rotate_quote_token|portal_token_get_quote|portal_token_approve|portal_token_decline|portal_token_post_message)\(" origin/<branch> -- src supabase/tests supabase/seed.sql ':!supabase/tests/quote_approval_guard_test.sql'`
   is empty for every open PR, after each has merged `main` in. This PR's
   own test file is excluded because it names the old signatures on
   purpose (the expand guard that C3 flips). A branch that still calls
   them is asked to merge `main` first.
4. No open PR adds a migration that recreates or calls the old names:
   for each open PR, the same pattern over the migration files it adds
   (`git diff --name-only --diff-filter=A origin/main...origin/<branch> -- supabase/migrations`)
   finds nothing. PR #142 in particular must define its rewired send and
   rotate checks on the `_as` functions and must not recreate
   `send_quote(uuid, text)` or `rotate_quote_token(uuid, text)`
   ("Coordination with PR #142").

**Steps**:

- C1. Migration `quote_approval_guard_contract`: `drop function
public.send_quote(uuid, text)`, `public.rotate_quote_token(uuid, text)`,
  `public.portal_token_get_quote(text)`, `public.portal_token_approve(text,
uuid[])`, `public.portal_token_decline(text, text)`, and (Q-E)
  `public.portal_token_post_message(text, text, uuid)`.
- C2. Same migration: `create or replace private.quote_before_update` to
  also raise `23514` on `sent → approved` when `approved_via` is null.
- C3. pgTAP: in `quote_approval_guard_test.sql`, flip the expand guard to
  `to_regprocedure(...) is null` for all six, and assert the C2 rule.
- C4. `docs/database/tables/quotes.md`: remove the deprecated signatures;
  `pnpm db:types`; `pnpm db:messages` if PR #140 has merged.
- C5. Verify, reviewer, security gate, merge, as for any full-tier PR.

Acceptance: `authenticated` can no longer execute any function that takes
a caller-chosen token hash; the six old signatures (C1) are gone; an approval
without `approved_via` is refused.

## Handover to issue #46

Issue #46's plan (customer accounts after a quote email, disabled and
opt-in) must, before any portal account can approve or decline:

- rewrite `approve_quote` / `decline_quote` (or replace them): refuse
  active members of the quote's company (D4), set `approved_via =
'customer_account'`, record the IP hash (in `quote_approval_networks`)
  and the user agent, and only then re-grant execute;
- add `granted_by` (and a granted-at stamp) to `client_portal_users`, set
  by trigger from `auth.uid()`, and decide whether staff may still insert
  rows directly or only through a definer function tied to the opt-in;
- keep the `client_portal_user_not_member` trigger.

Issue #46's plan is open as PR #148 (`feat/customer-accounts`), and it
plans to edit `supabase/tests/quote_approval_guard_test.sql` (this PR's
file). Whichever of the two merges second merges `main` in and keeps both
sets of assertions; the expand guard in that file stays until the
contract PR flips it.

## Coordination with PR #142 (access control)

- Catalog: add `quotes.record_phone_approval` (Quotes group, "Record a
  customer's approval by phone", A ✓, D ✓, W —); its mapping table gains
  `recordPhoneApproval` → `quotes.record_phone_approval`.
- SQL rewiring: `record_phone_approval`'s `has_org_role(…,
'{owner,admin,dispatcher}')` → `private.has_permission(org,
'quotes.record_phone_approval')`. `send_quote_as` and
  `rotate_quote_token_as` hard-code `role in ('owner','admin','dispatcher')`
  for an explicit actor (no `auth.uid()`), so #142 needs an actor-taking
  variant (for example `private.member_has_permission(actor, org,
'quotes.send')`); its "no role literal in public function bodies" test
  will flag them. The staff refusal on the link (any active member) is not
  role-based and stays.
- #142's plan names `send_quote` and `rotate_quote_token`; after this PR
  the live callers are the `_as` versions, and after the contract PR the
  old names are gone. #142 must rewire only the `_as` functions and must
  not recreate `send_quote(uuid, text)` or `rotate_quote_token(uuid, text)`,
  since the contract PR's precondition 4 checks its migrations for that.
  The old bodies hold the role literal `'{owner,admin,dispatcher}'`, which
  #142's "no role literal in public function bodies" test would flag. So
  #142 either merges after the contract PR, or exempts the two deprecated
  signatures in that test until the contract PR drops them. It doesn't
  rewrite them.
- ADR numbers: #142's plan moves from 0017 to 0020.

## Unhappy paths

- **Window between applying the migration and deploying this PR**: nothing
  breaks (D16). Deployed `main` keeps using the old functions; approvals
  made there get `approved_via` null and show "Approval source not
  recorded". The caller-chosen-hash path stays open until the contract PR.
- **Two copies of the quote functions during the window**: a fix to an old
  function body in another PR must also go to the new name. The reviewer
  checks open PRs for edits to the six old functions (the five in Verified
  facts and `portal_token_post_message`) before this PR merges.
- **Staff in a private window**: gets through, as the user accepted. It's
  recorded as `customer_link` with the IP hash; from the office network it
  sets `approval_same_network`; the link's `recipient_email` shows if the
  link went to a staff address.
- **Session check fails** (Auth outage, expired session): treated as no
  session and audited the same way. Reported to Sentry, except a missing
  session (`isAuthSessionMissingError`), which is just a signed-out viewer.
  Only session cookies (`/^sb-.+-auth-token(?:\.\d+)?$/`) trigger the
  check. Not a refusal, so a customer with a stale cookie can still
  approve.
- **No `PORTAL_IP_HMAC_KEY` or no `X-Real-IP`**: no `quote_approval_networks`
  row and `approval_same_network` null; approval proceeds.
- **Customer and office on one network** (customer visits the office): the
  same-network warning appears; the copy says "worth checking", not
  "staff approved".
- **Concurrent customer approval and phone approval**: both lock the quote;
  the second sees `approved` and gets `55000` (phone) or `P0002` (link
  resolve requires `sent`). The dialog shows the error ("This quote is no
  longer waiting for approval"), and the quote view updates through its
  polling.
- **Phone approval on an expired or pulled-back quote**: `55000`, shown in
  the dialog.
- **Request without contact email** (no client, no email):
  `client_for_request` raises `55000`; the dialog shows it and nothing
  changes (same as the customer path).
- **Staff signs in after loading `/q`**: the decision is refused server-side
  with the team-account message.
- **A dispatcher adds a second account as a portal user**: allowed by the
  policy, but the account can't approve or decline anything (D3).
- **Minting succeeds but the email fails**: unchanged from today
  (`failed`/`pending` delivery; retry rotates the link).
- **Malformed IP hash or overlong user agent from trusted code**: `23514`
  (send/rotate, at the insert) or `22023` (accept) / truncated; server
  code only ever passes `auditIpHash` output or null.

## Out of scope

- Portal-account approval (issue #46; see "Handover to issue #46"), and a
  `granted_by` column on `client_portal_users`.
- Decline audit columns and a staff-recorded phone decline.
- Company-configurable (ABAC) permissions; this plan only adds a separate
  key that maps to `quotes.record_phone_approval`.
- Backfilling `approved_via` for existing approvals.
- Selecting optional lines in a phone approval (empty selection, as on the
  customer page today).
- Any change to quote expiry, rotation, conversation or dispatch rules.
- ADR 0009's "Amended by 0019" status line, and the `rls.md` definer list
  entries for the new functions: both files are on PR #126's list, so a
  docs follow-up adds them after #126 merges (Follow-ups).

## Follow-ups (not built here)

- **`docs/database/rls.md`, after PR #126 merges** (it is #126's file;
  Commits step 9 has the detail): accepted-advisor entries for the seven
  new public `security definer` functions (`send_quote_as`,
  `rotate_quote_token_as`, `portal_token_view_quote`,
  `portal_token_accept_quote`, `portal_token_decline_quote`,
  `portal_token_post_customer_message`, `record_phone_approval`); the
  `quote_approval_networks` rows (service-role-only in the policy matrix,
  and the accepted "RLS enabled, no policies" finding); and the portal
  user's approve/decline in the `quotes` row of the policy matrix, which
  becomes disabled until issue #46.
- **Links issued outside the app**: a link minted through the old
  `send_quote(uuid, text)` or `rotate_quote_token(uuid, text)` has no
  `issued_by`. Until the contract PR drops them, the approval source panel
  flags a link approval through such a link as "issued outside the app".
- **`PORTAL_IP_HMAC_KEY` unset in production**: a one-time Sentry warning
  when the key is missing in production, since then no IP hash is recorded
  and `approval_same_network` stays null (Assumptions).

## Dependencies not to add

None. `node:crypto`, pgcrypto (`extensions`) and the existing shadcn/CRM
components cover it.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

The main agent also runs, through the Supabase MCP `execute_sql`, each of
`supabase/tests/quote_approval_guard_test.sql`,
`quote_send_merge_test.sql`, `quote_request_link_test.sql`,
`quote_conversation_test.sql` and `quote_line_frequency_test.sql`; each
must print only `ok` lines ending in `1..N`. CI already runs the pgTAP
files: this branch merged `origin/chore/ci-database-tests` (PR #139) at
8360866, so until #139 merges this PR's diff also shows #139's commits.

## Verification

The workflow's Definition of done, plus:

- Running app, seeded QA org: send a quote; open the emailed link signed in
  as the owner (banner, no decision buttons, `viewed_at` unchanged); open
  it signed out with `X-Real-IP` set to a different address and approve
  (`customer_link`, no warning); repeat on another quote with the sender's
  address (same-network warning); record a phone approval as a dispatcher
  on a request-only quote, then Schedule visit; check a worker sees no
  button. Capture the shots for `docs/quotes/ui.md`.
- Advisors: no new warning except the documented definer entry for
  `record_phone_approval` and the "RLS enabled, no policies" info for the
  service-only `quote_approval_networks` (the same as
  `optimization_run_payloads`).
- For the same-network warning in the running-app check, `.env.local`
  needs `PORTAL_IP_HMAC_KEY`, and `X-Real-IP` must be set on the staff send
  as well as on the `/q` approval; otherwise both hashes are null and the
  warning reads as unknown, not true.
- No test spells the old names, even in a negative assertion (for example
  `not.toBe('send_quote')`): that would match the `rg` above and the
  contract PR's precondition 3.
- Both return nothing (the app uses only the new names):

  ```
  rg -n "generateQuoteToken|p_new_token_hash|rpc\('(send_quote|rotate_quote_token)'" src -g '!src/types/database.ts'
  rg -n "'(send_quote|rotate_quote_token|portal_token_get_quote|portal_token_approve|portal_token_decline|portal_token_post_message)'" src -g '!src/types/database.ts'
  ```

  `p_token_hash: tokenHash` is not in the pattern: the kept message
  functions in `src/server/trusted/quotes.ts` still pass it. The generated
  types are excluded because they list the old signatures until the
  contract PR drops them.

## Audit log

### Round 1 (`plan-auditor`): needs-changes

| #   | Blocking finding (recurring?)                                                                                                                                                                                                                                                  | Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Portal-account path (no): a dispatcher can insert a `client_portal_users` row for a second account they control (the insert policy doesn't check `user_id`), approve through `approve_quote` as it with `approved_via = 'customer_account'` and no trace, then delete the row. | Fixed (D3, §10, §12). Verified no code calls `approve_quote`/`decline_quote` or writes `client_portal_users` (this branch and every open PR). Revoke execute on both from `authenticated` and `service_role` until a portal-account feature exists; `customer_account` kept for later; §10 and its tests shrunk; "Handover to issue #46" requires its own audit trail (granted-by, IP hash, user agent) before re-granting. `granted_by` left to #46; the trigger refusing org members stays.         |
| B2  | Deploy window (no): the migration dropped the five live signatures that deployed `main` and other worktrees call on the shared production project, while the plan said both "apply right before merge" and "apply at commit 2".                                                | Fixed (D15, D16, "Contract PR"). Expand/contract: this PR adds new functions under new names beside the unchanged old ones; the contract PR, after merge and deploy, drops the old signatures and only then closes M4's caller-chosen-hash path (stated in the header and Assumptions). New names, not overloads, to avoid PostgREST overload ambiguity and union `Args` types. The `approved_via` requirement moves to the contract migration because the old `portal_token_approve` doesn't set it. |
| B3  | Q-E (no): the header said every open question's recommendation was written into the plan, but Q-E's recommendation (block staff posting as "Customer") wasn't built.                                                                                                           | Fixed. Q-E stays out of scope (option 2 covers approving, not messaging) and is the one open question for the user; the header now says so.                                                                                                                                                                                                                                                                                                                                                           |

- **Non-blocking, adopted**:
  - Q-A to Q-D are agent defaults the user may veto (D1, D11, D12, D13),
    not questions.
  - New service-role use from a tRPC procedure recorded in
    `docs/database/README.md` Conventions, not a new ADR: ADR 0017 is
    already claimed by the plans of PRs #139, #140 and #142 (checked on
    `origin/chore/ci-database-tests`, `origin/fix/db-error-allowlist`,
    `origin/feat/access-control`); `rls.md` is left to PR #126's follow-up.
  - How `ctx.user.id` and `ctx.headers` reach `deliver()`: `DeliverCtx` in
    `quotes.ts`, `OrgCtx` unchanged (Procedures).
  - Audit columns: staff-facing ones on `quotes`, the IP hash in the
    service-only `quote_approval_networks` (D14, with reasons).
  - Commits step 8: whichever of this PR and #140 merges second runs
    `pnpm db:messages`; raise messages are plain text.
  - Permission key maps one to one to `quotes.record_phone_approval`; PR
    #142 must rewire the hard-coded `'{owner,admin,dispatcher}'` checks
    ("Coordination with PR #142").
  - Seed: the immutability trigger leaves `approved_at` alone, so `update
public.quotes set approved_at = …` keeps working, with a pgTAP
    assertion.
- **Unresolved**: Q-E, open for the user.
- **Pre-existing**: the `client_portal_users` insert policy accepts any
  `user_id` and has no `granted_by`; left to issue #46 (harmless while D3
  holds).

### Round 2 (`plan-auditor`): needs-changes

| #   | Blocking finding (recurring?)                                                                                                                                                         | Resolution                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B4  | The contract PR's precondition grep over `supabase/tests` matches this PR's own `quote_approval_guard_test.sql`, which names the old signatures on purpose, so it can never pass (no) | Fixed: the grep excludes that file with a `':!…'` pathspec, and the reason is written beside it.                                                                    |
| B5  | The Verification `rg` for `p_token_hash: tokenHash` matches the kept message functions in `src/server/trusted/quotes.ts:48,66`, so it can never return nothing (no)                   | Fixed: the pattern is `generateQuoteToken\|p_new_token_hash\|rpc\('(send_quote\|rotate_quote_token)'`, the generated types are excluded, and the reason is written. |

- **Non-blocking, adopted**: the service-role exception is ADR 0019 (now free, since #140 took 0017 and #139 took 0018), amending ADR 0009; the contract PR also scans the migrations open PRs add (precondition 4); PR #142 must not recreate the old signatures; the window until the contract PR is put to the user as an open question.
- **Non-blocking, to settle in the build and record in a Scope-change entry if it changes the design**: record which token was used on a customer approval; the unhappy path where #142 merges before this PR; column grants on `member_directory`; the wording of the `quote_approval_networks` grants; what happens when a portal user later becomes a member (part of the #46 handover).
- **Unresolved**: Q-E and the open window, both for the user.

### Round 3 (`plan-auditor`): pass, confidence high

- B4 and B5 closed: the auditor ran both commands on 43933df, and every remaining hit is in a file the plan rewrites. Not recurring.
- **Non-blocking, adopted**: #142's two ways around its role-literal test (Coordination); the header, Commits and Procedures references; moving `quote_send_merge_test.sql`'s two grant assertions off the old signature; no old names in negative assertions; the `rls.md` follow-up and advisor criterion cover `quote_approval_networks`; the running-app setup for the same-network warning; `decidePublicQuote` passes the session user to its re-read; #137's migration noted for the types step.
- **Noted**: PR #138 edits `quotes.ts` and `quotes.test.ts` too (small refactors near `get`), so expect a textual merge conflict.
- **Unresolved**: Q-E and the open window, both for the user.

### Round 4 (`plan-auditor`): needs-changes

Audits the plan as built, including Q-E and the user's go-ahead.

| #   | Blocking finding (recurring?)                                                                                                                                                                      | Resolution                                                                                                                                                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B6  | D1 (service-role minting behind a staff procedure, an exception to the CLAUDE.md tenancy rule) had no merge precondition, while Confidence said 95% though the user's go-ahead never named D1 (no) | Fixed (9fad1b3): the header adds "Merge precondition (D1)" (the user approves D1 by name, logged in Decisions; until then the PR stays a draft and the merge gate is not met); Confidence is 90%, capped by D1 and the unconfirmed Assumptions rows; Commits repeats the precondition |

- **Non-blocking, adopted**:
  - Q-E was built without a new audit round: this round covers it, and the
    Scope-change log's Q-E entry says so.
  - The types steps weren't explicit: Commits step 4 lists the apply,
    rename, pgTAP and advisors, `db:types`, deleting
    `database-pending.ts` and its merge, and `pnpm typecheck`, in order,
    with the expected live migration history in Verified facts.
  - The Stories section was stale: it now names each story file and story.
  - Stale "five" counts: Acceptance 10, D16, the Schema note, the
    Contract PR acceptance and Unhappy paths count
    `portal_token_post_message` too (six).
  - The Assumptions table didn't match the header: each row is "yes",
    "default" or "no" with the reason (dfc8b85).
- **Unresolved**: none.

### Review (`reviewer`): needs-changes

| #   | Blocking finding (recurring?)                                                                                                                                                       | Resolution                                                                                                                                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | `RequestWorkspace.tsx`: `QuoteEditor` and `QuoteConversation` were siblings with the same `key`, so after a phone approval React could keep a stale editor beside the live one (no) | Fixed (d319893): `BuilderView` is already keyed by organization and quote, so the inner keys go; `SentRecordPhoneApproval` now checks there is one Totals heading and one Quote messages list after the re-render |

- **Fixed in the same follow-up**: the approval channel type is read
  through the client database type (74fadc0); a test and a comment state
  that quote links are minted as the session user (f4ef96b); the session
  check on `/q` no longer matches the PKCE code-verifier cookie or reports
  a missing session to Sentry (e3d92e5); the team-account notice
  names the roles that can record a phone approval (222e162);
  `approved_by_user_id` is described as the phone approver (66002ca);
  ADR 0019 says a staff member is refused at accept and decline only while
  signed in (with this log).

### Round 5 (`plan-auditor`): pass

Audits the plan as built, after the review fixes. No blocking findings.

- **Non-blocking, adopted** (this commit):
  - The merge precondition now says that, once D1 is approved, ADR 0019
    and its row in `docs/database/decisions/README.md` become Accepted
    with the date, and that a rejected D1 means stopping to re-plan.
  - D5, the trusted-code section and the "Session check fails" unhappy
    path described the old cookie test and Sentry reporting; they now
    describe e3d92e5 (session cookies matching
    `/^sb-.+-auth-token(?:\.\d+)?$/`; a missing session isn't reported).
  - Layers touched: `src/routes/q/$token.tsx` does change (`readOnlyNote`).
  - The Verify command notes that CI already runs pgTAP, and that the diff
    shows PR #139's commits (merged at 8360866) until #139 merges.
  - Commits steps 5 and 6 are marked done; step 7 waits on step 4.
  - The "Open questions and decisions" section leads with D1 as the one
    open item.
  - The "Concurrent customer approval and phone approval" path says the
    dialog shows the error and the view updates through polling (wording
    only; no code change).
  - Verified facts count open PRs as #112, #126 and #136 to #149; the
    Handover section mentions PR #148, which plans to edit
    `quote_approval_guard_test.sql`.
  - The Docs list adds `docs/database/seed.md`.
- **Unresolved**: none in the plan. D1's approval by name and Commits
  step 4 are open, so Status stays short of `implemented`.

## Scope-change log

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                   | Why                                                                                                                                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-11 | Portal-account approval switched off instead of guarded (D3); work split into expand (this PR) and contract (`db/quote-approval-guard-contract`)                                                                                                                                                                                                                         | Audit round 1, findings B1, B2                                                                                                                                                                                                                |
| 2026-12-11 | Q-E built here: `portal_token_post_customer_message` refuses active members of the quote's company, and `/q` hides the composer for them; the contract PR also drops `portal_token_post_message(text, text, uuid)`                                                                                                                                                       | The user's answer to Q-E ("block it"), approved with the build. It is the plan's own recommended option for Q-E, so it was built before a new audit round; audit round 4 then covered it, and the reviewer and security gate cover the code   |
| 2026-12-11 | Build: `src/types/database-pending.ts` types the new columns, enum and functions, merged in by `database-client.ts`, instead of commit 4's regeneration; `NullableArgs` also lists `portal_token_post_customer_message: 'p_session_user_id'` (Q-E); the sent-quote stories with and without the permission are in `RequestWorkspace.stories.tsx`, where the button lives | `pnpm db:types` reads the remote, which doesn't have the migration, and agents don't apply migrations or hand-edit `src/types/database.ts` (#126's file). After the main agent applies the migration and regenerates, delete the pending file |
