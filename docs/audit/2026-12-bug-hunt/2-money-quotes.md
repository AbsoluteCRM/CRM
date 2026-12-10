# Money and quotes

## Summary

- **Taxes can't be added to a prospect quote, and the failed save still changes the line.** Most quotes now start without a client (online requests), and the DB tax trigger inner-joins `clients`, so every tax insert on such a quote fails. Because `quotes.upsertLine` is not transactional, the line has already been saved (or inserted) and its old taxes deleted before the error (M-01).
- **Editing any draft line that carries an archived tax rate deletes all of that line's taxes and then errors.** The editor hides archived rates but still resubmits their ids (M-02). This and M-01 are concrete partial-failure states for audit A-14. A send racing an in-flight `upsertLine` can also deliver a quote whose taxes were stripped (M-05).
- **Revenue gating is UI-only and incomplete.** The incidental audit bug is confirmed on both sides. `clientHistory.history` and `summaries` return every money figure to dispatchers, and the timeline renders payment amounts ungated. The Jobs board also sends invoice balances to dispatchers, and JobDrawer shows "$X due" to them (M-03, M-04).
- **Recording a payment has no DB overpayment guard.** The balance check is a TS read-then-insert, so two concurrent recordings can overpay an invoice (M-06).
- **An approved quote is not superseded when a new revision is sent.** The client can end up with two approved quotes at different prices, and staff can schedule the stale one (M-07).

## Bugs

### M-01 Tax trigger rejects every tax on a quote with no client; upsertLine leaves the line half-saved

- Severity: critical (money computed wrong / core flow fails; partial write)
- Where:
  - supabase/migrations/20261002014522_quotes.sql:248-276 (`private.compute_quote_line_tax`, never redefined)
  - supabase/migrations/20261029170000_quote_client_on_approval.sql:12, 89-160 (client_id nullable; drafts from requests have no client)
  - src/integrations/trpc/quotes.ts:339-401 (`upsertLine` sequence)
- Trigger:
  1. Owner, admin or dispatcher opens a quote built from a public online request (no client linked yet, so `quotes.client_id` is null). The org has at least one tax rate (rows can be inserted through the API by owner/admin).
  2. Add line → tick a tax → "Add line" (or edit an existing line and tick a tax).
- Expected / Actual:
  - Expected: the line is saved with its tax, and totals include the tax.
  - Actual, new line: the line is inserted, then the tax insert fails with "quote line not found" (23503, shown as BAD_REQUEST in the editor). The line exists with no tax, and the form stays open with the error. Clicking "Add line" again inserts a duplicate line, again without tax.
  - Actual, existing line: the field changes are committed and the old taxes deleted, then the error appears. The editor says "That didn't save", but it partly did.
- Evidence:
  - `select l.amount_cents, c.tax_exempt into line_amount, exempt from quote_line_items l join quotes q ... join public.clients c on c.organization_id = q.organization_id and c.id = q.client_id ...; if not found then raise exception 'quote line not found' using errcode = '23503'`
  - With `q.client_id` null, the inner join yields no row.
  - `create_quote_draft` inserts `r.client_id`, which is null for a portal request.
  - The only pgTAP tax test (audit_regressions_test.sql:136-147) uses a quote with a client.
  - upsertLine runs update/insert, then `delete` taxes, then `insert` taxes as separate PostgREST calls.
- Fix direction:
  - Make the join to `clients` a left join (exempt = coalesce(c.tax_exempt, false)), and do the whole upsert in one `upsert_quote_line(...)` SQL function (A-14).
  - Downstream: decide what happens when approval links the prospect to an existing **tax-exempt** client while the quote carries tax. Today `job_from_quote` would copy the taxes to job lines; invoices drop them for exempt clients, so the approved total and the invoice would disagree.
- Confidence: high (SQL read; no later migration touches the function)

### M-02 Editing a line with an archived tax rate strips all its taxes, then fails

