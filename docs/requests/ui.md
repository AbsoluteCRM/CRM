See the [design record README](../design/README.md) for the visual system and
screen-spec conventions.

| Screen                 | Route                | What it shows                                                |
| ---------------------- | -------------------- | ------------------------------------------------------------ |
| Request portal         | `/portal/$orgSlug`   | A business's service catalog, cart, and checkout             |
| Requests               | `/_authed/requests`  | Organization requests, quotes, and approved visit scheduling |
| Email alerts           | `/requests`          | Your own switch for new request emails                       |
| Request alert email    | email                | New online requests, without customer details                |
| Opening the email link | `/requests?org=&id=` | The request, sign-in, or not a member                        |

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

## Email alerts

Built from the [request alerts plan](../plans/archive/request-alerts.md). Each
person decides here whether they get an email about new online requests.

- **Route**: `/requests`, right of the page title, and under it on a phone.
- **Roles**: owner, manager and dispatcher, each for themselves. Contractors
  can't open Requests.
- **Layout**: a bordered pill with a mail icon, "Email me new requests" and a
  `Toggle`.
- **States**: while the setting loads, nothing shows. The rest are below.
- **Interactions**: clicking anywhere on the pill changes the switch and saves.
- **Data**: reads `requests.alertSettings`. The switch sends
  `requests.setAlerts` with `enabled`.
- **Origin**: the `Requests*` boards in [docs/design/boards](../design/boards).
- **Code**: [`EmailAlertsSwitch`](../../src/components/requests/EmailAlertsSwitch.tsx)
  on [`/requests`](../../src/routes/_authed/requests.tsx). Shots named
  `*-mock.png` are the boards; the rest are the running app.

### Off (`RequestsOff`)

<img src="shots/requests-off-mock.png" alt="Requests with the Email me new requests switch off beside the title" width="620">

<img src="shots/requests-desktop-off.png" alt="In the app: Requests with the email switch off" width="620">

<img src="shots/requests-phone-off.png" alt="In the app, on a phone: Requests with the email switch off" width="260">

The default for every person, once the company switch is on.

### On (`RequestsOn`, `RequestsOnPhone`)

<img src="shots/requests-on-mock.png" alt="The Email me new requests switch turned on" width="620">

<img src="shots/requests-on-phone-mock.png" alt="The switch under the page title on a phone" width="260">

<img src="shots/requests-desktop-on.png" alt="In the app: Requests with the email switch on" width="620">

<img src="shots/requests-phone-on.png" alt="In the app, on a phone: Requests with the email switch on" width="260">

No toast. The switch shows the result.

### Saving (`RequestsSaving`)

<img src="shots/requests-saving-mock.png" alt="The switch dimmed in its new position while the change saves" width="620">

<img src="shots/requests-desktop-saving.png" alt="In the app: the switch dimmed while it saves" width="620">

<img src="shots/requests-phone-saving.png" alt="In the app, on a phone: the switch dimmed while it saves" width="260">

The switch moves at once and is disabled until the save finishes.

### Save failed (`RequestsSaveFailed`)

<img src="shots/requests-save-failed-mock.png" alt="The switch back in its old position, with a toast" width="620">

<img src="shots/requests-desktop-save-failed.png" alt="In the app: the switch back off, with a toast" width="620">

<img src="shots/requests-phone-save-failed.png" alt="In the app, on a phone: the switch back off, with a toast" width="260">

The switch goes back, with the toast "Couldn't change your email alerts". The board keeps it up; the app hides it after 3.8 seconds.

### Couldn't load (`RequestsLoadFailed`, `RequestsLoadFailedPhone`)

<img src="shots/requests-load-failed-mock.png" alt="The pill saying Couldn't load email alerts, with a Try again button" width="620">

<img src="shots/requests-load-failed-phone-mock.png" alt="The same pill on a phone" width="260">

