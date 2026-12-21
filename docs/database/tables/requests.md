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

## Functions

Both are `security invoker`, have an empty `search_path`, and are executable by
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
