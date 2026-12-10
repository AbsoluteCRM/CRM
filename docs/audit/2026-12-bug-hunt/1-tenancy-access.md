# Tenancy, auth, access control

## Summary

- Tenant isolation at the data layer holds up well. Every org-owned table uses composite `(organization_id, x)` FKs, and every tRPC write I traced either filters by `ctx.organizationId` or calls an RPC that re-checks the role in the row's org. I found no direct cross-tenant read or write of table rows.
- The worst finding is **T-01**: the public portal signs `organizations.logo_path` with the **service-role** storage client, without validating it. Any signed-up user can create their own org, set `logo_path` to any `org-files` object path straight through PostgREST (the column grant allows it), and get a signed URL for another tenant's private file from their own public portal page. The only server-side check is in `settings.setLogo`, and this bypasses it.
- **T-02**: office staff (including dispatchers) can make themselves a portal user of a client (`client_portal_users.user_id` is insert-granted), then call `approve_quote`/`decline_quote`. That gets around "staff never write quote status" and approves quotes on the customer's behalf, which creates jobs.
- **T-03** (confirms the audit): the `clients.history` and `clients.summaries` endpoints return payment, invoice and visit-price money to dispatchers. Only the UI hides it, and the timeline doesn't even do that. Note that RLS also gives dispatchers SELECT on `invoices` and `payments`, so a server-side fix alone won't fully enforce `viewRevenue` (see Questions).
- Smaller issues: `services.list` gives workers `default_price_cents` whatever `workers_see_prices` says. Several procedures pass an id to a definer RPC without scoping it to the active org (they work on any org where the caller holds the role). The dead public `quoteLink.approve` endpoint still lets the token holder pick optional lines, which the live flow deliberately turns off.

## Bugs

### T-01 Public portal signs any `logo_path` with the service role: cross-tenant private file read

