# Bug hunt (December 2026)

- **Date**: 2026-12-10, against `origin/main` at `1f4c553`.
- **Method**: five read-only agents, split by risk, each traced flows end to end (screen → hook → tRPC procedure → query, SQL function, RLS policy or trigger). A bug counts only with a location, evidence, expected vs actual behaviour, and a concrete trigger. Nothing was run against a database; the Supabase MCP server was not connecting. Every high and critical bug below was re-read against the code before inclusion.
- **Status**: findings only. **No fix starts without its own plan** (expected behaviour, downstream consequences, tests) approved by the user.

| Area                              | File                                                 | Critical | High | Med | Low |
| --------------------------------- | ---------------------------------------------------- | -------- | ---- | --- | --- |
| 1. Tenancy, auth, access          | [1-tenancy-access.md](1-tenancy-access.md)           | 1        | 2    | 1   | 3   |
| 2. Money and quotes               | [2-money-quotes.md](2-money-quotes.md)               | 1        | 2    | 5   | 1   |
| 3. Scheduling, routing, optimizer | [3-scheduling-routing.md](3-scheduling-routing.md)   | 0        | 3    | 6   | 3+  |
| 4. Client state and UX            | [4-client-state-ux.md](4-client-state-ux.md)         | 0        | 4    | 9   | 7   |
| 5. Inputs and integrations        | [5-inputs-integrations.md](5-inputs-integrations.md) | 0        | 1    | 2   | 6   |

Several bugs were found by more than one agent; they are merged below. Severities here are the consolidated ones and may differ from the area files.

## Critical

| ID   | Bug                                                                                                                                                                                                                                                                                                                         | Trigger                                                                                                                                                                                     | Verified |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| T-01 | **Cross-tenant file read via the portal logo.** `server/trusted/portal.ts:103` signs `organizations.logo_path` with the service-role storage client. Any member can write `logo_path` directly through PostgREST (column grant `tenancy_identity.sql:73`, no constraint, no trigger); only `settings.setLogo` validates it. | Create an org, set its `logo_path` to another tenant's file path in `org-files`, open your own portal page: a 6-hour signed URL to their file. Needs the exact path (two UUIDs + filename). | yes      |

## High

| ID                        | Bug                                                                                                                                                                                                                                                                                                                                                                                                               | Trigger                                                               | Verified                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------- |
| T-03 · M-03 · M-04 · U-04 | **Dispatchers see revenue.** `clients.history`/`summaries` (gated only by `manageClients`) return payments, balances and lifetime value; the client timeline shows payment amounts without `viewRevenue` (`clients.tsx` ~1305); "Sort: lifetime value" ranks by real revenue; the Jobs board/JobDrawer show "$X due". RLS also lets dispatchers read `invoices`/`payments` directly.                              | Sign in as a dispatcher, open a client.                               | yes (UI and server)               |
| T-02                      | **Staff can impersonate a customer on quotes.** Owners, admins and dispatchers can insert themselves into `client_portal_users` (`clients_properties.sql:166,240`), then call `approve_quote`/`decline_quote` as that client. Approving creates the job.                                                                                                                                                          | Insert own `user_id` for a client via PostgREST, approve their quote. | yes                               |
| M-01                      | **Taxes fail on quotes with no client, and the failed save corrupts the line.** `quotes.client_id` became nullable (`quote_client_on_approval.sql:12`) but the tax trigger `compute_quote_line_tax` (`quotes.sql:257`) still inner-joins `clients` → "quote line not found". `quotes.upsertLine` is not transactional, so the line is already saved and its old taxes deleted; retrying "Add line" duplicates it. | Add a taxed line to a quote created from an online request.           | yes                               |
| M-02                      | **Editing a line with an archived tax rate strips all its taxes, then errors.** The form resubmits hidden archived rate ids; the procedure deletes all taxes first, the guard rejects the re-insert. Quote total silently drops.                                                                                                                                                                                  | Archive a tax rate, edit a draft line that uses it.                   | agent                             |
| I-01                      | **Online requests may all fail in production.** With `NODE_ENV=production` (Dockerfile), `hashClientIp` (`portal.ts:148`) requires `X-Real-IP`; `deploy/Caddyfile` is a bare `reverse_proxy` and Caddy doesn't set it. The same gap lets a visitor spoof the header past the rate limit (I-02).                                                                                                                   | Submit the request form behind the repo's Caddy deploy.               | yes (if prod uses this Caddyfile) |
| S-01                      | **Route rosters never follow crew changes.** `route_members` is copied once at route creation (`routing.sql:199`); `move_crew_member` and crew archiving don't touch it, and no UI edits it. New members can't see their routes; former members keep reading published visits (client phone, address, access notes).                                                                                              | Move a worker to another crew, then check routes already created.     | yes                               |
| S-02                      | **"Generate drafts" fails for the whole day if any target crew is disabled.** `generate_draft_routes`/`create_route` check `archived_at` only; `guard_route_crew_active` rejects disabled crews, rolling back everything.                                                                                                                                                                                         | Disable a crew that has an eligible visit, generate drafts.           | yes                               |
| S-03                      | **The optimizer overwrites manual reorders made during a run.** `apply_optimization_results` compares the sorted set of stop ids, not their order.                                                                                                                                                                                                                                                                | Start Optimize, reorder stops before it finishes.                     | yes                               |
| U-01                      | **Quote builder loses unsaved title/message/conditions edits** whenever a line is saved or deleted: `DetailsCard` is keyed on `quote.updated_at` (`QuoteEditor.tsx:148`), which the totals trigger bumps.                                                                                                                                                                                                         | Type in the message, then save a line.                                | yes                               |
| U-02                      | **JobDrawer completion notes and photos are wiped on tab switch** (tab content unmounts).                                                                                                                                                                                                                                                                                                                         | Type notes, switch tab, switch back.                                  | agent                             |
| U-03                      | **Settings drops unsaved Company/Hours/Request-page drafts on tab switch.**                                                                                                                                                                                                                                                                                                                                       | Edit, switch tab, switch back.                                        | agent                             |