- Severity: high (money recorded wrong + misleading error)
- Where:
  - src/components/quotes/QuoteEditor.tsx:513-515, 663-681 (taxIds seeded from the line; pills only for non-archived rates)
  - src/integrations/trpc/quotes.ts:185-194 (`taxRates` filters `archived_at is null`), 379-401
  - supabase/migrations/20261002014411_catalog_tax.sql:75-90 (`guard_tax_rate_usable` rejects archived rates for `authenticated`)
- Trigger:
  1. A draft line has rate X. This includes drafts made with "New revision", whose copy runs as definer and carries archived rates over.
  2. Owner/admin archives rate X.
  3. Staff edits anything on that line (e.g. quantity) and saves.
- Expected / Actual:
  - Expected: either X is kept, or the user is told it was dropped.
  - Actual:
    1. The line fields update.
    2. All of the line's tax rows are deleted.
    3. Re-inserting `[X, ...]` fails 23514 "this tax rate is archived", and the other, still-valid rates in the same batch insert are lost too.
    4. The user sees the error. The line now has zero tax, the quote total dropped, and X is invisible in the form, so the user can't see what happened.
- Evidence: `taxIds` is initialised from `line.quote_line_item_taxes.map(t => t.tax_rate_id)`, but the CheckPills render only `taxRates` (non-archived), so the archived id is sent silently. The `delete` runs before the `insert`.
- Fix direction: do it transactionally in SQL, keeping existing archived links (only new links are guarded). In the UI, show archived rates already on the line.
- Confidence: high

### M-03 viewRevenue not enforced server-side in client history; timeline shows payment amounts

