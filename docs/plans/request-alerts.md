# Plan: email office staff about new online requests (opt-in)

- **Slug / branch**: `request-alerts` / `feat/request-alerts`
- **Tier**: full (migration, RLS, trusted server code, tRPC, routes and UI)
- **Status**: draft
- **Confidence**: 65%, because only the core behaviour rests on a user
  answer ("Yes, but disabled and opt-in"). The opt-in granularity, the
  throttle and its trailing send, the caps, the email content, where the
  member switch lives, the unsubscribe approach, shipping the `rls.md` and
  `decisions.md` entries as a follow-up, the hosted "Confirm email"
  setting, which servers may send (A13), and how types are handled before
  #126 merges are agent decisions or open user questions (Q2 to Q11), each
  with a recommended answer. The anti-abuse design also rests on an
  assumption the live project contradicts (see Assumptions), and the build
  waits on #144 (Build order). Round 2 added two outcome-changing
  questions (Q10, Q11), so confidence is lower than after round 1. Round 3
  added no new question, but one more unconfirmed assumption (that the
  seeded E2E user owns the dedicated test org and no real company, A13),
  so confidence stays at 65%. It reaches the 95% gate only once the user
  answers Q2 to Q11. After three audit rounds the plan goes to the user
  with the full history (Audit log).
