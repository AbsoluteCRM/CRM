# Plan: email office staff about new online requests (opt-in)

- **Slug / branch**: `request-alerts` / `feat/request-alerts`
- **Tier**: full (migration, RLS, trusted server code, tRPC, routes and UI)
- **Status**: draft
- **Confidence**: 70%, because only the core behaviour rests on a user
  answer ("Yes, but disabled and opt-in"). The opt-in granularity, the
  throttle and its trailing send, the caps, the email content, where the
  member switch lives, the unsubscribe approach, shipping the `rls.md` and
  `decisions.md` entries as a follow-up, and the hosted "Confirm email"
  setting are agent decisions or open user questions (Q2 to Q9), each with
  a recommended answer. The anti-abuse design also rests on an assumption
  the live project contradicts (see Assumptions). Confidence reaches the
  95% gate only once the user answers Q2 to Q9.
- **Plan-mode file**: none. Written directly to the worktree at the
  caller's request and committed locally on `feat/request-alerts` (not
  pushed; no PR yet). Revised after audit round 1.

## Original request

> Issue #45: "make sure requests notify staff of new requests" (the issue
> body is empty).

The user's answer when asked whether to build it:

> "Yes, but disabled and opt-in."

## Goal

When a customer submits a request through the public request portal
(`/portal/$orgSlug`, `portal.submit`), office staff who have opted in get an
email that says a new request came in and links to it in the app. Nothing is
sent unless the company has turned the feature on **and** the staff member
has turned it on for themselves. Both are off by default, so existing
companies see no change. Sending never slows down or fails the customer's
submission, and a flood of spam submissions can't become a flood of email.

In scope: the company switch, the per-member opt-in, the delivery outbox and
background sender (with a trailing send and retries driven by an in-process
timer), the email itself, the in-app link handling including a return path
through `/sign-in` for signed-out recipients, and the design record.
In-app notifications already exist (the header bell polls `requests.list`
every 60 s, `useNewRequests` in `src/integrations/requests/requests.ts`)
and are unchanged.

## Decisions

| #   | Question                         | Answer (user's words or a faithful summary)                                                   |
| --- | -------------------------------- | --------------------------------------------------------------------------------------------- |
| Q1  | Should new requests notify staff | "Yes, but disabled and opt-in." Off by default; email only reaches staff who chose to get it. |

Agent decisions, each still to be confirmed by the user (see Open
questions). Each is grounded in the repo facts given in its justification.

- **A1 Opt-in granularity: both a company switch and a per-member opt-in.**
  An email goes to a member only when `organizations.settings.request_alerts.enabled`
  is true **and** that member's own `new_request_email` preference is true.
  - The company switch (owner and admin, through the existing
    `settings.updateSettings` and the `manageSettings` permission) is the
    company's decision to have the CRM send this mail at all, and a single
    kill switch. It is the "disabled" part of the answer: off by default.
  - The member opt-in is each recipient's consent: nobody is subscribed by
    someone else. It is the "opt-in" part, and it gives unsubscribe a
    per-person target.
  - Neither alone is enough. A company switch alone would let an admin opt
    other people in (not opt-in for the recipient). A member opt-in alone
    would let any dispatcher start mail the company never agreed to send
    from the shared sender domain (`RESEND_FROM_EMAIL`).
  - A member's preference persists while the company switch is off, and
    takes effect again if the company turns it back on. Turning it **on**
    while the company switch is off is refused (A1's switch is checked by
    the write policy and by `set_my_request_alerts`).
- **A2 Who is eligible**: active members with a login whose role grants
  `manageRequests` today (owner, admin, dispatcher; workers never). That is
  `requests.view` in the #142 catalog (`docs/plans/access-control.md` on
  `feat/access-control` maps `manageRequests` to `requests.view` and
  `requests.manage`; viewing is what an alert leads to). Eligibility is
  checked when the alert is queued, again when it is claimed for sending (a
  member demoted or disabled in between gets nothing), and by the write
  policy when a member changes the preference.
  - The role literal is **not** in one place. #142's conversion list gets
    these four spots, each with a `#142` comment:
    1. `private.can_receive_request_alerts` (`'{owner,admin,dispatcher}'`),
       used by enqueue and claim;
    2. the shared "own row, office staff" expression in the select, insert
       and update policies on `member_notification_preferences`
       (`private.my_org_ids('{owner,admin,dispatcher}')`);
    3. the owner/admin read policy on the same table
       (`private.my_org_ids('{owner,admin}')`, the `manageSettings` set);
    4. the TypeScript constant `REQUEST_ALERT_PERMISSION`.
- **A3 Recipient address**: the member's **login email**, read with the
  Auth admin API (`auth.admin.getUserById`) at send time, and only if it is
  confirmed (`email_confirmed_at`). Not `organization_members.email`: owners
  and admins can edit that column (`grant update (… email …)` in
  `20261002014238_tenancy_identity.sql`), so it could redirect someone
  else's alerts to any address. `email_confirmed_at` only proves inbox
  ownership if hosted "Confirm email" is on, which the live project
  suggests it is not (Assumptions, Q9). The caps in A11 therefore don't
  rely on it.
- **A4 Email content: no customer personal data at all.** The email names
  the company (cut to 80 characters), the requested services (up to three
  names, each cut to 60 characters, then "+N more"), when it was submitted
  in the company's time zone, how many more requests were folded into this
  email (A5), and a link to the request in the app. No customer name,
  email, phone, address or notes. Reasons: mail leaves the app's access
  control (inboxes are forwarded, shared and kept by a third-party
  processor); the link is all the member needs; and since no
  customer-written text is ever sent, the portal can't be used to relay spam
  or phishing through the company's sender domain. The company and service
  names are staff-written text, which an attacker who owns a company can
  choose (see A11 and Q9).
- **A5 Throttle with a trailing send** (recommended default; Q4): per
  member per company, at most one email per **10 minutes** and **24 per
  rolling 24 hours**.
  - A request that arrives when the member had no alert sent or scheduled in
    the last 10 minutes is emailed at once.
  - A request inside the window is **deferred**: its alert is scheduled for
    the end of the window (`send_after` = the previous alert's
    `send_after` + 10 minutes). If another request arrives before then, it
    **supersedes** the deferred alert: the old row becomes `suppressed`
    (`superseded`) and the new row keeps the same `send_after` with
    `suppressed_before` one higher. So the member gets one trailing email
    at the end of the window, linking to the newest request and saying
    "N more new requests came in since your previous alert."
  - Without the trailing send (the simpler alternative in Q4), a request
    inside the window that isn't followed by another request after the
    window **never produces an email**; the member only finds it in the app.
  - With the existing submission limits (5 per IP and 50 per org per hour
    in `submit_request`), the worst case is 6 emails per member per hour.
  - Requests dropped by the 24-per-day member cap or the org cap (A11) are
    not counted in any later email's "N more" line.
  - The throttle runs inside the submit transaction under the per-org
    advisory lock that `submit_request` already takes, so concurrent
    submissions can't both pass it. Rows are timestamped with
    `clock_timestamp()` after the lock is held, so their order is the lock
    order, not transaction-start order.
- **A6 Delivery: a database outbox, an in-process background sender, and
  an in-process timer.** The alert rows are written in the same transaction
  as the request, so a crash after the customer's submit commits loses
  nothing. After `portal.submit` succeeds, the server starts a drain in the
  background (not awaited, like `startOptimization` in
  `src/server/trusted/optimization-runner.ts`) and returns to the customer
  at once. After every drain, the server asks the database when the next
  alert is due (a deferred trailing send, or a retry whose lease ends) and
  arms one `setTimeout` for then, so trailing sends and retries happen in a
  quiet company too. The deploy is one long-running Node container
  (`docs/deploy.md`: "app container (Node 22, :3000)"), so background work
  and timers after the response are safe. Restart behaviour is under
  Unhappy paths. Every failure is caught and reported to Sentry; none
  reaches the customer.
