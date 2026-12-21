# Request portal cart

- **Slug / branch** `request-portal-cart` / `feat/request-portal-cart`
- **Tier** Full. This changes the public portal, request storage, and quote creation.
- **Status** Implemented
- **Confidence** 95% based on the confirmed checkout and quote workflow and the existing request, portal, and quote implementations.
- **Approval** Review and explicit reply in chat on December 8, 2026.

## Original request

> I would like to tweak the request flow in the request portal. Instead of selecting a single service, customers should be able to add items to their cart and then check out. The request flow should then recognize the multiple items and create quotes with all items in consideration.

## Goal

Customers submit one request with several distinct catalog services and one address. Staff see all requested services and create an editable draft quote with one line per item.

## Decisions

| Question                        | Answer                                                                   |
| ------------------------------- | ------------------------------------------------------------------------ |
| When is the draft created?      | Staff review the submitted request, then create a prefilled draft.       |
| Can customers enter quantities? | One of each service at checkout. Staff can edit quantities in the draft. |
| How is the plan approved?       | Approved in chat on December 8, 2026, after the second audit.            |

## Open questions

None affecting the product outcome. Confirm database tooling and migration parity before applying any migration.

## Assumptions

| Assumption                                                                                                  | User-confirmed?                                                             |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| One service address and the existing contact form for the entire cart                                       | Yes, presented with the confirmed quantity choice                           |
| Cart stays in the current portal view and resets on navigation to another organization or page reload       | No, implementation default                                                  |
| Staff use current catalog defaults when creating a quote, including for archived services already requested | No, implementation default to keep all requested items visible and editable |
| Checkout accepts up to 100 distinct services per request                                                    | No, implementation default to bound payload size                            |

## Design refs

No mock supplied. Use the existing portal cards, palette, checkout dialog, and address fields. Update the public portal and internal Requests sections in `docs/requests/ui.md`.

## Layers touched

Migration, grants and RLS, pgTAP, database docs, generated types, public portal tRPC procedures, trusted portal helper, tRPC requests and quotes, portal route, React components, stories, unit tests, design record and screenshots. Existing middleware and tracing cover the updated entry points. Migrations, trusted server code, tRPC and the route require security review.

## Changes

### Schema

- Add `request_items` with organization, request, service and position. Use tenant-scoped composite foreign keys, request delete cascade, service delete restrict, one row per service per request, unique position per request, and indexes for both foreign keys. Mirror office read access on requests, grant authenticated SELECT only, and restrict creation to trusted checkout. Keep the existing required request service column as the first service for compatibility.
- Add service-role-only `submit_request_cart` using the current submission function for the lead item, contact write and a single rate-limit event. Validate a bounded, nonempty, duplicate-free array without nulls, and lock and validate all selected services for the portal organization and archive status in the same transaction, taking service row locks in service ID order. Insert ordered items in that transaction. Continue supporting old submissions and use the request service as a fallback where there are no item rows.
- Add `create_request_quote_draft` with an explicit organization ID and the existing request and optional source quote IDs. Use an invoker wrapper with an RLS-visible, active-organization request check before calling the existing draft RPC. Seed the resulting draft with a single ordered insert for fresh drafts, preserving current catalog defaults and one quantity per line. Use the legacy service fallback where there are no items. Honor the existing copy path for revisions sourced from another quote. A failed seed rolls back the draft, numbering and request status. Grant execution to authenticated only. Keep the old draft RPC signature and behavior for older app deployments.

### Middleware

Reuse existing staff permission checks, authenticated request client, RLS, active organization scoping, trusted portal client, the online-requests enabled guard, Turnstile, honeypot, and rate-limit handling.

### Procedures

| Entry point          | Input and output                                                                                                                                                                                                      | Access                                                    |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `portal.submit`      | Slug, either ordered `serviceIds` or legacy `serviceId`, and existing checkout fields and abuse controls. Require exactly one of the two shapes. Normalize both into a cart and return the existing success response. | Public tRPC procedure backed by the trusted portal helper |
| `requests.list`      | Existing active org input and request data, plus ordered requested services with legacy fallback                                                                                                                      | Owner, admin, dispatcher                                  |
| `quotes.createDraft` | Existing inputs and output. Use new transactional RPC and remove the old TypeScript seed.                                                                                                                             | Owner, admin, dispatcher                                  |

Client history request entries also return the ordered service names so linked cart requests display every item. Use the same legacy fallback.

### Routes and UI

