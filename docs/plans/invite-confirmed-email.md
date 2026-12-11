# Plan: Require a confirmed email to accept an invitation

- **Slug / branch**: `invite-confirmed-email` / `db/invite-confirmed-email`
- **Tier**: full (a migration on a security-gated path, and it changes a `security definer` function)
- **Status**: implemented
- **Plan-mode file**: none; this session has no native plan mode, so the questions were asked in the project chat
- **Confidence**: 96%, because the product choice (refuse unconfirmed accounts) and applying it to the live database are the user's answers, and the function body, grants, callers and tests were read from the live database and the repo. The one agent default is how the refusal reads (D1).

## Original request

> 1: Yes.

The user's answer to: "Invite fix: should accepting an invite require a confirmed email? It changes the live database." (security sweep finding M3, 11 December 2026).

## Goal

`public.accept_invitation(p_token)` attaches the caller to an organization when the invitation's email matches the caller's `auth.users.email`. It never checks that Supabase has confirmed the caller owns that address. Email confirmation is on today, so a password sign-up has no session until it is confirmed. The function still trusts any session it is given, though: for example, an admin-created user who got a session through a trusted path, or a sign-in provider that reports an unverified email (the app has none today). After this change, a session for an account whose email Supabase hasn't confirmed can't accept an invitation.

This check only means something while confirmation is on. If the project turns confirmation off, Supabase confirms every new account (and every email change) at once, so anyone could sign up as an invited address and accept. The docs line says that turning confirmation off reopens this.

## Decisions

| #   | Question                                                                            | Answer |
| --- | ----------------------------------------------------------------------------------- | ------ |
| Q1  | Should accepting an invite require a confirmed email? It changes the live database. | "Yes." |

Agent defaults (minor; the user may veto them):

- **D1**: An unconfirmed account gets the same refusal as a mismatched email (`22023`, "invitation is invalid or has expired"), which `teams.acceptInvite` maps to its existing BAD_REQUEST text. That text tells the user to use the invited account, which is knowingly misleading in this rare case: the user is on the right account but hasn't confirmed it. With confirmation on, no normal path reaches it, so it gets no new message, and the refusal doesn't reveal whether an invitation exists for that address.

## Open questions

- None.

## Assumptions

| Assumption                                                                                                                                                                                                                                                                                                  | User-confirmed? |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Supabase sets `auth.users.email_confirmed_at` for every confirmed email, magic-link and OAuth sign-in, and the seed and real users who accept invitations have it set. Verified on the live database: 24 of 25 users are confirmed, and the one unconfirmed account can't sign in while confirmation is on. | verified fact   |

## Design refs

- Mock: none. No UI change.

## Layers touched

- [x] Migration (`supabase/migrations/…_invite_confirmed_email.sql`)
- [x] RLS policies / pgTAP tests
- [x] `docs/database` (tables/tenancy.md: what the check covers, and that turning confirmation off reopens it)
- [ ] Types (`pnpm db:types`): the signature doesn't change, so the generated types don't either
- [ ] Middleware
- [ ] tRPC procedures: `teams.acceptInvite` is unchanged
- [ ] Routes / loaders
- [ ] UI components
- [ ] Stories: none, since no UI changes
- [x] Tests (pgTAP)
- [ ] Sentry
- [ ] Design record

Security-gated paths touched: `supabase/migrations/**`. The `security` agent gates the merge.

## Changes

### Schema

Migration `invite_confirmed_email`: `create or replace function public.accept_invitation(p_token text)` with the live body copied exactly, changing only the caller lookup:

```sql
select lower(u.email), coalesce(nullif(trim(p.full_name), ''), u.email)
into user_email, user_name
from auth.users u
left join public.profiles p on p.id = u.id
where u.id = uid
  and u.email_confirmed_at is not null;
```

An unconfirmed caller leaves `user_email` null, so the existing `inv.email is distinct from user_email` check raises `22023`, and nothing is written. `security definer`, `set search_path = ''`, the return type and the grants (execute for `authenticated` and `service_role` only) are unchanged; `create or replace` keeps them. The migration re-states `revoke execute … from public, anon` and `grant execute … to authenticated` anyway, so the file is correct on its own.

### Procedures

No change. `teams.acceptInvite` already maps `22023` to its BAD_REQUEST message.

### Acceptance criteria

1. An authenticated caller whose `email_confirmed_at` is null and whose email matches a valid invitation gets `22023`, and no membership row is created or claimed, and the invitation stays unaccepted.
2. The same caller, once confirmed, accepts the same invitation.
3. Existing behaviour holds: an invitation naming an owner row is refused with `42501` (fixture user now confirmed), a wrong email gets `22023`, an already-member gets `23505`.
4. `pg_get_functiondef` on the live database, after applying, matches the migration file, and the function's grants are unchanged.

## Commits

