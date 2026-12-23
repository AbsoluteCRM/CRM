# Plan: email office staff about new online requests (opt-in)

- **Slug / branch**: `request-alerts` / `feat/request-alerts` (PR #147)
- **Tier**: full (migration, RLS, trusted server code, tRPC, routes and UI)
- **Status**: implemented (approved 2026-12-21, when Eric approved the design boards in
  `docs/design/boards/`; the boards win over this plan's wording)
- **Confidence**: 95%, because the behaviour rests on Eric's answers, and the
  boot plugin (production build, dev server) and the claim rules (Postgres 17,
  simulated outages of 1 to 30 hours) were tried. The rest are agent defaults.

## Original request

> "Your job is to pick up and work on ALL open github issues for this
> project. Plan each problem and assign the work to subagents so your thread is
> kept clean for other works."

This is issue #45, "make sure requests notify staff of new requests". Asked
whether to build it, Eric said "Yes, but disabled and opt-in."

## Goal

When a customer submits the public request form, office staff who opted in get
an email with a link to the request. Nothing is sent unless the company turned
the feature on **and** that person turned it on for themselves. No code or SQL
on the customer's submission path changes, and the header bell stays.

## Decisions

| #   | Question                         | Answer                                                                                                                              |
| --- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Should new requests email staff? | "Yes, but disabled and opt-in."                                                                                                     |
| Q2  | Who turns it on?                 | "company switch plus personal opt-in, both off" (2026-12-21)                                                                        |
| Q3  | What does the email say?         | "No customer details in the email." It has the company, the count, the newest request's services and time, and a link.              |
| Q4  | How often?                       | "At most one per person every 10 minutes and 24 a day, with a catch-up."                                                            |
| Q5  | Which servers send?              | "Only production sends." No exception for test companies.                                                                           |
| Q6  | Is the login email proven?       | Eric was told to turn on "Confirm email" in Supabase before this ships. The sender stays off in production until that is confirmed. |

Agent defaults (Eric may veto them; none was named to him):

- **D1**: the email links to the switch in the app; no one-click unsubscribe.
- **D2**: the personal switch is in the Requests page header.
- **D3**: build before #142 (roles), which then converts the two role literals
  here: the opt-in policy and `claim_request_alert`.
- **D4**: limits count per login, across all of that person's companies. Every
  attempt starts a new 10-minute gap. A send known to have failed doesn't use up
  one of the 24; a send with an unknown outcome does, as it may have arrived.
- **D5**: an email goes out about 30 to 60 seconds after the submission.
- **D6**: only requests still in `submitted` count, as in the header bell.
- **D7**: a catch-up covers everything still new since the person's last email
  or opt-in, however old, so no wait can drop a request. That includes requests
  that arrived while the company switch was off.

## Open questions

None.

## Assumptions

| Assumption                                                                                                                                              | User-confirmed?                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Production is one long-running Node container                                                                                                           | repo fact (`docs/deploy.md`)   |
| Requests are created only by `submit_request`                                                                                                           | repo fact (no other insert)    |
| Hosted API calls have an 8 s `statement_timeout` (`authenticator` 8 s, `service_role` not set), so a submission older than 30 s has committed or failed | verified on the hosted project |
| PR #126 is on `main`. It was still open when this was written                                                                                           | **precondition for commit 3**  |

## Design refs

A Design board (commit 2), then `docs/requests/ui.md` and `docs/settings/ui.md`.

## Layers touched

- [x] Migration, RLS policies, pgTAP tests, types (`pnpm db:types`)
- [x] `docs/database`: requests, tenancy, ERD, README, `rls.md`, an ADR
- [x] tRPC procedures, Sentry (sender failures); no middleware
- [x] Routes, UI components, stories, tests, design record

Security-gated: migrations, tRPC, `src/server`, `src/routes`, `rls.md`, env.

## Changes

### Schema

Migration `request_alerts` only adds objects, so it is safe before the merge.

**`public.request_alert_opt_ins`**: a row means "on".

- `organization_id`, `member_id` (composite FK to
  `organization_members (organization_id, id)` on delete cascade), `user_id` (FK
  to `auth.users` on delete cascade, indexed), all three the primary key;
  `alerted_through timestamptz not null default now()` (how far this person has
  been told); `last_attempt_at timestamptz` (when this company last had this
  person's turn, sent or not); `created_at`.
- `user_id` keeps the opt-in with the person: a deleted login empties
  `organization_members.user_id`, and `accept_invitation` can link a new one.
- `revoke all` from `anon`, `authenticated` and `service_role`. Then `select`,
  `delete` and `insert (organization_id, member_id, user_id)` to
  `authenticated`; `select` and `update (alerted_through)` to `service_role`.
- RLS on, with one policy for all actions, `using` and `with check`:
  `user_id = (select auth.uid()) and organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))) and member_id = private.my_member_id(organization_id)`.

**`public.request_alert_attempts`**: the limits.

- `id`, `user_id` (FK to `auth.users` on delete cascade), `attempted_at`,
  `failed boolean not null default false`; index `(user_id, attempted_at)`. RLS
  on, no policies, the same `revoke all`, then `select` and `update (failed)` to
  `service_role`. Separate, so switching off and on doesn't reset the limit.

**`public.claim_request_alert()`** picks at most one person who is due, records
the attempt and returns what the email needs. It is `security definer` because
`service_role` can't read `auth.users`; only `service_role` may execute it
(revoked from `public`, `anon` and `authenticated`), like
`get_r2_upload_config`. It returns zero rows or one: attempt, organization,
member and user id, email, company name, time zone, `request_count`, the newest
request's id, `submitted_at` and service names in cart order, and the new
`alerted_through`. In order:

1. `pg_try_advisory_xact_lock`; return nothing if another claim holds it.
2. `v_now := clock_timestamp()` and
   `v_through := v_now - interval '30 seconds'`. `submitted_at` is the
   submission's transaction start, so after 30 seconds it has committed or timed
   out and moving `alerted_through` can't skip it.
3. Pick one person with the query below. The extra 30 seconds on the gap cover a
   slow send, so two emails are never less than 10 minutes apart. So do the 30
   seconds on the daily window.
4. Delete attempts older than that same window (sooner, and another person's
   claim could free a place early), insert this one, set the opt-in's
   `last_attempt_at`, return the row.

```sql
from public.request_alert_opt_ins i
join public.organizations o on o.id = i.organization_id
  and o.settings @> '{"request_alerts": {"enabled": true}}'
join public.organization_members m on m.organization_id = i.organization_id
  and m.id = i.member_id and m.user_id = i.user_id
  and m.status = 'active' and m.role in ('owner', 'admin', 'dispatcher')
join auth.users u on u.id = i.user_id and u.email is not null and u.email_confirmed_at is not null
cross join lateral (
  select count(*)::integer as waiting, min(r.submitted_at) as oldest,
         (array_agg(r.id order by r.submitted_at desc, r.id desc))[1] as latest_id
  from public.requests r
  where r.organization_id = i.organization_id and r.status = 'submitted' and r.source = 'web_form'
    and r.submitted_at > i.alerted_through and r.submitted_at <= v_through
) w
where w.waiting > 0
  and not exists (select 1 from public.request_alert_attempts a
    where a.user_id = u.id and a.attempted_at > v_now - interval '10 minutes 30 seconds')
  and (select count(*) from public.request_alert_attempts a
    where a.user_id = u.id and not a.failed and a.attempted_at > v_now - interval '24 hours 30 seconds') < 24
order by i.last_attempt_at nulls first, w.oldest, m.id limit 1
```

### Sender

- **`src/server/trusted/request-alerts.ts`** (new):
  - `requestAlertConfig()` returns `quoteEmailConfig()`'s value, or null unless
    `NODE_ENV` is `production`, `REQUEST_ALERTS_SENDER` is `1` and that config
    is valid (in production it already insists on `https:`).
  - `sendDueAlerts(config)`: claim, send, and repeat until a claim returns
    nothing. By outcome (after the last two, a later claim covers the same
    requests plus any newer):
    - **sent** (2xx with an id): set the opt-in's `alerted_through` to the
      claimed value, only where the stored one is earlier. Pass back the string
      PostgREST returned, never through a JS `Date`, which drops microseconds;
    - **failed** (any 4xx or 503, or no connection: `ENOTFOUND`, `EAI_AGAIN`,
      `ECONNREFUSED`, `ENETUNREACH`, `EHOSTUNREACH`,
      `UND_ERR_CONNECT_TIMEOUT`): set `failed` on the attempt;
    - **unknown** (a 500, a timeout, anything else, or a crash): change nothing.
  - `startRequestAlerts()`: if there is no config, return (and log one line when
    `REQUEST_ALERTS_SENDER` is `1` but the email settings are invalid).
    Otherwise run `sendDueAlerts` every 30 seconds on an unref'd `setInterval`,
    skipping a tick while one is running. Every Supabase call has
    `abortSignal(AbortSignal.timeout(10_000))`, so a hung call can't block later
    ticks.
  - Errors are caught per tick. The first of a run goes to Sentry, codes only.
- **`src/server/request-alerts.plugin.ts`** (new): a Nitro plugin that calls
  `startRequestAlerts()` at boot, before the first request, registered with
  `plugins` in the `nitro()` call in `vite.config.ts`.
- **`src/server/request-alert-email.ts`** (new): the message and one `fetch` to
  Resend with a 10-second timeout and no retry. A time zone Postgres accepts but
  Node rejects reads in UTC. `escapeHtml` is exported from
  `src/server/quote-email.ts` and reused. Names lose line breaks and are cut
  (company 80, service 60). For several requests:

  ```
  Subject: 3 new online requests for Evergreen Lawn
  Evergreen Lawn has 3 new online requests.
  Latest: Lawn mowing, Aeration, Edging +1 more. Submitted Dec 21, 2026, 2:15 p.m.
  Open the latest request: <origin>/requests?org=<org>&id=<request>
  Turn these emails off: <origin>/requests?org=<org>
  ```

  For one request the subject is "1 new online request for Evergreen Lawn", the
  first line "Evergreen Lawn has 1 new online request.", the services have no
  "Latest:" and the link is "Open the request".

- **`.env.example`** and **`docs/deploy.md`** gain `REQUEST_ALERTS_SENDER`, for
  the production server only; manual test runs leave it out of their env file.

### Procedures

| Procedure                 | Input                                     | Output                                 | Roles allowed            |
| ------------------------- | ----------------------------------------- | -------------------------------------- | ------------------------ |
| `requests.alertSettings`  | `{ organizationId }`                      | `{ companyEnabled, enabled, sending }` | owner, admin, dispatcher |
| `requests.setAlerts`      | `{ organizationId, enabled }`             | `{ enabled }`                          | owner, admin, dispatcher |
| `settings.updateSettings` | patch gains `request_alerts: { enabled }` | unchanged                              | owner, admin (unchanged) |

- Both new ones use `requireOrgPermission('manageRequests')` and `ctx.supabase`,
  filtered by `ctx.organizationId` and `ctx.memberId`. On is an `upsert` with
  `ignoreDuplicates` that also passes `ctx.user.id`; off is a delete.
- `sending` is `requestAlertConfig() !== null`.
  `src/integrations/settings/schema.ts`: `request_alerts: { enabled }`, default
  false, parsed and merged like the other keys. A malformed value reads as off,
  in the app and in SQL.

### Routes and UI

**Personal switch**, `/requests`, in the `PageShell` `actions` slot (right of
the title; under it on a phone): a bordered pill with a mail icon, the text
"Email me new requests" and the existing `Toggle`.

| State                   | What shows                                                |
| ----------------------- | --------------------------------------------------------- |
| Company off, or loading | Nothing                                                   |
| Off / On                | The pill with the toggle off / on                         |
| Saving                  | Toggle in its new position, disabled                      |
| Save failed             | Toggle returns, toast "Couldn't change your email alerts" |
| Couldn't load           | "Couldn't load email alerts" with a Try again button      |

**Company switch**, `/settings`, Online requests tab: a card directly under
"Public request page", titled "Staff email alerts" with a `Toggle`. While the
switch is on, one line: "Owners, managers and dispatchers turn on their own
emails on the Requests page.", where "Requests page" links to `/requests`. It
saves at once, like the switch above it, and a save also invalidates
`requests.alertSettings`.

| State                    | What shows                                                             |
| ------------------------ | ---------------------------------------------------------------------- |
| Off / On                 | Toggle off / on; toast "Staff email alerts turned on" or "…turned off" |
| Saving                   | Toggle disabled                                                        |
| Save failed              | The existing "Couldn't save your settings" toast; toggle never moved   |
| On, server isn't sending | Warning: "Alerts aren't being sent from this server."                  |

**Links from the email**

| Route       | Change                                                                                                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/requests` | New `org` search param. If it is another of the user's companies, switch to it, then drop `org` from the URL so the header's company switcher keeps working. If the user isn't a member: "You're not a member of this company" with a button to their own requests |
| `_authed`   | A signed-out visitor goes to `/sign-in` with `redirect` set to the page they asked for                                                                                                                                                                             |
| `/sign-in`  | After sign-in, go to `redirect` if it is safe, otherwise `/dashboard` as today                                                                                                                                                                                     |

`safeRedirectPath` (new, `src/lib/safe-redirect.ts`) accepts only a string of at
most 2,048 characters matching `^/[a-z][a-z-]*(\?[\w.~%=&+-]*)?$`: one path
segment and an optional query, which covers `/requests`. The nested
`/route-builder/saved/<id>` falls back to `/dashboard`. #46 needs `/account/…`
and extends it.

### Acceptance criteria

1. With either switch off, nobody is emailed. Both are off by default.
2. Only active owners, admins and dispatchers are emailed, at their confirmed
   login email, never `organization_members.email`.
3. One person gets at most one email per 10 minutes and 24 per 24 hours, across
   all their companies.
4. A request that has to wait, for the gap, the daily limit, an outage or a
   restart, is covered by a later email, however long that takes.
5. Failed sends never use up the 24. A failed tick stops nothing.
6. The email holds no customer name, email, phone, address or notes.
7. `portal.submit`, `submit_request` and `submit_request_cart` are unchanged,
   and only a server with both sender settings ever claims or sends.
8. The emailed link opens the request in the right company, also for someone who
   has to sign in first. An unsafe `redirect` goes to `/dashboard`.
9. A member can read and change only their own opt-in. Only the service role can
   read attempts or call `claim_request_alert`.

## Commits

1. `Refresh the request alerts plan` (main agent): this file.
2. `Add the request alerts design board` (main agent): every state above and
   the email. **Stop here until Eric has reviewed it**; change both together.
3. `Add request alert opt-ins and the claim function` (main agent): migration
   and `supabase/tests/request_alerts_test.sql`. Passes `pnpm db:test` first;
   applied to the hosted project only with Eric's yes for that step, then
   renamed to the assigned version. Then check the grants above there with
   `has_table_privilege` and `has_column_privilege`. If the migration gains a
   `raise`, `pnpm db:messages` runs in the same commit.
4. `Document request alerts and regenerate types` (main agent): `docs/database`,
   `pnpm db:types`, and ADR 0022 "Request alerts: a polling sender" (recheck).
5. `Send request alerts from the production server` (implementer), with tests.
6. `Add request alert procedures and setting` (implementer), with tests.
7. `Return to the requested page after sign-in` (implementer), with tests.
8. `Add the request alert switches` (implementer), `org` links and stories.
9. `Record the request alerts design` (main agent): update the `ui.md` files,
   add shots and
   update `docs/design/decisions.md`; status `implemented` and this file moved
   to `docs/plans/archive/`, before review.

After the merge, Eric turns on "Confirm email", then sets the sender variable.

## Unhappy paths

- **Spam flood**: honeypot, captcha and rate limits come first. The rest is a
  number in one email; no customer text is sent.
- **Known failures** (Sender's list): a retry every 10.5 minutes, so the
  catch-up goes out within about 11 minutes of recovery.
- **Unknown outcomes**: attempts count, so after about 4 hours they pause until
  the first is a day old. The catch-up can be up to 20 hours late, never lost.
- **Resend delivers but keeps answering late**: the same email can repeat every
  10.5 minutes, up to 24 a day.
- **Nonstop requests**: 24 emails can go out in about 4 hours, then none for up
  to 20 hours, then one covering the rest. The header bell still shows them.
- **Database down, or a restart mid-send**: a later tick tries again.
- **Two senders, or overlapping deploys**: the claim lock lets one through.
- **Opt-out, demotion, removal or company switch-off**: the next claim skips it.
- **Unauthorised**: `FORBIDDEN` from the procedure, and RLS on direct writes.

## Out of scope

- Other events, digests, SMS, push, one-click unsubscribe, an alert history,
  merging the quote and invitation email settings, #142's permission keys.

## Dependencies not to add

- An email SDK, a queue, job or cron library, `msw` or `nock`.

## Verify command

```
pnpm exec tsc --noEmit && pnpm lint && pnpm check && pnpm exec vitest run && pnpm build && pnpm db:test
```

## Verification

Only the local stack's owner runs `pnpm db:test`, which wipes the database. The
Definition of done, plus:

- **pgTAP** (local stack and CI, never the hosted project): criteria 1 to 5 and
  9; the 30-second edge; one person in two companies; no 25th unknown attempt
  until 24 hours 30 seconds, even after another person's claim; 24 failed
  attempts, then a claim that still returns the first request; opt-in per role,
  another member's row, another company, no write to `alerted_through`; a deleted
  login's opt-in not passing to a new one; `service_role` with only its explicit
  grants. The claim lock needs two sessions: check it by hand with two `psql`s.
- **Unit**: the config needs all three conditions; each outcome (2xx, 422, 429,
  500, 503, 504, each connection code, timeout) writes what Sender says;
  `alerted_through` goes back byte for byte; a failed or hung tick doesn't stop
  the next; the message has no customer details, escapes HTML and cuts names;
  `safeRedirectPath` accepts `/requests?org=…&id=…` and rejects `//x`, `/\x`,
  `/.//x`, `/%2fx`, `https://x` and `javascript:x`.
- **Procedures**: cross-tenant, two companies, every role, on and off twice; the
  settings key. **Stories** with `play` tests for each state above.
- **Running app**, local Supabase stack only: `pnpm dev` for the screens and
  portal submissions, and the production build as the sender
  (`NODE_ENV=production`, `REQUEST_ALERTS_SENDER=1`, an `https:` `SERVER_URL`, a
  dummy Resend key, built with the local Supabase URL), started with a scratch
  `--import` file that records calls to `api.resend.com` instead of sending.
  Check one email, a catch-up after 10 minutes, a restart in between, and the
  link signed out and from another company. The shots come from this run.

## Scope-change log

- 2026-12-21: plan corrections to match the approved boards (the company
  card's line, the failed company save, the singular email, commit 9).
- 2026-12-23: companies take turns (`last_attempt_at`), and a time zone Node
  rejects reads in UTC, after the security review found that one company's
  failing alerts could hold back another's.
