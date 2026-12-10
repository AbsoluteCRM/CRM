# Inputs, server and integrations

## Summary

- **The public request portal fails for every visitor in the documented production deploy.** The Dockerfile sets `NODE_ENV=production`. `hashClientIp` then requires `X-Real-IP`, but the shipped Caddyfile never sets that header. Every genuine submission gets "Could not identify the client" (I-01, high).
- **Any visitor can set that same header to whatever they like.** Caddy passes it through unchanged. So the per-IP limit (5 per hour) does nothing, and one anonymous attacker can use up the per-org limit (50 per hour), which shuts the org's portal for everyone (I-02, med).
- **`orgTimezone` treats a database error as `America/Edmonton`.** `jobs.rescheduleVisit` and `jobs.reorderRoute` then write `window_start` and `planned_arrival` instants for that zone, so a transient error stores wrong times for orgs elsewhere (I-03, med; confirms audit A-09).
- **Several low issues:**
  - raw Postgres messages from `properties.ts` reach the client (audit note confirmed);
  - plain `Error` messages, such as "SUPABASE_SERVICE_ROLE_KEY is not set", reach anonymous callers;
  - integer inputs with no upper bound turn into 500s;
  - `setLogo` accepts a logo on any https host;
  - the still-mounted `quoteLink.approve` lets a customer add optional lines that the UI calls "Coming soon";
  - the invitation email shows raw role codes and an ISO timestamp.
- **Checked and clean:**
  - `dbError` maps codes and hides system messages correctly;
  - the zod limits on portal submit match the `requests` checks;
  - `submit_request_cart` is scoped to the slug's org;
  - the upload-image edge function checks auth, org and folder, magic bytes and size;
  - `escapeHtml` covers every interpolation in both emails;
  - `env.ts` keeps server secrets out of the client;
  - no route has a loader or suspense prefetch, so the cookie-less SSR link caches nothing.

## Bugs

### I-01 Public request submissions all fail in the documented production deploy (no `X-Real-IP` from Caddy)

- Severity: high
- Where: src/server/trusted/portal.ts:140-157 (`hashClientIp`), src/integrations/trpc/requests.ts:63-74, deploy/Caddyfile:2-5, Dockerfile (runtime `ENV NODE_ENV=production`)
- Trigger: production deployed as docs/deploy.md describes (Caddy in front of the app container). An anonymous visitor fills in /portal/<slug> and submits.
- Expected: the request is stored, limited to 5 per IP per hour.
- Actual: `headers.get('x-real-ip')` is null. In production there is no `'local-dev'` fallback, so the call throws `BAD_REQUEST 'Could not identify the client'` and no request is ever created. If Turnstile is on, the captcha is also spent (`verifyCaptcha` runs first).
- Evidence:
  - `const ip = headers.get('x-real-ip')?.trim() || (process.env.NODE_ENV === 'production' ? null : 'local-dev')`, then `if (!ip) throw … 'Could not identify the client'`.
  - The Caddyfile is only `reverse_proxy app:3000`, with no `header_up`. Caddy 2's reverse_proxy adds X-Forwarded-For, -Proto and -Host by default, never X-Real-IP.
  - The Dockerfile runtime has `ENV NODE_ENV=production`.
  - docs/deploy.md mentions no header. The plan (docs/plans/client-request-portal.md:104) assumed "X-Real-IP set by the proxy, which overwrites client-supplied values".
- Fix direction: in the Caddyfile, add `header_up X-Real-IP {remote_host}` (this overwrites any client value). Then add a deploy check or doc line. This also closes I-02. If a CDN or load balancer sits in front of Caddy, use `trusted_proxies` with `{client_ip}`.
- Confidence: high for the code path. Medium that the hosted production actually uses this Caddyfile (see Questions).

### I-02 `X-Real-IP` comes from the client: anyone can get past the per-IP limit and shut an org's portal

- Severity: med (security; anonymous)
- Where: src/server/trusted/portal.ts:148-157; supabase/migrations/20261016154500_portal_drop_frequency.sql:72-82 (5/IP/hour, 50/org/hour)
- Trigger: an anonymous attacker sends POST `/api/trpc/portal.submit`. Each call carries a fresh random `X-Real-IP` and a valid service id from `portal.get`, which is public.
- Expected: each client is held to 5 per hour.
- Actual:
  - Caddy passes the client's header through unchanged, so each call hashes to a new bucket.
  - With no `TURNSTILE_SECRET_KEY` (the deploy doc marks it optional), nothing else stops the calls. The attacker fills the org's request inbox with junk at 50 per hour.
  - Hitting the org-wide limit makes every genuine visitor get "Too many requests" for an hour. That can be repeated without end, so it denies service to one tenant's lead intake.