1. `Add plan for requiring a confirmed email to accept an invitation` (main agent): this plan alone. Push and open a draft PR before the live database changes.
2. `Require a confirmed email to accept an invitation` (main agent): the migration (renamed to the version the Supabase tool assigns), the pgTAP file `supabase/tests/invite_confirmed_email_test.sql`, the confirmed fixture for `alt@test.local` in `review_fixes_test.sql`, and the docs line in `docs/database/tables/tenancy.md`. Pushed right after `apply_migration`.

## Unhappy paths

- **Unconfirmed caller:** `22023`, nothing written (criterion 1).
- **Confirmation turned off for the project later:** Supabase then confirms every account at sign-up, so this check no longer protects invitations. Out of reach for a database check; the docs line warns about it.
- **A second user with the same email:** Supabase keeps emails unique in `auth.users`, so not possible.
- **Apply fails halfway:** `create or replace` is one statement inside the migration's transaction, so the old function stays.

## Out of scope

- Invitation rows being writable by owners and admins (`expires_at`, `token_hash`; sweep finding L7). It needs its own yes, since it's another live-database change.
- Any change to the accept page's messages.
- The migration flatten the audit thread is doing. If that lands first, this function definition must be in the flattened baseline; if this lands first, the flatten picks it up from the live database.

## Dependencies not to add

- None.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run --project unit && pnpm exec tsc --noEmit
```

Plus, through the Supabase MCP `execute_sql` tool on the linked project, each whole file (each runs inside `begin … rollback`): `supabase/tests/invite_confirmed_email_test.sql` and `supabase/tests/review_fixes_test.sql`. Every line must be `ok`.

## Verification

- Verified in the running app: not applicable. There's no UI or procedure change; the pgTAP runs on the linked project are the end-to-end check.
- Before applying, in one `execute_sql` call: the test file with the migration's `create or replace function` statement inserted right after its `begin;` line, so the new body is created inside the test's own transaction and rolled back with it. The change is proven before it reaches the live database.
- Apply with `apply_migration`, rename the file to the assigned version, compare `list_migrations` with `supabase/migrations/`.
- After applying: run both test files again, and compare `pg_get_functiondef` with the file.
- Run the Supabase security advisors after applying.

### Results (11 December 2026)

- Before applying: the test file with the new body inside its transaction printed `ok` 1 to 9 (`1..9`).
- Applied as `invite_confirmed_email`; the tool assigned version `20261211142218`, and the file is renamed to match. `list_migrations` matches `supabase/migrations/` plus `20261210165505_visit_completion_photos`, which is on Nick's unmerged branch (expected).
- After applying: the MD5 of the live `prosrc` equals the file's function body; `security definer`, `search_path=""` and the grants (`postgres`, `authenticated`, `service_role`) are unchanged.
- After applying: `invite_confirmed_email_test.sql` printed `ok` 1 to 9, and `review_fixes_test.sql` printed `ok` 1 to 12.
- Security advisors: no new finding. `accept_invitation` is listed under "authenticated can execute security definer", as before and as `rls.md` documents.
- Types: the signature is unchanged, so `pnpm db:types` has nothing to change.

## Audit log

### Round 1 (`plan-auditor`): needs-changes, confidence high

| #   | Blocking finding (recurring?)                                                                                                                      | Resolution                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | The plan claimed the check protects invitations if confirmation is turned off, but Supabase then confirms every sign-up at once (no)               | fixed: the Goal, Unhappy paths and docs line now say the check only holds while confirmation is on |
| 2   | The plan file was in the same commit as the applied migration, so the live database would change before any pushed branch or draft PR held it (no) | fixed: the plan is commit 1, pushed with a draft PR before `apply_migration`                       |

- **Non-blocking**: adopted. The pre-apply test run is spelled out, D1 admits the message misleads in this case, the Goal names the session paths the check covers, the running-app and Stories rows say why they don't apply, and the plan-mode line says there's none.
- **Pre-existing**: with confirmation off, email changes also apply at once. Covered by the same docs warning.

### Round 2 (`plan-auditor`): pass, confidence high

- **Non-blocking**: adopted. The advisors run after applying, Verification names both test files, and the PR says `list_migrations` was compared and the types are unchanged.

### Review (`reviewer` and `security`): pass, confidence high

| #   | Blocking finding (recurring?) | Resolution |
| --- | ----------------------------- | ---------- |
| –   | none                          | –          |

- **Reviewer**: pass. Non-blocking: criterion 3's `23505` (already a member) has no pgTAP assertion. It rests on the body diff, which shows that path is byte-identical.
- **Security**: pass. Pre-existing, out of scope: `supabase/config.toml` sets `enable_confirmations = false` for the local stack, so a `supabase config push` from it would turn confirmation off on the hosted project; `service_role` keeps execute, but its null `auth.uid()` hits `42501` first. Could not verify the hosted "Confirm email" setting with a tool; the live data (24 of 25 users confirmed) points to it being on.

## Scope-change log

_None._