- **A7 Retry**: one immediate retry inside a send for a network error, a
  timeout, a 429 or a 5xx (the `Idempotency-Key` makes it safe). After
  that, a failed alert stays `pending` under its 5-minute lease and is
  retried when the lease ends (by the timer or any earlier drain), up to 3
  attempts, until it is an hour past its `send_after`; then it is `failed`
  (`expired`; an hour-old "new request" email is noise). The 409 cases are
  in A7a.
- **A7a Idempotency.** The key is `request-alert-<alert id>`, the same on
  every attempt. Resend rejects a reused key whose payload differs (409
  `invalid_idempotent_request`), so every attempt for an alert must send a
  byte-identical payload: it is rendered **only from data stored on the
  alert row when the row was created** (company name, service names and
  count, submitted time, time zone, `suppressed_before`, ids) plus the
  recipient address. Nothing is recomputed at claim time.
  - 409 `invalid_idempotent_request`: recorded `failed` with
    `idempotency_conflict` and reported to Sentry. Not retried: the same
    key can only get the same 409, and a new key could send a duplicate if
    the first attempt was accepted. With the payload fixed at creation, the
    only expected cause is the member changing their login email between
    attempts.
  - 409 `concurrent_idempotent_requests`: **not recorded**. Another request
    with the same key is still in flight, so that drain owns the outcome;
    if its process died, the lease ends and a later drain retries (the
    claim already counted the attempt). `record_request_alert` also only
    updates a row whose `claimed_at` still equals the caller's claim, so a
    stale drain can never overwrite a newer one.
- **A8 Unsubscribe**: every email ends with a link that opens the member's
  switch in the app, and carries the same URL in a `List-Unsubscribe`
  header. No one-click (`List-Unsubscribe-Post`, RFC 8058) endpoint: it
  needs a public, token-checked write path, and these are low-volume mails
  to the company's own staff. Limitation: the header points at a page that
  needs sign-in, so it is not a one-click unsubscribe, mail clients may not
  show an unsubscribe button for it, and it would not meet the one-click
  requirement that Gmail and Yahoo set for bulk senders. A member who
  leaves the company or loses the role stops getting mail through A2
  without unsubscribing.
- **A9 Where the switches live**: the company switch is a "Staff email
  alerts" card on Settings → Online requests (owner and admin only, as the
  whole Settings page is). The member switch is an "Email alerts" control in
  the Requests page header (owner, admin and dispatcher reach that page;
  dispatchers can't open Settings). The email's link opens that control.
  The control uses the shadcn `popover`, added with
  `pnpm dlx shadcn@latest add popover`; it builds on the already-installed
  `radix-ui` package (as `src/components/ui/label.tsx` does), so it adds a
  component file, not a dependency. The header's own `Menu` in
  `src/components/layout/Header.tsx` is local to that file and not reused.
- **A10 Email not configured** (`RESEND_API_KEY`, `RESEND_FROM_EMAIL` or
  `SERVER_URL` missing or invalid, the same checks as
  `quoteEmailConfig()`): the drain does nothing and arms no timer, so
  queued rows stay `pending` and unclaimed. If email is configured later,
  the first claim marks those whose `send_after` is over an hour old
  `failed` (`expired`); otherwise the 7-day cleanup in enqueue deletes
  them. Both switches show "Email isn't set up on this server yet". Unlike
  quotes and invitations, which throw `PRECONDITION_FAILED` to the staff
  member who clicked, this path never throws, because the caller is an
  anonymous customer.
- **A11 Caps that don't depend on confirmed email** (defaults; the user may
  change the numbers):
  - **Org daily total: 100 alert emails per company per rolling 24 hours**
    (rows `pending` or `sent` with `send_after` in the last 24 hours).
    Beyond it, new alerts are `suppressed` (`org_cap`).
  - **Recipients per company: 10.** Enqueue takes at most the first 10
    eligible opted-in members by `opted_in_at`; others get no row. Owners
    and admins see "N people have turned on request emails (up to 10 get
    them)" on the Settings card; the member popover says "Up to 10 people
    per company get these emails, in the order they turned them on."
  - With the per-member cap, one company can cause at most 100 emails a
    day to at most 10 addresses, whatever the portal receives. These caps
    bound each company, not the total across companies: with "Confirm
    email" off, someone can sign up as any address, create a company and
    send that address up to 100 alerts a day carrying a company name they
    chose. Q9 asks the user to turn "Confirm email" on (recommended) or to
    add a global daily cap.
- **A12 Signed-out recipients keep the deep link.** Today
  `src/routes/_authed.tsx` sends a signed-out visitor to `/sign-in` with
  no return path, and `src/routes/sign-in.tsx:35` always navigates to
  `/dashboard`, so an emailed link loses its request. This PR adds a
  validated same-origin return path:
  - `_authed` navigates to `/sign-in` with `redirect` set to the current
    path, search and hash.
  - `/sign-in` accepts `redirect` only through `safeRedirectPath()` (new,
    `src/lib/safe-redirect.ts`): a string of at most 2048 characters that
    starts with exactly one `/` (not `//`), contains no backslash, no
    whitespace or control characters, and still resolves to the same
    origin when parsed with `new URL(value, <placeholder origin>)`. Anything
    else is ignored and sign-in goes to `/dashboard` as today.
  - After sign-in (and on the "You're signed in" card's button) it
    navigates **through the router** (`navigate({ href, replace: true })`),
    never `window.location`.
  - **Shared contract**: the customer-accounts plan
    (`/home/user/wt-customer-accounts/docs/plans/customer-accounts.md`,
    D15) also adds `/sign-in?redirect=`, limited there to paths starting
    with `/account`. Whichever PR merges second reuses the first's helper
    and `validateSearch` instead of adding a second one, and the accepted
    set is the union: this PR needs any validated app path (`/requests…`),
    which already includes `/account…`.

Agent defaults (minor; the user may veto them):

- **D1**: the company switch saves at once with a toast, instead of joining
  the Online requests tab's draft-and-save form, because it doesn't edit the
  public page.
- **D2**: subject line `New online request for <company>`; sender
  `RESEND_FROM_EMAIL`; no `reply_to` (nobody should reply to an alert).
- **D3**: outbox and error-log rows are kept 7 days, then deleted on the
  company's next submission (the same cleanup style as
  `request_submission_log`).
- **D4**: the app link is `/requests?org=<org id>&id=<request id>`; the
  unsubscribe link is `/requests?org=<org id>&alerts=1`. `org` switches the
  active organization when the signed-in user is an active member of it,
  because the active org is remembered per user in `localStorage` and could
  be another company. Signed out, both go through A12's return path.
- **D5**: claim batches of 5 alerts with a 5-minute lease. Worst case per
  batch is 5 × (10 s lookup + 10 s send + 1 s pause + 10 s retry) ≈ 155 s,
  under the lease. A drain runs at most 20 batches (100 alerts), then
  re-arms the timer.

## Open questions

Each would change the outcome, so confidence stays below 95% until the user
answers. Recommended answers are the agent decisions above.

- **Q2** (A1) Company switch and per-member opt-in, both required? Or only
  one of them (which)? Recommended: both.
- **Q3** (A4) No customer details in the email, only services, time and a
  link? Or include the customer's first name or town? Recommended: no
  customer details.
- **Q4** (A5) At most one email per member every 10 minutes and 24 a day.
  For requests that arrive inside the 10 minutes, which?
  - (a) **Trailing send** (recommended): one more email when the window
    ends, linking to the newest request with "N more came in since your
    previous alert". Needs the in-process timer (A6), which also retries
    failed sends in a quiet company.
  - (b) No trailing send: simpler (no timer), but a request inside the
    window that isn't followed by another one after the window never
    produces an email, and failed sends in a quiet company are retried
    only when any company next gets a submission.
  - (c) One email per request (no window), with only the daily caps.
- **Q5** (A8) In-app unsubscribe link only, or also one-click unsubscribe
  from the mail client without signing in? Recommended: in-app only for
  now.
- **Q6** (A9) Member switch on the Requests page header, or in the header's
  notification bell menu? Recommended: Requests page header.