- Severity: critical (needs the victim's object path; see Confidence)
- Where: src/server/trusted/portal.ts:103-108 (`resolveLogoUrl(org.logo_path, … admin.storage.from('org-files').createSignedUrl(path, …))`); supabase/migrations/20261002014238_tenancy_identity.sql:73-75 (`grant update (…, logo_path, settings) on public.organizations to authenticated`); no CHECK constraint or trigger on `logo_path` in any migration (grep `logo_path` finds only those two lines); the only validation is in src/integrations/trpc/settings.ts:176 (`validLogoReference`, setLogo only)
- Trigger:
  1. Any user signs up and calls `create_organization`, so they own org X with slug `x`. Or they are an existing owner or admin of any org.
  2. With the public publishable key and their own JWT, they send `PATCH /rest/v1/organizations?id=eq.<X> {"logo_path":"<victimOrgId>/clients/<clientId>/<file>"}` straight to PostgREST, skipping tRPC. RLS allows it (they are owner of X), and the column grant allows it.
  3. They call `portal.get({orgSlug:'x'})` with no auth. `getPortal` runs `createSignedUrl` with the service-role client, which bypasses the storage RLS, and returns `logo_url`, a six-hour signed URL to the victim's file.
- Expected / Actual: the portal should only sign the org's own `{org}/branding/…` logo. Instead it signs any object in the `org-files` bucket (attachments of any tenant: clients, properties, jobs, visits, quotes).
- Evidence: `portal.ts:103 const logoUrl = await resolveLogoUrl(org.logo_path, async (path) => { const signed = await admin.storage.from('org-files').createSignedUrl(path, LOGO_URL_TTL_SECONDS)`. `resolveLogoUrl` (src/integrations/settings/logo.ts:42) does no validation. By contrast, `settings.get` (settings.ts:93) signs with `ctx.supabase`, so storage RLS applies there. Also, any `https://` value is echoed to anonymous visitors unvalidated (a lesser problem: an arbitrary URL on the tenant's own page).
- Fix direction: in `getPortal`, sign only when `validLogoReference(org.logo_path, org.id)` passes, or sign with the user-scoped or anon client. Also enforce the logo layout in the DB (a CHECK or trigger on `organizations.logo_path`) so direct PostgREST writes can't store a foreign path. Existing rows with bad paths would then render no logo.
- Confidence: high that the mechanism works. Exploiting it needs the victim's full object path (org uuid, parent uuid, filename). These are UUIDv7 values and are not enumerable, but they can leak through shared links, logs, or anyone who was ever a member of that org.

### T-02 Office staff can self-grant portal access and approve or decline quotes on the client's behalf

- Severity: high
- Where: supabase/migrations/20261002014330_clients_properties.sql:166 (`grant insert (organization_id, client_id, user_id) on public.client_portal_users to authenticated`) and :239-241 (the office insert policy); supabase/migrations/20261018204500_quote_request_link_and_share_tokens.sql:605-678 (`approve_quote`/`decline_quote`: security definer, authorized only via `private.portal_clients()`)
- Trigger: a dispatcher (or admin or owner) of org A inserts `client_portal_users(organization_id=A, client_id=C, user_id=<own uid>)` through PostgREST. They then call `rpc('approve_quote', {p_quote_id: <sent quote of C>, p_selected_optional_line_ids: [...]})`. The quote becomes `approved` with their chosen optional lines, `sync_request_status` runs, and `job_from_quote` creates the job. `decline_quote` works the same way and also takes an arbitrary `declined_reason`.
- Expected / Actual: rls.md says staff have "S I U D (no `status` writes)" on quotes. The migration revokes `update (status, declined_reason)` from authenticated, and the comment says "send_quote, pull_back_quote, the approve/decline paths … are the only writers". Expected: only the customer approves. Actual: any office user can approve or decline as if they were the customer, with no audit trail showing it was staff. The same grant also lets office staff attach any auth user id as a portal user. That contradicts rls.md, which says "logins are attached only by accept_invitation() and create_organization()".
- Evidence: `approve_quote` checks only `auth.uid() is not null` and `portal_clients()` membership. `portal_clients()` reads `client_portal_users` where `pu.user_id = auth.uid()`. Nothing in `src/` uses `client_portal_users` (grep found nothing), so this grant isn't needed for any current feature.
- Fix direction: revoke the `client_portal_users` insert grant (or at least `user_id`), and attach portal logins only through a definer invite or accept RPC. Optionally, have `approve_quote`/`decline_quote` refuse callers who are staff of the quote's org. The future client-portal feature would need its own invite flow.
- Confidence: high (read from the grants and function bodies; not run against a database)

### T-03 Client money returned to dispatchers (`clients.history`, `clients.summaries`); the timeline shows payment amounts

- Severity: high (a role sees what it shouldn't within its org)
- Where: src/integrations/trpc/client-history.ts:63 (`summaries: manageClients`), :114 (`history: manageClients`), :212-215 (`priceCents`), :235-241 (`paymentRows.amountCents`), :271-276 (`lifetimeCents`, `balanceCents`); src/routes/_authed/clients.tsx:1301-1305 (`sub: money(p.amountCents)`, no `viewRevenue` check)
- Trigger: a dispatcher opens a client's Timeline tab and sees every payment amount. Calling `clients.history` or `clients.summaries` directly also returns lifetime value, balances, invoice totals and per-visit prices.
- Expected / Actual: `can.viewRevenue` is owner/admin only, and the server already honours it elsewhere (`services.usage` nulls `revenueCents` via `can.viewRevenue(ctx.role)`, services.ts:157; `jobs.board` and `jobs.visit` pass `can.viewRevenue(ctx.role)` into `toRow`). Here the procedure is gated only by `manageClients` (dispatcher included) and returns raw cents. The UI masks most figures (clients.tsx:232, 237, 387, 622, 635, 1087, 1140, 1146) but not the timeline payments at 1305.
- Evidence: see the lines above. The `recordPayment` procedure in the same file uses `requireOrgPermission('viewRevenue')`, so the file itself treats payments as revenue-gated.
- Fix direction: null the money fields in `history` and `summaries` when `!can.viewRevenue(ctx.role)`, as `services.usage` does, and gate the timeline `sub`. Caveat: RLS gives dispatchers SELECT on `invoices`, `payments` and `job_line_items` (rls.md matrix), so they can still read amounts through PostgREST directly (see Questions).
- Confidence: high

### T-04 Workers receive service prices from `services.list`, whatever `workers_see_prices` says

- Severity: med
- Where: src/integrations/trpc/services.ts:13-14 (`SERVICE_COLUMNS` includes `default_price_cents`), :164 (`list: organizationProcedure`); RLS gives workers S on `services` (rls.md matrix)
- Trigger: a worker in an org with `workers_see_prices` unset or false calls `services.list` (or reads `services` directly) and gets every service's default price.
- Expected / Actual: rls.md says "Prices appear only when `organizations.settings.workers_see_prices` is true", and `worker_route_stops` nulls `price_cents` (worker_api.sql:153). But the catalog exposes the prices that job prices are built from.
- Fix direction: strip `default_price_cents` for workers in `services.list` unless the setting is on. Fully enforcing it would need a column restriction on `services` for workers, or a worker RPC.
- Confidence: high (whether workers need the price for any screen is unverified)

### T-05 Several procedures act on ids outside the active org (definer RPCs not scoped to `ctx.organizationId`)

- Severity: low (the caller must already hold the required role in the other org; this breaks the "also filter by the active org" rule)
- Where:
  - src/integrations/trpc/quotes.ts:430-438 (`pullBack` → `pull_back_quote(p_quote_id)`, no `scopedQuote`)
  - src/integrations/trpc/availability.ts:127-140 (`review` → `review_time_off(p_id)`) and :142-153 (`cancel` → `cancel_time_off(p_id)`)
  - src/integrations/trpc/crews.ts:159-171 (`history` → `crew_history(p_crew_id)`, security invoker, any office org)
  - src/integrations/trpc/properties.ts:88-101 (`properties.list` is `protectedProcedure` with a raw `organizationId` input, so there is no membership check and only RLS applies; this is the second, unused property router per audit A-04)
- Trigger: a user who is a dispatcher in org A and org B, acting in A, calls `quotes.pullBack({organizationId:A, quoteId:<B quote>})`. B's quote is pulled back and its link revoked, though the UI context is org A. The same applies to reviewing or cancelling B's time off, or reading B's crew history.
- Expected / Actual: expected NOT_FOUND outside the active org; actual success in the other org.
- Fix direction: look the id up with `.eq('organization_id', ctx.organizationId)` first, as `crews.delete` and `availability.record`/`clear` already do, or pass `p_organization_id` to the RPCs.
- Confidence: high

### T-06 The dead public `quoteLink.approve` lets the token holder select optional lines, which the live flow forbids

- Severity: low
- Where: src/integrations/trpc/quote-links.ts:26-37 (public, `selectedOptionalLineIds` up to 100); live flow src/server/trusted/quotes.ts:84-88 always passes `[]`; migration 20261027214207_quote_conversation.sql:184-186 ("Optional selection is deferred in the public UI… the delivered counted total is the total accepted by an empty optional selection")
- Trigger: anyone with a quote link POSTs `/api/trpc/quoteLink.approve` with the optional line ids. The approved total then differs from the total that was emailed and shown.
- Expected / Actual: approval with the empty selection only. Actual: arbitrary optional lines are selected. This path also skips the `no-store`/`no-referrer` headers that `publicQuoteRequest` sets.
- Fix direction: delete the `quoteLink` stack (the audit's batch 1 already plans this), or force `[]`.
- Confidence: high

### T-07 Staff can set request status to anything directly

- Severity: low
- Where: src/integrations/trpc/requests.ts:190-220 (`setStatus` accepts every enum value); requests_portal.sql:56 (`grant update (status, client_id)`); no guard trigger on `requests`
- Trigger: a dispatcher sets a request to `converted` (after which `create_quote_draft` refuses: "already converted") or to `approved` without any approved quote. This desynchronises it from `sync_request_status`, which the quote functions treat as the owner of request status.
- Fix direction: restrict manual statuses to `reviewing`/`rejected` (or whichever the product wants) in zod and in a DB guard.
- Confidence: med (the intended set of manual statuses is unknown)

## Audit incidental bugs: confirmed / refuted

- **Client timeline payment amounts without `viewRevenue`**: confirmed in both layers, and wider than the audit says. The UI shows `money(p.amountCents)` at clients.tsx:1305 ungated. The server `clients.history` (gated only by `manageClients`) returns payment amounts, invoice totals and balances, lifetime value and per-visit `priceCents`, and `clients.summaries` returns lifetime and balance per client, all to dispatchers. See T-03. RLS also lets dispatchers read `payments` and `invoices` directly.

## Unresolved

- Whether Supabase Auth requires email confirmation. `accept_invitation` trusts `auth.users.email`. With confirmation off, someone who learns an invite token could sign up with the invitee's email and accept it. To settle: check the Auth settings `mailer_autoconfirm` / "Confirm email" on the hosted project. I did not touch the hosted project.
- Whether the `org-files` bucket actually holds tenant attachments today. If nothing has been uploaded, T-01 has nothing to steal yet, but the hole stays. To settle: `select count(*), min(name) from storage.objects where bucket_id='org-files'` (read-only).
- I did not exhaustively audit org switching. `OrganizationProvider` loads memberships once per login, so a role change or disable doesn't show until a reload. The server rejects those calls anyway, so the result is a confusing UI, not a leak.

## Questions for the user (intended behavior)

1. Should dispatchers be able to see money at all? RLS gives them SELECT on `invoices`, `payments` and `job_line_items`, while `can.viewRevenue` excludes them. If "no", RLS (or a column or view split) has to change. Fixing only the tRPC layer leaves PostgREST open.
2. Can admins (shown as "Manager") create other admins, demote them, or disable them? Today `teams.invite`/`updateMember` and RLS allow it. Only the owner role is protected.
3. Is `client_portal_users` meant to be written by staff directly? Nothing uses it yet (see T-02).

## Flows traced

- init.ts: `protectedProcedure`, `organizationProcedure` (active membership plus `isOrgRole`), `requireOrgPermission` vs `can`
- clients (list, create, update, properties CRUD, locate, setLocation), client-history (summaries, history, recordPayment), and the clients.tsx money gating
- properties router (list as protectedProcedure, create, update, archive)
- requests (portal.get, portal.submit → trusted/portal → submit_request_cart → submit_request; linkedJob, scheduleVisit → schedule_approved_request; list, setStatus, setInfoNeeded) and the requests and request_items RLS and grants
- quotes (send/retryDelivery → send_quote/rotate_quote_token + recordQuoteDelivery; list and post messages → post_quote_message; createDraft → create_request_quote_draft → create_quote_draft; update, upsertLine, deleteLine, pullBack); quote_messages RLS
- the /q/$token server functions → trusted/quotes → portal_token_get_quote/approve/decline/list/post_message → resolve_quote_token; the dead quoteLink router
- portal RPCs: portal_clients, portal_my_*, portal_quote_lines, approve_quote, decline_quote; client_portal_users grants
- teams (performance, updateMember, removeMember, invite, acceptInvite) → accept_invitation, guard_member_change, ensure_org_has_owner; invitation grants and policies
- availability → request, record, review, cancel, clear_time_off
- crews (history, delete → delete_crew, moveMember, setLead); serviceAreas → save_service_area; routes optimize → optimizer_inputs + trusted optimization-runner; add_route_stop; publish_route
- jobs (board office vs worker, start, complete, cancel, reschedule, assignCrew, updateNotes, reorderRoute); worker RPCs (worker_lock_visit, add_attachment, clock in and out) and storage policies; the attachments path CHECK
- settings (get, updateProfile, updateSettings, setLogo) and the organizations column grants; the portal logo signing
- services (usage revenue gating, list)
- OrganizationProvider and org-query; auth.callback and accept-invite token handling
- service-role usage: only in src/server/trusted/ (grep found none elsewhere)