<img src="shots/requests-desktop-load-failed.png" alt="In the app: the pill with Try again" width="620">

<img src="shots/requests-phone-load-failed.png" alt="In the app, on a phone: the pill with Try again" width="260">

**Try again** reads `requests.alertSettings` again. The request list still works.

### Company switch off (`RequestsCompanyOff`)

<img src="shots/requests-company-off-mock.png" alt="Requests without the email switch" width="620">

<img src="shots/requests-desktop-company-off.png" alt="In the app: Requests without the switch" width="620">

<img src="shots/requests-phone-company-off.png" alt="In the app, on a phone: Requests without the switch" width="260">

The page as it is today. The company switch is in [Settings](../settings/ui.md#staff-email-alerts).

### Contractor (`RequestsWorker`)

<img src="shots/requests-worker-mock.png" alt="The existing no-access card, with no switch" width="620">

<img src="shots/requests-desktop-worker.png" alt="In the app: the no-access card" width="620">

<img src="shots/requests-phone-worker.png" alt="In the app, on a phone: the no-access card" width="260">

The existing no-access card. Requests and Settings aren't in the menu.

## Request alert email

Sent to a person whose own switch and company switch are both on.

- **Route**: email, from the address that sends quotes.
- **Roles**: active owners, managers and dispatchers.
- **Layout**: inline-styled HTML, 520 pixels at most, with a plain-text copy.
  From the top: how many requests are new, the services of the newest one (the
  first three, then "+1 more"), when it was submitted, a button, and "Turn
  these emails off". It never has a customer's name, address, phone, email or
  notes.
- **Interactions**: the button opens `/requests?org=<org>&id=<request>`. "Turn
  these emails off" opens `/requests?org=<org>`, where the switch is.
- **Data**: the row that `claim_request_alert` returns. The links send only the
  two ids.
- **Origin**: the `Email*` boards in [docs/design/boards](../design/boards). The
  bar with the sender above the message stands in for the mail app.
- **Code**: [`request-alert-email.ts`](../../src/server/request-alert-email.ts),
  sent by [`request-alerts.ts`](../../src/server/trusted/request-alerts.ts).

### One request (`EmailOne`, `EmailOnePhone`)

<img src="shots/email-one-mock.png" alt="Email saying Evergreen Lawn has 1 new online request, with an Open the request button" width="620">

<img src="shots/email-one-phone-mock.png" alt="The same email on a phone" width="260">

<img src="shots/email-desktop-one.png" alt="In the app: the HTML sent for one new request, with its subject" width="620">

<img src="shots/email-phone-one.png" alt="In the app, on a phone: the HTML sent for one new request, with its subject" width="260">

Subject "1 new online request for Evergreen Lawn". The button says "Open the request". The desktop board's `reader` setting picks who follows the link.

### Catch-up (`EmailCatchUp`, `EmailCatchUpPhone`)

<img src="shots/email-catch-up-mock.png" alt="Email saying Evergreen Lawn has 3 new online requests, describing the latest" width="620">

<img src="shots/email-catch-up-phone-mock.png" alt="The same email on a phone" width="260">

<img src="shots/email-desktop-catch-up.png" alt="In the app: the HTML sent for several new requests, with its subject" width="620">

<img src="shots/email-phone-catch-up.png" alt="In the app, on a phone: the HTML sent for several new requests, with its subject" width="260">

Subject "3 new online requests for Evergreen Lawn". The services start with "Latest:" and the button says "Open the latest request".

## Opening the email link

- **Route**: `/requests?org=<org>&id=<request>`, and `/sign-in?redirect=…`.
- **Roles**: anyone with the link. They see a request only if they are an
  owner, manager or dispatcher of its company.
- **Layout**: the existing Requests page, request drawer and sign-in page.
- **Data**: `requests.list` for the company in `org`. Membership comes from the
  organization context.
- **Origin**: the `Link*` boards in [docs/design/boards](../design/boards).
- **Code**: [`_authed.tsx`](../../src/routes/_authed.tsx),
  [`requests.tsx`](../../src/routes/_authed/requests.tsx),
  [`sign-in.tsx`](../../src/routes/sign-in.tsx) and
  [`safe-redirect.ts`](../../src/lib/safe-redirect.ts).

### Signed in (`LinkSignedIn`, `LinkSignedInPhone`)

<img src="shots/link-signed-in-mock.png" alt="The request open in its drawer over the Requests page" width="620">

<img src="shots/link-signed-in-phone-mock.png" alt="The request drawer filling a phone" width="260">

<img src="shots/link-desktop-signed-in.png" alt="In the app: the request open in its drawer" width="620">

<img src="shots/link-phone-signed-in.png" alt="In the app, on a phone: the request open in its drawer" width="260">

The request opens in its drawer. Closing it shows the list.

### Signed in, catch-up (`LinkCatchUp`, `LinkCatchUpPhone`)

<img src="shots/link-catch-up-mock.png" alt="The latest request open in its drawer" width="620">

<img src="shots/link-catch-up-phone-mock.png" alt="The latest request on a phone" width="260">

<img src="shots/link-desktop-catch-up.png" alt="In the app: the latest request open" width="620">

<img src="shots/link-phone-catch-up.png" alt="In the app, on a phone: the latest request open" width="260">

The latest request opens. The others are in the list behind it.

### Signed out (`LinkSignedOut`, `LinkSignedOutPhone`)

<img src="shots/link-signed-out-mock.png" alt="The existing sign-in page" width="620">

<img src="shots/link-signed-out-phone-mock.png" alt="The sign-in page on a phone" width="260">

<img src="shots/link-desktop-signed-out.png" alt="In the app: the sign-in page" width="620">

<img src="shots/link-phone-signed-out.png" alt="In the app, on a phone: the sign-in page" width="260">

The existing sign-in page. **Sign in** opens the request instead of the Dashboard.

### Another of your companies (`LinkOtherCompany`)

<img src="shots/link-other-company-mock.png" alt="The request open, with the header showing its company" width="620">

<img src="shots/link-desktop-other-company.png" alt="In the app: the other company's request open" width="620">

<img src="shots/link-phone-other-company.png" alt="In the app, on a phone: the other company's request open" width="260">

"Loading requests…" shows while the app switches to the request's company. Then the header names that company and the request opens. The shot is the end of that.

### Not a member (`LinkNotMember`, `LinkNotMemberPhone`)

<img src="shots/link-not-member-mock.png" alt="A card: You're not a member of this company, with a Go to your requests button" width="620">

<img src="shots/link-not-member-phone-mock.png" alt="The same card on a phone" width="260">

<img src="shots/link-desktop-not-member.png" alt="In the app: the not-a-member card" width="620">

<img src="shots/link-phone-not-member.png" alt="In the app, on a phone: the not-a-member card" width="260">

**Go to your requests** shows the requests of the company the person has open. The email switch is hidden here. The page doesn't name the other company.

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

`/requests?id=<request id>` opens that request's drawer, switching the filter
to "All" if "Open" would hide it. Header search and the notification menu use
this link; Dashboard links open the list without an id. Closing the drawer
clears the id, so the same request can be opened again.

## Header search

Searches the company's clients and requests and links to `/clients?id=` and
`/requests?id=`. Shown to roles that manage clients or requests; the lists load
on first focus ([decision D4](../design/decisions.md#2026-12-10--lost-edit-fixes-agent-defaults-d1-to-d6)).

**Code**: `src/routes/_authed/requests.tsx`,
`src/components/requests/RequestsPanel.tsx`,
`src/components/layout/Header.tsx`, `src/components/layout/global-search.ts`.

## As-needed catalog services

The request portal labels catalog services with **As needed** when their work
depends on a dispatcher deciding when service is required. Customers can still
select the service using the existing request workflow.
