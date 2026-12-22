# 0020. Service-role RPCs behind staff procedures

- **Status**: Accepted (2026-12-21): the owner approved this exception (decision
  D1 of the plan)
- **Date**: 2026-12-11
- **Amends**: [0009](0009-supabase-js-data-access.md) (its rule that user
  requests go through the per-request client, under RLS)
- **Plan**: [quote-approval-guard.md](../../plans/archive/quote-approval-guard.md)
  (security sweep M4)

## Context

ADR 0009 sends every user request through `ctx.supabase`, the per-request
client, so RLS and `auth.uid()` decide what the caller may do. Sending a quote
used to follow that rule: `quotes.send` made a random link token in Node,
passed only its hash to `send_quote`, and emailed the token. But
`send_quote` and `rotate_quote_token` were executable by `authenticated`, so
a dispatcher could call them through PostgREST with a hash of a token they
chose, and so hold a working customer link for their own quote without
needing the customer's mailbox. With that link they could approve the quote
as the customer.

The link token is the customer's credential. It must reach only server code
and the email, never the staff member who asks for the send.

## Decision

- A staff tRPC procedure may call a `service_role`-only `security definer`
  function through trusted code in `src/server/trusted/` when the function's
  result must not reach the caller.
- Such a function takes the acting user's id as an explicit argument
  (`p_actor_user_id`) and re-checks in SQL that the id is an active member of
  the organization with an allowed role, because `auth.uid()` is null under
  the service role. It raises the same "not found" error a caller without
  access would get.
- The procedure checks the permission first (`requireOrgPermission`), and
  passes `ctx.user.id`, never an id from input.
- The function is granted to `service_role` only; `anon` and
  `authenticated` can't execute it.
- First use: `send_quote_as` and `rotate_quote_token_as`, which generate the
  token in the database (32 random bytes), store only its SHA-256 hex, record
  who issued it, and return the raw token once to trusted code, with the
  recipient address recorded on the link, which is the only one emailed.

## Consequences

- Staff can no longer mint or choose a customer link through the app (the
  old `send_quote(uuid, text)` and `rotate_quote_token(uuid, text)` stay
  callable until the contract migration drops them). A staff member who
  opens a link while signed in to an active membership of the quote's
  organization is refused at accept and decline; signed out, for example in
  a private window, they get through as a customer, and only the audit
  trail (the same-network flag and the link's recipient) can point to it
  (see `docs/database/tables/quotes.md`).
- RLS doesn't guard these calls; the SQL actor check does. Each such function
  needs pgTAP tests for the actor check (each role, inactive members, another
  organization).
- Only server code may hold the service-role client, as ADR 0009 and
  `src/server/trusted/` already require.
- ADR 0009's status line will note "Amended by 0020" once the files it shares
  with another open change have merged.
