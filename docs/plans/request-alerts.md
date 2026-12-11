# Plan: email office staff about new online requests (opt-in)

- **Slug / branch**: `request-alerts` / `feat/request-alerts`
- **Tier**: full (migration, RLS, trusted server code, tRPC, routes and UI)
- **Status**: draft
- **Confidence**: 75%, because only the core behaviour rests on a user
  answer ("Yes, but disabled and opt-in"). The opt-in granularity, the
  throttle numbers, the email content, where the member switch lives and the
  unsubscribe approach are agent decisions, grounded in verified repo facts
  but not yet confirmed by the user. They are listed under Open questions,
  each with a recommended answer. Confidence reaches the 95% gate once the
  user confirms or changes Q2 to Q6.
- **Plan-mode file**: none yet (written directly to the worktree at the
  caller's request; not committed)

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
background sender, the email itself, the in-app link handling, and the
design record. In-app notifications already exist (the header bell polls
`requests.list` every 60 s, `useNewRequests` in
`src/integrations/requests/requests.ts`) and are unchanged.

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
    takes effect again if the company turns it back on.
- **A2 Who is eligible**: active members with a login whose role grants
  `manageRequests` today (owner, admin, dispatcher; workers never). That is
  `requests.view` in the #142 catalog (`docs/plans/access-control.md` on
  `feat/access-control` maps `manageRequests` to `requests.view` and
  `requests.manage`; viewing is what an alert leads to). Eligibility lives in
  **one** SQL helper, `private.can_receive_request_alerts(org, member)`, and
  one TypeScript constant, so #142 swaps a single role literal for its
  permission check. Eligibility is checked when the alert is queued, again
  when it is sent (a member demoted or disabled in between gets nothing),
  and when a member turns the preference on.
- **A3 Recipient address**: the member's **login email**, read with the
  Auth admin API (`auth.admin.getUserById`) at send time, and only if it is
  confirmed (`email_confirmed_at`). Not `organization_members.email`: owners
  and admins can edit that column (`grant update (… email …)` in
  `20261002014238_tenancy_identity.sql`), so it could redirect someone
  else's alerts to any address.
- **A4 Email content: no customer personal data at all.** The email names
  the company, the requested services (up to three names, then "+N more";
  service names are staff-written catalog data), when it was submitted in
  the company's time zone, how many more requests arrived since the
  member's last alert, and a link to the request in the app. No customer
  name, email, phone, address or notes. Reasons: mail leaves the app's
  access control (inboxes are forwarded, shared and kept by a third-party
  processor); the link is all the member needs; and since no
  customer-written text is ever sent, the portal can't be used to relay spam
  or phishing through the company's sender domain.
- **A5 Throttle**: per member per company, at most one email per
  **10 minutes** and **24 per rolling 24 hours**. Requests inside the window
  are recorded as `suppressed`, and the next email that does go out says
  "N more new requests came in since your last alert". With the existing
  submission limits (5 per IP and 50 per org per hour in `submit_request`),
  the worst case is 6 emails per member per hour. The throttle runs inside
  the submit transaction under the per-org advisory lock that
  `submit_request` already takes, so concurrent submissions can't both pass
  it.
- **A6 Delivery: a database outbox plus an in-process background sender.**
  The alert rows are written in the same transaction as the request, so a
  crash after the customer's submit commits loses nothing. After
  `portal.submit` succeeds, the server starts a drain in the background
  (not awaited, like `startOptimization` in
  `src/server/trusted/optimization-runner.ts`) and returns to the customer
  at once. The deploy is one long-running Node container
  (`docs/deploy.md`), so background work after the response is safe. Every
  failure is caught and reported to Sentry; none reaches the customer.
- **A7 Retry**: one immediate retry inside a send for a network error, a
  timeout, a 429 or a 5xx (the `Idempotency-Key` makes it safe). After
  that, a failed alert stays `pending` with a 2-minute lease and is retried
  by later drains, up to 3 attempts, until it is an hour old; then it is
  `failed` (an hour-old "new request" email is noise). Each drain claims
  pending alerts of **every** organization, so a submission anywhere retries
  earlier failures. There is no scheduler (no Nitro tasks, no `pg_net`);
  see Out of scope.
