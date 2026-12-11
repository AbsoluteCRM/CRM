# Plan: Quote approval guard (security sweep M4)

- **Slug / branch**: `quote-approval-guard` / `feat/quote-approval-guard`
- **Tier**: full. It changes schema, functions and grants, trusted server
  code, tRPC procedures, the public `/q/$token` route and staff UI.
- **Status**: draft
- **Confidence**: 88%. The approach (option 2) is the user's choice, and the
  facts below were read from the repo and from the live database
  (`pg_get_functiondef`, `pg_proc.proacl`, `information_schema` grants, read
  only on 2026-12-11). Below 95% because of the five open questions: where
  the link token is minted (Q-A), who may record phone approvals by default
  (Q-B), whether a note is required (Q-C), whether the customer link says
  an approval was recorded by phone (Q-D), and whether staff posting as
  "Customer" from `/q` is blocked too (Q-E). Each has a recommended default
  written into the plan.
- **Plan-mode file**: none. Written by a planning subagent in the worktree
  `/home/user/wt-quote-approval-guard`.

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
implementing." and "Plans look good. Begin working".

## Goal

A staff member can no longer approve or decline a quote as the customer from
a signed-in session, can no longer choose or learn the link token through the
API, and can no longer register as a portal customer of their own company.
Every approval records how it was made (customer link, customer portal
account, or staff-recorded phone approval) with an audit trail: a keyed hash
of the approver's IP, a truncated user agent, whether a signed-in account of
that company was present, whether the approval came from the same network
the link was sent from, and, for phone approvals, the staff member and a
note. Staff get a "Mark approved by phone" action that runs the same
downstream effects as a customer approval (optional lines cleared, client
linked or created, request status synced, ready for Schedule visit). The
staff quote view shows how each quote was approved.

## Verified facts (repo and live database)

- `send_quote(uuid, text)` and `rotate_quote_token(uuid, text)` are
  `security definer`, executable by `authenticated` (rotate also by
  `service_role`), and insert whatever `token_hash` the caller passes. So a
  staff member can call them directly through PostgREST with a hash of a
  token they chose, and then knows the raw link.
- `src/integrations/trpc/quotes.ts` `deliver()` makes the token in Node
  (`generateQuoteToken` in `src/server/quote-email.ts`) and calls the two
  RPCs through `ctx.supabase`. The raw token goes only into the email; staff
  procedures don't return it.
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
- `approve_quote(uuid, uuid[])` and `decline_quote(uuid, text)` (signed-in
  portal accounts, `authenticated`) admit any user listed in
  `client_portal_users` for the quote's client. No app code calls them.
- `client_portal_users`: RLS insert policy "Office staff can grant portal
  access" lets owner/admin/dispatcher insert any `user_id`, including their
  own. Column INSERT grants on `organization_id, client_id, user_id`. No app
  code writes it. Live: 0 rows, 0 rows where the user is a member.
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
- Permissions: `src/integrations/organization/permissions.ts` `can` map;
  quote procedures use `requireOrgPermission('manageRequests')` (owner,
  admin, dispatcher).
- IP hashing: `hashClientIp` in `src/server/trusted/portal.ts` HMACs
  `rateLimitSubject(ip)` (IPv6 → /64) with `PORTAL_IP_HMAC_KEY` and throws
  when the key or `X-Real-IP` is missing. Production sets `X-Real-IP` in
  Caddy from Cloudflare's `CF-Connecting-IP` (docs/deploy.md).
