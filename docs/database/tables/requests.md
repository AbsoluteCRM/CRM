# Requests

Inbound service requests from the public portal (`/portal/$orgSlug`). See
[the plan](../../plans/archive/client-request-portal.md).

## `requests`

| Column                                             | Type             | Null          | Default       | Notes                                                                                          |
| -------------------------------------------------- | ---------------- | ------------- | ------------- | ---------------------------------------------------------------------------------------------- |
| `id`                                               | `uuid`           | no            | uuid v7       | PK                                                                                             |
| `organization_id`                                  | `uuid`           | no            |               | FK to `organizations`, cascade                                                                 |
| `client_id`                                        | `uuid`           | yes           |               | Composite FK to `clients`, set null on delete. Staff link it later                             |
| `service_id`                                       | `uuid`           | no            |               | Composite FK to `services`, restrict                                                           |
| `contact_name` / `contact_email` / `contact_phone` | `text`           | no / no / yes |               | Prospect details. Email is lower-cased                                                         |
| `address`                                          | `text`           | no            |               | Service address as typed                                                                       |
| `notes`                                            | `text`           | yes           |               | Up to 4000 characters                                                                          |
| `info_needed`                                      | `text`           | yes           |               | Internal "needs info" note (site visit, square footage, property count). Up to 2000 characters |
| `status`                                           | `request_status` | no            | `'submitted'` | `submitted, reviewing, estimated, approved, rejected, scheduled, converted`                    |
| `source`                                           | `request_source` | no            | `'web_form'`  | `web_form, phone, email, client_portal`                                                        |
| `submitted_at`, `created_at`, `updated_at`         | `timestamptz`    | no            | `now()`       |                                                                                                |

Indexes: `(organization_id, status, submitted_at desc)`,
`(organization_id, service_id)`, `(organization_id, client_id)`.

**RLS**: owners, admins and dispatchers can select and update (only `status`,
`client_id` and `info_needed` are grantable). Workers have no policy. There is no insert
policy: rows are created only by `submit_request`.

**Status and quotes.** Once a request has quotes, `private.sync_request_status`
sets `reviewing`, `estimated`, `approved` or `converted` from them (see
[Quotes](quotes.md#revisions-and-request-status)). Staff own `rejected` and
`scheduled` and set them directly; the sync never overrides those two.
The `requests.setStatus` procedure accepts only those two statuses.

## `request_submission_log`

One row per accepted public submission, used for rate limiting (5 per client
and 50 per organization per hour). `ip_hash` is an HMAC-SHA256, computed by the
server with `PORTAL_IP_HMAC_KEY`, of the visitor's IPv4 address or IPv6 /64
prefix, so raw IPs are never stored.
Rows older than 24 hours are deleted on each submit. RLS is on with no
policies and no grants to `anon` or `authenticated`.

## `request_alert_opt_ins`

A row means this person's "Email me new requests" switch is on for this company
([ADR 0022](../decisions/0022-request-alerts.md)). The company also needs
`settings.request_alerts.enabled` ([tenancy](tenancy.md)). Both are off by
default.

| Column            | Type          | Null | Default | Notes                                                             |
| ----------------- | ------------- | ---- | ------- | ----------------------------------------------------------------- |
| `organization_id` | `uuid`        | no   |         | With `member_id`, composite FK to `organization_members`, cascade |
| `member_id`       | `uuid`        | no   |         |                                                                   |
| `user_id`         | `uuid`        | no   |         | FK to `auth.users`, cascade. Indexed                              |
| `alerted_through` | `timestamptz` | no   | `now()` | How far this person has been told. Only the sender moves it       |
| `last_attempt_at` | `timestamptz` | yes  |         | When this company last had this person's turn, sent or not        |
| `created_at`      | `timestamptz` | no   | `now()` |                                                                   |

The primary key is `(organization_id, member_id, user_id)`. `user_id` keeps the
opt-in with the person: a deleted login empties
`organization_members.user_id`, and `accept_invitation` can link a new one.

**RLS**: owners, admins and dispatchers read, add and delete only their own row
(their `auth.uid()` and their own member id). `authenticated` may insert only
the three key columns. `service_role` may only select and update
`alerted_through`. `anon` has nothing.

## `request_alert_attempts`

One row per send attempt, for the limits: one email per person every 10 minutes
and 24 a day, across all their companies. It is separate from the opt-ins, so
switching off and on doesn't reset the limits.

| Column         | Type          | Null | Default | Notes                                        |
| -------------- | ------------- | ---- | ------- | -------------------------------------------- |
| `id`           | `uuid`        | no   | uuid v7 | PK                                           |
| `user_id`      | `uuid`        | no   |         | FK to `auth.users`, cascade                  |
| `attempted_at` | `timestamptz` | no   | `now()` | Indexed with `user_id`                       |
| `failed`       | `boolean`     | no   | `false` | Set when the email is known not to have gone |

Rows older than 24 hours 30 seconds are deleted by the next claim that records
one. RLS is on with no policies; `service_role` may only select and update
`failed`.

## Functions

`claim_request_alert()` is `security definer`, because `service_role` can't
read `auth.users`, and only `service_role` may execute it. It returns zero rows
or one: the next person who is due, with their confirmed login email, the
company's name and time zone, the number of new requests, the newest one's id,
time and service names in cart order, and the new `alerted_through`. It records
an attempt for every row it returns. A person is due when:

- the company switch and their own switch are on;
- they are an active owner, admin or dispatcher of the company;
- the company has `submitted` requests from the web form, newer than their
  `alerted_through` and at least 30 seconds old;
- their last attempt was more than 10 minutes 30 seconds ago, and fewer than 24
  attempts not marked `failed` are in the last 24 hours 30 seconds.

For someone in several companies, the one tried least recently goes first, then
the one that has waited longest. A claim that runs while another
holds the advisory lock returns nothing.

`get_portal` and `submit_request` are `security invoker`, have an empty `search_path`, and are executable by
`service_role` only. The public portal reaches them through trusted server
code (`src/server/trusted/portal.ts`).

- `get_portal(p_slug)`: organization name and non-archived services
  (whitelisted columns: name, description, unit, price, duration, color,
  frequency, season months).
- `submit_request(...)`: checks the slug, that the service belongs to the
  organization and is not archived, applies the rate limits, then inserts.
  Raises `portal_not_found`, `portal_invalid_service` or
  `portal_rate_limited`.

## `request_items`

Each portal cart stores its distinct services in submission order. The primary
key is `(organization_id, request_id, service_id)` and each position is unique
within a request. Composite foreign keys enforce that the request and service
belong to the same organization. Deleting a request cascades to its items.
Referenced services can be archived, and hard deletion is restricted.

Owners, admins and dispatchers can read the items for their organizations. The
trusted portal writes them through `submit_request_cart`. That function checks
all services, then writes the request, its items, and one rate-limit event in a
single transaction. The existing `requests.service_id` identifies the first
service and supplies the fallback for requests without item rows.

Staff draft creation uses `create_request_quote_draft`. The function checks the
request against the supplied organization and creates fresh quote lines in
request order with quantity one and current service defaults. Draft creation
and line inserts commit together. When staff copy an existing revision, the
source quote supplies its lines.