- **Plan-mode file**: none. Written directly to the worktree at the
  caller's request; on `feat/request-alerts`, draft PR #147. Revised after
  audit rounds 1, 2 and 3.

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
timer, running only on the designated production server, A13), the email
itself, the in-app link handling including a return path through `/sign-in`
for signed-out recipients, and the design record.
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
  - **Demoted, disabled or login-less members**: their preference row is
    kept, not cleared (nothing can clear it for them: a worker fails the
    update policy, and an owner or admin has no write on other members'
    rows). It is ignored everywhere it counts: enqueue's recipient list and
    the 10-recipient cap (A11) take only eligible members, the claim cancels
    their queued rows, and the Settings card's opted-in count counts only
    eligible members (the query joins `organization_members` and keeps the
    roles for which `can(role, REQUEST_ALERT_PERMISSION)` holds, active,
    with a `user_id`, so no new role literal). If the member is later
    restored to an office role, their earlier opt-in takes effect again in
    its original `opted_in_at` place; the member popover shows it as on, so
    they can turn it off. Ineligible members' rows are removed only by the
    cascade when the member row is deleted.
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
  nothing. Every server queues rows (that happens in the database, inside
  `submit_request_cart`), but **only the designated sender (A13) drains
  them**. After `portal.submit` succeeds, the server starts a drain in the
  background (not awaited, like `startOptimization` in
  `src/server/trusted/optimization-runner.ts`) and returns to the customer
  at once; on any server that isn't the sender, the drain returns at once
  without claiming. After every drain, the sender asks the database when
  the next alert is due (a deferred trailing send, or a retry whose lease
  ends) and arms one `setTimeout` for then, so trailing sends and retries
  happen in a quiet company too. A drain that can't read that time (a
  database error in any drain, not only the first) arms a fallback timer
  instead (60 s, doubling to a 15-minute cap), so the sender never ends a
  drain with no timer while alerts may be pending (Server code). The
  production deploy is one
  long-running Node container (`docs/deploy.md`: "app container (Node 22,
  :3000)"), so background work and timers after the response are safe.
  Restart behaviour is under Unhappy paths. Every failure is caught and
  reported to Sentry; none reaches the customer.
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
  header, written as RFC 2369 requires: the URL inside angle brackets
  (`List-Unsubscribe: <https://…/requests?org=…&alerts=1>`). No one-click (`List-Unsubscribe-Post`, RFC 8058) endpoint: it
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
  `quoteEmailConfig()`), or this server is not the designated sender
  (A13): the drain claims nothing and arms no timer, so queued rows stay
  `pending` and unclaimed until the sender drains them. On the sender, if
  email is configured later, the first claim marks those whose
  `send_after` is over an hour old `failed` (`expired`); otherwise the
  7-day cleanup in enqueue deletes them. `emailConfigured` (shown by both
  switches as "Email isn't set up on this server yet" when false) is true
  only when this server is the sender and its email config is valid, so a
  dev server shows the "not set up" state. In that state the member
  control disables only turning the toggle **on**; a member whose emails
  are on can still turn them off (so nobody is stuck subscribed while a
  server is misconfigured). Unlike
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
    path, search and hash, **except after a deliberate sign-out**. Today
    the header's Sign out calls `signOut()` then `navigate({ to: '/' })`
    (`src/components/layout/Header.tsx`), and the `_authed` guard can fire
    in between, so without care a signed-out user would be sent to
    `/sign-in?redirect=<the page they left>` and the next person to sign in
    on that browser would land there. `useAuth()` gains
    `signedOutDeliberately: boolean` (`src/integrations/auth/context.tsx`):
    its `signOut()` sets it true **before** it awaits
    `supabase.auth.signOut()` (the session can clear, and the guard run,
    before that promise settles), and resets it to false if
    `supabase.auth.signOut()` throws (the user is still signed in). It is
    also reset to false on the next `SIGNED_IN` event. When it is true the
    guard navigates to `/sign-in` with no
    `redirect`. A session that ends any other way (expiry, sign-out in
    another tab) keeps the return path.
  - `/sign-in` accepts `redirect` only through `safeRedirectPath()` (new,
    `src/lib/safe-redirect.ts`): a string of at most 2048 characters that
    starts with exactly one `/` (not `//`), contains no backslash, no
    whitespace or control characters, no `%2f` or `%5c` in any letter case
    (an encoded slash or backslash), and no `.` or `..` path segment, plain
    or percent-encoded (`%2e`), and still resolves to the same origin with
    the same path when parsed with `new URL(value, <placeholder origin>)`.
    Anything else is ignored and sign-in goes to `/dashboard` as today.
  - After sign-in (and on the "You're signed in" card's button) it
    navigates **through the router** (`navigate({ href, replace: true })`),
    never `window.location`.
  - **Shared contract with the customer-accounts plan**
    (`/home/user/wt-customer-accounts/docs/plans/customer-accounts.md`,
    D15), one merged rule, worded the same in both plans: **"`/account`
    paths meet the customer-accounts D15 rule; all other app paths go
    through the shared `safeRedirectPath`."** Concretely: one helper file,
    `src/lib/safe-redirect.ts`, and one `validateSearch` on `/sign-in`;
    whichever PR merges second reuses the first's and adds its half.
    `safeRedirectPath` is the base check for every path; a path that is
    `/account` or starts with `/account/` must also pass D15's
    `accountRedirect` (so `/accounting` is an ordinary app path, and
    `/account/../x` fails both).
  - **How `signInTarget` composes the checks** (worded so the
    customer-accounts plan can copy it as is):
    1. `safeRedirectPath(search.redirect)` runs first, on every value. If
       it returns null, there is no valid redirect.
    2. If the safe path's pathname (from `new URL(path, <placeholder origin>)`)
       is exactly `/account` or starts with `/account/`, it is an
       `/account` path and must also pass `accountRedirect` (customer-accounts
       D15). If that returns null, there is no valid redirect; it is never
       treated as an ordinary app path instead. `accountRedirect` only ever
       sees a value `safeRedirectPath` accepted.
    3. Every other safe path (`/accounting` included) is an ordinary app
       path.
    4. Until customer-accounts adds `accountRedirect`, step 2 has nothing to
       pass, so an `/account` path is no valid redirect (there is no
       `/account` route yet).
  - **Which wins after sign-in** (once both PRs have merged): a valid
    `/account…` redirect wins. A valid other redirect wins for a user with
    an active membership. For a user with no active membership, D15's
    routing wins (`/account` if they have a portal link, else
    `/dashboard`), because every `_authed` page would only send them on.
    No valid redirect: D15's routing. Until customer-accounts merges, a
    valid ordinary redirect always wins and the fallback is `/dashboard`.
    `signInTarget(search)` holds this decision so it is unit-tested; the
    customer-accounts PR extends it with `accountRedirect` and the
    membership and portal-link inputs it already loads for D15.

- **A13 Only a designated production server sends** (recommended
  default; Q10). Dev servers (`pnpm dev`) use the same Supabase project as
  production (`docs/deploy.md`: project `skygtamcakhoirlrqlnq`; the dev
  `.env.local` points there too), and the outbox is global, so without a
  gate any dev process with `RESEND_API_KEY` set would claim real
  companies' alerts and email them with `http://localhost` links. A
  process is the **sender** only when all three hold:
  1. `REQUEST_ALERTS_SENDER=1`, read from `process.env` in
     `src/server/trusted/request-alerts.ts` (server only, not in
     `src/env.ts`, which carries `import.meta.env`), set only in the
     production server's `/opt/absolutecrm/.env`;
  2. `process.env.NODE_ENV === 'production'`;
  3. `resendConfig()` is non-null and its origin is `https:`.
  - Conditions 1 and 2 make the process the sender **role**; condition 3
    is its email config. Without the role the drain does nothing at all (no
    claim, no error rows taken, no timer). With the role but no valid
    config it still takes and reports the error rows (so enqueue failures
    reach Sentry), but claims nothing and arms no timer. Queued rows wait
    for the production sender (a dev submission to
    a company with alerts on is therefore sent by production, with
    production links; only the dedicated test org is used for that).
  - **Test-org mode** (the only exception, for the running-app check): a
    non-production process with `REQUEST_ALERTS_TEST_ORG` set to the
    dedicated test org's id (and valid email config; `http://localhost`
    origin allowed, as `quoteEmailConfig()` allows outside production) is
    a sender **for that org only**: every `claim_request_alerts`,
    `next_request_alert_at` and `take_request_alert_errors` call passes
    `p_organization_id` = that uuid, so it never claims, cancels, expires
    or deletes another company's rows. It is ignored when `NODE_ENV` is
    `production`.
  - **Test-org mode refuses any org but the known test org.** Before its
    first database call that touches alerts, the process checks once, with
    the service-role client, that the org named by
    `REQUEST_ALERTS_TEST_ORG` is the seeded E2E user's org: `E2E_EMAIL` is
    set, the org's slug is not `absolute-demo`, and the org has an active
    `owner` member whose login email (`auth.admin.getUserById` on that
    member's `user_id`) equals `E2E_EMAIL`. If any part fails, or the check
    itself errors, the process logs one warning (without addresses) and
    behaves as a non-sender for the rest of its life (no claim, no error
    rows, no timer). The result is cached per process. `emailConfigured`
    is true only for that org, and only once the check has passed. The
    repo records no test org slug, so the E2E user's ownership is the
    check (unconfirmed assumption: that user owns the test org and no real
    company).
  - `docs/deploy.md` (the `.env` block gains `REQUEST_ALERTS_SENDER=1` with
    a comment: "exactly one server; never on a dev machine") and
    `.env.example` (both variables, commented out, with the same warning
    and the test-org rule) are updated in this PR. The "Manual deploy or
    test run" section of `docs/deploy.md` also gains a warning: leave
    `REQUEST_ALERTS_SENDER` out of the env file used for a manual test run,
    because that container runs with `NODE_ENV=production` (the
    `Dockerfile`) against the production database and would become a
    second sender.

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
- **Q10** (A13) Should alerts ever send from a non-production server?
  Recommended: **no**. Only the one production server with
  `REQUEST_ALERTS_SENDER=1` sends; dev servers share the production
  database, so they must never claim real companies' alerts. The single
  exception proposed is test-org mode for the running-app check, which can
  only claim the dedicated test org's rows; if you'd rather have no
  exception at all, the running-app check stops at "rows queued" and the
  send is checked on production after deploy.
- **Q11** (types, #126) Regenerating `src/types/database.ts` touches a
  file that PR #126 holds. Default: run `pnpm db:types` only after #126
  merges; until then use the pending-types pattern #141 uses
  (`src/types/database-pending.ts` merged into the generated types in
  `src/types/database-client.ts`), and delete it after regenerating.
  Recommended: yes. The alternative is to hold this PR until #126 merges.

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
| Dev servers and production use the same Supabase project (`docs/deploy.md` names `skygtamcakhoirlrqlnq` for production; the coordinator reports `.env.local` uses it too), so only A13's gate keeps dev processes from sending real alerts                                                                                                                                                                  | yes, repo fact and coordinator          |
| Exactly one process runs with `REQUEST_ALERTS_SENDER=1` (the production container); a second one would only race safely (skip locked, lease, token), not send twice                                                                                                                                                                                                                                         | no (Q10; stated in `docs/deploy.md`)    |
| PostgREST returns `timestamptz` with up to microsecond precision (e.g. `2026-12-11T14:15:16.123456+00:00`); Postgres trims trailing zero digits in the text, so the fraction may have fewer than six digits (`…16.12345+00:00`) or none (`…16+00:00`). The claim token round-trips only if the drain passes the string back unchanged                                                                       | yes, Postgres/PostgREST behaviour       |
| The seeded E2E user (`E2E_EMAIL`) owns the dedicated test org and no real company, so A13's test-org check admits only test data                                                                                                                                                                                                                                                                            | no; verify at build                     |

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
- [x] Types (`src/types/database-pending.ts` until #126 merges, then
      `pnpm db:types`; Q11)
- [x] Middleware (no new middleware; `useAuth()` gains
      `signedOutDeliberately` for A12)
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
`src/integrations/trpc/**`, `src/integrations/auth/**` (`context.tsx`),
`src/server/**` (including `src/server/trusted/**`), `src/routes/**`
(`_authed.tsx`, `sign-in.tsx`, `_authed/requests.tsx`) and `.env.example`.
The `security` agent gates the merge.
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
        `claimed_at is null`, `send_after > v_now`), found with
        `select … for update`: after the lock is held, re-check that D is
        still `pending` with `claimed_at is null` (a claim at the window's
        edge doesn't take the per-org advisory lock, so it may have claimed
        D between the search and the lock, and `for update` then waits for
        that claim to commit, within `lock_timeout`). If it still is: mark D
        `suppressed` / `superseded`, and insert `pending` with
        `send_after = D.send_after` and
        `suppressed_before = D.suppressed_before + 1`. If not, D is no longer
        deferred: fall through to the next branch, where D is the latest row
        L. A claim that comes after the lock skips D (`skip locked`) and
        sees it superseded once enqueue commits;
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
   time**, which is after #144 merges (Build order): then it is in
   `supabase/migrations/20261210160006_requests.sql` (on `main` today it is
   still `20261209013546_request_portal_cart.sql`). Compare it with
   `pg_get_functiondef` on the remote (a read-only `select`) before
   applying. It changes only by a new `declare` variable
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

9. **`public.claim_request_alerts(p_limit integer default 5, p_organization_id uuid default null)`**
   (`plpgsql`, `security invoker`; `p_limit` checked `1..20`), in one
   transaction. When `p_organization_id` is not null, **every step below**
   (the cancel, the expiry and the claim) touches only that company's rows;
   the pgTAP test and A13's test-org mode always pass it, so neither ever
   updates or locks another company's rows. Production passes null.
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
      token, full microsecond precision; the drain keeps PostgREST's
      string exactly as returned and passes it back to
      `record_request_alert`, never through `new Date()`, which would cut
      it to milliseconds so the token would never match; Postgres trims
      trailing zero digits in the text, so the string may carry fewer than
      six fraction digits or none, and the drain never pads or reformats
      it), `user_id` (of
      the member, not part of the payload), and the
      stored `organization_id`, `request_id`, `organization_name`,
      `service_names`, `service_count`, `submitted_at`, `timezone`,
      `suppressed_before`.