- Evidence: `hashClientIp` reads `x-real-ip` and nothing else. See I-01 for the proxy config. The org cap in SQL: `… where organization_id = v_org and created_at > now() - interval '1 hour') >= 50 … raise exception 'portal_rate_limited'`.
- Fix direction: the same Caddy `header_up` overwrite as I-01. Consider making Turnstile required in production. If the org-wide cap stays, consider making it a soft limit (flag the extra requests rather than refuse them).
- Confidence: high. Caddy's behavior is from its documented defaults; I did not run it.

### I-03 `orgTimezone` treats a database error as `America/Edmonton`, and writes use the result (confirms audit A-09)

- Severity: med
- Where: src/integrations/trpc/client-history.ts:44-54. Writers that use it: jobs.ts:571-600 (`rescheduleVisit`: `zonedInstant(date, time, timezone)` into `visits.window_start`/`window_end`, `localDateTime(visit.window_start, timezone)` for the kept time) and jobs.ts:733-760 (`reorderRoute`: `zonedInstant(input.date, s.eta, timezone)` into planned arrivals). Readers: services.ts:101, teams.ts:42, jobs.ts:211/234/449.
- Trigger: a dispatcher in an org whose zone is, say, `America/Toronto` reschedules a visit, or reorders a route, while the organizations select fails for a moment (network blip, statement timeout).
- Expected: the procedure fails, or uses the org's real zone.
- Actual:
  - `const { data } = await supabase…maybeSingle(); return data?.timezone ?? 'America/Edmonton'`. The error is dropped.
  - The visit is saved with a window 2 hours off (Toronto against Edmonton), with no error shown. On the read side, "today" and worker board dates move for orgs far from Edmonton.
- Evidence: the code above; none of the callers check it.
- Fix direction: throw `dbError(error)` when the select errors, and keep the fallback only for a null row, or drop the fallback (timezone is `not null`). Callers then surface a retryable error.
- Confidence: high on the code. The trigger needs a transient error.

### I-04 `properties.ts` sends raw Postgres messages to the client (confirms the audit note)

- Severity: low
- Where: src/integrations/trpc/properties.ts:14-22 (`toTRPCError`, `message: error.message`), used at lines 99, 126, 160 and 188
- Trigger: an office user calls `properties.create` with a client id from another org (the router is dead in the UI but still mounted), or any value that violates a constraint.
- Expected: the generic `dbError` message.
- Actual: the client receives text such as `insert or update on table "properties" violates foreign key constraint "properties_organization_id_client_id_fkey"`. Errors not mapped (anything outside 42501/23503/23514) become a 500 that still carries the raw text.
- Evidence: `return new TRPCError({ code, message: error.message, cause: error })`.
- Fix direction: use `dbError` from errors.ts, or delete the router (audit A-04). `properties.list` is still used by RequestWorkspace, so keep it or move it.
- Confidence: high

### I-05 Plain `Error` messages reach clients, anonymous ones included (configuration leak)

- Severity: low
- Where:
  - src/server/trusted/supabase-admin.ts:8-10 (`throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set')`), reached from `portal.get` (src/server/trusted/portal.ts:62, 80), from `portal.submit` and from `quoteLink.*`;
  - src/integrations/trpc/init.ts has no `errorFormatter`.
- Trigger: the service-role key is missing or misconfigured on a deploy. An anonymous visitor loads /portal/<slug>.
- Expected: "Failed to load the portal", or a generic internal error.
- Actual: tRPC v11 wraps an unknown error as `new TRPCError({ code: 'INTERNAL_SERVER_ERROR', cause })`, and its message defaults to `cause.message`. The JSON response therefore names the missing env var. This affects any procedure that throws a plain `Error`.
- Evidence: node_modules/@trpc/server 11.19.0 `getTRPCErrorFromUnknown` takes the message from the cause. The default `errorFormatter` returns `message` and leaves `stack` out in production.
- Fix direction: add an `errorFormatter` in init.ts that swaps the message of INTERNAL_SERVER_ERROR for a generic one when the cause is not a TRPCError. Or wrap `loadPortalOrg` and `getPortal` in a try that rethrows a TRPCError.
- Confidence: med (the tRPC behavior is from the source; I did not run it)

### I-06 Integer inputs with no upper bound become 500 "Database error"

- Severity: low
- Where:
  - src/integrations/trpc/clients.ts:85 (`lot_size_sqft: z.number().int().positive()`; the column is `integer`). The properties.ts copy has `.max(100_000_000)`; this one has no max.
  - src/integrations/trpc/services.ts:53 (`default_duration_minutes: z.number().int().min(1)`; the column is `integer`).
  - src/integrations/trpc/quotes.ts:311-312 (`unitPriceCents` unbounded; `amount_cents = round(quantity*unit_price_cents)::bigint` can overflow).