- Severity: high (role sees what it shouldn't)
- Where:
  - src/integrations/trpc/client-history.ts:12, 63-111, 114-279 (`manageClients` gate; dispatcher has it)
  - src/routes/_authed/clients.tsx:1300-1306 (timeline `sub: money(p.amountCents)` ungated)
- Trigger: a dispatcher opens a client → Timeline tab. Separately, the dispatcher calls `clientHistory.summaries` / `history` directly, or reads the response in devtools.
- Expected / Actual:
  - Expected: dispatchers (not `viewRevenue`) see no money, as on the rest of the page.
  - Actual: the timeline lists "Payment received · INV-x" with the amount. Both procedures return `lifetimeCents`, `balanceCents`, invoice `totalCents`/`balanceCents`, visit `priceCents` and payment `amountCents` to dispatchers.
- Evidence: `can.viewRevenue = owner || admin` and `manageClients = r !== 'worker'`. The UI gates only lines 232/237/387/622/635/1087/1140/1146. `services.usage` shows the intended pattern: it nulls revenue with `can.viewRevenue(ctx.role)`.
- Fix direction:
  - Null or omit money fields server-side when `!can.viewRevenue(ctx.role)`, and gate the timeline amount.
  - Note: RLS (invoices_payments.sql:851-905) lets dispatchers SELECT invoices and payments directly, so a hard boundary also needs RLS changes (see Questions).
- Confidence: high

### M-04 Jobs board and JobDrawer show invoice balance to dispatchers

- Severity: med
- Where: src/integrations/trpc/jobs.ts:136-145 (`invoice.balanceCents` not gated by `showPrices`); src/components/crm/JobDrawer.tsx:193-202
- Trigger: a dispatcher opens a completed, invoiced visit on the Jobs board.
- Expected / Actual: `priceCents` is nulled for non-revenue roles, but the drawer badge reads "INV-12 · $340.00 due".
- Evidence: `priceCents: showPrices ? ... : null` sits next to an unconditional `balanceCents: invoice.balance_cents ?? invoice.total_cents ?? 0`.
- Fix direction: null `balanceCents` when `!showPrices`; the badge shows "Due".
- Confidence: high

### M-05 Send racing an in-flight upsertLine delivers a quote with taxes stripped

- Severity: med (race; money wrong on a sent quote)
- Where: src/integrations/trpc/quotes.ts:379-401; send_quote (20261106150625:5-78)
- Trigger:
  1. Staff A saves a taxed line (the update, then the tax delete commit).
  2. Before A's tax insert runs, staff B (or A in another tab) clicks Send. `send_quote` locks the draft and commits status `sent`.
  3. A's tax insert hits `guard_quote_tax_edit`, which raises 55000.
- Expected / Actual: expected the old or the new taxed state. Actual: the client receives a quote whose total excludes tax, and lines are now locked.
- Evidence: each step of upsertLine is its own transaction; the guard runs per statement.
- Fix direction: same single SQL function as M-01 and M-02 (locks the quote once).
- Confidence: med (needs timing; the logic is clear)

### M-06 Concurrent payment recording can overpay an invoice

- Severity: med (money recorded wrong, needs concurrency)
- Where: src/integrations/trpc/client-history.ts:292-326; invoices_payments.sql:546-560 (`guard_payment_invoice` checks only status), 582-600
- Trigger: two admins (or a double-submit from two tabs) record a $100 payment on an invoice with a $100 balance at the same time.
- Expected / Actual: expected the second payment rejected. Actual: both reads see balance 100 and both inserts succeed. `amount_paid` becomes 200, `balance_cents` -100, status `paid`, and client lifetime value is inflated.
- Evidence: the balance check is in TS before the insert. No DB trigger compares `amount_paid` with the total; `recalc_invoice_paid` only serializes the recompute.
- Fix direction: an SQL `record_payment` function that locks the invoice and checks the balance (or a check in the after-trigger that raises when amount_paid > total for manual payments). Stripe overpayments may need to stay allowed.
- Confidence: high on the missing guard, med on reachability (the modal disables while pending, so this needs two tabs or two users)

### M-07 Sending a new revision does not supersede an approved one: two approved quotes per request

- Severity: med
- Where:
  - src/components/requests/RequestDetail.tsx:43, 56-66 ("New revision" allowed unless the request is converted or rejected)
  - send_quote (20261106150625:55-66) expires only `sent` siblings
  - portal_token_approve (20261029170000:378-409) has no sibling check
- Trigger:
  1. The client approves rev 1 ($1,000), so the request is `approved`.
  2. Staff clicks "New revision", changes the price to $1,200, and sends.
  3. The client approves rev 2.
- Expected / Actual:
  - Expected ("A new revision replaces the previous one once it is sent"): rev 1 is no longer actionable.
  - Actual: both quotes are `approved`, and "Schedule visit" appears on both (RequestDetail.tsx:96-99). Staff can schedule rev 1 at the old price. `schedule_approved_request` then marks the request converted and blocks the other.
- Evidence: the send_quote update is limited to `status = 'sent' and id <> q.id`, and the approve path has no check for an existing approved revision.
- Fix direction: block new revisions or sends once a revision is approved, or have send_quote supersede the approved one (needs a status transition approved→expired, which the trigger currently forbids). This is a product call (Questions).
- Confidence: high

### M-08 Moving a visit to another crew or date can silently unassign it

- Severity: med (lost assignment; A-14)
- Where: src/integrations/trpc/jobs.ts:333-392 (addStop), 597-642 (reschedule), 645-693 (assignCrew); routing.sql:234 (`unique (organization_id, route_id, sequence)`)
- Trigger: two dispatchers each add a visit to the same crew/date at once (assignCrew or a date-changing reschedule). Both read the same last sequence, and the second insert fails 23505.
- Expected / Actual:
  - Expected: both visits are on the route, or the failed one keeps its old assignment.
  - Actual: for the failed call, the old stop was already deleted (assignCrew) or removed by the reschedule trigger after the visit's date committed. The visit is now on no route, and the user sees "That conflicts with existing data".
  - Retrying reschedule with the same date does nothing: `moved` is false and `stop` is null, so the visit stays unassigned.
  - Route creation has the same race (`unique (crew_id, route_date)`). A failure between the route insert and the "published" update leaves a draft route the crew can't see.
- Evidence: separate PostgREST calls; `sequence: (last.data[0]?.sequence ?? 0) + 1`.
- Fix direction: an SQL function per jobs-board mutation (A-14).
- Confidence: med (needs timing)

### M-09 Quantity precision mismatch: zod accepts values the DB rounds or rejects

- Severity: low
- Where: src/integrations/trpc/quotes.ts:311; quotes.sql:123 (`numeric(10,2) check (quantity > 0)`); QuoteEditor.tsx:517-526
- Trigger: enter quantity `0.004` → the DB rounds it to 0.00 → the check fails → a generic "Some of the values are not valid" error. `1.005` is silently stored as 1.01 (amount computed on 1.01).
- Expected / Actual: expected validation at 2 decimals with a clear message. Actual: a generic error, or a silently changed quantity.
- Fix direction: zod `multipleOf(0.01)`, or round in the UI.
- Confidence: high

## Audit incidental bugs: confirmed / refuted

- **Client timeline shows payment amounts without `viewRevenue`; server returns them to any caller:** CONFIRMED on both sides (M-03). Also extended: `summaries`, invoice totals and visit prices in `history`, and Jobs board invoice balances (M-04). Note that RLS itself grants dispatchers SELECT on invoices and payments.
- **A-14 non-transactional multi-step writes:** CONFIRMED, with concrete failure states.
  - `quotes.upsertLine`: M-01 (always reachable for prospect quotes), M-02 (archived tax), M-05 (send race).
  - `jobs.ts` addStop/assignCrew/reschedule: M-08.
  - The `reorderRoute` 1000+ leftover state matches the audit; not re-traced beyond reading the code.

## Unresolved

- Whether any org has tax rates today. There is no UI to create them (grep finds only the `quotes.taxRates` read), so M-01 and M-02 surface only once rates exist through the API or SQL. To settle: `select organization_id, count(*) from tax_rates group by 1;`.
- To confirm M-01 on a DB, as an office user:
  1. `select create_request_quote_draft(<org>, <request without client>)`.
  2. Insert a line.
  3. `insert into quote_line_item_taxes(organization_id, line_item_id, tax_rate_id) values (...)`.
  4. Expect `23503 quote line not found`.
- `approve_quote` (portal-user RPC) still lets a portal user select optional lines, which raises the total above what was sent. The docs say this is intended ("only guarded approval RPCs can subsequently select"). Not counted as a bug.

## Questions for the user (intended behavior)

1. Should `viewRevenue` be a hard data boundary, enforced in RLS? Today dispatchers can read invoices and payments directly under RLS, so server-side nulling would be cosmetic against a direct PostgREST caller.
2. Should dispatchers see quote totals at all? They build quotes (`manageRequests`), so it's probably yes, but it is inconsistent with hiding revenue elsewhere.
3. Quote totals add one-time and recurring lines together, e.g. $500 one-time plus $50 weekly shows a "Total $550". Is a per-frequency breakdown intended?
4. After a quote is approved, should "New revision" be blocked, or should sending it supersede the approved revision (M-07)?
5. If a prospect quote with tax is approved and links to an existing tax-exempt client, should the tax be dropped at approval?

## Flows traced

- quotes router: get, createDraft (create_request_quote_draft → create_quote_draft), update, upsertLine, deleteLine, send/retryDelivery (send_quote, rotate_quote_token, sendQuoteEmail, recordQuoteDelivery), pullBack, taxRates, messages (read only).
- SQL: quote_before_update (3 versions), guard_quote_line_edit, guard_quote_tax_edit, compute_quote_line_tax, recalc_quote_totals and statement triggers, guard_tax_rate_usable, send_quote (final), resolve_quote_token, portal_token_get_quote (final), portal_token_approve (final, client_for_request), portal_token_decline, approve_quote/decline_quote, expire_quotes cron, job_from_quote (final), schedule_approved_request, sync_request_status.
- Public page: /q/$token → public.functions → quote-public → trusted/quotes → PublicQuote (approve/decline double-submit is handled by the token re-check under lock).
- Quote email: link built from SERVER_URL and the token; no amounts in the email; the validUntil string is passed raw. No bug found.
- Invoices/payments SQL: invoice_before_update, child edit guards, tax snapshot, recalc_invoice_totals/paid, guard_payment_invoice, guard_payment_update (pending and void fixes), create_invoice_for_visits, RLS.
- client-history: summaries, history, recordPayment; clients.tsx money rendering (list, header, invoices tab, PaymentModal, timeline).
- jobs.ts: board price/invoice gating, addStop, assignCrew, reschedule, reorderRoute.
- services.ts usage: revenue gated correctly.
