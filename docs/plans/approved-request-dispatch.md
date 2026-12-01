# Approved request dispatch

- **Slug / branch** `approved-request-dispatch` / `feat/approved-request-dispatch`
- **Tier** Full, spanning database, procedures, and two existing screens.
- **Status** Implemented
- **Confidence** 95%. The user agreed to the proposed scheduling and routing flow. Existing query, conversion, visit creation, and worker visibility contracts anchor the design.
- **Plan file** `docs/plans/approved-request-dispatch.md`

## Original request

> At this point we can receive requests, create quotes and send those quotes to the client. The client can view it in a private screen and accept. I need a process for when it has been approved for it to be dispatched.

> Right now it moves into accepted in the requests page. I just don't have a mechanism to add it to a route. Please view the requests page, and the route builder pages and their logic flow to determine the best course of action.

> Let's build it like this

## Goal and decisions

Use Requests → Approved as the intake queue. Staff confirm a property and schedule a one-time visit from the approved quote. The saved visit opens in the existing Route Builder pool for that date and can be added manually or through service areas. Publish makes the finished route visible to its crew. Interpret the user's agreement as including the recommended Publish action. No other material open questions. Use existing UI controls and the existing property editor where practical. No mock was supplied.

## Changes

### Database and middleware

- Add the `approved_request_dispatch` migration under `supabase/migrations/`. Add an invoker RPC `schedule_approved_request` with organization, request, quote, property selection or validated new property details, date, duration, and optional window start and length. Reuse the existing property field and geocoding conventions. Insert a new property inside the same transaction when needed. Use an empty search path and explicit office-role membership and grants. Enforce quote/request/client/property relationships and approved status at the database boundary. Derive the job title and client server-side. Reuse existing job triggers to copy accepted items, convert quote and request, and create the visit on the selected date. Return the job, visit and persisted date. On a repeat after rescheduling, use the current visit date, and if the visit is missing or unscheduled, return the linked job with a recovery message in Requests. Lock the selected quote and then its request, matching the send and conversion order. After both locks, return the existing job and visit for a retry of the winning quote. Reject a different approved revision once the request is converted, before inserting a property. Verify both the same-quote retry and concurrent competing revisions. Reject accepted recurring line items with a clear message in this one-time workflow so recurring commitments cannot silently become one-time work.
- Add an invoker RPC `publish_route` taking organization and route. Use the same route row lock as the builder's edits, require a nonempty draft or optimized route, and transition to published using the existing timestamp trigger. Treat an already-published route as success. Reuse office role RLS and revoke execution from public, anon and service_role.
- Keep the private quote link usable after conversion. Permit converted in the existing quote read and conversation paths while keeping the public view's accepted status and keeping approve and decline restricted to sent. Extend the staff composer in RequestWorkspace and the staff post RPC to converted status. Preserve token expiry, history and trusted RPC boundaries. Test customer-to-staff and staff-to-customer messages before and after dispatch. Review the signed-in quote reader for compatible display of converted quotes.
- Use the existing authenticated active-organization procedures and per-request client. Update relevant table docs and RLS notes, and regenerate types with `pnpm db:types` after reconciling migration history.

### Procedures and UI

Add the procedures in `src/integrations/trpc/requests.ts` and `src/integrations/trpc/routes.ts`.

| Procedure                | Input                                                                      | Output                    | Roles                    |
| ------------------------ | -------------------------------------------------------------------------- | ------------------------- | ------------------------ |
| `requests.scheduleVisit` | Validated IDs, property choice, date, duration and optional arrival window | Job ID, visit ID and date | Owner, admin, dispatcher |
| `routes.publish`         | Route ID                                                                   | Published route ID        | Owner, admin, dispatcher |

- In `src/routes/_authed/requests.tsx` and `src/components/requests/`, update RequestWorkspace and RequestDetail with Schedule visit on the approved quote, confirmation fields, pending and retry states, and a linked job action after conversion. Invalidate relevant request, quote, job and route data after success.
- In `src/routes/_authed/route-builder.tsx`, `src/components/route-builder/`, and `src/integrations/routes/routes.ts`, add optional validated date and visit identifiers to the Route Builder route search. Use its date state and live pool, focus the new available visit after load, and clear the highlight when changing date. A missing or already-routed visit leaves the board usable. Add a confirmed Publish action to nonempty editable route cards, with failure feedback and board refresh. Keep road distance, duration and polyline available on published routes with optimization results. Retain stale-result feedback when stops changed since optimization. Include the publication timestamp in the stale check so publication alone does not mark results stale, and verify optimization, publication and subsequent edits.
- Record shipped screens and screenshots in the Requests, Quotes and Route Builder design records and document the user decision in the design decisions log. Add stories and procedure tests. Security-gated paths include migrations, tRPC, routes, trusted quote handling if needed, and RLS docs.