10. **`public.record_request_alert(p_alert_id uuid, p_claimed_at timestamptz, p_outcome text, p_message_id text, p_error text) returns void`**
    (`security invoker`): updates only a row that is `pending` with
    `claimed_at = p_claimed_at`. `p_outcome` is checked in (`sent`,
    `retry`, `fail`): `sent` sets `sent`, `sent_at`, `message_id`; `retry`
    sets `last_error` and stays `pending` (the lease delays the next try)
    unless `attempts >= 3`, then `failed`; `fail` sets `failed` and
    `last_error`. `p_message_id` and `p_error` accept null (`retry` and
    `fail` pass no message id; `sent` passes no error), so they go in
    `NullableArgs` in `src/types/database-client.ts`
    (`record_request_alert: 'p_message_id' | 'p_error'`). Functions 9, 11
    and 12 take `p_organization_id`, which the drain always passes (null
    in production), so they go there too (Types).

11. **`public.next_request_alert_at(p_organization_id uuid default null) returns timestamptz`**
    (`sql stable`, `security invoker`): the earliest time any `pending`
    alert with `attempts < 3` (in that company, when the filter is given)
    becomes claimable,
    `min(greatest(send_after, coalesce(claimed_at + interval '5 minutes', send_after)))`,
    or null.

12. **`public.take_request_alert_errors(p_organization_id uuid default null) returns table (sqlstate text, failures bigint)`**
    (`plpgsql`, `security invoker`): deletes the `request_alert_errors`
    rows (only that company's, when the filter is given) and returns them
    grouped by `sqlstate`. Delete and return stay one statement, so two
    drains can never both report the same rows; the drain then reports
    every returned group (Server code), to Sentry when it is set up and to
    the server log otherwise, so a taken row is never dropped unreported.

Grants: functions 9 to 12 and 5 to 6 are `revoke execute … from public, anon, authenticated`
and `grant execute … to service_role` (Supabase grants `authenticated`
execute on new `public` functions by default; the foundation only revokes
`anon`). Function 8 is the reverse.

### Middleware

No new middleware. Procedures use `requireOrgPermission('manageRequests')`
and `ctx.supabase`; trusted code uses `createSupabaseAdminClient()` in
`src/server/trusted/`. `src/integrations/auth/context.tsx` gains
`signedOutDeliberately` (A12).

### Types

- **Until #126 merges** (Q11): `src/types/database.ts` is not touched.
  The new tables, enum and functions are written in the generator's style
  in `src/types/database-pending.ts` and merged into the generated types in
  `src/types/database-client.ts`, the pattern #141 uses. If #141 has
  merged first, its `database-pending.ts` and the merge in
  `database-client.ts` are extended rather than duplicated.
  `database-client.ts` also gains these `NullableArgs` entries, as that
  file asks for every argument a caller passes as null:
  `record_request_alert: 'p_message_id' | 'p_error'`,
  `claim_request_alerts: 'p_organization_id'`,
  `next_request_alert_at: 'p_organization_id'` and
  `take_request_alert_errors: 'p_organization_id'`. The drain always
  passes `p_organization_id` (its `orgFilter`, null in production) rather
  than omitting the key; `WithNullable` keeps an argument with a SQL
  default optional, so the generated types stay compatible.
- **After #126 merges** (and `main` is merged in): `pnpm db:types` once
  the project's migrations equal `main`'s plus this branch's plus other
  open PRs' (the workflow's rule), then delete this PR's part of
  `database-pending.ts` and of the merge; tsc shows any difference.

### Server code