- **Q7** (#142 order) Build this before #142 lands, with the role literal
  in the four marked places that #142 then converts? Recommended: yes.
- **Q8** (#126) PR #126 holds `docs/database/rls.md` and
  `docs/design/decisions.md`. Ship this PR without touching them and add
  their entries in a named follow-up, `chore/request-alerts-records`,
  right after #126 merges? Recommended: yes; the Definition of done items
  for those two files are marked "deferred to the follow-up" in this PR's
  body. The alternative is to hold this PR until #126 merges.
- **Q9** (A3, A11) Turn on hosted "Confirm email" in Supabase
  (Authentication → Providers → Email)? The live project suggests it is
  off (Assumptions). Recommended: yes, before this ships. If you'd rather
  not, we add a global daily cap across all companies (default 500),
  which an attacker could use up and so block alerts for real companies.

## Assumptions

| Assumption                                                                                                                                                                                                                                                                                                                                                                                                  | User-confirmed?                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Alerts are email only; no SMS or push                                                                                                                                                                                                                                                                                                                                                                       | no (the request says "notify")          |
| Only portal submissions trigger alerts (they are the only way requests are created today: no insert policy, `submit_request` only)                                                                                                                                                                                                                                                                          | yes, repo fact                          |
| The production server is one long-running Node container, so background promises and timers outlive the response                                                                                                                                                                                                                                                                                            | yes, repo fact (`docs/deploy.md`)       |
| **`email_confirmed_at` proves the member owns the inbox.** Evidence against it: the coordinator checked the live project on 2026-12-11; 21 of 24 email-provider users have `email_confirmed_at` within 2 seconds of `created_at` and no `confirmation_sent_at`, which strongly suggests hosted "Confirm email" is **off**. The user has been told and asked to turn it on (Q9). A11's caps don't rely on it | **no; unconfirmed, evidence says off**  |
| Resend honours `Idempotency-Key` for 24 hours and answers a reused key with 409 `invalid_idempotent_request` (different payload) or `concurrent_idempotent_requests` (still in flight), with the code in the error body's `name`                                                                                                                                                                            | no; verify in Resend's docs at build    |
| The service-role client can call `auth.admin.getUserById` (no existing caller in `src/`; it is supabase-js's documented admin API)                                                                                                                                                                                                                                                                          | no; verify at build                     |
| TanStack Router's `navigate({ href })` accepts a path with search and hash (`@tanstack/react-router` ^1.171)                                                                                                                                                                                                                                                                                                | no; verify at build                     |
| A small staff count per company (sequential sends per drain are fine within Resend's default rate limit)                                                                                                                                                                                                                                                                                                    | no (A11 caps recipients at 10)          |
| The README's "Out of scope: SMS and email message log" means a generic log; a feature-specific outbox with 7-day retention is acceptable                                                                                                                                                                                                                                                                    | no (see Schema; README line is updated) |

## Design refs

- Mock: none. UI proposed below.
- Screens: `docs/requests/ui.md` gets "New-request email alerts" (the
  Requests header control) and "Linking to a request" is updated for
  `org`, `alerts` and the signed-out return path; `docs/settings/ui.md`
  gets "Staff email alerts".

## Layers touched

- [x] Migration (`supabase/migrations/…_request_alerts.sql`)
- [x] RLS policies / pgTAP tests
- [x] `docs/database` (tables, ERD, README, ADR; `rls.md` in the
      follow-up, Q8)
- [x] Types (`pnpm db:types`)
- [ ] Middleware (none; uses `requireOrgPermission` and the trusted client)
- [x] tRPC procedures
- [x] Routes / loaders (`/requests` search params, `/sign-in?redirect=`,
      the `_authed` guard)
- [x] UI components
- [x] Stories
- [x] Tests
- [x] Sentry (background drain span, error capture, enqueue failures)
- [x] Design record (`docs/requests/ui.md`, `docs/settings/ui.md`, shots;
      `decisions.md` in the follow-up, Q8)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/server/**` (including
`src/server/trusted/**`), `src/routes/**` (`_authed.tsx`, `sign-in.tsx`,
`_authed/requests.tsx`). The `security` agent gates the merge.
`docs/database/rls.md` is gated too, so the follow-up PR also goes through
`security`.

## Changes

### Schema

Migration `request_alerts` (one file). Every function here is
`set search_path = ''`.

1. **Enum** `public.request_alert_status`: `pending`, `sent`, `failed`,
   `suppressed`, `cancelled`.

2. **Table `public.member_notification_preferences`** (per-member opt-in):

   | Column                     | Type          | Null | Default | Notes                                                                                                       |
   | -------------------------- | ------------- | ---- | ------- | ----------------------------------------------------------------------------------------------------------- |
   | `organization_id`          | `uuid`        | no   |         | PK part                                                                                                     |
   | `member_id`                | `uuid`        | no   |         | PK part; composite FK → `organization_members` on delete cascade                                            |
   | `new_request_email`        | `boolean`     | no   | `false` |                                                                                                             |
   | `opted_in_at`              | `timestamptz` | yes  |         | Set by trigger when `new_request_email` turns true, cleared when it turns false; orders A11's recipient cap |
   | `created_at`, `updated_at` | `timestamptz` | no   | `now()` | `moddatetime` trigger on update                                                                             |
   - Trigger `set_opted_in_at` (`before insert or update of new_request_email`,
     `security invoker`): changes only `new`, so no definer is needed.
   - Grants: `revoke all on … from anon, authenticated`; then
     `grant select`, `grant insert (organization_id, member_id, new_request_email)`
     and `grant update (new_request_email)` to `authenticated`. No delete.
     `opted_in_at` and the timestamps are written only by triggers.
   - RLS on. "Own row, office staff" expression `own`:
     `organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))) and member_id = private.my_member_id(organization_id)`.
     "Company switch on" expression `switch_on`:
     `exists (select 1 from public.organizations o where o.id = organization_id and o.settings @> '{"request_alerts":{"enabled":true}}')`
     (members can read their organization under its existing select
     policy).
     - Select: "Members read their own alert preference", `using (own)`.
     - Select: "Owners and admins read their company's alert preferences",
       `using (organization_id = any (array(select private.my_org_ids('{owner,admin}'))))`,
       for the opted-in count on the Settings card (rows hold one boolean).
     - Insert: "Members add their own alert preference",
       `with check (own and (new_request_email = false or switch_on))`.
     - Update: "Members change their own alert preference",
       `using (own) with check (own and (new_request_email = false or switch_on))`.
   - So a direct PostgREST write obeys the same rules as
     `set_my_request_alerts`; the function exists for a plain-SQL upsert
     (PostgREST's upsert would also update `organization_id` and
     `member_id`, which have no update grant) and a clear error.

3. **Table `public.request_alerts`** (the outbox; service role only):

   | Column                     | Type                   | Null | Default | Notes                                                                                                                                    |
   | -------------------------- | ---------------------- | ---- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
   | `id`                       | `uuid`                 | no   | uuid v7 | PK; also the Resend idempotency key suffix                                                                                               |
   | `organization_id`          | `uuid`                 | no   |         | FK → `organizations` on delete cascade                                                                                                   |
   | `request_id`               | `uuid`                 | no   |         | Composite FK → `requests (organization_id, id)` on delete cascade                                                                        |
   | `member_id`                | `uuid`                 | no   |         | Composite FK → `organization_members` on delete cascade                                                                                  |
   | `status`                   | `request_alert_status` | no   |         |                                                                                                                                          |
   | `send_after`               | `timestamptz`          | no   |         | When it may be sent (enqueue time, or the end of the throttle window for a deferred alert)                                               |
   | `suppressed_before`        | `integer`              | no   | `0`     | Requests folded into this alert (A5); set once when the row is created; check `0..1000`                                                  |
   | `organization_name`        | `text`                 | no   |         | Snapshot at creation, cut to 80 characters                                                                                               |
   | `service_names`            | `text[]`               | no   |         | Snapshot: first 3 names in position order, each cut to 60; check `cardinality <= 3`                                                      |
   | `service_count`            | `smallint`             | no   |         | Snapshot: total requested services                                                                                                       |
   | `submitted_at`             | `timestamptz`          | no   |         | Snapshot of `requests.submitted_at`                                                                                                      |
   | `timezone`                 | `text`                 | no   |         | Snapshot of `organizations.timezone`                                                                                                     |
   | `attempts`                 | `smallint`             | no   | `0`     | Check `0..3`                                                                                                                             |
   | `claimed_at`               | `timestamptz`          | yes  |         | Lease (5 minutes) and claim token                                                                                                        |
   | `sent_at`                  | `timestamptz`          | yes  |         |                                                                                                                                          |
   | `message_id`               | `text`                 | yes  |         | Resend id; check length ≤ 200                                                                                                            |
   | `last_error`               | `text`                 | yes  |         | Check in (`not_confirmed`, `lookup`, `provider`, `idempotency_conflict`, `expired`, `ineligible`, `superseded`, `member_cap`, `org_cap`) |
   | `created_at`, `updated_at` | `timestamptz`          | no   | `now()` | Enqueue sets `created_at = clock_timestamp()`                                                                                            |
   - `unique (organization_id, request_id, member_id)`.
   - Indexes: `(organization_id, member_id, send_after desc)` for the
     member throttle and cap; partial `(organization_id, send_after) where status in ('pending', 'sent')`
     for the org cap; partial `(send_after) where status = 'pending'` for
     claims and the next-due query.
   - RLS on, no policies; `revoke all` from `anon` and `authenticated`.
     Same pattern as `request_submission_log`.
   - Why it is not the "email message log" the README rules out: it holds
     no addresses and no customer data, only delivery state and the
     staff-written names the email shows, for this one feature, and rows
     are deleted after 7 days. The README's Out-of-scope line is reworded
     to say so.

4. **Table `public.request_alert_errors`** (enqueue failures, so they reach
   Sentry): `id uuid` (uuid v7), `organization_id uuid` (FK → organizations
   on delete cascade), `request_id uuid` (no FK, so the insert can't fail
   on it), `sqlstate text` (check `length = 5`), `created_at`. RLS on, no
   policies, `revoke all` from `anon` and `authenticated`. Rows older than
   7 days are deleted by enqueue; the drain takes the rest.

5. **`private.can_receive_request_alerts(p_org uuid, p_member uuid) returns boolean`**
   (`language sql stable security invoker`): the member row exists in
   `p_org`, is `active`, has a `user_id`, and has role `owner`, `admin` or
   `dispatcher` (#142 spot 1). `revoke execute … from public, anon, authenticated`;
   grant to `service_role` only. Its callers (enqueue, claim) run as
   `service_role`, which bypasses RLS.

6. **`private.enqueue_request_alerts(p_org uuid, p_request uuid) returns void`**
   (`plpgsql`, `security invoker`, `set lock_timeout = '2s'` so a blocked
   lock fails fast into the caller's handler; execute: `service_role`
   only, revoked from `public, anon, authenticated`). Relies on the per-org
   advisory lock that `submit_request` takes
   (`pg_advisory_xact_lock(hashtextextended(v_org::text, 1))`), held to the
   end of the transaction; a comment says so. Steps, with
   `v_now := clock_timestamp()`:
   1. Return at once unless
      `organizations.settings @> '{"request_alerts":{"enabled":true}}'`
      (any other value, including a malformed one, is off).
   2. Delete this org's `request_alerts` and `request_alert_errors` rows
      older than 7 days.
   3. Snapshot the request (company name, first three service names from
      `request_items` in position order falling back to the lead
      `service_id`, service count, `submitted_at`, time zone).
   4. Recipients: members with `new_request_email` true for whom
      `can_receive_request_alerts` holds, ordered by `opted_in_at, member_id`,
      at most 10 (A11).
   5. For each recipient, in that order, insert one row:
      - `suppressed` / `org_cap` if the org already has 100 rows `pending`
        or `sent` with `send_after > v_now - 24 hours` (counted once, then
        incremented as rows are added);
      - else `suppressed` / `member_cap` if this member has 24 such rows;
      - else, if the member has a **deferred** row D (`pending`,
        `claimed_at is null`, `send_after > v_now`): mark D `suppressed` /
        `superseded`, and insert `pending` with `send_after = D.send_after`
        and `suppressed_before = D.suppressed_before + 1`;
      - else, if the member's latest `pending` or `sent` row L (by
        `send_after desc, id desc`) has `L.send_after > v_now - 10 minutes`:
        insert `pending` with `send_after = L.send_after + 10 minutes` and
        `suppressed_before = 0`;
      - else insert `pending` with `send_after = v_now`,
        `suppressed_before = 0`.
   - The "since" window is therefore exact: `suppressed_before` counts the
     requests whose alerts were superseded into this one, all of which
     arrived after L's `send_after` (when the member's previous alert went
     out or was due) and before this row was created. It is computed once,
     when the row is created, and never changes; a superseded row is never
     sent.

7. **`create or replace function public.submit_request_cart(p_slug text, p_service_ids uuid[], p_name text, p_email text, p_phone text, p_address text, p_notes text, p_ip_hash text)`**,
   restating `returns uuid language plpgsql security invoker set search_path = ''`.
   Its body is copied from **the current definition on `main` at build
   time** (today `supabase/migrations/20261209013546_request_portal_cart.sql`;
   PR #144 `db/flatten-migrations` moves it into
   `20261210160006_requests.sql`; compare with `pg_get_functiondef` on the
   remote before applying). It changes only by a new `declare` variable
   `v_alert_state text` and this block before `return new_request;`:

   ```sql
   begin
     perform private.enqueue_request_alerts(org_id, new_request);
   exception when query_canceled or others then
     -- Alerts must never fail the customer's request. `others` doesn't
     -- cover query_canceled (57014, a statement timeout), so it is named.
     v_alert_state := sqlstate;
     begin
       insert into public.request_alert_errors (organization_id, request_id, sqlstate)
       values (org_id, new_request, v_alert_state);
     exception when others then
       raise warning 'request alerts not queued: %', v_alert_state;
     end;
   end;
   ```

   The revoke and grant lines from the current definition are restated
   (`from public, anon, authenticated`; `to service_role`).

8. **`public.set_my_request_alerts(p_organization_id uuid, p_enabled boolean) returns boolean`**
   (`plpgsql`, **`security invoker`**): every write goes through RLS and
   the column grants, so no definer function is added and no accepted
   advisor finding is needed.
   - `v_member := private.my_member_id(p_organization_id)`; if null,
     `raise exception 'you are not a member of this company' using errcode = '42501'`.
   - If `p_enabled` and the company switch is off (read through RLS):
     `raise exception 'request emails are turned off for this company' using errcode = '55000'`
     (maps to `CONFLICT`).
   - `insert into public.member_notification_preferences (organization_id, member_id, new_request_email) values (p_organization_id, v_member, p_enabled) on conflict (organization_id, member_id) do update set new_request_email = excluded.new_request_email returning new_request_email`,
     and returns it. A worker (or any non-office role) fails the insert or
     update policy with Postgres's own `42501`.
   - Execute: `authenticated` only; revoked from `public, anon, service_role`.

9. **`public.claim_request_alerts(p_limit integer default 5)`** (`plpgsql`,
   `security invoker`; `p_limit` checked `1..20`), in one transaction:
   1. Marks `pending` alerts that are not under a live lease `cancelled`
      (`ineligible`) when the member is no longer eligible, the preference
      is off, or the company switch is off.
   2. Marks `pending` alerts with `send_after < now() - 1 hour` `failed`
      (`expired`).
   3. Selects up to `p_limit` `pending` alerts with `send_after <= now()`,
      a free lease (`claimed_at is null or claimed_at < now() - interval '5 minutes'`)
      and `attempts < 3`, ordered by `send_after, id`, `for update skip locked`;
      sets `attempts = attempts + 1, claimed_at = clock_timestamp()`.
   4. Returns per claimed alert: `alert_id`, `claimed_at` (the claim
      token), `user_id` (of the member, not part of the payload), and the
      stored `organization_id`, `request_id`, `organization_name`,
      `service_names`, `service_count`, `submitted_at`, `timezone`,
      `suppressed_before`.

10. **`public.record_request_alert(p_alert_id uuid, p_claimed_at timestamptz, p_outcome text, p_message_id text, p_error text) returns void`**
    (`security invoker`): updates only a row that is `pending` with
    `claimed_at = p_claimed_at`. `p_outcome` is checked in (`sent`,
    `retry`, `fail`): `sent` sets `sent`, `sent_at`, `message_id`; `retry`
    sets `last_error` and stays `pending` (the lease delays the next try)
    unless `attempts >= 3`, then `failed`; `fail` sets `failed` and
    `last_error`.

11. **`public.next_request_alert_at() returns timestamptz`** (`sql stable`,
    `security invoker`): the earliest time any `pending` alert with
    `attempts < 3` becomes claimable,
    `min(greatest(send_after, coalesce(claimed_at + interval '5 minutes', send_after)))`,
    or null.

12. **`public.take_request_alert_errors() returns table (sqlstate text, failures bigint)`**
    (`plpgsql`, `security invoker`): deletes all `request_alert_errors`
    rows and returns them grouped by `sqlstate`.

Grants: functions 9 to 12 and 5 to 6 are `revoke execute … from public, anon, authenticated`
and `grant execute … to service_role` (Supabase grants `authenticated`
execute on new `public` functions by default; the foundation only revokes
`anon`). Function 8 is the reverse.

### Middleware

None. Procedures use `requireOrgPermission('manageRequests')` and
`ctx.supabase`; trusted code uses `createSupabaseAdminClient()` in
`src/server/trusted/`.

### Server code

- **`src/server/email-config.ts`** (new, server-only): `resendConfig()`
  returns `{ key, sender, origin } | null`, with the same validation as
  `quoteEmailConfig()` (https origin, or http://localhost outside
  production; no path, credentials, query or hash; valid sender email) but
  never throws. **Shared contract** with the customer-accounts plan (its
  D22): same file, same signature; whichever PR merges second keeps one
  copy. Moving the quote and invitation senders onto it is a follow-up
  (Out of scope).
- **`src/server/request-alert-email.ts`** (new, server-only):
  - `requestAlertMessage({ organizationName, serviceNames, serviceCount, submittedAt, timezone, suppressedBefore, requestLink, settingsLink })`
    builds `{ subject, text, html }` **only** from these stored values, so
    every attempt renders the same bytes. Services: the stored names, then
    "+N more" from `serviceCount`. Time formatted with
    `Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'medium', timeStyle: 'short' })`.
    All values are HTML-escaped (same `escapeHtml` as the other senders);
    the subject has line breaks stripped and is cut to 150 characters.
    Body (text form):

    ```
    <Company> has a new online request for Lawn mowing, Aeration (+1 more).
    Submitted Dec 11, 2026, 2:15 p.m.
    3 more new requests came in since your previous alert.   ← only when > 0

    Open the request: <origin>/requests?org=<org>&id=<request>

    You get this because you turned on new-request emails for <Company>.
    Turn them off: <origin>/requests?org=<org>&alerts=1
    ```

  - `sendRequestAlert(config, { alertId, to, message, unsubscribeLink })`:
    POSTs `https://api.resend.com/emails` with one recipient, headers
    `Idempotency-Key: request-alert-<alertId>` and
    `List-Unsubscribe: <unsubscribeLink>` (Resend's `headers` field),
    `AbortSignal.timeout(10_000)`. Retries once after 1 s on a network
    error, timeout, 429 or 5xx; never on a 409 or another 4xx. Returns
    `{ kind: 'sent', messageId } | { kind: 'retry' } | { kind: 'fail', error: 'provider' | 'idempotency_conflict' } | { kind: 'in_flight' }`:
    409 `invalid_idempotent_request` → `fail` / `idempotency_conflict`;
    409 `concurrent_idempotent_requests` → `in_flight`; other 4xx → `fail` /
    `provider`; network, timeout, 429, 5xx after the retry → `retry`.
    Never throws and never logs the provider body.
- **`src/server/trusted/request-alerts.ts`** (new):
  - `kickRequestAlerts(): void`: never throws, never awaited by callers.
    If a drain is running in this process, sets a "run again" flag;
    otherwise starts one and tracks the promise in an `inFlight` set.
    Exports `settled()` for tests, as `optimization-runner.ts` does.
  - `ensureRequestAlertTimer(): void`: the first call in a process kicks a
    drain (which arms the timer if anything is pending); later calls only
    read a module flag. Called from `requests.list`, which the header bell
    polls every 60 s while any office user has the app open, so a restarted
    process picks up deferred sends and retries without a submission.
  - Timer: after each drain, `next_request_alert_at()`; if non-null, one
    `setTimeout` for `clamp(due - now, 5 s, 15 min)`, `.unref()`, replacing
    any earlier one; when it fires it kicks a drain. No timer when email
    isn't configured or nothing is pending.
  - `drain()`: `resendConfig()`; if null, returns without claiming.
    Otherwise, inside
    `Sentry.startSpan({ name: 'request-alerts.drain', op: 'email', forceTransaction: true }, …)`
    (its own transaction, because it outlives the tRPC span; span
    attributes are counts only, never addresses):
    1. `take_request_alert_errors()`; for each row,
       `Sentry.captureMessage('Request alerts not queued', { level: 'warning', extra: { sqlstate, failures } })`,
       so an enqueue that keeps failing is visible.
    2. Up to 20 rounds: `claim_request_alerts(5)`; for each alert,
       sequentially: look up the login with
       `admin.auth.admin.getUserById(user_id)` (10 s timeout, cached per
       drain). Lookup error or timeout → `record(retry, 'lookup')` (a
       transient Auth failure is not `not_confirmed`); no confirmed email
       → `record(fail, 'not_confirmed')`; otherwise send and record per
       the result (`in_flight` records nothing). `idempotency_conflict` and
       `fail`/`provider` also go to `Sentry.captureMessage` with the alert
       id only. Rounds continue while the "run again" flag is set or a
       claim returned a full batch.
    3. Re-arm the timer.
       Any thrown error is passed to `Sentry.captureException` without input
       data and ends the drain (the timer is still re-armed in `finally`).

### Procedures

| Procedure                 | Input                                                         | Output                                                                                                                        | Roles allowed                                                                            |
| ------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `requests.alertSettings`  | `{ organizationId }`                                          | `{ companyEnabled: boolean, emailConfigured: boolean, enabled: boolean, recipientCap: number, optedInCount: number \| null }` | owner, admin, dispatcher (`manageRequests`); worker, portal user and non-member rejected |
| `requests.setAlerts`      | `{ organizationId, enabled: boolean }`                        | `{ enabled: boolean }`                                                                                                        | same                                                                                     |
| `settings.updateSettings` | existing; patch gains `request_alerts: { enabled?: boolean }` | existing                                                                                                                      | owner, admin (`manageSettings`), unchanged                                               |
| `portal.submit`           | unchanged                                                     | unchanged                                                                                                                     | public, unchanged; calls `kickRequestAlerts()` after `submitRequest` resolves            |
| `requests.list`           | unchanged                                                     | unchanged                                                                                                                     | unchanged; calls `ensureRequestAlertTimer()`                                             |

- `alertSettings`: reads `organizations.settings` (scoped to
  `ctx.organizationId`) and the caller's own preference row through
  `ctx.supabase` (filtered by `organization_id` and the caller's
  `member_id`), plus `resendConfig() !== null`. A missing row is
  `enabled: false`. For owners and admins, `optedInCount` is a
  `count: 'exact', head: true` query on the org's rows with
  `new_request_email = true` (their read policy); `null` for dispatchers.
- `setAlerts`: calls `set_my_request_alerts` with `ctx.organizationId` and
  maps errors in the procedure, whether or not #140 has merged:
  `dbError(error, { CONFLICT: 'Your company has request emails turned off.', FORBIDDEN: "You can't change request emails for this company." })`.
  `55000` → `CONFLICT` and `42501` → `FORBIDDEN` are already in
  `src/integrations/trpc/errors.ts` on `main` and on #140. If #140 has
  merged by build time, also run `pnpm db:messages` and commit the
  regenerated `src/integrations/trpc/db-messages/messages.gen.ts`, so the
  two raised messages are on its allow-list.
- `src/integrations/settings/schema.ts`: new `request_alerts` key,
  `{ enabled: boolean }`, default `{ enabled: false }`, parsed field by
  field like `online_requests`, merged by `mergeCompanySettings`, patchable
  through `companySettingsPatchSchema`. `CompanySettings` gains it, so
  `settings.get` returns it.
- `portal.submit`: `const result = await submitRequest(…); kickRequestAlerts(); return result`.
  Not called when the honeypot, captcha, or `submitRequest` throws.
- TypeScript eligibility: `export const REQUEST_ALERT_PERMISSION = 'manageRequests'`
  in `src/integrations/organization/permissions.ts` with the comment
  "#142: `requests.view`", used by both procedures and the UI.
- Procedure tests use the existing `src/integrations/trpc/test/fake-supabase.ts`
  unchanged (it records `rpc` calls and returns queued results); anything
  it lacks is stubbed inside the new test file, because #126 holds that
  helper.

### Routes and UI

| Route                             | Screen                                                                                                                                                                                                                                                                                                                                     | States (loading, empty, error, populated)                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/requests`                       | `RequestAlertsControl` in the PageShell `actions`: a button "Email alerts: On/Off" opening a shadcn `Popover` with a `Toggle` "Email me when a new online request comes in", one line of explanation, and the recipient-cap line (A11)                                                                                                     | Loading: button disabled with "Email alerts". Error: popover shows the message and Try again. Company off: toggle disabled when off, "Your company has request emails turned off" plus, for owner/admin, a link to Settings → Online requests. Email not configured: toggle disabled, "Email isn't set up on this server yet". On/Off: toggle; saving disables it; failure toasts and reverts |
| `/requests`                       | Search params: `id` (existing), `org` (uuid), `alerts` (`'1'`)                                                                                                                                                                                                                                                                             | `org` that is an active membership and not the active org: `setActiveOrganization(org)` then drop `org` from the URL. `org` the user isn't a member of: Alert "This link is for a company you're not a member of", list still shows the active org. `alerts=1` opens the popover once, then is dropped                                                                                        |
| `/settings` (Online requests tab) | `RequestAlertsCard` under the existing Online requests settings: "Staff email alerts", a `Toggle` "Email office staff about new online requests", "Each owner, manager or dispatcher turns on their own emails from the Requests page. Nobody gets email until they do.", and "N people have turned on request emails (up to 10 get them)" | Saving: toggle disabled. Error: toast, toggle reverts. Email not configured: warning line, toggle still saves (so it is ready when email is set up)                                                                                                                                                                                                                                           |
| `_authed` layout (guard)          | Signed out: `navigate({ to: '/sign-in', search: { redirect: <location href> }, replace: true })`                                                                                                                                                                                                                                           | Unchanged loading state                                                                                                                                                                                                                                                                                                                                                                       |
| `/sign-in`                        | `validateSearch` gains `redirect?: string` (kept raw; checked with `safeRedirectPath` at use). After sign-in, and on the "You're signed in" card's button, go to the safe path or `/dashboard` with `navigate({ href, replace: true })`                                                                                                    | Invalid or missing `redirect`: today's behaviour (`/dashboard`)                                                                                                                                                                                                                                                                                                                               |

Hooks in `src/integrations/requests/requests.ts`: `useRequestAlerts()`
(query + mutation, invalidates `requests.alertSettings`). The settings card
uses `useSettingsMutations().saveSettings({ request_alerts: { enabled } })`
and `requests.alertSettings` for `emailConfigured` and `optedInCount`.
`src/lib/safe-redirect.ts` exports `safeRedirectPath(value: unknown): string | null`
and `signInTarget(search): string` (safe path or `/dashboard`), so the
sign-in decision is unit-tested without rendering the page.

### Acceptance criteria

1. With the company switch off (the default), a portal submission creates no
   `request_alerts` rows and sends nothing, whatever members chose.
2. With the switch on, only members who turned on their own preference and
   are active owners, admins or dispatchers with a login get a row; workers,
   disabled members, login-less members and members of other organizations
   never do.
3. `portal.submit` returns the request id without waiting for any email; a
   drain that hangs or throws doesn't change the response or its timing.
4. If queueing alerts raises inside the database, the request and its items
   still commit, `portal.submit` succeeds, a `request_alert_errors` row
   records the SQLSTATE, and the next drain reports it to Sentry.
5. A member gets at most one email per 10 minutes and 24 per 24 hours per
   company. Requests inside the window produce one trailing email when the
   window ends (in a quiet company too), linking to the newest one and
   stating how many others it covers; superseded alerts are never sent.
6. A company causes at most 100 alert emails per 24 hours, to at most 10
   opted-in members (the first 10 by `opted_in_at`).
7. The email contains no customer name, email, phone, address or notes;
   every interpolated value is escaped; it goes to one recipient, the
   member's confirmed login email, never `organization_members.email`.
8. Every attempt for an alert sends the same `Idempotency-Key` and the same
   payload, rendered only from the row's stored values. A failed send is
   retried once at once, then after the lease up to 3 attempts within an
   hour of `send_after`, then marked `failed`. A 409
   `invalid_idempotent_request` is `failed` / `idempotency_conflict` with no
   retry; a 409 `concurrent_idempotent_requests` leaves the row to the
   in-flight attempt. A lookup failure is retried, not `not_confirmed`.
9. A member demoted to worker, disabled, or who turned the preference off
   after an alert was queued is not emailed (`cancelled`).
10. With email not configured, submissions still succeed, nothing is
    claimed, no timer is armed, and both switches say email isn't set up.
11. `/requests?org=<B>&id=<r>` opens request `r` in company B for a member
    of B whose active company was A; `alerts=1` opens the switch.
12. A signed-out recipient who opens either emailed link is sent to
    `/sign-in?redirect=…` and, after signing in, lands on that link (same
    company switch and request). A `redirect` that is absolute, protocol
    relative (`//…`), contains a backslash or control character, or is
    longer than 2048 characters is ignored and sign-in goes to
    `/dashboard`.
13. `request_alerts` and `request_alert_errors` are unreadable and
    unwritable by `anon` and `authenticated`; a member can read and write
    only their own preference row (owners and admins can also read their
    company's rows), cannot turn it on while the company switch is off, and
    cannot write `opted_in_at`; no new `security definer` function exists.

## Commits

Open PRs touching the same files or contracts, so expect to merge `main` in
before review:

- #143 `fix/captcha-fail-closed`: `src/server/trusted/portal.ts` (captcha).
- #136 `fix/request-status-guard`: `src/integrations/trpc/requests.ts`.
- #138 `chore/review-followups`: `src/integrations/trpc/requests.ts`,
  `src/integrations/trpc/settings.ts`, `src/integrations/settings/schema.ts`.
- #140 `fix/db-error-allowlist`: `src/integrations/trpc/errors.ts` and the
  generated `db-messages/messages.gen.ts` (`pnpm db:messages`).
- #142 `feat/access-control`: `permissions.ts` and role literals in SQL;
  add A2's four spots to its list.
- #144 `db/flatten-migrations`: renames the migration that holds
  `submit_request_cart` (copy its body from `main` at build time) and edits
  `docs/database/tables/tenancy.md` and `docs/database/README.md`.
- #137 `db/invite-confirmed-email`: `docs/database/tables/tenancy.md`.
- #139 `chore/ci-database-tests`: runs pgTAP in CI on an empty database,
  so the new test creates every fixture it uses.
- #145 `fix/route-builder-story-race`: no shared file; it fixes a flaky
  story in the storybook project that this PR's verify command runs.
- The customer-accounts plan (local, `feat/customer-accounts`): shares
  `src/server/email-config.ts` (`resendConfig()`) and the
  `/sign-in?redirect=` helper (A12); ADR numbers 0022 here, 0023 there.
- #126 `feat/appointment-completion-photos`: holds `docs/database/rls.md`
  and `docs/design/decisions.md`, so this PR doesn't touch them (Q8). It
  also doesn't touch `CLAUDE.md`, `docs/process/feature-workflow.md`, ADRs
  0009 and 0015, `docs/jobs/*`, `JobDrawer.tsx`, `trpc/jobs.ts`,
  `jobs.test.ts`, `trpc/test/fake-supabase.ts` or
  `supabase/functions/upload-image/*`; `src/types/database.ts` changes only
  by `pnpm db:types`, never by hand.

1. `Add the request alerts plan` (main agent): this file, status `approved`.
2. `Add request alert outbox and member preferences` (main agent):
   the migration, applied with `apply_migration` after comparing
   `list_migrations` and checking `submit_request_cart`'s current body,
   then renamed to the assigned version; the pgTAP file
   `supabase/tests/request_alerts_test.sql`.
3. `Document request alerts in docs/database` (main agent):
   `tables/requests.md` (`request_alerts`, `request_alert_errors`,
   functions), `tables/tenancy.md` (`member_notification_preferences`,
   the `request_alerts` settings key), `erd.md`, the README migration row
   and reworded Out-of-scope line, and ADR **0022** "Request alert outbox
   and background sender" (0017 to 0021 are claimed by open branches and
   plans; check `git branch -r` at build time). Not `rls.md` (see the
   named follow-up below).
4. `Regenerate database types` (main agent): `pnpm db:types`.
5. `Add the request alert email and sender` (implementer):
   `src/server/email-config.ts`, `src/server/request-alert-email.ts`,
   `src/server/trusted/request-alerts.ts`, their tests.
6. `Add request alert settings and procedures` (implementer): settings
   schema key, `REQUEST_ALERT_PERMISSION`, `requests.alertSettings`,
   `requests.setAlerts`, the `portal.submit` kick, the `requests.list`
   timer call, procedure tests; `pnpm db:messages` if #140 has merged.
7. `Return to the requested page after sign-in` (implementer):
   `src/lib/safe-redirect.ts` and its tests, the `_authed` guard,
   `/sign-in` `validateSearch` and navigation.
8. `Add the email alerts controls` (implementer): `pnpm dlx shadcn@latest add popover`,
   `RequestAlertsControl`, `RequestAlertsCard`, hooks, `/requests` search
   params, stories with `play` tests.
9. `Record the request alerts design` (main agent, after verifying in the
   running app): `docs/requests/ui.md`, `docs/settings/ui.md`, shots; plan
   status `implemented`.

**Named follow-up after #126 merges** (Q8): PR `chore/request-alerts-records`
from `origin/main`, one commit `Record request alerts in rls.md and the
design decisions` (main agent): `docs/database/rls.md` (policy-matrix rows
for `member_notification_preferences`, `request_alerts` and
`request_alert_errors`, and the new functions; no accepted definer finding,
since none is added) and `docs/design/decisions.md` (A1 to A12 and D1 to D5
as the user answered them). Gated by `reviewer` and `security`.

## Unhappy paths

- **Spam flood**: bounded by the existing captcha, honeypot and per-IP and
  per-org limits, then by A5 per recipient and A11 per company. Customer
  input never reaches an email or chooses a recipient, so the portal can't
  send mail to arbitrary addresses or relay text.
- **"Confirm email" is off** (likely today, Assumptions): someone can sign
  up as any address, create a company, opt in and submit to their own
  portal. A11 caps that at 100 emails a day per company to at most 10
  addresses, with staff-written names cut to 80 and 60 characters and
  escaped; it doesn't cap across companies (Q9).
- **A lone request inside the throttle window**: with A5's trailing send it
  is emailed when the window ends. Without it (Q4 option b) it would never
  produce an email.
- **Resend down or slow**: 10 s timeout, one retry, then lease-based retries
  by the timer for up to an hour; the customer is never affected.
- **Resend 409**: `invalid_idempotent_request` is `failed` and reported;
  `concurrent_idempotent_requests` is left to the in-flight attempt (A7a).
- **Auth lookup fails**: `lookup`, retried like a provider failure.
- **Process crash or restart mid-drain**: claimed rows keep their lease and
  are reclaimed after 5 minutes; the idempotency key stops a duplicate if
  Resend had accepted the first attempt.
- **Process restart with deferred or retrying alerts**: the timer is lost.
  The next `portal.submit` anywhere, or the first `requests.list` call
  after the restart (the bell polls it every 60 s while staff have the app
  open), runs a drain and re-arms the timer. If neither happens within an
  hour of an alert's `send_after`, that alert expires as `failed`.
- **Two server processes drain at once** (not the deploy today):
  `for update skip locked`, the lease and the claim token keep each alert
  with one drain.
- **Member has no confirmed login email**: `failed` with `not_confirmed`,
  no retry.
- **Member removed**: their alert rows cascade away; a pending one simply
  disappears.
- **Request deleted before sending**: cascade removes the alert.
- **Company switch turned off with alerts pending**: the claim cancels them.
- **Malformed `settings.request_alerts`**: SQL treats anything but JSON
  `true` as off; the app's parser falls back to `{ enabled: false }`.
- **Enqueue error, lock wait or statement timeout**: caught by the
  sub-block (`query_canceled` included; `lock_timeout = 2s` turns a blocked
  lock into an error), logged in `request_alert_errors`, reported to Sentry
  by the next drain; the submission commits (criterion 4). If even the log
  insert fails, a database warning is the only trace.
- **`setAlerts` races a company switch-off**: the write policy reads the
  switch in the same statement as the write; if the opt-in lands, the next
  claim cancels anything queued while off.
- **Recipient cap reached**: the 11th member's switch still saves; they get
  no mail until someone earlier turns theirs off. Owners and admins see
  the count on the Settings card.
- **Signed-out recipient opens the link**: `/sign-in?redirect=…`, then the
  link (A12). A tampered `redirect` falls back to `/dashboard`.
- **Unauthorised callers**: worker, portal user and non-member get
  `FORBIDDEN` from `requireOrgPermission`; another org's id is rejected by
  the membership check; `set_my_request_alerts` and direct table writes
  are refused by RLS with `42501`.

## Out of scope

- A scheduler outside the process (Nitro scheduled tasks or `pg_net` plus
  `pg_cron`); the in-process timer covers one container.
- One-click unsubscribe without sign-in (Q5).
- Moving `quoteEmailConfig()` and `invitationConfig()` onto
  `resendConfig()` (a follow-up `chore/` issue).
- Alerts for other events (quote approved, visit completed), digests, SMS
  or push.
- Converting the role checks to permission keys (done by #142 at A2's four
  spots).
- `rls.md` and `decisions.md` entries (the named follow-up, Q8).

## Dependencies not to add

- `resend` SDK, `nodemailer`, or any email library (raw `fetch`, as today).
- Queue or job libraries (`bullmq`, `pg-boss`, `p-queue`).
- `msw` or `nock` (tests stub `fetch` with `vi.stubGlobal`, as
  `quote-email.test.ts` does).
- A separate popover package (shadcn's `popover` uses the installed
  `radix-ui`).

## Verify command

```
pnpm exec tsc --noEmit && pnpm lint && pnpm check && pnpm exec vitest run
```

## Verification

The Definition of done from the workflow, plus:

- **pgTAP** (`supabase/tests/request_alerts_test.sql`, run by the main
  agent). It creates every fixture it uses (`@test.local` users in
  `auth.users`, two organizations, services, members of each role),
  because #139 runs it on an empty database. It covers criteria 1, 2, 5, 6,
  9 and 13, and:
  - criterion 4: as `postgres`, inside the test's transaction,
    `create or replace function private.enqueue_request_alerts(uuid, uuid)`
    with a body that raises; then, as `service_role`,
    `submit_request_cart(…)` succeeds, the request and its items exist,
    and one `request_alert_errors` row holds the SQLSTATE. The rollback
    restores the function.
  - the trailing send: as `postgres`, move rows' `send_after` back in time
    to simulate elapsed minutes; check superseding, `suppressed_before`,
    and that `claim_request_alerts` returns only due rows.
  - the claim lease and token: claim, set `claimed_at` back past 5 minutes,
    reclaim; `record_request_alert` with the old token changes nothing.
  - expiry an hour past `send_after`; `record_request_alert` final states.
  - `set_my_request_alerts` for each role, a non-member, another org, and
    enabling with the company switch off (`55000`); direct `insert` and
    `update` as `authenticated` obey the same policies and can't set
    `opted_in_at`; `anon` can't execute any new function; `authenticated`
    can't execute the service-role ones.
  - **Not testable here**: `for update skip locked` between two drains and
    a real `lock_timeout` need two sessions, and this harness runs one
    session inside `begin … rollback` (`supabase/tests/README.md`). They
    are covered by review of the SQL and the lease/token tests above.
- **Unit** (`src/server/request-alert-email.test.ts`, faked `fetch`): fixed
  URL, sender, one recipient, timeout signal, idempotency key, the
  `List-Unsubscribe` header; one retry on 5xx, 429 and network error, none
  on 400 or 409; each 409 `name` maps to its outcome; two renders from the
  same stored values are byte-identical; escaping and length cuts; "+N
  more" and the "since your previous alert" line; the text and HTML
  contain none of a sample request's name, email, phone, address or notes.
  `src/server/email-config.test.ts`: null on each missing or invalid value.
  `src/lib/safe-redirect.test.ts`: accepts `/requests?org=…&id=…` and a
  hash; rejects `//evil.example`, `/\evil.example`, `\\evil`,
  `https://evil.example`, `javascript:…`, a path with whitespace or a
  control character, an empty string, a non-string and a 2049-character
  path; `signInTarget` falls back to `/dashboard`.
- **Trusted drain** (`src/server/trusted/request-alerts.test.ts`, fake
  admin client, faked `fetch`, fake timers): no claim and no timer when
  unconfigured; claims, sends and records with the claim token; lookup
  failure records `retry`/`lookup`; unconfirmed login records
  `not_confirmed`; `in_flight` records nothing; error rows go to
  `Sentry.captureMessage`; the timer is armed from `next_request_alert_at`
  and fires a drain; `ensureRequestAlertTimer` drains once per process; a
  second `kickRequestAlerts()` during a drain causes exactly one more
  round; a thrown error goes to `Sentry.captureException` and `settled()`
  resolves.
- **Procedures** (`src/integrations/trpc/requests.alerts.test.ts`):
  cross-tenant (org A's member can't read or set org B's), multi-org (a
  member of two orgs reads and writes only the active org's row), per role
  (owner, admin, dispatcher allowed; worker, portal user, non-member
  rejected), `CONFLICT` with the mapped message when enabling with the
  company off, disabling always allowed, `optedInCount` null for a
  dispatcher. In `requests.test.ts`: `portal.submit` calls
  `kickRequestAlerts` once after success, not after honeypot, captcha or
  RPC failure, and resolves while a mocked drain never settles;
  `requests.list` calls `ensureRequestAlertTimer`. In `settings.test.ts`:
  the `request_alerts` key parses, defaults and merges without touching
  other keys.
- **Stories** with `play` tests for `RequestAlertsControl` (off, on, saving,
  company off as dispatcher, company off as owner with the Settings link,
  not configured, error) and `RequestAlertsCard` (off, on, saving, not
  configured, opted-in count).
- **Running app**: as the seeded user, turn on the company switch and the
  member switch, submit a portal request, and see the alert in the Resend
  dashboard only if the seeded user's login email is a real inbox the user
  controls, or Resend's test address `delivered@resend.dev`, and only with
  the user's yes. Never send to an `@test.local` address (it bounces and
  hurts the sender domain); without a suitable recipient, run with
  `RESEND_API_KEY` unset and check the "not set up" state instead. Submit
  two more within 10 minutes and confirm the first is superseded and the
  trailing row is scheduled. Open the emailed link signed out (lands on the
  request after sign-in) and with another company active. Shots of both
  controls go in the design record.

## Audit log

### Round 1 (`plan-auditor`): needs-changes (auditor confidence not relayed to the planner)

| #   | Blocking finding (recurring?)                                                                                                                                                        | Resolution                                                                                                                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `rls.md` and `docs/design/decisions.md` are frozen by #126, but the plan edits both and adds a definer `set_my_request_alerts` that needs an `rls.md` entry (no)                     | Fixed: `set_my_request_alerts` is `security invoker` with column grants (insert `organization_id, member_id, new_request_email`; update `new_request_email`), own-row office-role insert/update policies and a plain-SQL `insert … on conflict do update`. Both files move to the named follow-up `chore/request-alerts-records` after #126 (Q8) |
| 2   | Signed-out recipients lose the email's deep link: `_authed.tsx` sends to `/sign-in` with no return path and `sign-in.tsx:35` always goes to `/dashboard` (no)                        | Fixed: A12, a validated same-origin `redirect` through `/sign-in` (`safeRedirectPath`, router navigation), tests, Unhappy paths and criterion 12; shared contract with the customer-accounts plan noted                                                                                                                                          |
| 3   | Anti-abuse rests on `email_confirmed_at` proving inbox ownership; the live project suggests hosted "Confirm email" is off (no)                                                       | Fixed: recorded as an unconfirmed assumption with the coordinator's evidence (21 of 24 users); A11 adds caps that don't depend on it (100 emails per company per day, 10 recipients per company, both defaults); Q9 asks the user                                                                                                                |
| 4   | Resend returns 409 `invalid_idempotent_request` when a key is reused with a different payload, and `suppressed_count` computed at claim time changes the payload between drains (no) | Fixed: `suppressed_before` and every rendered value are stored on the row at creation; rendering uses only stored data; both 409 codes handled and justified (A7a); the "since" window defined exactly (Schema 6)                                                                                                                                |
| 5   | pgTAP can't exercise `lock_timeout` or `skip locked` in the single-session `begin … rollback` harness (no)                                                                           | Fixed: the enqueue error is forced by replacing `private.enqueue_request_alerts` with a raising body inside the test; `skip locked` and a real lock timeout are stated as not testable here                                                                                                                                                      |
| 6   | Throttle: a request inside a member's 10-minute window that isn't followed by another request never produces an email (no)                                                           | Fixed: stated in Q4 and Unhappy paths; the recommended default is now a trailing send driven by an in-process timer that also retries failed sends in a quiet company, with restart behaviour described (A5, A6)                                                                                                                                 |
| 7   | #140 generates the allow-list with `pnpm db:messages`, and `P0001` maps to a 500 (no)                                                                                                | Fixed: raises use `55000` (→ `CONFLICT`) and `42501` (→ `FORBIDDEN`); the procedure maps messages itself; a "run `pnpm db:messages` if #140 has merged" step is in commit 6                                                                                                                                                                      |

- **Non-blocking, adopted**: the replaced `submit_request_cart` restates
  `language plpgsql security invoker set search_path = ''` and is copied
  from the current definition on `main` (#144 may rename its file);
  `exception when others` now also names `query_canceled`, and enqueue
  failures land in `request_alert_errors` and reach Sentry through the
  drain; service-role functions revoke execute from
  `public, anon, authenticated`; `member_notification_preferences` is
  `revoke all` then explicit grants; the "one SQL helper" claim is
  corrected to four marked spots for #142; the lease (5 min) now exceeds a
  batch (5 alerts, about 155 s worst case); a `getUserById` failure is
  retryable (`lookup`); A10's "age out" wording is corrected; the shadcn
  `popover` is added (no new dependency); the ADR is 0022; #138, #144,
  #145, #137 and the shared `src/server/email-config.ts` contract are in
  the conflict list; the pgTAP test creates its own fixtures for #139; the
  running-app check never mails `@test.local`; the `List-Unsubscribe`
  limitation is stated (A8).
- **Unresolved**: Q2 to Q9 await the user. The hosted "Confirm email"
  setting is with the user (Q9).
- **Pre-existing**: `src/routes/_authed.tsx` and `src/routes/sign-in.tsx`
  drop the return path for every signed-out deep link, not only alerts;
  A12 fixes it for all `_authed` pages.

## Scope-change log

_None._