### Acceptance criteria and unhappy paths

- An already-approved request, including one with only a free-text address, can produce one scheduled visit with the accepted line items. Invalid property or date, expired session, cross-tenant IDs and disallowed roles cannot create records. A failed transaction leaves the request approved. A repeated submission opens the existing visit.
- The displayed date matches the organization-local visit date. Dispatchers can add the visit with existing routing controls. A property saved without coordinates can still be routed manually. Service-area assignment requires a location, which dispatchers can add using the existing property location link from Route Builder. Failed publishing leaves the route editable. Successful publishing locks the route in Route Builder and rostered workers see it via the existing worker flow. Existing Jobs and Calendar editing behavior continues. Test publication against concurrent Route Builder stop edits and optimization, and confirm routes for other organizations remain inaccessible.
- The client's existing link still shows acceptance after scheduling, with the same expiry and conversation behavior.

## Commits

1. Record the approved dispatch plan (main agent, then open the draft PR).
2. Add scheduling and publishing RPCs, database tests and docs (main agent, reconcile and apply migration per repository workflow).
3. Regenerate database types (main agent).
4. Connect Requests and Route Builder to dispatch, including procedure tests, stories and design record (implementer).

## Out of scope

Recurring series, automatic customer reminders, new crew notifications, adding stops to locked routes, and new routing algorithms.

## Dependencies not to add

None needed.

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

Run the repository Definition of done. Include pgTAP coverage of data integrity and roles, Supabase advisors, dedicated-org procedure tests for cross-tenant and active-org behavior, and a running-app walkthrough from an existing approved quote to a rostered worker's published route. Capture screenshots during that walkthrough.

### Implementation verification

- On the running app with the seeded QA account, scheduled a one-time visit from an approved request without a property, added it to a new crew route, and published it. The worker-scoped routes and stops RPCs returned the published route and visit for its QA worker.
- All 16 pgTAP files passed in disposable Supabase Postgres. The hosted quote request, route builder, and conversation suites also passed. Hosted migration history matches the feature branch. `clear_time_off` was already installed with matching definition and grants, so its existing version was recorded in migration history.
- The hosted advisors reported no dispatch-related performance finding or new function exposure. The existing authenticated definer finding for `post_quote_message` has the same grants and tenant checks.
- The pinned Supabase CLI applied the migration and generated types because the Supabase MCP was unavailable in this session.

## Audit log

### Round 3

Pass, high confidence. Verified the existing missing-location recovery link in DraftRoutesPanel, the request lock, conversation continuity, route edit scope, retained optimization results, and crew visibility. Note the one-time limit at approval. During verification, check stale results for edits both before and after publishing. An empty crew roster was noted as a pre-existing visibility edge case.

### Round 2

Needs changes, high confidence. Scoped the edit lock to Route Builder and its optimizer, added preservation of optimized drive information after publication, and specified retries after rescheduling or visit removal.

### Round 1

Needs changes, high confidence. The plan now locks the request before evaluating conversion eligibility across revisions and includes the staff composer in the conversation continuity changes. Adopted notes on file paths and addresses without coordinates.

### Review round 1

Needs changes, medium confidence. Embedded descriptive shots in Requests, Quotes, and Route Builder and recaptured desktop and phone layouts at device scale factor 2.

The three requested concurrency checks passed with two overlapping PostgreSQL sessions in the disposable Supabase database. In each check the first transaction completed its statement and held its transaction lock while the second started. The competing approved revision waited and was rejected after the first revision converted the request, leaving one job. In the two route checks, publication committed while the competing operation waited. Stop removal then rejected the published route, and optimizer write-back reported `not_editable`.

### Final feature and security reviews

- Feature review passed with high confidence. Verified the approved request handoff, routing, publishing, quote continuity, screenshot embeds, and concurrency evidence.
- Security review passed with high confidence. Verified active-organization and role boundaries, invoker RPC grants, transaction locks, worker roster visibility, and token scope after conversion. The existing `post_quote_message` authenticated definer finding remains covered by its office-role check.
- The Route Builder design record retains historical notes about earlier releases.

## Scope-change log

None.