| Route                | Change and states                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/portal/$orgSlug`   | Add selected state to service cards, a cart count and checkout action. Checkout shows all selected services with remove controls and the existing contact and address form. Handle empty cart, validation, pending, stale catalog, and success listing submitted items. Keep cart and form available on errors. Apply the cart to the shared embed view and update single-service instructions wherever the portal is configured. |
| `/requests`          | Show all selected services in the request list and detail drawer. Search by any requested service. Continue showing historical single-service requests.                                                                                                                                                                                                                                                                           |
| Request quote editor | A fresh draft opens with all requested items and editable lines. Multi-service draft title uses a generic service quote title. Copying a revision preserves its lines and taxes via existing behavior.                                                                                                                                                                                                                            |

### Acceptance criteria

1. Adding two services and checking out submits one request and consumes one rate-limit event.
2. Staff can find and inspect both services, and a fresh draft has both lines with quantity one in cart order.
3. Empty, duplicate, unavailable and wrong-organization selections cannot produce a partial request.
4. A failed draft seed leaves no partial quote. Existing single-service requests and copied quote revisions still work.
5. Staff authorization and active organization filters apply to every request and draft read or write.

## Commits

1. Commit the approved plan, push the branch, and open a draft PR.
2. Add transactional cart checkout and draft prefilling, update the schema docs and regenerate database types. The main agent checks remote migration parity, applies the migration, renames it to the assigned version, and verifies parity before generating types.
3. Wire checkout, request displays, and quote creation to the new data. Implementer adds stories and regression tests.
4. Record running-app verification, design screenshots, review verdicts and implementation status.

## Unhappy paths

- Preserve selected services and contact fields on submission errors. Prevent a second submit while pending. Cross-org or archived services fail the entire checkout and are never silently discarded.
- Existing DB row locking serializes quote revisions. A failed line insert rolls back the whole fresh draft. The checkout RPC inherits the existing per-IP and per-organization transaction locking and rate limits.
- Older app versions can still submit one-service requests and use the legacy quote RPC. The new version understands those requests. Regenerate types only after confirming migration parity. If the required remote database tools are unavailable, surface the blocker before remote writes.

## Out of scope

Payments, customer-entered quantities, multiple addresses in a single cart, automatic quote creation or delivery, and scheduling changes.

## Dependencies not to add

No cart or payment library. Use current React state, UI components and data access.

## Verify command

```sh
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

Use the workflow Definition of done. Add pgTAP coverage for checkout and quote transactions, permissions and tenant isolation. Add application tests for role and active-org scoping and for legacy requests and copied revisions. Use Storybook interactions for add, remove, errors and success. Verify desktop, mobile and compact iframe checkout plus staff draft creation in a dedicated test organization, capture screenshots, and check advisors and migration parity. Apply the repo's reviewer and security gates before merge.

## Audit log

Round 1 identified the legacy tRPC payload and shared embed as rollout requirements. The plan now preserves the old payload at the public endpoint, names the portal enabled guard, and includes the embed in checkout verification.

Round 2 passed. The auditor verified the legacy API contract, quote permissions and revision behavior, tenant scope, rollback, and embed coverage. Adopt the non-blocking lock clarification during implementation: use `FOR SHARE` in service ID order so archive updates wait while legacy request foreign-key checks remain compatible.

### Implementation verification

- Supabase migration `20261209013546_request_portal_cart.sql` was applied after all 47 existing migration names and versions matched `origin/main`. Types were regenerated after confirming the remote added only that migration.
- The security and performance advisors reported no findings for the new cart objects.
- Chromium verified checkout on desktop and in the compact mobile view, then draft creation with both editable line items in the dedicated QA organization.
- The full application verify command passed with 1,172 Vitest tests across 90 files. The cart pgTAP suite passed 15 assertions on the hosted project.
- The broader pgTAP suite is blocked by an existing unscoped fixture lookup in `optimizer_apply_results_test.sql`. It selects routes by date across organizations and fails with duplicate key `r11`. The checkout branch leaves that test unchanged.

### Review

- Round 1 reviewer requested a test that forces quote line seeding to fail. The expanded cart pgTAP suite forces an overflow during quote total calculation, asserts that the quote, line items, status update and number allocation roll back, and then verifies a subsequent draft succeeds.
- Round 2 reviewer confirmed the rollback coverage and found missing assertions for the catalog defaults previously checked by the application test. Cart and legacy draft tests now assert service identity, order, quantity, price, required status, the first configured frequency, and season months. All 15 cart pgTAP assertions passed on the linked project using rolled-back fixtures.
- Round 3 reviewer passed with high confidence at `4b07146`. The full branch review verified checkout and draft transaction behavior, legacy compatibility, active organization scoping, UI and design records, and the restored regression coverage.
- Security passed with high confidence at `4b07146`. The review verified tenant-scoped foreign keys, RLS and RPC grants, staff authorization and quote revision scope, portal abuse controls, and secret handling.
- A fresh run of the unchanged optimizer pgTAP test on the linked project reproduced the duplicate fixture key `r11`. The full database verification gate remains open.

## Scope-change log

None.