- **A8 Unsubscribe**: every email ends with a link that opens the member's
  switch in the app, and carries the same URL in a `List-Unsubscribe`
  header. No one-click (`List-Unsubscribe-Post`) endpoint: it needs a
  public, token-checked write path, and these are low-volume mails to the
  company's own staff. A member who leaves the company or loses the role
  stops getting mail through A2 without unsubscribing.
- **A9 Where the switches live**: the company switch is a "Staff email
  alerts" card on Settings → Online requests (owner and admin only, as the
  whole Settings page is). The member switch is an "Email alerts" control in
  the Requests page header (owner, admin and dispatcher reach that page;
  dispatchers can't open Settings). The email's link opens that control.
- **A10 Email not configured** (`RESEND_API_KEY`, `RESEND_FROM_EMAIL` or
  `SERVER_URL` missing or invalid, the same checks as
  `quoteEmailConfig()`): the drain does nothing, alerts age out to
  `failed`, and both switches show "Email isn't set up on this server yet".
  Unlike quotes and invitations, which throw `PRECONDITION_FAILED` to the
  staff member who clicked, this path never throws, because the caller is
  an anonymous customer.

Agent defaults (minor; the user may veto them):

- **D1**: the company switch saves at once with a toast, instead of joining
  the Online requests tab's draft-and-save form, because it doesn't edit the
  public page.
- **D2**: subject line `New online request for <company>`; sender
  `RESEND_FROM_EMAIL`; no `reply_to` (nobody should reply to an alert).
- **D3**: outbox rows are kept 7 days, then deleted on the next submission
  (the same cleanup style as `request_submission_log`).
- **D4**: the app link is `/requests?org=<org id>&id=<request id>`; the
  unsubscribe link is `/requests?org=<org id>&alerts=1`. `org` switches the
  active organization when the signed-in user is an active member of it,
  because the active org is remembered per user in `localStorage` and could
  be another company.

## Open questions

Each would change the outcome, so confidence stays below 95% until the user
answers. Recommended answers are the agent decisions above.

- **Q2** (A1) Company switch and per-member opt-in, both required? Or only
  one of them (which)?
- **Q3** (A4) No customer details in the email, only services, time and a
  link? Or include the customer's first name or town?
- **Q4** (A5) At most one email per member every 10 minutes and 24 a day,
  with a "N more since your last alert" line? Or one email per request, or
  a different window?
- **Q5** (A8) In-app unsubscribe link only, or also one-click unsubscribe
  from the mail client without signing in?
- **Q6** (A9) Member switch on the Requests page header, or in the header's
  notification bell menu?
- **Q7** (#142 order) Build this before #142 lands, with the role literal in
  one helper that #142 then converts? Recommended: yes.

## Assumptions

| Assumption                                                                                                                               | User-confirmed?                         |
| ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Alerts are email only; no SMS or push                                                                                                    | no (the request says "notify")          |
| Only portal submissions trigger alerts (they are the only way requests are created today: no insert policy, `submit_request` only)       | yes, repo fact                          |
| The production server is one long-running Node container, so background promises outlive the response                                    | yes, repo fact (`docs/deploy.md`)       |
| Resend honours `Idempotency-Key` for at least an hour (the existing quote and invite senders rely on it)                                 | no; verify in Resend's docs at build    |
| The service-role client can call `auth.admin.getUserById` (no existing caller in `src/`; it is supabase-js's documented admin API)       | no; verify at build                     |
| A small staff count per company (sequential sends per drain are fine within Resend's default rate limit)                                 | no                                      |
| The README's "Out of scope: SMS and email message log" means a generic log; a feature-specific outbox with 7-day retention is acceptable | no (see Schema; README line is updated) |

## Design refs

- Mock: none. UI proposed below.
- Screens: `docs/requests/ui.md` gets "New-request email alerts" (the
  Requests header control) and "Linking to a request" is updated for
  `org` and `alerts`; `docs/settings/ui.md` gets "Staff email alerts".

## Layers touched

- [x] Migration (`supabase/migrations/…_request_alerts.sql`)
- [x] RLS policies / pgTAP tests
- [x] `docs/database` (tables, ERD, RLS, README, ADR)
- [x] Types (`pnpm db:types`)
- [ ] Middleware (none; uses `requireOrgPermission` and the trusted client)
- [x] tRPC procedures
- [x] Routes / loaders (`/requests` search params)
- [x] UI components
- [x] Stories
- [x] Tests
- [x] Sentry (background drain span and error capture)
- [x] Design record (`docs/requests/ui.md`, `docs/settings/ui.md`, shots, decisions)

Security-gated paths touched: `supabase/migrations/**`,
`src/integrations/trpc/**`, `src/server/**` (including
`src/server/trusted/**`), `src/routes/**`, `docs/database/rls.md`. The
`security` agent gates the merge.

## Changes

### Schema

Migration `request_alerts` (one file):

1. **Enum** `public.request_alert_status`: `pending`, `sent`, `failed`,
   `suppressed`, `cancelled`.

2. **Table `public.member_notification_preferences`** (per-member opt-in):

   | Column                     | Type          | Null | Default | Notes                                                            |
   | -------------------------- | ------------- | ---- | ------- | ---------------------------------------------------------------- |
   | `organization_id`          | `uuid`        | no   |         | PK part                                                          |
   | `member_id`                | `uuid`        | no   |         | PK part; composite FK → `organization_members` on delete cascade |
   | `new_request_email`        | `boolean`     | no   | `false` |                                                                  |
   | `created_at`, `updated_at` | `timestamptz` | no   | `now()` | `moddatetime` trigger on update                                  |
   - RLS on. One select policy: the caller's own row, and only in an org
     where they are office staff:
     `organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))) and member_id = private.my_member_id(organization_id)`.
     No insert, update or delete policy and no write grants: writes go only
     through `set_my_request_alerts` (column-level grants can't support a
     PostgREST upsert, which updates every supplied column).
   - Grants: the foundation's default privileges leave `authenticated` with
     `select` and `delete` on new public tables; this migration revokes
     `delete` explicitly, so `authenticated` keeps `select` only. `anon`
     gets nothing (default).

3. **Table `public.request_alerts`** (the outbox; service role only):

   | Column                     | Type                   | Null | Default | Notes                                                                                      |
   | -------------------------- | ---------------------- | ---- | ------- | ------------------------------------------------------------------------------------------ |
   | `id`                       | `uuid`                 | no   | uuid v7 | PK; also the Resend idempotency key suffix                                                 |
   | `organization_id`          | `uuid`                 | no   |         | FK → `organizations` on delete cascade                                                     |
   | `request_id`               | `uuid`                 | no   |         | Composite FK → `requests (organization_id, id)` on delete cascade                          |
   | `member_id`                | `uuid`                 | no   |         | Composite FK → `organization_members` on delete cascade                                    |
   | `status`                   | `request_alert_status` | no   |         |                                                                                            |
   | `attempts`                 | `smallint`             | no   | `0`     | Check `0..3`                                                                               |
   | `claimed_at`               | `timestamptz`          | yes  |         | Lease: a claim is held for 2 minutes                                                       |
   | `sent_at`                  | `timestamptz`          | yes  |         |                                                                                            |
   | `message_id`               | `text`                 | yes  |         | Resend id; check length ≤ 200                                                              |
   | `last_error`               | `text`                 | yes  |         | Fixed codes only (`not_confirmed`, `provider`, `expired`, `ineligible`); check length ≤ 40 |
   | `created_at`, `updated_at` | `timestamptz`          | no   | `now()` |                                                                                            |
   - `unique (organization_id, request_id, member_id)`.
   - Indexes: `(organization_id, member_id, created_at desc)` for the
     throttle; partial `(created_at) where status = 'pending'` for claims.
   - RLS on, no policies; `revoke all` from `anon` and `authenticated`.
     Same pattern as `request_submission_log`.
   - Why it is not the "email message log" the README rules out: it holds
     no addresses or content, only delivery state for this one feature, and
     rows are deleted after 7 days. The README's Out-of-scope line is
     reworded to say so.

4. **`private.can_receive_request_alerts(p_org uuid, p_member uuid) returns boolean`**
   (`language sql stable security invoker set search_path = ''`): the member
   row exists in `p_org`, is `active`, has a `user_id`, and has role
   `owner`, `admin` or `dispatcher`. Comment: "#142: replace the role
   literal with the `requests.view` permission". Execute: `service_role`
   only (its callers are the service-role functions below and the definer
   `set_my_request_alerts`, which runs as the owner). It reads
   `organization_members` without RLS only because both kinds of caller
   bypass it; it is never exposed to `authenticated`.

5. **`private.enqueue_request_alerts(p_org uuid, p_request uuid) returns void`**
   (`plpgsql`, `security invoker`, `search_path = ''`, execute to
   `service_role` only):
   - Returns at once unless
     `organizations.settings @> '{"request_alerts":{"enabled":true}}'`
     (any other value, including a malformed one, is off).
   - Deletes this org's `request_alerts` rows older than 7 days.
   - Inserts one row per member where the preference is true and
     `can_receive_request_alerts` holds, with status `suppressed` if that
     member has a `pending` or `sent` alert in this org in the last
     10 minutes, or 24 or more in the last 24 hours; otherwise `pending`.
   - Relies on the per-org advisory lock that `submit_request` takes
     (`pg_advisory_xact_lock(hashtextextended(v_org::text, 1))`), held to
     the end of the transaction. A comment says so.

6. **`create or replace public.submit_request_cart(...)`**, same signature
   (so its grants stay), same body as `20261209013546_request_portal_cart.sql`
   plus, before `return`:

   ```sql
   begin
     perform private.enqueue_request_alerts(org_id, new_request);
   exception when others then
     raise warning 'request alerts not queued: %', sqlstate;
   end;
   ```

   The sub-block means a bug in alerting can never fail the customer's
   submission; the request and its items still commit.

7. **`public.set_my_request_alerts(p_organization_id uuid, p_enabled boolean) returns boolean`**
   (`plpgsql`, `security definer`, `search_path = ''`): resolves
   `private.my_member_id(p_organization_id)` and requires
   `private.can_receive_request_alerts` for it, else raises `42501`. When
   `p_enabled` is true, also requires the company switch to be on, else
   raises `P0001` with message `request_alerts_off`. Upserts the caller's
   own row on `(organization_id, member_id)` and returns the stored value.
   It is definer because the table has no write grants; it writes only the
   caller's own row, found from `auth.uid()`. Execute: `authenticated`
   only; revoked from `public`, `anon`, `service_role`. Listed in
   `rls.md`'s accepted definer findings with that justification.

8. **`public.claim_request_alerts(p_limit integer default 50)`**
   (`plpgsql`, `security invoker`, execute to `service_role` only), in one
   transaction:
   1. Marks `pending` alerts `cancelled` (`last_error = 'ineligible'`) when
      the member is no longer eligible, the preference is off, or the
      company switch is off.
   2. Marks `pending` alerts older than 1 hour `failed`
      (`last_error = 'expired'`).
   3. Selects up to `p_limit` `pending` alerts whose lease is free
      (`claimed_at is null or claimed_at < now() - interval '2 minutes'`)
      and `attempts < 3`, oldest first, `for update skip locked`; sets
      `attempts = attempts + 1, claimed_at = now()`.
   4. Returns per claimed alert: `alert_id`, `organization_id`,
      `request_id`, `user_id` (of the member), `organization_name`,
      `timezone`, `submitted_at`, `service_names text[]` (from
      `request_items` in position order, falling back to the lead
      `service_id`), and `suppressed_count` (this member's `suppressed`
      alerts in this org since their latest `sent` one, within 24 hours).

9. **`public.record_request_alert(p_alert_id uuid, p_sent boolean, p_message_id text, p_error text) returns void`**
   (`security invoker`, `service_role` only): on sent, `status = 'sent'`,
   `sent_at = now()`, `message_id`; on failure, `last_error = p_error` and
   `status = 'failed'` when `attempts >= 3` or `p_error = 'not_confirmed'`,
   otherwise it stays `pending` (the lease delays the retry). Only touches
   rows that are `pending`.

All new public functions: `revoke execute … from public, anon` and the
explicit grants above.

### Middleware

None. Procedures use `requireOrgPermission('manageRequests')` and
`ctx.supabase`; trusted code uses `createSupabaseAdminClient()` in
`src/server/trusted/`.

### Server code

- **`src/server/email-config.ts`** (new, server-only): `resendConfig()`
  returns `{ key, sender, origin } | null`, with the same validation as
  `quoteEmailConfig()` (https origin, or http://localhost outside
  production; no path, credentials, query or hash; valid sender email) but
  never throws. Only the new code uses it; moving the quote and invitation
  senders onto it is a follow-up (Out of scope).
- **`src/server/request-alert-email.ts`** (new, server-only):
  - `requestAlertMessage({ organization, services, submittedAt, timezone, moreCount, requestLink, settingsLink })`
    builds `{ subject, text, html }`. Services: first three names, then
    "+N more". Time formatted with `Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'medium', timeStyle: 'short' })`.
    All values are HTML-escaped (same `escapeHtml` as the other senders);
    the subject has line breaks stripped and is cut to 150 characters.
    Body (text form):

    ```
    <Company> has a new online request for Lawn mowing, Aeration (+1 more).
    Submitted Dec 11, 2026, 2:15 p.m.
    3 more new requests came in since your last alert.   ← only when > 0

    Open the request: <origin>/requests?org=<org>&id=<request>

    You get this because you turned on new-request emails for <Company>.
    Turn them off: <origin>/requests?org=<org>&alerts=1
    ```

  - `sendRequestAlert(config, { alertId, to, message, unsubscribeLink })`:
    POSTs `https://api.resend.com/emails` with one recipient, headers
    `Idempotency-Key: request-alert-<alertId>` and
    `List-Unsubscribe: <unsubscribeLink>` (Resend's `headers` field),
    `AbortSignal.timeout(10_000)`. Retries once after 1 s on a network
    error, timeout, 429 or 5xx; no retry on other 4xx. Returns
    `{ sent: true, messageId } | { sent: false }`. Never throws and never
    logs the provider body.
- **`src/server/trusted/request-alerts.ts`** (new):
  - `kickRequestAlerts(): void`: never throws, never awaited by callers.
    If a drain is running in this process, sets a "run again" flag;
    otherwise starts one and tracks the promise in an `inFlight` set.
    Exports `settled()` for tests, as `optimization-runner.ts` does.
  - `drain()`: `resendConfig()`; if null, returns without claiming.
    Otherwise, inside
    `Sentry.startSpan({ name: 'request-alerts.drain', op: 'email', forceTransaction: true }, …)`
    (its own transaction, because it outlives the tRPC span; span
    attributes are counts only, never addresses), calls
    `claim_request_alerts`, then for each alert, sequentially: looks up the
    login with `admin.auth.admin.getUserById(user_id)` (cached per drain);
    no confirmed email → `record_request_alert(…, false, null, 'not_confirmed')`;
    otherwise sends and records `sent` or `provider`. Repeats while the
    "run again" flag is set or a claim returned a full page, up to 5 rounds.
    Any thrown error is passed to `Sentry.captureException` without input
    data and ends the drain.

### Procedures

| Procedure                 | Input                                                         | Output                                                                    | Roles allowed                                                                            |
| ------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `requests.alertSettings`  | `{ organizationId }`                                          | `{ companyEnabled: boolean, emailConfigured: boolean, enabled: boolean }` | owner, admin, dispatcher (`manageRequests`); worker, portal user and non-member rejected |
| `requests.setAlerts`      | `{ organizationId, enabled: boolean }`                        | `{ enabled: boolean }`                                                    | same                                                                                     |
| `settings.updateSettings` | existing; patch gains `request_alerts: { enabled?: boolean }` | existing                                                                  | owner, admin (`manageSettings`), unchanged                                               |
| `portal.submit`           | unchanged                                                     | unchanged                                                                 | public, unchanged; calls `kickRequestAlerts()` after `submitRequest` resolves            |

- `alertSettings`: reads `organizations.settings` (scoped to
  `ctx.organizationId`) and the caller's own preference row through
  `ctx.supabase` (RLS returns at most that one row; the query also filters
  by `organization_id`), plus `resendConfig() !== null`. A missing row is
  `enabled: false`.
- `setAlerts`: calls `set_my_request_alerts` with `ctx.organizationId`.
  `request_alerts_off` maps to `PRECONDITION_FAILED` ("Your company has
  request emails turned off."); `42501` to `FORBIDDEN`. Add
  `request_alerts_off` to the client-visible message list in
  `src/integrations/trpc/errors.ts` if that allow-list (PR #140) has landed;
  otherwise map it in the procedure.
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

### Routes and UI

| Route                             | Screen                                                                                                                                                                                                                                                                       | States (loading, empty, error, populated)                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/requests`                       | `RequestAlertsControl` in the PageShell `actions`: a button "Email alerts: On/Off" opening a popover with a `Toggle` "Email me when a new online request comes in" and one line of explanation                                                                               | Loading: button disabled with "Email alerts". Error: popover shows the message and Try again. Company off: toggle disabled, "Your company has request emails turned off" plus, for owner/admin, a link to Settings → Online requests. Email not configured: toggle disabled, "Email isn't set up on this server yet". On/Off: toggle; saving disables it; failure toasts and reverts |
| `/requests`                       | Search params: `id` (existing), `org` (uuid), `alerts` (`'1'`)                                                                                                                                                                                                               | `org` that is an active membership and not the active org: `setActiveOrganization(org)` then drop `org` from the URL. `org` the user isn't a member of: Alert "This link is for a company you're not a member of", list still shows the active org. `alerts=1` opens the popover once, then is dropped                                                                               |
| `/settings` (Online requests tab) | `RequestAlertsCard` under the existing Online requests settings: "Staff email alerts", a `Toggle` "Email office staff about new online requests", and "Each owner, manager or dispatcher turns on their own emails from the Requests page. Nobody gets email until they do." | Saving: toggle disabled. Error: toast, toggle reverts. Email not configured: warning line, toggle still saves (so it is ready when email is set up)                                                                                                                                                                                                                                  |

Hooks in `src/integrations/requests/requests.ts`: `useRequestAlerts()`
(query + mutation, invalidates `requests.alertSettings`). The settings card
uses `useSettingsMutations().saveSettings({ request_alerts: { enabled } })`
and `requests.alertSettings` for `emailConfigured`.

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
   still commit and `portal.submit` succeeds.
5. A member gets at most one email per 10 minutes and 24 per 24 hours per
   company; requests in between are `suppressed`, and the next email states
   how many.
6. The email contains no customer name, email, phone, address or notes;
   every interpolated value is escaped; it goes to one recipient, the
   member's confirmed login email, never `organization_members.email`.
7. A failed send is retried once at once, then by later drains up to 3
   attempts within an hour, then marked `failed`; Resend gets the same
   `Idempotency-Key` on every attempt for an alert.
8. A member demoted to worker, disabled, or who turned the preference off
   after an alert was queued is not emailed (`cancelled`).
9. With email not configured, submissions still succeed, nothing is
   claimed, and both switches say email isn't set up.
10. `/requests?org=<B>&id=<r>` opens request `r` in company B for a member
    of B whose active company was A; `alerts=1` opens the switch.
11. `request_alerts` is unreadable and unwritable by `anon` and
    `authenticated`; a member can read only their own preference row and
    change it only through `set_my_request_alerts`.

## Commits

Open PRs touching the same files, so expect to merge `main` in before
review: #143 (`src/server/trusted/portal.ts`, captcha), #136
(`src/integrations/trpc/requests.ts`, `setStatus`), #140
(`src/integrations/trpc/errors.ts`), #142 (`permissions.ts`, role
literals in SQL; add `private.can_receive_request_alerts` to its list).

1. `Add the request alerts plan` (main agent): this file, status `approved`.
2. `Add request alert outbox and member preferences` (main agent):
   the migration, applied with `apply_migration` after comparing
   `list_migrations`, then renamed to the assigned version; the pgTAP file
   `supabase/tests/request_alerts_test.sql`.
3. `Document request alerts in docs/database` (main agent):
   `tables/requests.md` (`request_alerts`, functions), `tables/tenancy.md`
   (`member_notification_preferences`, the `request_alerts` settings key),
   `rls.md` (both tables, the four functions, the accepted definer finding
   for `set_my_request_alerts`), `erd.md`, the README migration row and
   reworded Out-of-scope line, and an ADR "Request alert outbox and
   background sender" under the next free number (0017, 0018 and 0020 are
   taken on open branches; check `git branch -r` at build time).
4. `Regenerate database types` (main agent): `pnpm db:types`.
5. `Add the request alert email and sender` (implementer):
   `src/server/email-config.ts`, `src/server/request-alert-email.ts`,
   `src/server/trusted/request-alerts.ts`, their tests.
6. `Add request alert settings and procedures` (implementer): settings
   schema key, `REQUEST_ALERT_PERMISSION`, `requests.alertSettings`,
   `requests.setAlerts`, the `portal.submit` kick, procedure tests.
7. `Add the email alerts controls` (implementer): `RequestAlertsControl`,
   `RequestAlertsCard`, hooks, `/requests` search params, stories with
   `play` tests.
8. `Record the request alerts design` (main agent, after verifying in the
   running app): `docs/requests/ui.md`, `docs/settings/ui.md`, shots,
   `docs/design/decisions.md` entry for A1 to A10 and D1 to D4 as answered
   by the user; plan status `implemented`.

## Unhappy paths

- **Spam flood**: bounded by the existing captcha, honeypot and per-IP and
  per-org limits, then by A5 per recipient. Customer input never reaches an
  email or chooses a recipient, so the portal can't send mail to arbitrary
  addresses or relay text.
- **Resend down or slow**: 10 s timeout, one retry, then lease-based retries
  by later drains for up to an hour; the customer is never affected.
- **Process crash mid-drain**: claimed rows keep their lease and are
  reclaimed after 2 minutes by the next drain; the idempotency key stops a
  duplicate if Resend had accepted the first attempt.
- **Two server processes drain at once**: `for update skip locked` and the
  lease keep each alert with one drain.
- **Quiet org after a failure**: retried only when any organization next
  gets a submission, and given up after an hour. Accepted (see Out of
  scope).
- **Member has no confirmed login email**: marked `failed` with
  `not_confirmed`, no retry.
- **Member removed**: their alert rows cascade away; a pending one simply
  disappears.
- **Request deleted before sending**: cascade removes the alert.
- **Company switch turned off with alerts pending**: claim cancels them.
- **Malformed `settings.request_alerts`**: SQL treats anything but JSON
  `true` as off; the app's parser falls back to `{ enabled: false }`.
- **Enqueue bug**: caught by the sub-block, logged as a database warning;
  the submission commits (criterion 4).
- **`setAlerts` races a company switch-off**: the function reads the switch
  in the same statement as the write; if it lands on, the next claim
  cancels anything queued while off.
- **Unauthorised callers**: worker, portal user and non-member get
  `FORBIDDEN` from `requireOrgPermission`; another org's id is rejected by
  the membership check; `set_my_request_alerts` re-checks with `42501`.

## Out of scope

- A scheduler for retries of quiet organizations (Nitro scheduled tasks or
  `pg_net` plus `pg_cron`); revisit if alerts go missing in practice.
- One-click unsubscribe without sign-in (Q5).
- Moving `quoteEmailConfig()` and `invitationConfig()` onto
  `resendConfig()` (a follow-up `chore/` issue).
- Alerts for other events (quote approved, visit completed), digests, SMS
  or push.
- Converting the role check to permission keys (done by #142 through the
  one helper and constant).

## Dependencies not to add

- `resend` SDK, `nodemailer`, or any email library (raw `fetch`, as today).
- Queue or job libraries (`bullmq`, `pg-boss`, `p-queue`).
- `msw` or `nock` (tests stub `fetch` with `vi.stubGlobal`, as
  `quote-email.test.ts` does).

## Verify command

```
pnpm exec tsc --noEmit && pnpm lint && pnpm check && pnpm exec vitest run
```

## Verification

The Definition of done from the workflow, plus:

- **pgTAP** (`supabase/tests/request_alerts_test.sql`, run by the main
  agent): criteria 1, 2, 4 (force an enqueue error, e.g. by locking
  `request_alerts` with a `lock_timeout`, and check the request still
  commits), 5, 8, 11; claim lease and `skip locked`; expiry after an hour;
  `record_request_alert` final states; `set_my_request_alerts` for each role,
  a non-member, another org, and with the company switch off; `anon` can't
  execute any of the new functions; `authenticated` can't execute the
  service-role ones.
- **Unit** (`src/server/request-alert-email.test.ts`, faked `fetch`): fixed
  URL, sender, one recipient, timeout signal, idempotency key, the
  `List-Unsubscribe` header; one retry on 5xx, 429 and network error, none
  on 400; escaping; "+N more" and the "more since your last alert" line;
  the text and HTML contain none of a sample request's name, email, phone,
  address or notes. `src/server/email-config.test.ts`: null on each missing
  or invalid value.
- **Trusted drain** (`src/server/trusted/request-alerts.test.ts`, fake
  admin client and faked `fetch`): no claim when unconfigured; claims,
  sends and records; unconfirmed login records `not_confirmed`; a second
  `kickRequestAlerts()` during a drain causes exactly one more round; a
  thrown error goes to `Sentry.captureException` and `settled()` resolves.
- **Procedures** (`src/integrations/trpc/requests.alerts.test.ts`):
  cross-tenant (org A's member can't read or set org B's), multi-org (a
  member of two orgs reads and writes only the active org's row), per role
  (owner, admin, dispatcher allowed; worker, portal user, non-member
  rejected), `PRECONDITION_FAILED` when enabling with the company off,
  disabling always allowed. In `requests.test.ts`: `portal.submit` calls
  `kickRequestAlerts` once after success, not after honeypot, captcha or
  RPC failure, and resolves while a mocked drain never settles.
  In `settings.test.ts`: the `request_alerts` key parses, defaults and
  merges without touching other keys.
- **Stories** with `play` tests for `RequestAlertsControl` (off, on, saving,
  company off as dispatcher, company off as owner with the Settings link,
  not configured, error) and `RequestAlertsCard` (off, on, saving, not
  configured).
- **Running app**: as the seeded user, turn on the company switch and the
  member switch, submit a portal request, and see the alert in the
  Resend dashboard (or, without a key, see the "not set up" state); submit
  two more within 10 minutes and confirm they are suppressed and counted;
  open the emailed link with another company active. Shots of both
  controls go in the design record.

## Audit log

_No rounds yet._

## Scope-change log

_None._
