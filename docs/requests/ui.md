See the [design record README](../design/README.md) for the visual system and
screen-spec conventions.

| Screen         | Route               | What it shows                                                |
| -------------- | ------------------- | ------------------------------------------------------------ |
| Request portal | `/portal/$orgSlug`  | A business's service catalog, cart, and checkout             |
| Requests       | `/_authed/requests` | Organization requests, quotes, and approved visit scheduling |

## Internal Requests

**Route**: `/_authed/requests`. Requires an authenticated user with the
`manageRequests` permission in the active organization.

**Layout**: The existing request pipeline counts, search field, and status
filters are retained. The table shows the customer's name and address, requested services in cart order,
submission date and relative time, source, and status. Selecting a row opens a
drawer with contact information, address, all requested services, notes, source, submission
time, and status. The workspace shows quote revisions, an internal note, and
scheduling controls when a request and quote are approved.

**States**:

- Organization context loading: "Loading organization…".
- Organization context error: an error message and a page-reload action.
- No active organization: "No active organization".
- Requests loading: "Loading requests…".
- Query error: an error message and a retry action.
- No requests: "No requests yet".
- Search or status filter has no matches: "No matching requests".
- Populated: organization-scoped requests ordered by submission time.
- Users without `manageRequests`: the standard no-access state.

**Data** uses `requests.list` with the active organization ID. The server
checks membership and permission and reads the requested services under RLS.
Older requests display their original service. The client history also lists
all requested services for linked requests.

**Interactions**: Search matches customer name, address, and any requested service name.
Pipeline stages and Open / Rejected / All filters retain their counts.
Selecting a row opens its details; closing the drawer returns to the list.
Changing organizations remounts the panel, clears its local filters and
selection, and loads the new organization's results.

**Quote drafts** open from **Build quote** with one editable line per requested
service in cart order. Each line starts at quantity one with the service’s
current catalog defaults. Multi-service drafts start with the title “Service
quote.” **New revision** copies the source quote’s lines and taxes.

**Origin** comes from the [approved request portal cart plan](../plans/archive/request-portal-cart.md).

**Code**: [`src/routes/_authed/requests.tsx`](../../src/routes/_authed/requests.tsx),
[`src/components/requests/RequestsPanel.tsx`](../../src/components/requests/RequestsPanel.tsx),
[`src/integrations/requests/requests.ts`](../../src/integrations/requests/requests.ts).

<img src="shots/portal-cart-draft-quote.png" alt="Staff quote editor with both services from the cart" width="620">

## Schedule an approved visit

- **Route** `/requests`, in the selected request drawer.
- **Roles** Owner, admin, and dispatcher.
- **Layout** Schedule visit appears beside an approved quote revision and in its quote view. The form shows the requested address, an existing client property selector or the shared new-property address fields, visit date, duration, and an optional arrival window.
- **States** Properties load before the form opens. A save disables the form while pending. Failures keep the fields available for retry. A converted quote links to the job. The linked job number remains visible if the visit is missing. An unscheduled visit can be opened in Jobs and needs a date before it can be routed.
- **Interactions** Confirm the property and local date, then schedule the one-time visit. The returned date and visit open the available jobs pool in Route Builder. A manually entered property can be assigned to a route before a map location is added.
- **Data** `quotes.listForRequest`, `properties.list`, `requests.scheduleVisit`, and `requests.linkedJob`.
- **Origin** Built without a mock from the [approved request dispatch plan](../plans/archive/approved-request-dispatch.md).
- **Code** `src/components/requests/RequestWorkspace.tsx`, `RequestDetail.tsx`, and `ScheduleVisitForm.tsx`.
<img src="shots/schedule-approved-visit-desktop.png" alt="Schedule visit form with the service property, date, duration and arrival window" width="620">

<img src="shots/schedule-approved-visit-phone.png" alt="The schedule visit date, duration and arrival window fields stacked on a phone" width="300">

## Request portal

<img src="shots/portal-cart-checkout.png" alt="Checkout with two selected services and a single contact and service address form" width="620">
<img src="shots/portal-cart-embed-phone.png" alt="Checkout in the compact portal view on a phone" width="300">

<img src="shots/portal-desktop-not-found.png" alt="Not-found state for an unknown organization link" width="620">

**Route**: `/portal/$orgSlug`. Public, outside `_authed`, with no app chrome.

**Roles**: Anyone with the link. No sign-in. Staff see the submitted request on
the internal Requests page (owner, admin and dispatcher; not workers).

**Layout** uses the company’s palette and service list. Each service shows its
description, frequency, duration, season, and price where available. A sticky
cart bar shows the count and Checkout action. The compact embed shares the
catalog and checkout with a smaller page header.

<img src="shots/portal-service-frequency.png" alt="Portal catalog showing weekly service and a monthly price" width="620">

**States**

- Loading, unknown organization, and portal loading errors use the existing
  page states.
- A paused portal shows contact options. An empty catalog explains that the
  business has no published services.
- An empty cart disables checkout. Customers can select up to 100 distinct
  services, including off-season services.
- Checkout marks services that are no longer in the catalog and disables
  submission while they remain in the cart.
- Server errors appear inside checkout and preserve selected services and
  contact details.

**Interactions**

- Add services from the catalog and open Checkout. Remove services from the
  catalog or the checkout summary.
- Enter one name, email, phone (optional), service address, and notes
  (optional) for the entire request.
- Send request validates the form and prevents repeated submission while
  pending. The existing honeypot, Turnstile, and rate limits remain in use.
- Confirmation lists all submitted services and the contact email. Done
  clears the cart. Changing organizations or reloading resets the cart.

**Data**: `portal.get` (public) and `portal.submit` (public, rate limited to 5
per IP and 50 per organization per hour). Both run through the trusted
service-role helpers; see [requests tables](../database/tables/requests.md).

**Origin** comes from the [approved request portal cart plan](../plans/archive/request-portal-cart.md). It reuses the existing portal styling and address form.

**Code**: [`src/routes/portal/$orgSlug.tsx`](../../src/routes/portal/$orgSlug.tsx),
[`src/components/portal/RequestModal.tsx`](../../src/components/portal/RequestModal.tsx),
[`src/server/trusted/portal.ts`](../../src/server/trusted/portal.ts).

## Monthly service pricing

Portal service cards display “per month”
for the `monthly` unit, replacing the former “per job” option. Monthly
services remain available to internal Requests and its quote workflow; the
internal request list does not add a pricing-unit column. Pricing units are
independent of the service's visit frequency.

## Linking to a request

`/requests?id=<request id>` opens that request's drawer. If the default "Open"
filter would hide it (for example a rejected or converted request), the list
switches to "All". Links from the header search and the notification menu use this. Closing
the drawer clears the id from the URL, so picking the same request again
reopens it. The dashboard's Requests links open the list without an id.

## Header search

The header search box is backed by the company's real clients and requests and
links to them (`/clients?id=` and `/requests?id=`). It is shown only to roles
that can manage clients or requests, its lists load when the box is first
focused, and its placeholder no longer mentions jobs. Workers do not see it.

**Code**: `src/routes/_authed/requests.tsx`,
`src/components/requests/RequestsPanel.tsx`,
`src/components/layout/Header.tsx`, `src/components/layout/global-search.ts`.

## As-needed catalog services

The request portal labels catalog services with **As needed** when their work
depends on a dispatcher deciding when service is required. Customers can still
select the service using the existing request workflow.