## Medium (summary; details in the area files)

- **Money/quotes**: sending while a line save runs can deliver a quote with taxes stripped (M-05); concurrent payments can overpay an invoice, the balance check is TypeScript-only (M-06); a new revision doesn't supersede an approved one, so two prices can be approved (M-07).
- **Scheduling**: racing reschedules can leave a visit on no route (M-08); JobDrawer lists disabled crews and a failed move leaves the date input stale (S-04); cancelled/skipped visits stay on routes, so Jobs-board Optimize always fails (S-05); Performance tab counts only Jobs-drawer assignments (S-06); dispatchers can delete crews/routes directly via RLS, bypassing `delete_crew`/`delete_route` rules (S-07).
- **Lists cut at 1,000 rows** silently (PostgREST `max_rows`): Jobs "All", clients (S-08, U).
- **`orgTimezone` falls back to `America/Edmonton` on a DB error**, and reschedule/reorder then store times hours off (I-03).
- **Lying toasts**: calendar `updateStop` drops workers' notes, always saves completion notes blank, and toasts success even when a reschedule fails (S-10, U); success toasts before the result in client inline edits; every error toast uses the success style (`toast()` defaults to success).
- **Raw zod JSON shown to users**: no tRPC `errorFormatter` (U, I-05).
- **Sign-out doesn't clear the query cache**: the next user on the browser briefly sees the previous user's cached data (U). Verified: no `queryClient.clear()` anywhere.
- **Onboarding** saves only the org name and claims the rest was created, with no sample-data label (confirmed from the audit); Header search only searches demo data.
- Dashboard "last month" revenue window spills into the current month on the 29th–31st (U).
- `/requests` ignores `?id=` and `?new=true` (audit B-23, confirmed).

## Low

See the area files: workers see `default_price_cents` with `workers_see_prices` off (T-04); a few procedures not scoped to the active org (T-05); the dead public `quoteLink` endpoints (T-06, I-08); unbounded integer inputs → 500s (I-06); `setLogo` accepts any https host (I-07); invitation email shows raw role codes (I-09); JobDrawer object URLs never revoked; DST edge in `zonedInstant`; and others.

## Questions that decide how bugs get fixed

Asked of the user; answers will be recorded here.

1. Should dispatchers see money at all, and if not, enforced in RLS too?
2. Does production run behind the repo's `deploy/Caddyfile`?
3. Should staff ever write `client_portal_users` directly?
4. After a quote is approved, block new revisions, or let a sent revision supersede it?
5. Should cancelled/skipped/no-show visits leave their route automatically?
6. Should crew moves update rosters of existing future routes (draft and published)?
7. Should a disabled crew keep stops it already has, or get no new work at all?
8. Can admins create, demote or disable other admins?
9. Quote totals add one-time and recurring lines together ("$500 + $50/week = $550"): intended?
10. Tax on a prospect quote approved by an existing tax-exempt client: drop it?
11. Calendar "notes for the crew": job-level or per-visit; can workers leave notes?
12. Is `terraformaflow.com` (hard-coded in `accept-invite.tsx`) the current production origin?
13. Portal embedding open to any site by default (`frame-ancestors *`): intended?
14. Weather hard-coded to Calgary in °C for every tenant: intended for now?
15. Can staff set a request to `scheduled`/`converted` by hand?
16. Org-wide portal cap (50/hour): hard-refuse, or queue/flag?
17. Recurring jobs: nothing creates them or calls `generate_visits`. Deliberately out of scope?