- Callers of the changed signatures: `src/integrations/trpc/quotes.ts`,
  `src/server/trusted/quotes.ts`, `supabase/seed.sql` (send, approve,
  decline), pgTAP `quote_send_merge_test.sql` (it asserts "service role
  cannot impersonate staff send"), `quote_request_link_test.sql`,
  `quote_conversation_test.sql`, `quote_line_frequency_test.sql`; unit tests
  `src/integrations/trpc/quotes.test.ts`, `src/server/trusted/quotes.test.ts`,
  `src/server/quote-email.test.ts` (`generateQuoteToken`).
- `src/integrations/trpc/errors.ts` maps `P0002` → NOT_FOUND, `55000` →
  CONFLICT, `42501` → FORBIDDEN, `23514`/`22023` → BAD_REQUEST.
- Remote migrations = repo migrations plus `visit_completion_photos` (open
  PR #126), as expected.

## Decisions

| #   | Question         | Answer (user's words or a faithful summary)                                                                                                                                                                                    |
| --- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q1  | Which fix for M4 | "2." Block staff, plus the audit trail: server-made links, approval refuses a signed-in staff member of that company, staff can't be portal customers, a separate staff-labeled "approved by phone" action. Includes option 1. |
| Q2  | Residual risk    | Accepted by choosing option 2: a staff member in a private window can still approve through a link they hold; the audit trail must show it.                                                                                    |
| Q3  | Permission model | The user wants fine-grained, company-configurable permissions in general (timeline). For this plan: a new, separate `can` key so that work can make it configurable later.                                                     |

Agent defaults (the user may veto them):

- **D1 Token minting (see Q-A)**: the database makes the token. `send_quote`
  and `rotate_quote_token` lose their hash parameter, generate 32 random
  bytes (`extensions.gen_random_bytes`), store only the SHA-256 hex, and
  return the raw token once. They become `service_role`-only and take the
  acting staff member's id explicitly, re-checking in SQL that the id is an
  active owner/admin/dispatcher of the org. The tRPC procedure checks the
  permission and calls them through trusted code, so the raw token reaches
  only server code and the email. This reverses the earlier test "service
  role cannot impersonate staff send"; the explicit actor check replaces
  `auth.uid()`.
- **D2 Who is "staff"**: any `active` member of the quote's organization, any
  role including worker. Members of other orgs are customers like anyone
  else. Invited or disabled members aren't refused but are flagged.
- **D3 Staff refusal applies to approve and decline**, on the link and on the
  portal-account RPCs. Error `42501` with message `staff_cannot_decide`.
- **D4 Session check on `/q`**: only when a Supabase auth cookie (`sb-…`) is
  present, call `auth.getUser()` server-side. A failed or invalid session is
  treated as no session (the same as a private window, and still audited),
  and reported to Sentry.
- **D5 IP hash**: new `auditIpHash(headers)` beside `hashClientIp` in
  `src/server/trusted/portal.ts`: HMAC-SHA256 with `PORTAL_IP_HMAC_KEY` over
  `'quote-audit:' + rateLimitSubject(ip)` (domain-separated from the
  request-portal rate limit), from `X-Real-IP`. It returns `null` instead of
  throwing when the key or header is missing, so an approval never fails on
  audit config, and has no `local-dev` fallback. No raw IP is stored.
- **D6 "Same network" flag**: the sender's IP hash is stored on each issued
  link; an approval whose IP hash equals the hash on any link of that quote
  sets `approval_same_network = true`. This is how a private-window staff
  approval from the office shows up. The UI words it as "worth checking",
  not as proof.
- **D7 Link recipient snapshot**: each issued link records `issued_by` and
  `recipient_email`, so a link sent to a changed (for example, a staff)
  address stays visible after the client's email is changed back.
- **D8 Legacy approvals** keep `approved_via` null and show "Approval source
  not recorded". No backfill guesses.
- **D9 Staff viewing `/q`**: a signed-in active member sees a banner instead
  of Accept/Decline, and the view doesn't stamp `viewed_at` (it would
  otherwise look like the customer opened it).
- **D10 Phone approval can't be undone**, like any approval (`approved` has
  no way back). The dialog says so.

## Open questions

Each has a recommended answer already written into the plan; the user's
answer may change it.

- **Q-A Token minting**: D1 (service-role functions with an explicit actor;
  staff can never see a raw token except in the email) is recommended.
  The alternative keeps `send_quote` callable by `authenticated`, generates
  the token in SQL and returns it to the caller; it's simpler and keeps
  ADR 0009's per-request client, but a staff member calling PostgREST
  directly would get a working link without needing email access.
- **Q-B Who may "Mark approved by phone"**: recommended owner, admin and
  dispatcher (the people who can send quotes), as a new `recordPhoneApproval`
  permission. Alternative: owner and admin only.
