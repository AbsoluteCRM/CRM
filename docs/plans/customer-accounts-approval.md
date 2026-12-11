# Plan: Customer accounts, part 2: accept and decline in the account (issue #46)

- **Slug / branch**: `customer-accounts-approval` /
  `feat/customer-account-approval`
- **Tier**: full. It rewrites a quote trigger, adds and drops definer
  functions, and adds trusted code, procedures and UI.
- **Status**: draft. Not audited. It is audited and approved on its own
  before its branch is created, after part 1
  ([customer-accounts.md](customer-accounts.md)) has merged.
- **Confidence**: 40%. Whether this part exists at all is the user's
  answer to part 1's Q1 (does accepting happen in the account). The design
  below follows PR #141's handover, which the user approved; the rest is
  agent default, and both PR #141 and part 1 are unmerged.
- **Plan-mode file**: none.

## Original request

The issue (#46): "quote email that sends 'accept and create account'". The
user's answer: "Yes, but disabled and opt-in." PR #141's handover to this
issue, quoted in part 1's plan, requires that before any portal account
can approve or decline, `approve_quote` / `decline_quote` are rewritten or
replaced to refuse active members of the quote's company, set
`approved_via = 'customer_account'`, record the IP hash (in
`quote_approval_networks`) and the user agent, and only then re-grant
execute.

## Goal

A customer linked to a client (part 1) accepts or declines that client's
sent, unexpired quotes from `/account/quotes/$quoteId`, with the same
effects and audit trail as the quote link (PR #141), recorded as
`approved_via = 'customer_account'`. Staff see "Approved in the customer
account {email}". The old `approve_quote` / `decline_quote` are removed.

## Decisions

Inherits part 1's decisions and answers. Agent defaults:

- **D1 Account approvals mirror the link**: the same effects and rules as
  PR #141's `portal_token_accept_quote(p_token_hash,
p_selected_optional_line_ids, p_session_user_id, p_ip_hash,
p_user_agent)`: the customer picks the optional lines to include
  (`is_selected` set from `p_selected_optional_line_ids`, the rest
  cleared), the client is filled from the request when missing, the
  request status is synced, and expiry follows the link's rule.
  `approved_via = 'customer_account'`, `approved_by_user_id` = the
  customer's user id, `approval_user_agent` (truncated to 256),
  `approval_same_network` (null when the IP hash is missing or none of the
  quote's links has an `issued_ip_hash`, as #141), and an IP-hash row in
  `quote_approval_networks`. `approval_staff_session` is set to `false`:
  #141 sets it when the browser holds an invited or disabled membership,
  and an account with any membership row in the company is refused
  outright here (part 1 D10), so it can't be true. #141's
  `quotes_approval_fields` check allows these values for any channel
  other than `staff_phone`.
- **D2 New names**: `portal_account_accept_quote_as` /
  `portal_account_decline_quote_as` (PR #141 D15 style); `approve_quote` /
  `decline_quote` are dropped, and PR #141's pgTAP assertion on them
  becomes "doesn't exist".
- **D3 Trusted code with an explicit user id** (part 1 D6, ADR 0023).

## Open questions

- Part 1's Q1 decides whether this part is built.
- Whether a decline in the account notifies staff (default: no, as on the
  link today).

## Changes

### Schema: migration `customer_account_approval`

1. `private.quote_before_update` (`create or replace`, copying the body on
   `main` then, i.e. PR #141's and its contract PR's if merged): for
   `sent → approved` with `approved_via = 'customer_account'`, require
   `new.approved_by_user_id is not null` and keep it (`auth.uid()` is null
   under the service role); `23514` otherwise. `staff_phone` keeps PR
   #141's rule.
2. `portal_account_accept_quote_as(p_user_id uuid, p_quote_id uuid,
p_selected_optional_line_ids uuid[], p_ip_hash text default null,
p_user_agent text default null) returns void`, `service_role` only: find the quote through
   `private.portal_clients_of(p_user_id)` and lock it (`P0002` otherwise;
   covers off, archived and member); `42501` (PR #141 D4 message) if the
   user has any membership row in the quote's company; `22023` if the
   email is no longer confirmed or the D2 Confirm-email check fails;
   `55000` unless `sent` and not expired; effects per D1; log
   `quote_accepted` (channel `customer_account`, IP hash, user agent).
3. `portal_account_decline_quote_as(p_user_id, p_quote_id, p_reason,
p_ip_hash, p_user_agent)`, `service_role` only: same lookup and refusals;
   `declined`, `declined_reason` (≤ 1000); log `quote_declined`.
4. Drop `public.approve_quote(uuid, uuid[])` and
   `public.decline_quote(uuid, text)`.

### pgTAP

`supabase/tests/customer_account_approval_test.sql`: each refusal above;
audit columns set; `quote_approval_networks` row; same-network flag when
the IP hash equals a send-time hash; `approved_by_user_id` = customer; the
trigger refuses `customer_account` without an approver; selected optional
lines are kept and the others cleared; `approval_staff_session` is false; a concurrent
second decision → `55000`; the old functions don't exist (and PR #141's
`quote_approval_guard_test.sql` assertion changed to
`to_regprocedure(...) is null`).

### Procedures

| Procedure                      | Input                                  | Output          | Who                          |
| ------------------------------ | -------------------------------------- | --------------- | ---------------------------- |
| `customerAccount.acceptQuote`  | `{ quoteId, selectedOptionalLineIds }` | refreshed quote | signed-in user (trusted, D3) |
| `customerAccount.declineQuote` | `{ quoteId, reason? }` (≤ 1000)        | refreshed quote | same                         |

`quotes.get`: for `customer_account` approvals, adds
`approval.accountEmail` from `client_portal_users.account_email` (active
org filter), or "a removed customer account" when the link is gone.

### Routes and UI

`/account/quotes/$quoteId` gains Accept / Decline with the same copy as
`/q` (pending, error, decided), including the optional-line choices the
link offers; `ApprovalSource` gets the account copy.

## Commits

1. `Add customer account approval plan` (planner): this file, audited.
2. `Add customer account approval migration and tests` (main agent),
   applied as in part 1, including the edit to PR #141's test file.
3. `Regenerate database types` (main agent).
4. `Add accepting and declining in the customer account` (implementer):
   trusted decision code, procedures, `quotes.get`, page, stories, tests.
5. `Regenerate database messages` (implementer, if PR #140 has merged).
6. `Record customer account approval screens` (main agent).
7. `Mark the customer account approval plan implemented` (main agent).

## Unhappy paths

- Concurrent account and link decisions: both lock the quote; the second
  gets `55000` (account) or `P0002` (link).
- Staff in a second, non-member account: allowed only if they control the
  client's mailbox (part 1's residual risk); the audit shows the account
  email, how it was linked, the inviter and the same-network flag.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Audit log

_No audit rounds yet._

## Scope-change log

_None._