- **`src/server/email-config.ts`** (new, server-only): `resendConfig()`
  returns `{ key, sender, origin } | null`, with the same validation as
  `quoteEmailConfig()` (https origin, or http://localhost outside
  production; no path, credentials, query or hash; valid sender email) but
  never throws. **Shared contract** with the customer-accounts plan (its
  D20, "Email sender"): same file, same signature; whichever PR merges second keeps one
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
    `List-Unsubscribe` (Resend's `headers` field) whose value is the link
    in angle brackets, `` `<${unsubscribeLink}>` `` (A8),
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
  - `alertSender(): { orgFilter: string | null } | null` (A13): the sender
    role from `REQUEST_ALERTS_SENDER`, `NODE_ENV` and
    `REQUEST_ALERTS_TEST_ORG`; `orgFilter` is null in production and the
    test org's id in test-org mode. Every claim, next-due and error call
    passes `orgFilter` as `p_organization_id`.
  - Module state: `timer` (the one armed `setTimeout`, or null),
    `nextDueKnown` (true only after a drain's successful
    `next_request_alert_at` read, whatever it returned; false at start and
    after **any** drain that ends without one) and `failureStreak` (drains
    in a row that ended with a database error or without a successful
    next-due read).
  - `ensureRequestAlertTimer(): void`: returns at once on a process without
    the sender role or valid email config. Otherwise it kicks a drain only
    when `nextDueKnown` is false, no drain is running and no timer is
    armed. So the first call in a process kicks a drain, later calls are a
    flag read, and a process whose drains keep failing is driven by the
    fallback timer below rather than by every poll. Called from
    `requests.list`, which the header bell polls every 60 s while any
    office user has the app open, so a restarted process picks up deferred
    sends and retries without a submission.
  - Timer, re-armed in `finally` at the end of **every** drain that got
    past the email-config check (step 2 of `drain()`):
    - Read `next_request_alert_at(orgFilter)`. If the read succeeds and
      the drain had no database error: `nextDueKnown = true`,
      `failureStreak = 0`, and if the result is non-null, one `setTimeout`
      for `clamp(due - now, 5 s, 15 min)`; if null, no timer (nothing is
      pending; the next `portal.submit` kicks a drain).
    - **Fallback**: if the read fails (or throws), or any claim, record or
      error-take call in this drain failed, `failureStreak += 1` and a
      timer is always armed, for
      `max(normal delay if the read succeeded, min(60 s × 2^(failureStreak − 1), 15 min))`:
      60 s, 120 s, 240 s, 480 s, then 15 minutes until a clean drain. If
      the read failed, `nextDueKnown = false` too. So no drain on the
      sender ever ends with no timer while alerts may be pending, a
      database outage is retried with backoff instead of every 5 s, and a
      trailing send or retry is attempted again within 15 minutes of the
      database coming back, well inside its one-hour expiry.
    - Every timer is `.unref()` and replaces any earlier one; when it
      fires it clears `timer` and kicks a drain.
    - No timer at all when the process isn't the sender (or its test-org
      check failed) or email isn't configured: those are fixed for the
      life of the process (environment variables), so retrying can't
      help.
  - `drain()`: `alertSender()`; if null, or in test-org mode the cached
    test-org check (A13) fails, returns at once (no claim, no error rows,
    no timer). Otherwise, inside
    `Sentry.startSpan({ name: 'request-alerts.drain', op: 'email', forceTransaction: true }, …)`
    (its own transaction, because it outlives the tRPC span; span
    attributes are counts only, never addresses):
    1. `take_request_alert_errors(orgFilter)`, **before** the email-config
       check, so enqueue failures are reported even while email isn't set
       up; for each row,
       `Sentry.captureMessage('Request alerts not queued', { level: 'warning', extra: { sqlstate, failures } })`,
       so an enqueue that keeps failing is visible. When Sentry isn't set
       up (`Sentry.getClient()` is undefined, i.e. `VITE_SENTRY_DSN` is
       unset), each row is written to the server log instead with
       `console.warn('Request alerts not queued', { sqlstate, failures })`
       (counts and codes only), so rows the take already deleted are never
       dropped silently. A failed take is caught, counted as a database
       error for the fallback timer, and the drain goes on.
    2. `resendConfig()`; if null, or its origin isn't `https:` in
       production, stop here without claiming or arming a timer.
    3. Up to 20 rounds: `claim_request_alerts(5, orgFilter)`; for each alert,
       sequentially: look up the login with
       `admin.auth.admin.getUserById(user_id)` (10 s timeout, cached per
       drain). Lookup error or timeout → `record(retry, 'lookup')` (a
       transient Auth failure is not `not_confirmed`); no confirmed email
       → `record(fail, 'not_confirmed')`; otherwise send and record per
       the result (`in_flight` records nothing). `idempotency_conflict` and
       `fail`/`provider` also go to `Sentry.captureMessage` with the alert
       id only. Every `record_request_alert` call passes the claim's
       `claimed_at` string unchanged (typed `string`, never parsed). Rounds
       continue while the "run again" flag is set or a claim returned a
       full batch.
    4. Re-arm the timer (normal or fallback, as above).
       Any thrown error is passed to `Sentry.captureException` without input
       data and ends the drain (the timer is still re-armed in `finally`,
       and the error counts toward the fallback).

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
  `member_id`), plus `emailConfigured` from
  `requestAlertsEmailReady(ctx.organizationId)` (exported by
  `src/server/trusted/request-alerts.ts`; async: true when
  `alertSender()` is non-null, its `orgFilter` is null or equals this org
  (in test-org mode, only once the cached test-org check has passed; the
  call runs it if it hasn't run yet), and `resendConfig()` passes the
  drain's check, A10 and A13). A
  missing row is `enabled: false`. For owners and admins, `optedInCount`
  is a `count: 'exact', head: true` query on the org's rows with
  `new_request_email = true`, inner-joined to `organization_members` and
  kept to eligible members (active, with a `user_id`, a role for which
  `can(role, REQUEST_ALERT_PERMISSION)` holds; A2), through their read
  policies; `null` for dispatchers.
- `setAlerts`: calls `set_my_request_alerts` with `ctx.organizationId` and
  maps errors in the procedure, whether or not #140 has merged:
  `dbError(error, { CONFLICT: 'Your company has request emails turned off.', FORBIDDEN: "You can't change request emails for this company." })`.
  `55000` → `CONFLICT` and `42501` → `FORBIDDEN` are already in
  `src/integrations/trpc/errors.ts` on `main` and on #140. Once #140 has
  merged, run `pnpm db:messages` **after every merge of `main` into this
  branch** (not just once) and commit the regenerated
  `src/integrations/trpc/db-messages/messages.gen.ts` if it changed, so
  the two raised messages stay on its allow-list as other PRs regenerate
  it.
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

| Route                             | Screen                                                                                                                                                                                                                                                                                                                                     | States (loading, empty, error, populated)                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/requests`                       | `RequestAlertsControl` in the PageShell `actions`: a button "Email alerts: On/Off" opening a shadcn `Popover` with a `Toggle` "Email me when a new online request comes in", one line of explanation, and the recipient-cap line (A11)                                                                                                     | Loading: button disabled with "Email alerts". Error: popover shows the message and Try again. Company off: toggle disabled when off, "Your company has request emails turned off" plus, for owner/admin, a link to Settings → Online requests. Email not configured: "Email isn't set up on this server yet"; turning it on is disabled, turning it off still works. On/Off: toggle; saving disables it; failure toasts and reverts |
| `/requests`                       | Search params: `id` (existing), `org` (uuid), `alerts` (`'1'`)                                                                                                                                                                                                                                                                             | `org` that is an active membership and not the active org: `setActiveOrganization(org)` then drop `org` from the URL. `org` the user isn't a member of: Alert "This link is for a company you're not a member of", list still shows the active org. `alerts=1` opens the popover once, then is dropped                                                                                                                              |
| `/settings` (Online requests tab) | `RequestAlertsCard` under the existing Online requests settings: "Staff email alerts", a `Toggle` "Email office staff about new online requests", "Each owner, manager or dispatcher turns on their own emails from the Requests page. Nobody gets email until they do.", and "N people have turned on request emails (up to 10 get them)" | Saving: toggle disabled. Error: toast, toggle reverts. Email not configured: warning line, toggle still saves (so it is ready when email is set up)                                                                                                                                                                                                                                                                                 |
| `_authed` layout (guard)          | Signed out: `navigate({ to: '/sign-in', search: { redirect: <location href> }, replace: true })`; after a deliberate sign-out (`signedOutDeliberately`), `navigate({ to: '/sign-in', replace: true })` with no `redirect` (A12)                                                                                                            | Unchanged loading state                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/sign-in`                        | `validateSearch` gains `redirect?: string` (kept raw; checked at use). After sign-in, and on the "You're signed in" card's button, go to `signInTarget(…)` (A12's merged rule and "which wins") with `navigate({ href, replace: true })`                                                                                                   | Invalid or missing `redirect`: today's behaviour (`/dashboard`)                                                                                                                                                                                                                                                                                                                                                                     |

Hooks in `src/integrations/requests/requests.ts`: `useRequestAlerts()`
(query + mutation, invalidates `requests.alertSettings`). The settings card
uses `useSettingsMutations().saveSettings({ request_alerts: { enabled } })`
and `requests.alertSettings` for `emailConfigured` and `optedInCount`.
`src/lib/safe-redirect.ts` exports `safeRedirectPath(value: unknown): string | null`
and `signInTarget(search): string` (composed as A12's four steps: the
safe ordinary path, else `/dashboard`; an `/account` path is no valid
redirect until the customer-accounts PR adds `accountRedirect` and the
membership input per A12), so the sign-in decision is unit-tested without
rendering the page.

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
    claimed, no timer is armed, and both switches say email isn't set up;
    queued enqueue errors are still reported by the sender (A13).
11. `/requests?org=<B>&id=<r>` opens request `r` in company B for a member
    of B whose active company was A; `alerts=1` opens the switch.
12. A signed-out recipient who opens either emailed link is sent to
    `/sign-in?redirect=…` and, after signing in, lands on that link (same
    company switch and request). A `redirect` that is absolute, protocol
    relative (`//…`), contains a backslash, `%2f`, `%5c` (any case), a `.`
    or `..` segment (plain or `%2e`-encoded) or a control character, or is
    longer than 2048 characters is ignored and sign-in goes to
    `/dashboard`, and so (until customer-accounts adds its half) is an
    `/account` path; `/accounting` is an ordinary path. After the header's
    Sign out, `/sign-in` carries no `redirect`, and a failed sign-out
    leaves `signedOutDeliberately` false.
13. `request_alerts` and `request_alert_errors` are unreadable and
    unwritable by `anon` and `authenticated`; a member can read and write
    only their own preference row (owners and admins can also read their
    company's rows), cannot turn it on while the company switch is off, and
    cannot write `opted_in_at`; no new `security definer` function exists.
14. Only a process with `REQUEST_ALERTS_SENDER=1` and
    `NODE_ENV=production` and an `https:` origin claims alerts for every
    company. A dev process (`pnpm dev`, whatever `RESEND_API_KEY` holds)
    claims nothing, or, with `REQUEST_ALERTS_TEST_ORG` set, only that
    company's rows; it never cancels, expires, claims or deletes another
    company's rows (A13).
15. `claim_request_alerts` returns `claimed_at` with microseconds, and
    `record_request_alert` with that exact value updates the row while the
    same instant cut to milliseconds updates nothing.
16. On the sender, every drain that gets past the email-config check ends
    with a timer armed unless `next_request_alert_at` was read
    successfully and returned null. A drain that can't read it, or hit any
    other database error (first drain or any later one), arms a fallback
    timer of 60 s, doubling to a 15-minute cap, reset by the next clean
    drain; so a deferred trailing send or a retry is still attempted after
    a transient database error in a quiet company, without waiting for a
    submission.

## Build order

1. **After #144 merges.** The live migration history is already #144's
   flattened set (`20261210160001` to `20261210160015`) plus
   `20261210165505_visit_completion_photos` (#126) and
   `20261211142218_invite_confirmed_email` (#137), checked with
   `list_migrations` on 2026-12-11, but #144 hasn't merged, so `main` still
   has the old files. Build only once #144 is on `main`: merge `main` into
   this branch first.
2. Compare `list_migrations` with `supabase/migrations/` on `main` plus
   this branch, **by name**. Remote-only migrations of other open PRs
   (#126, #137, and #141's `quote_approval_guard` if applied by then) are
   expected; stop and tell the user about any others.
3. Check `submit_request_cart`'s live body with a read-only
   `select pg_get_functiondef(…)` against the copy taken from `main`.
4. Apply the migration with `apply_migration` **only with the user's yes**
   for that step, then rename the file to the assigned version.
5. Types per the Types section (Q11).

## Commits

Open PRs touching the same files or contracts, so expect to merge `main` in
before review:

- #143 `fix/captcha-fail-closed`: `src/server/trusted/portal.ts` (captcha).
- #112 `feat/mobile-ui`: `src/routes/_authed.tsx` (A12's guard change) and
  `src/components/layout/Header.tsx`.
- #141 `feat/quote-approval-guard`: `src/server/trusted/portal.ts`,
  `src/server/quote-email.ts` (the `quoteEmailConfig()` checks
  `resendConfig()` mirrors), `src/routes/_authed/requests.tsx`,
  `permissions.ts`, and `src/types/database-client.ts` plus
  `src/types/database-pending.ts` (Q11's pattern; extend, don't
  duplicate).
- ADR **0019** is claimed twice, by #141
  (`0019-service-role-rpcs-behind-staff-procedures.md`) and by #144
  (`0019-second-flatten.md`). Not this PR's number, but the numbering
  shifts if one of them renumbers: re-check the next free number before
  committing ADR 0022.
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
  by `pnpm db:types`, never by hand, and only after #126 merges (Q11).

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
4. `Add pending types for request alerts` (main agent):
   `src/types/database-pending.ts` and its merge in
   `src/types/database-client.ts`, plus the four `NullableArgs` entries
   (`record_request_alert`, `claim_request_alerts`,
   `next_request_alert_at`, `take_request_alert_errors`; Types) (Q11). If
   #126 has merged by then, instead `Regenerate database types` with
   `pnpm db:types` (and the same `NullableArgs` entries).
5. `Add the request alert email and sender` (implementer):
   `src/server/email-config.ts`, `src/server/request-alert-email.ts`,
   `src/server/trusted/request-alerts.ts` (with `alertSender()` and
   `requestAlertsEmailReady()`), their tests; `.env.example` and
   `docs/deploy.md` gain `REQUEST_ALERTS_SENDER` and
   `REQUEST_ALERTS_TEST_ORG` (A13), and `docs/deploy.md`'s "Manual deploy
   or test run" section gains the warning to leave
   `REQUEST_ALERTS_SENDER` out of that env file.
6. `Add request alert settings and procedures` (implementer): settings
   schema key, `REQUEST_ALERT_PERMISSION`, `requests.alertSettings`,
   `requests.setAlerts`, the `portal.submit` kick, the `requests.list`
   timer call, procedure tests; `pnpm db:messages` if #140 has merged
   (and again after every later merge of `main`).
7. `Return to the requested page after sign-in` (implementer):
   `src/lib/safe-redirect.ts` and its tests, `signedOutDeliberately` in
   `src/integrations/auth/context.tsx`, the `_authed` guard, `/sign-in`
   `validateSearch` and navigation.
8. `Add the email alerts controls` (implementer): `pnpm dlx shadcn@latest add popover`,
   then `git diff package.json pnpm-lock.yaml`: the commit must not change
   either (the component builds on the installed `radix-ui`); if shadcn
   adds or bumps a dependency, revert that and stop to tell the user.
   `RequestAlertsControl`, `RequestAlertsCard`, hooks, `/requests` search
   params, stories with `play` tests.
9. `Record the request alerts design` (main agent, after verifying in the
   running app): `docs/requests/ui.md`, `docs/settings/ui.md`, shots; plan
   status `implemented`.
10. `Regenerate database types` (main agent, only once #126 has merged
    and `main` is merged in, if commit 4 used the pending types):
    `pnpm db:types`, delete this PR's part of `database-pending.ts` and its
    merge; tsc must stay clean. If #126 hasn't merged when this PR is
    otherwise ready, the PR merges with the pending types and this commit
    becomes the first step of the named follow-up below.

**Named follow-up after #126 merges** (Q8): PR `chore/request-alerts-records`
from `origin/main`, with commit 10 above if it is still pending, and one
commit `Record request alerts in rls.md and the design decisions` (main
agent): `docs/database/rls.md` (policy-matrix rows
for `member_notification_preferences`, `request_alerts` and
`request_alert_errors`, and the new functions; no accepted definer finding,
since none is added) and `docs/design/decisions.md` (A1 to A13 and D1 to D5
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
  The next `portal.submit` handled by the production server, or the first
  `requests.list` call it handles after the restart (the bell polls it
  every 60 s while staff have the app open), runs a drain and re-arms the
  timer. A submission or poll handled by a dev server doesn't (it isn't
  the sender). If neither happens within an hour of an alert's
  `send_after`, that alert expires as `failed`.
- **Any drain can't read `next_request_alert_at`, or hits another
  database error** (a transient outage, say; the first drain after a
  restart or any later one): the drain arms the fallback timer (60 s,
  doubling to 15 minutes, reset by the next clean drain) and sets
  `nextDueKnown` false, so trailing sends and retries are attempted again
  without waiting for a portal submission, and `ensureRequestAlertTimer`
  only kicks a drain if somehow neither a drain nor a timer exists. An
  alert can still expire if the database stays unreachable for over an
  hour past its `send_after`; it is then `failed` (`expired`) at the next
  claim.
- **`take_request_alert_errors` returns rows while Sentry isn't set up**:
  the counts go to the server log with `console.warn` (codes and counts
  only), so deleted error rows always leave a trace.
- **A dev server with `RESEND_API_KEY` set, sharing the production
  database**: it lacks `REQUEST_ALERTS_SENDER=1` and `NODE_ENV=production`,
  so it claims nothing and real companies' alerts are never sent from it
  with `http://localhost` links (A13). In test-org mode it touches only the
  test org's rows. Rows a dev submission queues are sent by production.
- **`REQUEST_ALERTS_TEST_ORG` set to a real company's id by mistake**: the
  test-org check (A13) refuses any org that isn't owned by the seeded E2E
  user or is `absolute-demo`, logs one warning and the process acts as a
  non-sender.
- **A manual `docker run` test of the production image with the
  production `.env`**: it would be a second sender (`NODE_ENV=production`
  is baked into the image); `docs/deploy.md` says to leave
  `REQUEST_ALERTS_SENDER` out of that env file, and if it is left in, the
  next entry applies.
- **`REQUEST_ALERTS_SENDER=1` set on a second production-mode process by
  mistake**: `for update skip locked`, the lease and the claim token keep
  each alert with one drain, and the idempotency key stops a duplicate
  send; `docs/deploy.md` says to set it on exactly one server.
- **A deferred alert claimed at the window's edge while a new request
  supersedes it**: enqueue locks D `for update` and re-checks it is still
  unclaimed; if the claim won, D is sent and the new request gets its own
  row 10 minutes after D, so nothing is superseded after being claimed and
  nothing is lost (Schema 6).
- **The claim token loses precision**: prevented by passing PostgREST's
  `claimed_at` string back unchanged (never `new Date()`); covered by the
  microsecond test (criterion 15).
- **Member has no confirmed login email**: `failed` with `not_confirmed`,
  no retry.
- **Member demoted to worker, disabled, or login removed**: queued rows are
  `cancelled` (`ineligible`) by the next claim; the preference row stays
  but is ignored, isn't counted on the Settings card and takes no
  recipient-cap slot; restored to an office role, their opt-in applies
  again (A2).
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
  link (A12). A tampered `redirect` (including `%2f`, `%5c` and `..`
  tricks) falls back to `/dashboard`.
- **Deliberate sign-out**: no `redirect`, so the next person to sign in on
  that browser isn't sent to the previous user's page (A12). The flag is
  set before `supabase.auth.signOut()` is awaited, so a guard run that
  races the sign-out already sees it; if the sign-out throws, the flag is
  reset and the user stays signed in with a normal return path.
- **Email not configured while a member's emails are on**: the member can
  still turn them off; only turning them on is disabled (A10).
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
  because #139 runs it on an empty database. **Until #139 lands it runs on
  the shared remote** (the production project) inside `begin … rollback`,
  so it must never read, count, lock or change another company's rows:
  every assertion filters to the test's own organizations; every call to
  `claim_request_alerts`, `next_request_alert_at` and
  `take_request_alert_errors` passes `p_organization_id` (the unfiltered
  forms would cancel, expire, lock or delete production rows, even if
  only until rollback); and rows are moved in time only by `update … where
organization_id = <test org>`. It covers criteria 1, 2, 5, 6, 9, 13 and
  15, and:
  - criterion 4: as `postgres`, inside the test's transaction,
    `create or replace function private.enqueue_request_alerts(p_org uuid, p_request uuid)`
    with a body that raises. The parameter names stay `p_org` and
    `p_request`, because `create or replace` can't rename parameters (it
    errors with 42P13). Then, as `service_role`, `submit_request_cart(…)`
    succeeds, the request and its items exist, and one
    `request_alert_errors` row for the test org holds the SQLSTATE. The
    rollback restores the function; until then other sessions keep seeing
    the committed definition, so production submissions are unaffected.
  - the trailing send: as `postgres`, move the test org's rows'
    `send_after` back in time to simulate elapsed minutes; check
    superseding, `suppressed_before`, and that
    `claim_request_alerts(5, <test org>)` returns only due rows.
  - the claim lease and token: claim, set `claimed_at` back past 5 minutes,
    reclaim; `record_request_alert` with the old token changes nothing.
  - microsecond token (criterion 15): as `postgres`, set the claimed
    row's `claimed_at` to a fixed value with six non-zero fraction digits
    (e.g. `…14:15:16.123456+00`), so the test doesn't depend on the clock;
    then `record_request_alert` with that exact value updates the row, and
    with `date_trunc('milliseconds', …)` of it updates nothing. A second
    row set to a value with trailing zero digits (`…16.120000+00`, which
    Postgres prints as `…16.12+00`) is recorded with its printed text, to
    show the trimmed form still matches.
  - the org filter: with a second test org holding a due row,
    `claim_request_alerts(5, <first test org>)` leaves the second org's
    row untouched.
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
  - **Pre-existing caveat**: the test's `submit_request_cart` call runs
    that function's existing cleanup,
    `delete from public.request_submission_log where created_at < now() - interval '24 hours'`,
    which is not filtered by company, so on the shared remote it locks
    other companies' old submission-log rows until the rollback (and
    production submissions that try the same delete wait on them). This
    PR doesn't add it and can't filter it without changing the portal's
    cleanup; the test keeps its transaction short. It goes away once #139
    runs pgTAP on an empty CI database.
- **Unit** (`src/server/request-alert-email.test.ts`, faked `fetch`): fixed
  URL, sender, one recipient, timeout signal, idempotency key, the
  `List-Unsubscribe` header's exact value `<https://…/requests?org=…&alerts=1>`
  (angle brackets included); one retry on 5xx, 429 and network error, none
  on 400 or 409; each 409 `name` maps to its outcome; two renders from the
  same stored values are byte-identical; escaping and length cuts; "+N
  more" and the "since your previous alert" line; the text and HTML
  contain none of a sample request's name, email, phone, address or notes.
  `src/server/email-config.test.ts`: null on each missing or invalid value.
  `src/lib/safe-redirect.test.ts`: accepts `/requests?org=…&id=…` and a
  hash; rejects `//evil.example`, `/\evil.example`, `\\evil`,
  `https://evil.example`, `javascript:…`, `/%2fevil.example`,
  `/%2Fevil.example`, `/%5cevil.example`, `/requests/../x`,
  `/requests/%2e%2e/x`, `/./x`, a path with whitespace or a control
  character, an empty string, a non-string and a 2049-character path;
  accepts `/accounting` as an ordinary path; `signInTarget` runs
  `safeRedirectPath` first, returns an ordinary safe path, and falls back
  to `/dashboard` for an unsafe value and (until customer-accounts adds
  `accountRedirect`) for `/account` and `/account/x`. The `_authed` guard
  (a story or a hook test) adds `redirect` when the session ends on its
  own and leaves it out when `signedOutDeliberately` is true. The auth
  context test: `signedOutDeliberately` is true before the
  `supabase.auth.signOut()` promise settles, and back to false when it
  rejects.
- **Trusted drain** (`src/server/trusted/request-alerts.test.ts`, fake
  admin client, faked `fetch`, fake timers, `vi.stubEnv`): with
  `NODE_ENV` not `production` and no `REQUEST_ALERTS_TEST_ORG`, or with
  `REQUEST_ALERTS_SENDER` unset, no database call at all, even with every
  Resend variable set; production with an `http:` origin claims nothing;
  test-org mode passes `p_organization_id` on every claim, next-due and
  error call and `REQUEST_ALERTS_TEST_ORG` is ignored under
  `NODE_ENV=production`; with the sender role but no email config,
  `take_request_alert_errors` still runs (before the config check) and
  nothing is claimed or timed; claims, sends and records with the claim
  token, passing a `claimed_at` of `2026-12-11T14:15:16.123456+00:00`,
  and a trimmed one, `2026-12-11T14:15:16.12+00:00`, back byte for byte;
  lookup
  failure records `retry`/`lookup`; unconfirmed login records
  `not_confirmed`; `in_flight` records nothing; error rows go to
  `Sentry.captureMessage`, or to `console.warn` (codes and counts only)
  when Sentry has no client; the timer is armed from
  `next_request_alert_at` and fires a drain; `ensureRequestAlertTimer`
  drains once per process. Fallback timer (criterion 16): when
  `next_request_alert_at` errors, in the first drain **and** in a later
  drain after earlier successful ones, a 60 s timer is armed and fires a
  drain; consecutive failures arm 60, 120, 240, 480 s, then 900 s and stay
  there; a clean drain resets the next failure to 60 s; a claim or record
  error with a successful read waits at least the backoff (not 5 s);
  `ensureRequestAlertTimer` starts no extra drain while a fallback timer
  is armed, and does start one when `nextDueKnown` is false with no timer
  and no drain; no fallback timer without the sender role or email
  config. Test-org mode: the check passes for an org owned by the
  `E2E_EMAIL` user, and refuses (no database call touching alerts, one
  warning) for `absolute-demo`, for an org another user owns, without
  `E2E_EMAIL`, and when the check's lookup errors. A second
  `kickRequestAlerts()` during a drain causes exactly one more round; a
  thrown error goes to `Sentry.captureException` and `settled()`
  resolves.
- **Procedures** (`src/integrations/trpc/requests.alerts.test.ts`):
  cross-tenant (org A's member can't read or set org B's), multi-org (a
  member of two orgs reads and writes only the active org's row), per role
  (owner, admin, dispatcher allowed; worker, portal user, non-member
  rejected), `CONFLICT` with the mapped message when enabling with the
  company off, disabling always allowed, `optedInCount` null for a
  dispatcher and counting only eligible members (a demoted or disabled
  member's opted-in row is not counted), `emailConfigured` false on a
  non-sender process. In `requests.test.ts`: `portal.submit` calls
  `kickRequestAlerts` once after success, not after honeypot, captcha or
  RPC failure, and resolves while a mocked drain never settles;
  `requests.list` calls `ensureRequestAlertTimer`. In `settings.test.ts`:
  the `request_alerts` key parses, defaults and merges without touching
  other keys.
- **Stories** with `play` tests for `RequestAlertsControl` (off, on, saving,
  company off as dispatcher, company off as owner with the Settings link,
  not configured while off (can't turn on), not configured while on (can
  turn off), error) and `RequestAlertsCard` (off, on, saving, not
  configured, opted-in count).
- **Running app**: only in the dedicated test org (never
  `absolute-demo` or a real company), signed in as the seeded user.
  - **Plain `pnpm dev`** (no sender variables) **never queues**: the test
    org's company switch stays off, so no submission there creates a row
    (a queued row in the shared database would be sent by the production
    sender). Check the control states only: both switches show "Email
    isn't set up on this server yet", the member toggle can't be turned
    on, the Settings card's switch can be toggled and is turned back off,
    and a portal submission succeeds. Queueing, superseding and the
    trailing row are covered by pgTAP, not here.
  - **Test-org mode is the only running-app path that queues**, and only
    with the user's yes for that step and only if the seeded user's login
    email is a real inbox the user controls, or Resend's test address
    `delivered@resend.dev`. Never send to an `@test.local` address (it
    bounces and hurts the sender domain), and never set
    `REQUEST_ALERTS_SENDER` on a dev machine. Restart the dev server with
    `REQUEST_ALERTS_TEST_ORG` set to the test org's id (Q10; the test-org
    check must pass, A13), turn on the company switch and the member
    switch, submit a portal request, and see the alert in the Resend
    dashboard. The production sender, if running, may send the test org's
    row before the dev process does; the check then reads that row's
    status with a read-only `select … where organization_id = <test org>`.
    Submit two more within 10 minutes and confirm the first is superseded
    and the trailing row is scheduled. Both switches are turned off again
    after the check. Without that yes, the running-app check stops at the
    plain-dev states above.
  - Either way: open a `/requests?org=…&id=…` link (the emailed one, or
    the same URL typed by hand) signed out (lands on the request after
    sign-in), after the header's Sign out (no `redirect`), and with
    another company active. Shots of both controls go in the design
    record.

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

### Round 2 (`plan-auditor`): needs-changes (auditor confidence not relayed to the planner)

| #   | Blocking finding (recurring?)                                                                                                                                                                                                                                              | Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Dev servers (`pnpm dev`) use the same Supabase project as production (`docs/deploy.md`, project `skygtamcakhoirlrqlnq`) and the drain is global, so a dev process with `RESEND_API_KEY` set would claim and send real companies' alerts with `http://localhost` links (no) | Fixed: A13, only a designated sender drains: `REQUEST_ALERTS_SENDER=1` (set only in the production `.env`) and `NODE_ENV=production` and an `https:` origin. `claim_request_alerts`, `next_request_alert_at` and `take_request_alert_errors` take an optional `p_organization_id`, used by the pgTAP test and by test-org mode (`REQUEST_ALERTS_TEST_ORG`, dev only, scoped to the dedicated test org) for the running-app check. `docs/deploy.md` and `.env.example` are in the file list (commit 5). A6, A10, Unhappy paths, criterion 14, the drain tests and Q10 updated |

- **Non-blocking, all adopted**:
  - pgTAP's forced error keeps the parameter names (`p_org`, `p_request`)
    in `create or replace` (Verification).
  - Tests run on the shared remote until #139 lands: assertions filter to
    the test orgs, and every claim, next-due and error call passes the
    org filter, so no production row is locked or changed (Verification).
  - Claim token precision: the drain passes PostgREST's `claimed_at`
    string back unchanged, never through `new Date()`; pgTAP and unit
    tests cover microseconds (Schema 9, criterion 15).
  - `record_request_alert`'s null arguments go in `NullableArgs` in
    `src/types/database-client.ts` (Schema 10, Types, commit 4).
  - Redirect contract: `safeRedirectPath` also rejects `%2f`, `%5c` (any
    case) and `.`/`..` segments, plain or `%2e`-encoded; one merged rule
    ("`/account` paths meet the customer-accounts D15 rule; all other app
    paths go through the shared `safeRedirectPath`"), to be copied word
    for word into the customer-accounts plan; which wins after sign-in is
    stated (A12).
  - Window-edge race: supersede locks D `for update`, re-checks `pending`
    and `claimed_at is null`, and otherwise falls through (Schema 6,
    Unhappy paths).
  - `take_request_alert_errors` runs before the email-config check in
    `drain()` (only on a process with the sender role).
  - `ensureRequestAlertTimer` clears its flag when the first drain fails.
  - Demoted and disabled members: rows kept, ignored, not counted on the
    Settings card and given no cap slot; behaviour on restoration stated
    (A2, Unhappy paths, procedure tests).
  - `List-Unsubscribe` value in angle brackets, with a unit test (A8).
  - Conflict list adds #112 (`_authed.tsx`), #141 (`trusted/portal.ts`,
    `quote-email.ts`, the pending-types files) and the ADR 0019 double
    claim (#141, #144).
  - `pnpm db:messages` is rerun after every merge of `main` once #140
    lands (Procedures, commit 6).
  - No `redirect` after a deliberate sign-out (`signedOutDeliberately` in
    `useAuth()`, A12; adds `src/integrations/auth/**` to the gated paths).
  - `package.json` and `pnpm-lock.yaml` are checked unchanged after
    `shadcn add popover` (commit 8).
  - The customer-accounts email-config cross-reference is D20, not D22.
- **Also from the coordinator**: the live migration history is #144's
  flattened set (`20261210160001` to `20261210160015`) plus
  `20261210165505` (#126) and `20261211142218` (#137), confirmed with
  `list_migrations` on 2026-12-11; #144 hasn't merged. New Build order
  section: build after #144 merges (merge `main` in), compare
  `list_migrations` by name, apply only with the user's yes. Types: new
  Types section and Q11 (pending types until #126 merges, then
  `pnpm db:types` and delete them; commit 10 or the follow-up).
- **Unresolved**: Q2 to Q11 await the user; confidence lowered to 65%.
- **Pre-existing**: the header's Sign out can race the `_authed` guard
  today too (harmless while the guard adds no `redirect`).

### Round 3 (`plan-auditor`): needs-changes (auditor confidence not relayed to the planner)

| #   | Blocking finding (recurring?)                                                                                                                                                                                                                                                    | Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The timer-flag reset covered only the first drain. If any later drain can't read `next_request_alert_at` (a transient database error), no timer is armed and nothing re-arms one but the next portal submission, so trailing sends and retries can expire in a quiet period (no) | Fixed: every drain that gets past the email-config check re-arms in `finally`; if the next-due read fails, or any claim, record or error-take call failed, it arms a fallback timer of 60 s doubling to a 15-minute cap (reset by the next clean drain), and `nextDueKnown` is cleared so `ensureRequestAlertTimer` can kick a drain if neither a drain nor a timer exists (A6, Server code, criterion 16, Unhappy paths, trusted-drain tests for a failure in a later drain, the backoff steps and the reset) |

- **Non-blocking, all adopted**:
  - `claim_request_alerts`, `next_request_alert_at` and
    `take_request_alert_errors: 'p_organization_id'` join
    `record_request_alert` in `NullableArgs`, as `database-client.ts`
    asks; the drain always passes the key (Schema 10, Types, commit 4).
  - Running app: plain `pnpm dev` never queues (the test org's company
    switch stays off; control states only), queueing is left to pgTAP,
    and test-org mode, with the user's yes, is the only running-app path
    that queues (Verification).
  - "Email not configured" disables only turning the member toggle on;
    turning it off still works (A10, Routes and UI, stories, Unhappy
    paths).
  - `docs/deploy.md`'s manual test-run section warns to leave
    `REQUEST_ALERTS_SENDER` out of that env file (A13, commit 5, Unhappy
    paths).
  - Redirect composition: `signInTarget` applies `safeRedirectPath` first
    to every path, then an `/account` path must also pass the
    customer-accounts D15 `accountRedirect`, never falling back to an
    ordinary path; written as four numbered steps the customer-accounts
    plan can copy (A12, Routes and UI, criterion 12, unit tests).
  - `signedOutDeliberately` is set before `supabase.auth.signOut()` is
    awaited and reset if it throws (A12, criterion 12, Unhappy paths, auth
    context test).
  - Error rows: delete-and-return stays one statement (so two drains
    can't double-report); the drain reports every returned group to
    Sentry, or to the server log with `console.warn` (codes and counts
    only) when Sentry has no client (Schema 12, Server code, tests).
  - Test-org mode refuses unless the org is the seeded E2E user's org
    (active owner whose login email is `E2E_EMAIL`, slug not
    `absolute-demo`), checked once per process before any alert call;
    picked over a slug check because the repo records no test org slug.
    Added as an unconfirmed assumption (A13, Assumptions, Unhappy paths,
    tests).
  - Postgres trims trailing zero digits in `timestamptz` text, so the
    claim token may have fewer than six fraction digits or none; the
    drain passes it unchanged, and the pgTAP and unit tests use a fixed
    microsecond value and a trimmed one (Schema 9, Assumptions,
    Verification).
- **Pre-existing**: the pgTAP test's `submit_request_cart` call runs the
  portal's unfiltered `request_submission_log` cleanup, so on the shared
  remote it locks other companies' old submission-log rows until
  rollback. Noted in Verification; it goes away once #139 runs pgTAP on
  an empty CI database.
- **Unresolved**: Q2 to Q11 await the user; confidence stays at 65%.
- **Escalation**: this is the third round, so under the workflow's loop
  end ("up to 3 rounds; then escalate with the full history") the plan
  now goes to the user with Rounds 1 to 3 above, rather than to a fourth
  audit round without their say. No finding was marked recurring.

## Scope-change log

_None._