- **Q-C Required note**: recommended required, 1–500 characters ("Who
  approved, and when"), stored on the quote. Alternative: optional.
- **Q-D Customer sees phone approvals**: recommended yes. The customer's
  link says "Approved by phone: <company> recorded your approval on
  <date>", so a false entry is visible to the customer.
- **Q-E Staff posting from `/q`**: a signed-in staff member can also post in
  the customer's conversation, where the message shows as "Customer". Not
  part of option 2 as worded. Recommended: block it the same way (refuse
  `portal_token_post_message` for active staff and hide the composer behind
  the staff banner). Default in this plan: **not included** unless the user
  says yes; listed under Out of scope.

## Assumptions

| Assumption                                                                                                                                | User-confirmed? |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Option 2 covers both approve and decline on `/q` and on the portal-account RPCs (D3)                                                      | no              |
| Workers count as staff for the refusal (D2)                                                                                               | no              |
| Brief downtime of send/approve between applying the migration and deploying the code is acceptable pre-launch (ADR 0010)                  | no              |
| An IP-hash comparison is an acceptable "audit trail shows it" for private-window approvals (D6); there's no other signal without tracking | no              |
| A staff member who is also a genuine customer of their own company approves through another staff member's phone approval                 | no              |
| `PORTAL_IP_HMAC_KEY` is set in production (it already is required for the request portal)                                                 | no              |

## Design refs

- Mock: none. UI proposed below.
- Screens: `docs/quotes/ui.md`: new section "Approval source and phone
  approval"; update "Customer quote review" for the staff banner and the
  phone-approved state.

## Layers touched

- [x] Migration (`supabase/migrations/<ts>_quote_approval_guard.sql`)
- [x] RLS policies / grants / pgTAP tests
- [x] `docs/database` (`tables/quotes.md`, `tables/clients.md`, `erd.md`)
- [x] Types (`pnpm db:types`; must be redone after PR #126 merges)
- [ ] Middleware (none: existing `requireOrgPermission`)
- [x] tRPC procedures (`quotes.send`, `quotes.retryDelivery`, `quotes.get`,
      new `quotes.recordPhoneApproval`)
- [x] Routes / server functions (`/q/$token` wrappers)
- [x] UI components
- [x] Stories
- [x] Tests
- [x] Sentry (spans already wrap the server functions; add capture for
      failed session checks)
- [x] Design record (`docs/quotes/ui.md`, shots)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/integrations/organization/permissions.ts`,
`src/server/**`, `src/routes/**` (no change expected to `q/$token.tsx`
itself; its server functions live in `src/integrations/quotes/`).
The `security` agent gates the merge.

Files this plan must **not** change (open PR #126): `CLAUDE.md`,
`docs/process/feature-workflow.md`, `docs/database/rls.md`,
`docs/design/decisions.md`, `src/components/crm/JobDrawer.tsx`,
`src/integrations/trpc/jobs.ts`, `jobs.test.ts`,
`src/integrations/trpc/test/fake-supabase.ts`. `src/types/database.ts` is
regenerated, not hand-edited (see Commits).

## Changes

### Schema: migration `quote_approval_guard`

One new file, `supabase/migrations/<timestamp>_quote_approval_guard.sql`,
timestamped after the newest migration on `main` at the time it's written
(after any flattening another thread lands), applied under the name
`quote_approval_guard` and renamed to the version `apply_migration`
assigns. Every function: empty `search_path`, schema-qualified names,
explicit `revoke … from public, anon, authenticated, service_role` then the
grant listed.

**1. Enum** `public.quote_approval_channel`: `customer_link`,
`customer_account`, `staff_phone`.

**2. `quotes` columns** (all nullable, no defaults, none granted for INSERT
or UPDATE to `authenticated`; readable by office staff through the existing
table SELECT grant and RLS):

| Column                   | Type                     | Meaning                                                                                                      |
| ------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `approved_via`           | `quote_approval_channel` | How it was approved. Null only for approvals before this migration                                           |
| `approval_note`          | `text`                   | Staff note for phone approvals; check `char_length(btrim(...)) between 1 and 500`                            |
| `approval_ip_hash`       | `text`                   | Keyed hash of the approver's network (link approvals); check `~ '^[0-9a-f]{64}$'`                            |
| `approval_user_agent`    | `text`                   | Approver's user agent, truncated to 256 characters (link approvals); check `char_length <= 256`              |
| `approval_staff_session` | `boolean`                | Link approvals: the browser was signed in to an account with a non-active (invited/disabled) membership here |
| `approval_same_network`  | `boolean`                | Link approvals: IP hash equals the sender IP hash of any link issued for this quote; null when unknown       |

Check `quotes_approval_fields`:

- `approved_via is null` → all `approval_*` columns null;
- `approved_via = 'staff_phone'` → `approval_note` not null; IP, user
  agent, session and network columns null;
- `approved_via in ('customer_link', 'customer_account')` →
  `approval_note` null.

The check deliberately doesn't require `approved_by_user_id`: its FK is
`on delete set null`, so such a check would block deleting a staff or
portal user. The trigger below requires it at approval time instead.

`approved_by_user_id` keeps its meaning: the staff member for
`staff_phone`, the portal user for `customer_account`, null for
`customer_link` (no `auth.uid()` under the service role).

**3. `private.quote_before_update`** (`create or replace`, same body plus):

- on `sent → approved`, raise `23514` if `new.approved_via` is null, so every
  approving path has to declare its channel, and raise `23514` if the
  channel is `staff_phone` or `customer_account` and `auth.uid()` is null
  (those paths must have a signed-in caller);
- outside that transition, raise `55000` if `approved_via` or any
  `approval_*` column changes, so the trail can't be edited later (even by
  definer code or the owner role).

**4. `quote_share_tokens` columns**: `issued_by uuid` (FK → `auth.users`,
on delete set null; index `(issued_by)` per the FK-index convention),
`recipient_email text` (the address the link was emailed to, from
`private.quote_recipient_email` at send time), `issued_ip_hash text` (check
`~ '^[0-9a-f]{64}$'`). Column SELECT grants to `authenticated` for
`issued_by` and `recipient_email` (alongside the existing ones), not for
`issued_ip_hash` or `token_hash`. Legacy rows stay null.

**5. `send_quote`**: `drop function public.send_quote(uuid, text)`, then

```
public.send_quote(p_organization_id uuid, p_quote_id uuid,
                  p_actor_user_id uuid, p_issued_ip_hash text default null)
returns table (token_id uuid, token text)
security definer; grant execute to service_role only
```

- `P0002` unless `p_actor_user_id` has an `active` `organization_members`
  row in `p_organization_id` with role owner/admin/dispatcher (explicit
  query; `has_org_role` reads `auth.uid()`, which is null here), and the
  quote is `(p_organization_id, p_quote_id)` (locked `for update` as today).
- A malformed `p_issued_ip_hash` is rejected by the column's check
  (`23514`) at the token insert, after selections were normalized, so the
  whole call rolls back. The existing rollback test in
  `quote_send_merge_test.sql` uses this in place of its duplicate-hash
  trick, which can't be forced once the database picks the token.
- The rest of today's body unchanged (request lock, `draft` only,
  `valid_until`, recipient, at least one line, optional selections cleared,
  supersede the previous sent revision, `sent`, `sync_request_status`).
- Token: `v_token := encode(extensions.gen_random_bytes(32), 'hex')`;
  insert `token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex')`,
  `issued_by = p_actor_user_id`, `recipient_email = recipient`,
  `issued_ip_hash = p_issued_ip_hash`. Return `(id, v_token)`. The raw token
  is never stored. Its hash matches Node's
  `createHash('sha256').update(token)` over the same hex string, so the
  existing `tokenHash()` in trusted code keeps working.

**6. `rotate_quote_token`**: drop `(uuid, text)`; same new shape and actor
check as `send_quote`; otherwise today's body (sent only, lock live token,
must not be expired, revoke it, new token with `delivery_attempts + 1` and
the same `expires_at`), plus the three new token columns.

**7. `portal_token_get_quote`**: drop `(text)`; recreate as
`(p_token_hash text, p_viewer_user_id uuid)` (service role only). Same body
plus: `viewer_is_staff` = `p_viewer_user_id` is an active member of the
quote's org; when true, `viewed_at` is not stamped. JSON adds
`viewer_is_staff`, `approved_via` and `approved_at` (only for
approved/converted quotes; Q-D).

**8. `portal_token_approve`**: drop `(text, uuid[])`; recreate as

```
public.portal_token_approve(p_token_hash text, p_selected_optional_line_ids uuid[],
  p_session_user_id uuid, p_ip_hash text default null, p_user_agent text default null)
returns void; service_role only
```

After `resolve_quote_token(…, '{sent}')` (which locks the quote):

- `42501 staff_cannot_decide` if `p_session_user_id` is an active member
  of the token's org. Nothing changes.
- `22023` for a malformed `p_ip_hash`.
- Then today's effects (clear/apply optional selection, client via
  `client_for_request`, `sync_request_status`), with the status update also
  setting `approved_via = 'customer_link'`, `approval_ip_hash`,
  `approval_user_agent = left(nullif(btrim(p_user_agent), ''), 256)`,
  `approval_staff_session` (session user has a non-active membership row in
  that org; false when no session), `approval_same_network` (null when
  `p_ip_hash` is null or no link of the quote has an `issued_ip_hash`; else
  whether any matches).

**9. `portal_token_decline`**: drop `(text, text)`; recreate as
`(p_token_hash text, p_reason text, p_session_user_id uuid)`, service role
only, with the same staff refusal before declining. No decline audit
columns (out of scope).

**10. `approve_quote` / `decline_quote`** (portal accounts; `create or
replace`, signatures and grants unchanged): after locking the quote, raise
`42501 staff_cannot_decide` if `private.has_org_role(q.organization_id,
'{owner,admin,dispatcher,worker}')`. `approve_quote` sets
`approved_via = 'customer_account'`.

**11. `record_phone_approval`** (new):

```
public.record_phone_approval(p_organization_id uuid, p_quote_id uuid, p_note text)
returns uuid; security definer; grant execute to authenticated only
```

- `P0002` unless `private.has_org_role(p_organization_id,
'{owner,admin,dispatcher}')` and the quote is in that org (locked
  `for update`).
- `55000` unless `status = 'sent'`; `55000` if `valid_until` is before the
  org-local date (same rule as `approve_quote`).
- `23514` unless `btrim(p_note)` is 1–500 characters (Q-C).
- Effects, in the same order and with the same locks as
  `portal_token_approve`: clear optional selections (empty selection, same
  as the customer page), `client := coalesce(q.client_id,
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
`search_path`, no grants): raise `42501 staff_cannot_be_portal_user` if
`new.user_id` has any `organization_members` row (any status) in
`new.organization_id`. It applies to every role, `service_role` and the
owner included, so no caller can add a staff member as a portal customer of
their own company. Live data has no conflicting rows. Becoming staff after
being a portal user isn't blocked here; the runtime check in (10) covers it.

### pgTAP

New `supabase/tests/quote_approval_guard_test.sql` (dedicated fixtures,
`begin … rollback`, `_tap` pattern from `supabase/tests/README.md`): two
orgs A and B; A has owner, admin, dispatcher, worker, a disabled member and
an invited member; B has an owner; a portal-only user; a request-only quote
and a client quote in A.

- Grants: new `send_quote`/`rotate_quote_token`/`portal_token_*` are
  executable by `service_role` only; `record_phone_approval` by
  `authenticated` only; old signatures are gone (`to_regprocedure(...) is
null`); `anon` executes none.
- Minting: actor = A's worker, B's owner, a non-member, or a mismatched org
  → `P0002`; actor = A's dispatcher → returns a 64-hex token whose SHA-256
  equals the stored hash; `issued_by`, `recipient_email`, `issued_ip_hash`
  set; malformed ip hash → `23514` and the quote is still a draft with its
  optional selection and total restored. Rotate: same matrix, new token differs,
  old one revoked.
- Link approval: session = each active A member (owner, admin,
  dispatcher, worker) → `42501`, quote still `sent`, request status
  unchanged; session = B's owner → approved (cross-tenant staff is a
  customer here); session = A's disabled member → approved with
  `approval_staff_session = true`; no session, same IP hash as the sender →
  `customer_link`, `approval_same_network = true`; different hash → false;
  null hash → null; user agent of 400 characters stored as 256; the
  request-only quote gets a client and the request becomes `approved`.
- Link decline: active A member → `42501`; no session → declined.
- `portal_token_get_quote`: staff viewer → `viewer_is_staff` true and
  `viewed_at` stays null; customer → stamped; `approved_via` present after
  approval.
- Portal accounts: non-member portal user → `approve_quote` sets
  `customer_account` and `approved_by_user_id`; a portal user later added
  as an active member of A (row inserted before the membership) →
  `approve_quote` and `decline_quote` raise `42501`.
- `client_portal_users`: A's owner/admin/dispatcher inserting themselves or
  another A member → `42501`; inserting the portal-only user → ok; B's owner
  added as a portal user of A → ok; `service_role` inserting an A member →
  `42501`.
- `record_phone_approval`: owner, admin, dispatcher succeed (each on its own
  fixture quote); worker, B's owner (cross-tenant), non-member, portal user
  → `P0002`; `anon`/`service_role` lack execute; draft/declined/approved →
  `55000`; past `valid_until` → `55000`; blank or 501-character note →
  `23514`; request-only quote → client created, request `approved`,
  `approved_via = 'staff_phone'`, `approved_by_user_id` = caller; then
  `schedule_approved_request` as A's dispatcher creates the job and visit
  (dispatch works after a phone approval).
- Trigger: as `postgres`, `update quotes set status = 'approved'` without
  `approved_via` → `23514`; changing `approval_note` on an approved quote →
  `55000`; `approved_via = 'staff_phone'` with no `auth.uid()` → `23514`;
  the check constraint rejects `staff_phone` without a note; deleting the
  phone approver's auth user succeeds and leaves `approved_by_user_id`
  null.

Update existing tests to the new signatures (no behavior change intended):
`quote_send_merge_test.sql` (replace "service role cannot impersonate staff
send" with "authenticated cannot mint links" and "service role needs an
active office actor"), `quote_request_link_test.sql`,
`quote_conversation_test.sql`, `quote_line_frequency_test.sql`. They pass
the actor id and hash the returned token for `portal_token_*`.

### Seed

`supabase/seed.sql`: call `send_quote(v_org, v_q, v_owner, null)` and use
the returned `token` (hash it with `extensions.digest` for
`portal_token_approve`/`decline`); pass `p_session_user_id => null` and
user agent `'seed'`. Update the header comment that names these calls.

### Middleware

None. `requireOrgPermission` and `ctx.user` already exist.

### Permissions

`src/integrations/organization/permissions.ts`: add
`recordPhoneApproval: (r) => r !== 'worker'` (Q-B), with a comment that the
database checks the same roles in `record_phone_approval`. A separate key
lets the configurable-permissions work change it later without touching
`manageRequests`.

### Trusted and server code

- `src/server/trusted/portal.ts`: `auditIpHash(headers): string | null`
  (D5). Unit tests: same /64 gives the same hash; no key → null; no header →
  null; differs from `hashClientIp` for the same IP.
- `src/server/trusted/quotes.ts`:
  - `issueQuoteLink({ organizationId, quoteId, actorUserId, retry,
issuedIpHash })` → admin `rpc('send_quote' | 'rotate_quote_token')`;
    validates the row (`token_id` uuid, `token` 64 hex) and returns
    `{ data: { tokenId, token }, error }` so the procedure maps errors with
    `dbError` as it does today.
  - `getPublicQuote(token, viewerUserId)` passes `p_viewer_user_id`.
  - `decidePublicQuote(token, decision, reason, audit)` with
    `audit = { sessionUserId, ipHash, userAgent }`; passes
    `p_session_user_id` to both, and `p_ip_hash`/`p_user_agent` to approve.
  - `check()`: `42501` with message `staff_cannot_decide` throws
    `Error('Team accounts cannot decide')`.
- `src/server/quote-public.ts`:
  - `requestAudit()`: reads `getRequestHeaders()`; `userAgent` from
    `user-agent`; `ipHash = auditIpHash(headers)`; `sessionUserId` = the
    `auth.getUser()` id from `createSupabaseServerClient()`, called only
    when a cookie whose name starts with `sb-` and contains `-auth-token`
    is present; any error → null and `Sentry.captureException`.
  - `publicQuoteRequest` maps `Team accounts cannot decide` to the message
    "You're signed in to this company's team account. Customers accept or
    decline from their own link. To record a phone approval, open the quote
    and choose Mark approved by phone." (`ok: false, unavailable: false`).
- `src/integrations/quotes/public.functions.ts`: `getQuote`, `approve`,
  `decline` pass `requestAudit()` values through. Message functions
  unchanged (Q-E).
- `src/integrations/quotes/public.schemas.ts`: `publicQuoteSchema` adds
  `viewer_is_staff: z.boolean()`, `approved_via:
z.enum(['customer_link','customer_account','staff_phone']).nullable()`,
  `approved_at: z.string().nullable()`.
- `src/server/quote-email.ts`: remove `generateQuoteToken` (no caller left)
  and its test; keep the `/^[a-f0-9]{64}$/` guard in `sendQuoteEmail`.
- `src/types/database-client.ts` `NullableArgs`: add
  `send_quote: 'p_issued_ip_hash'`, `rotate_quote_token: 'p_issued_ip_hash'`,
  `portal_token_get_quote: 'p_viewer_user_id'`,
  `portal_token_approve: 'p_session_user_id' | 'p_ip_hash' | 'p_user_agent'`,
  `portal_token_decline: 'p_session_user_id' | 'p_reason'`.

### Procedures

| Procedure                     | Input                               | Output                                                 | Roles allowed                                    |
| ----------------------------- | ----------------------------------- | ------------------------------------------------------ | ------------------------------------------------ |
| `quotes.send` (changed)       | `{ organizationId, quoteId }`       | `{ id, deliveryStatus }` (unchanged; never the token)  | owner, admin, dispatcher (`manageRequests`)      |
| `quotes.retryDelivery` (chg.) | `{ organizationId, quoteId }`       | same                                                   | same                                             |
| `quotes.get` (changed)        | `{ organizationId, quoteId }`       | adds `approval` (below) and `delivery.recipient_email` | same                                             |
| `quotes.recordPhoneApproval`  | `{ organizationId, quoteId, note }` | `{ id }`                                               | owner, admin, dispatcher (`recordPhoneApproval`) |

- `deliver()` calls `issueQuoteLink` with `actorUserId: ctx.user.id`,
  `organizationId: ctx.organizationId`, `issuedIpHash:
auditIpHash(ctx.headers)`, instead of `ctx.supabase.rpc`. The rest
  (config and recipient checks before minting, email, delivery recording)
  is unchanged.
- `quotes.get` adds to `QUOTE_COLUMNS`: `approved_by_user_id, approved_via,
approval_note, approval_user_agent, approval_staff_session,
approval_same_network` (never `approval_ip_hash`), and to
  `DELIVERY_COLUMNS`: `recipient_email`. It looks up the display name of
  `approved_by_user_id` in `organization_members` (active-org filter plus
  RLS) and returns `approval: { via, at, by: name | null, note, userAgent,
staffSession, sameNetwork } | null`.
- `recordPhoneApproval`: input `note: z.string().trim().min(1).max(500)`;
  `ctx.supabase.rpc('record_phone_approval', { p_organization_id:
ctx.organizationId, p_quote_id, p_note })`; errors through `dbError`
  (`P0002` → NOT_FOUND, `55000` → CONFLICT, `23514` → BAD_REQUEST, as
  `src/integrations/trpc/errors.ts` maps them today).

Procedure tests (`src/integrations/trpc/quotes.test.ts`, existing mock
style; not `test/fake-supabase.ts`):

- `send`/`retryDelivery`: the admin RPC gets `p_actor_user_id = user.id`,
  `p_organization_id` = active org, the IP hash from `X-Real-IP`; no
  `ctx.supabase.rpc` token call; the response never contains the token;
  a minting error sends no email.
- `recordPhoneApproval`: owner, admin, dispatcher → RPC called with the
  active org; worker → FORBIDDEN, no RPC; non-member and portal-only user
  (no membership row) → FORBIDDEN; multi-org user with org B active → RPC
  gets org B's id, never the other; cross-tenant quote id → `P0002` →
  NOT_FOUND; blank or 501-character note → BAD_REQUEST, no RPC.
- `get`: maps each channel, never selects `approval_ip_hash`, resolves the
  staff name, legacy (null) → `approval: null` fields.
- `src/server/trusted/quotes.test.ts` and
  `src/integrations/quotes/public.functions.test.ts`: approve/decline pass
  the session id, IP hash and truncated user agent; staff refusal maps to
  the team-account message and isn't reported as "unavailable"; no session
  cookie → `getUser` not called; `getUser` error → null session.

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
  - `customer_account`: "Approved by the customer in their portal account".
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
  Customers accept or decline from their own link. To record a phone
  approval, open the quote in the CRM and choose Mark approved by phone."
  The conversation stays (Q-E). When approved and `approved_via =
'staff_phone'`: "Approved by phone: {organization} recorded your approval
  on {date}. If that's not right, send a message below." (Q-D).

Stories with `play` tests: `PhoneApprovalDialog.stories.tsx` (note
required, confirm calls the handler with the trimmed note, pending
disables, error keeps the note, cancel); `ApprovalSource.stories.tsx` (each
channel, both warnings, legacy); `PublicQuote.stories.tsx` (staff viewer
hides decisions; phone-approved customer text; team-account error);
`QuoteHooks.stories.tsx`/`QuoteEditor.stories.tsx` fixtures updated for the
new fields, plus a sent-quote story with and without the permission.

### Acceptance criteria

1. `authenticated` can't execute `send_quote`, `rotate_quote_token` or any
   `portal_token_*`; no API caller can choose a token hash; staff
   procedures and staff UI never receive a raw token.
2. A signed-in active member (any role) of the quote's company gets the
   team-account message on `/q` approve or decline, and the quote and
   request are unchanged. A member of another company can approve.
3. Signed-in portal accounts that are active members can't use
   `approve_quote` / `decline_quote`.
4. No one (including `service_role`) can add a member of a company as a
   portal user of that same company.
5. Every new approval has `approved_via`; link approvals store an IP hash
   (when configured), a truncated user agent, the staff-session flag and
   the same-network flag; no raw IP is stored anywhere.
6. Owner, admin and dispatcher can record a phone approval with a note;
   workers can't see or call it; the quote becomes approved with the client
   linked or created and the request `approved`; Schedule visit works next.
7. The staff quote view shows the approval source for each channel and
   flags same-network and staff-session approvals; the customer link shows
   phone approvals.
8. A staff member opening `/q` while signed in doesn't stamp `viewed_at`.
9. The audit columns can't be changed after the approval.
10. pgTAP (new and updated files), procedure tests, stories, lint, prettier
    and tsc pass; the advisors show no new warning other than the
    documented `record_phone_approval` definer entry.

## Commits

1. `Add quote approval guard plan` (planner, now, local only): this file.
2. `Add quote approval guard migration and database tests` (main agent,
   after the user's approval): the migration file, the new pgTAP file, the
   four updated pgTAP files, `supabase/seed.sql`, and `docs/database`
   (`tables/quotes.md`: channel enum, new columns and check, trigger rules,
   new signatures and grants for send/rotate/portal functions,
   `record_phone_approval`, remove "approving user is not recorded"
   wording; `tables/clients.md`: the `client_portal_users` guard;
   `erd.md`: new token and quote columns). Then, **main agent only, after
   the user's yes**: compare `list_migrations` with
   `supabase/migrations/`, `apply_migration` named `quote_approval_guard`,
   rename the file to the assigned version, run every quote pgTAP file
   through `execute_sql`, run the security and performance advisors.
3. `Regenerate database types` (main agent): `pnpm db:types` inside
   `devenv shell`. The remote includes PR #126's migration, so this
   overlaps #126's `src/types/database.ts`; **redo this step after #126
   merges** (merge `main` in, regenerate, never hand-merge).
4. `Mint quote links in the database and guard customer decisions`
   (implementer): trusted code, `quote-public.ts`, public server functions
   and schemas, `database-client.ts`, `quotes.send`/`retryDelivery`/`get`,
   remove `generateQuoteToken`, unit and procedure tests.
5. `Add phone approval and approval source to quotes` (implementer):
   permission key, `quotes.recordPhoneApproval`, hook, `PhoneApprovalDialog`,
   `ApprovalSource`, `RequestWorkspace`/`requests.tsx` wiring,
   `PublicQuote` states, stories with play tests.
6. `Record quote approval screens` (main agent or implementer after the
   running-app check): `docs/quotes/ui.md` section and shots.
7. Follow-ups that touch PR #126's files, done in this PR only if #126 has
   merged first (merge `main` in), otherwise as a small docs PR right after:
   `docs/database/rls.md` (accepted advisor finding for
   `record_phone_approval`; `send_quote`/`rotate_quote_token` now
   service-role with an explicit actor; `client_portal_users` guard in the
   policy matrix) and `docs/design/decisions.md` (the user's option-2
   decision and the phone-approval labeling).

## Unhappy paths

- **Deploy window**: once the migration is applied, the deployed old code
  calls dropped signatures, so sending and customer approval fail until the
  new code is deployed. Apply right before merge and deploy; pre-launch,
  this is acceptable (assumption, not user-confirmed).
- **Staff in a private window**: gets through, as the user accepted. It's
  recorded as `customer_link` with the IP hash; from the office network it
  sets `approval_same_network`; the link's `recipient_email` shows if the
  link went to a staff address.
- **Session check fails** (Auth outage, expired session): treated as no
  session, audited the same way, reported to Sentry. Not a refusal, so a
  customer with a stale cookie can still approve.
- **No `PORTAL_IP_HMAC_KEY` or no `X-Real-IP`**: `approval_ip_hash` and
  `approval_same_network` are null; approval proceeds.
- **Customer and office on one network** (customer visits the office): the
  same-network warning appears; the copy says "worth checking", not
  "staff approved".
- **Concurrent customer approval and phone approval**: both lock the quote;
  the second sees `approved` and gets `55000` (phone) or `P0002` (link
  resolve requires `sent`). The dialog shows "This quote is no longer
  waiting for approval" and refreshes.
- **Phone approval on an expired or pulled-back quote**: `55000`, shown in
  the dialog.
- **Request without contact email** (no client, no email):
  `client_for_request` raises `55000`; the dialog shows it and nothing
  changes (same as the customer path).
- **Staff signs in after loading `/q`**: the decision is refused server-side
  with the team-account message.
- **A portal user later becomes staff**: their portal row stays, but
  `approve_quote`/`decline_quote` refuse them.
- **Minting succeeds but the email fails**: unchanged from today
  (`failed`/`pending` delivery; retry rotates the link).
- **Malformed IP hash or overlong user agent from trusted code**: `23514`
  (send/rotate, at the insert) or `22023` (approve) / truncated; server
  code only ever passes `auditIpHash` output or null.

## Out of scope

- Blocking signed-in staff from posting "Customer" messages on `/q` (Q-E;
  include only if the user says yes).
- Decline audit columns and a staff-recorded phone decline.
- Company-configurable (ABAC) permissions; this plan only adds a separate
  `recordPhoneApproval` key.
- Backfilling `approved_via` for the 14 existing approvals.
- Selecting optional lines in a phone approval (empty selection, as on the
  customer page today).
- Any change to quote expiry, rotation, conversation or dispatch rules.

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
must print only `ok` lines ending in `1..N`.

## Verification

The workflow's Definition of done, plus:

- Running app, seeded QA org: send a quote; open the emailed link signed in
  as the owner (banner, no decision buttons, `viewed_at` unchanged); open
  it signed out with `X-Real-IP` set to a different address and approve
  (`customer_link`, no warning); repeat on another quote with the sender's
  address (same-network warning); record a phone approval as a dispatcher
  on a request-only quote, then Schedule visit; check a worker sees no
  button. Capture the shots for `docs/quotes/ui.md`.
- Advisors: no new warning except the documented definer entry.
- `rg -n "generateQuoteToken|p_token_hash: tokenHash|p_new_token_hash" src`
  returns nothing.

## Audit log

_No rounds yet._

## Scope-change log

_None._
