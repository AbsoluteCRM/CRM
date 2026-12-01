See the [design record README](../design/README.md) for the visual system and
screen-spec conventions.

| Screen         | Route               | What it shows                                                    |
| -------------- | ------------------- | ---------------------------------------------------------------- |
| Request portal | `/portal/$orgSlug`  | A business's services; a modal to send a request for one of them |
| Requests       | `/_authed/requests` | Organization requests, quotes, and approved visit scheduling     |

## Internal Requests

**Route**: `/_authed/requests`. Requires an authenticated user with the
`manageRequests` permission in the active organization.

**Layout**: The existing request pipeline counts, search field, and status
filters are retained. The table shows the customer's name and address, service,
submission date and relative time, source, and status. Selecting a row opens a
drawer with contact information, address, service, notes, source, submission
time, and status. The workspace shows quote revisions, an internal note, and
scheduling controls when a request and quote are approved.

**States**:

- Organization context loading: "Loading organization…".
- Organization context error: an error message and a page-reload action.
- No active organization: "No active organization".
- Requests or services loading: "Loading requests…".
- Query error: an error message and a retry action.
- No requests: "No requests yet".
- Search or status filter has no matches: "No matching requests".
- Populated: organization-scoped requests ordered by submission time.
- Users without `manageRequests`: the standard no-access state; neither query
  is enabled.

**Data**: `requests.list` and `services.list`, both queried with the active
organization ID. The server continues to verify membership, permission, RLS,
and organization scoping. Service names are joined for display; a missing
service is shown as "Service unavailable".

**Interactions**: Search matches customer name, address, and service name.
Pipeline stages and Open / Rejected / All filters retain their counts.
Selecting a row opens its details; closing the drawer returns to the list.
Changing organizations remounts the panel, clears its local filters and
selection, and loads the new organization's results.

**Origin**: Replaces the previous demo-request list and workflow drawer with
read-only live data. Request creation and status changes remain deferred.

**Code**: [`src/routes/_authed/requests.tsx`](../../src/routes/_authed/requests.tsx),
[`src/components/requests/RequestsPanel.tsx`](../../src/components/requests/RequestsPanel.tsx),
[`src/integrations/requests/requests.ts`](../../src/integrations/requests/requests.ts).

## Schedule an approved visit

- **Route** `/requests`, in the selected request drawer.
- **Roles** Owner, admin, and dispatcher.
- **Layout** Schedule visit appears beside an approved quote revision and in its quote view. The form shows the requested address, an existing client property selector or the shared new-property address fields, visit date, duration, and an optional arrival window.
- **States** Properties load before the form opens. A save disables the form while pending. Failures keep the fields available for retry. A converted quote links to the job. The linked job number remains visible if the visit is missing. An unscheduled visit can be opened in Jobs and needs a date before it can be routed.
- **Interactions** Confirm the property and local date, then schedule the one-time visit. The returned date and visit open the available jobs pool in Route Builder. A manually entered property can be assigned to a route before a map location is added.
- **Data** `quotes.listForRequest`, `properties.list`, `requests.scheduleVisit`, and `requests.linkedJob`.
- **Origin** Built without a mock from the [approved request dispatch plan](../plans/approved-request-dispatch.md).
- **Code** `src/components/requests/RequestWorkspace.tsx`, `RequestDetail.tsx`, and `ScheduleVisitForm.tsx`.
<img src="shots/schedule-approved-visit-desktop.png" alt="Schedule visit form with the service property, date, duration and arrival window" width="620">

<img src="shots/schedule-approved-visit-phone.png" alt="The schedule visit date, duration and arrival window fields stacked on a phone" width="300">

## Request portal

<img src="shots/portal-desktop.png" alt="Portal page for Test Organization with two service cards showing price, duration, frequency and season bar" width="620">
<img src="shots/portal-desktop-modal-errors.png" alt="Request modal with name, email, phone, address and notes fields and an email validation hint" width="620">
<img src="shots/portal-phone.png" alt="Portal on a phone with the service cards stacked" width="300">
<img src="shots/portal-desktop-not-found.png" alt="Not-found state for an unknown organization link" width="620">

**Route**: `/portal/$orgSlug`. Public, outside `_authed`, with no app chrome.

**Roles**: Anyone with the link. No sign-in. Staff see the submitted request on
the internal Requests page (owner, admin and dispatcher; not workers).

**Layout**: A header with the logo, the organization name and a prompt, then a
responsive grid (1, 2, 3 columns) of cards that match the internal Services
page: a colored icon tile, an "Available now" or "Off-season" badge, price and
unit, duration, frequency badges, the season label with the 12-month season
bar, and a full-width "Request this service" button. Internal fields such as
equipment are never shown.

**States**:

- Loading: "Loading…".
- Unknown organization: "We couldn't find that page".
- Other error: "Something went wrong", reload hint.
- No services: "No services available yet".
- Populated: cards as above. Off-season services can still be requested.

**Interactions**:

- "Request this service" opens a modal titled with the service name and price.
- The modal asks for name, email, phone (optional), service address and notes
  (optional). The service defines its own frequencies, so visitors are not
  asked for one.
- Send validates name, email and address, then submits. Errors from the server
  (rate limit, service no longer available) show inside the modal.
- Success replaces the form with a confirmation naming the service and email.
- A hidden "Website" field is a honeypot; filled values are rejected.

**Data**: `portal.get` (public) and `portal.submit` (public, rate limited to 5
per IP and 50 per organization per hour). Both run through the trusted
service-role helpers; see [requests tables](../database/tables/requests.md).

**Origin**: Built without a mock, reusing the Services page card styling.

**Code**: [`src/routes/portal/$orgSlug.tsx`](../../src/routes/portal/$orgSlug.tsx),
[`src/components/portal/RequestModal.tsx`](../../src/components/portal/RequestModal.tsx),
[`src/server/trusted/portal.ts`](../../src/server/trusted/portal.ts).

## Monthly service pricing

Portal service cards and request-modal price subtitles display “per month”
for the `monthly` unit, replacing the former “per job” option. Monthly
services remain available to internal Requests and its quote workflow; the
internal request list does not add a pricing-unit column. Pricing units are
independent of the service's offered visit frequencies.