- Trigger: an admin types `3000000000` into lot size, or into a service's duration.
- Expected: a validation message.
- Actual: Postgres raises 22003 (numeric_value_out_of_range). It isn't in `CODES` in errors.ts, so the client sees INTERNAL_SERVER_ERROR 'Database error' and Sentry records an error.
- Evidence: errors.ts `CODES` has no 22003 or 22001. The columns are defined at clients_properties.sql:124 and catalog_tax.sql:20.
- Fix direction: add `.max(2_147_483_647)`, or a domain-sensible max, in zod. Optionally map 22003 and 22001 to BAD_REQUEST in `dbError`.
- Confidence: high

### I-07 `settings.setLogo` accepts a logo on any https host

- Severity: low
- Where: src/integrations/settings/logo.ts:30-41 (`publicPathMatches` checks only the path suffix), src/integrations/trpc/settings.ts:172-180, src/server/trusted/portal.ts:101-106 (returned as is to the public portal)
- Trigger: an owner or admin calls `settings.setLogo({ path: 'https://tracker.example/x/company_logos/<orgId>/logo.png' })`.
- Expected: only the R2 public base URL is accepted, since the edge function is the only uploader.
- Actual: the URL is accepted. Every anonymous portal visitor (and every staff member, through `settings.get`) then loads an image from a host the org controls. That allows visitor IP and referrer tracking and off-platform content, and the R2 upload restriction (company_logos) can be routed around.
- Evidence: `url.protocol === 'https:' && … url.pathname.endsWith('/company_logos/${organizationId}/logo.${ext}')`. No host check.
- Fix direction: compare `url.origin` with a configured R2 public base (needs a server env var such as `R2_PUBLIC_BASE_URL`).
- Confidence: high (the impact is limited to the org's own admin)

### I-08 The `quoteLink` public router is still mounted: a customer can pick optional lines, and the token goes in the GET query

- Severity: low
- Where: src/integrations/trpc/quote-links.ts:26-37, src/server/trusted/quote-links.ts:68-80, router.ts `quoteLink: quoteLinkRouter`; compare src/server/trusted/quotes.ts:86-90 (the live flow always sends `p_selected_optional_line_ids: []`) and PublicQuote.tsx:125-128 ("Optional extra · Excluded from total · Coming soon")
- Trigger: a customer with the emailed token POSTs `/api/trpc/quoteLink.approve` with `selectedOptionalLineIds` set to the quote's optional line ids.
- Expected: per the UI, optional lines can't be chosen yet.
- Actual: `portal_token_approve` sets `is_selected` on them, and the approved total includes extras the business UI says are left out. Also, `quoteLink.get` is a tRPC query (GET), so the 64-hex bearer token sits in the URL query string. That puts it in proxy and access logs, without the no-store and no-referrer headers the live server functions set.
- Evidence: the files above; the line selection is limited to the same quote (`where … quote_id = t.quote_id and is_optional`), so no other quote is affected.
- Fix direction: remove the router (audit theme 1).
- Confidence: high

### I-09 The invitation email shows internal role codes and a raw UTC timestamp

- Severity: low
- Where: src/integrations/trpc/teams.ts:274-281 → src/server/invitations.ts:66-74
- Trigger: an owner invites someone as Manager or Contractor.
- Expected: "…as Manager", and a readable expiry date.
- Actual: "…join Acme as admin" or "as worker". The UI labels are Manager and Contractor (permissions.ts `ROLE_LABEL`). The expiry reads "expires 2026-12-17T18:04:11.123Z".
- Evidence: `role: input.role`, `expiresAt` = `new Date(...).toISOString()`, both inserted verbatim.
- Fix direction: pass `ROLE_LABEL[role]`, and format the date in the org's timezone.
- Confidence: high

## Audit incidental bugs: confirmed / refuted

- **`properties.ts` `toTRPCError` sends raw Postgres messages (A-04 note): CONFIRMED** (I-04). It is reachable now through the mounted `properties.create/update/archive`, which office staff can call even though the UI doesn't use them.
- **`orgTimezone` falls back to Edmonton on a DB error (A-09 note): CONFIRMED, and worse than a display problem** (I-03). `rescheduleVisit` and `reorderRoute` store instants computed with the fallback zone.
- **`jobs.reorderRoute` can leave stops at 1000+ (A-14):** outside my area. I did not re-verify it.
- **Other README incidental bugs** (timeline `viewRevenue`, onboarding, quote builder, calendar): outside my area.

## Unresolved

- **Which proxy really fronts production.** If the hosted app is not behind deploy/Caddyfile (for example a platform that sets X-Real-IP itself), I-01 doesn't happen there, although I-02 may still. To settle: read the production proxy config, or send `curl -H 'X-Real-IP: 1.2.3.4'` to a staging portal submit and look for a 400 versus a TOO_MANY_REQUESTS after 5 attempts.
- **Whether the geocode cache can be poisoned across orgs.** The cache key strips `.,#;:'"()`, but the query sent to the provider keeps them. In principle a crafted line1 from org A could store a provider "rooftop" hit under the key of another org's normal address. I found no concrete input that sends MapTiler to a different confident point, and the cache never expires (`fetched_at` is never compared). To settle: try punctuation variants against MapTiler. Also note that `|` can't collide, because the separator count is fixed.
- **Turnstile mismatch.** If the server has `TURNSTILE_SECRET_KEY` but the client build lacks `VITE_TURNSTILE_SITE_KEY` (a separate build arg), every submit fails with the captcha error. I didn't check whether PortalView renders the widget only when the key is present.

## Questions for the user (intended behavior)

1. **Embedding.** By default (`DEFAULT_ONLINE_REQUESTS.embed.enabled = true`, `allowed_origins = []`), every org's `/portal/<slug>?embed=true` is sent with `frame-ancestors *`, so any site can frame it. Is "open to any site unless restricted" the intended default, or should embedding be opt-in?
2. **Weather.** It is hard-coded to Calgary (src/server/weather.ts `q: '51.0447,-114.0719'`, and `city: 'Calgary'` in the UI) for every tenant, in °C only. Is that intended while there is a single customer, or should it follow the org's address and timezone?
3. **Manual request statuses.** `requests.setStatus` lets any dispatcher set `scheduled` or `converted` by hand, skipping `schedule_approved_request`. Is that intended?
4. **Org-wide portal cap.** It is 50 per hour. Should going over it hard-refuse genuine visitors (the current behavior, which enables I-02), or queue or flag the extra requests?

## Flows traced

- **Portal get and submit:** PortalView → `portal.get` / `portal.submit` (requests.ts) → honeypot → `verifyCaptcha` → `hashClientIp` → `submitRequest` → `submit_request_cart` → `submit_request` (locks, rate-limit log, row checks) → `request_items`. Also compared the zod limits with the `requests` checks.
- **Deploy chain:** Caddyfile → Dockerfile `NODE_ENV` → `hashClientIp`.
- **`dbError` mapping:** every code; system-message regex against messages raised by our functions; unmapped 22001 and 22003; tRPC handling of non-TRPCError messages.
- **Frame policy:** start.ts middleware → `frameAncestorsFor` → settings `embed` / `originSchema`; the `?embed` parsing in the route matches the policy.
- **Settings:** updateProfile, updateSettings (merge), setLogo (`validLogoReference`), get (signed URL).
- **upload-image:**
  - edge function: index.ts → handler.ts (auth, multipart size cap, field whitelist, `resolveTarget`, magic bytes);
  - SQL: `authorize_image_upload` (logo for owner/admin only, job checked against the org), R2 key layout;
  - client: `uploadCompanyLogo`.
- **Geocoding:**
  - `clients.properties.create/update/locate/setLocation` → `geocodeForSave` → `geocodeAddressCached` (admin cache) → chain → maptiler and nominatim parsing and accuracy;
  - `locationColumns`;
  - backfill script filters and guarded writes (org-scoped updates, never a manual pin).
- **Service areas:** zod against the table checks, `save_service_area` / `save_service_region` role checks, recompute trigger, archive grant.
- **Weather:** env key missing → generic error; 10-minute in-memory cache; units.
- **Email:**
  - invitation: config → insert or replace → `sendInvitation` (escaping, delivery result returned);
  - quote: `deliver` → `quoteEmailConfig` before any state change → send_quote / rotate → `sendQuoteEmail` → `recordQuoteDelivery`, with the failure reported as `pending`.
- **Public quote server functions:** `publicQuoteRequest` → trusted/quotes.ts (token hash, error mapping, zod parse of the RPC output against the DB enums and checks).
- **Dead but mounted `quoteLink` router.**
- **env.ts:** server and client split, `runtimeEnv` merge, the service-role key only in `src/server/trusted`, the admin client's error message.
- **SSR:** router.tsx and root-provider (no loaders, `ensureQueryData` or suspense queries in src/routes, so the cookie-less SSR link prefetches nothing). The api.trpc route and content-type handling (cross-site form posts can't reach JSON procedures).
- **Out of scope / not covered:** the jobs, routes and optimizer procedures beyond their timezone use; accept-invite; RLS on tables outside the portal.
