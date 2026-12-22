# Quotes

A quote is a priced proposal sent to a client, optionally for one of their
properties. An approved quote is converted into a [job](jobs-visits.md#jobs),
which copies its counted lines (non-optional lines plus the optional lines
the client selected) into `job_line_items`.

**The database owns the arithmetic.** Line amounts are generated columns.
Tax rows snapshot their rate and compute their own amount. Quote totals are
recalculated by triggers. The app never writes amounts or totals.

Standard columns are described in the [README](../README.md#conventions).
Migration: `quotes` (`supabase/migrations/20261210160007_quotes.sql`).

## Enums

| Enum                     | Values                                                          |
| ------------------------ | --------------------------------------------------------------- |
| `quote_status`           | `draft`, `sent`, `approved`, `declined`, `expired`, `converted` |
| `quote_approval_channel` | `customer_link`, `customer_account`, `staff_phone`              |

`quote_approval_channel` says how a quote was approved. `customer_account` is
reserved for portal accounts (issue #46); nothing sets it yet.

Allowed transitions (enforced by the `status_transition` trigger; anything
else raises `23514`):

```
draft → sent → approved → converted
        sent → declined | expired
        sent → draft          (pull back to edit; clears sent_at)
```

Moving to `sent` stamps `sent_at`. Moving to `approved` stamps `approved_at`
and `approved_by_user_id` (the caller: the staff member for a phone approval,
null for a link approval).

## `quotes`

| Column                   | Type                     | Null | Default      | Notes                                                                                         |
| ------------------------ | ------------------------ | ---- | ------------ | --------------------------------------------------------------------------------------------- |
| `number`                 | `text`                   | no   |              | `Q-1001`, set by the `assign_number` trigger. `unique (organization_id, number)`              |
| `client_id`              | `uuid`                   | yes  |              | Composite FK → `clients`, on delete restrict. Null only on a request's quote before approval  |
| `property_id`            | `uuid`                   | yes  |              | FK `(organization_id, client_id, property_id) → properties`, so it must belong to the client  |
| `status`                 | `quote_status`           | no   | `'draft'`    |                                                                                               |
| `title`                  | `text`                   | no   |              |                                                                                               |
| `message`                | `text`                   | yes  |              | Client-facing note                                                                            |
| `internal_notes`         | `text`                   | yes  |              | Never returned by portal RPCs                                                                 |
| `request_id`             | `uuid`                   | yes  |              | Composite FK → `requests`, restrict. Set only by `create_quote_draft`                         |
| `revision`               | `integer`                | yes  |              | 1, 2, … per request. Null exactly when `request_id` is null                                   |
| `conditions`             | `text`                   | yes  |              | Client-facing terms, e.g. "price subject to a site visit". Up to 4000 characters              |
| `valid_until`            | `date`                   | yes  |              | Required to send. The `expire-quotes` cron job expires sent quotes past this date (org-local) |
| `subtotal_cents`         | `bigint`                 | no   | `0`          | Trigger-maintained: sum of **counted** line amounts                                           |
| `tax_cents`              | `bigint`                 | no   | `0`          | Trigger-maintained: sum of counted lines' taxes                                               |
| `total_cents`            | `bigint`                 | no   | —            | Generated: `subtotal_cents + tax_cents`                                                       |
| `sent_at`                | `timestamptz`            | yes  |              | Set by trigger                                                                                |
| `approved_at`            | `timestamptz`            | yes  |              | Set by trigger                                                                                |
| `approved_by_user_id`    | `uuid`                   | yes  |              | FK → `auth.users`: the staff member who recorded a phone approval; null for a link approval   |
| `declined_reason`        | `text`                   | yes  |              |                                                                                               |
| `approved_via`           | `quote_approval_channel` | yes  |              | How it was approved. Null for approvals made before approval tracking (`20261222031954`)      |
| `approval_note`          | `text`                   | yes  |              | Phone approvals: staff note (who approved, when), 1 to 500 characters after trimming          |
| `approval_user_agent`    | `text`                   | yes  |              | Link approvals: the approver's user agent, at most 256 characters                             |
| `approval_staff_session` | `boolean`                | yes  |              | Link approvals: the browser was signed in to an invited or disabled member of this company    |
| `approval_same_network`  | `boolean`                | yes  |              | Link approvals: the approver's network matches one a link was sent from. Null if unknown      |
| `created_by`             | `uuid`                   | yes  | `auth.uid()` | FK → `auth.users`                                                                             |

Indexes: `unique (organization_id, id)`, `unique (organization_id, request_id, revision)`
(also serves the request FK),
`(organization_id, status, created_at desc)`,
`(organization_id, client_id, property_id)` (covers both FKs), and one each
on `approved_by_user_id` and `created_by`.

**The approval record.** Check `quotes_approval_fields`: with no
`approved_via`, all four `approval_*` columns are null; `staff_phone` needs
`approval_note` and leaves the other three null; any other channel has no
note. The `quote_before_update` trigger refuses a `staff_phone` or
`customer_account` approval with no signed-in user (`23514`), and refuses any
change to `approved_via` or an `approval_*` column outside the `sent →
approved` update (`55000`), from every role including the owner. `approved_at`
and `approved_by_user_id` aren't part of that rule (no API role can write
them; the seed re-dates `approved_at`). Deleting the approver's auth user
keeps the record (`approved_by_user_id` is set null).

Only `draft` quotes can be deleted (RLS). The conversion link lives on
`jobs.quote_id` (unique), so quotes and jobs don't reference each other in
a cycle.

`properties` carries `unique (organization_id, client_id, id)`, the FK target that proves "property belongs to client". Jobs
reuse it.

## `quote_line_items`

| Column               | Type                | Null | Default    | Notes                                                              |
| -------------------- | ------------------- | ---- | ---------- | ------------------------------------------------------------------ |
| `quote_id`           | `uuid`              | no   |            | Composite FK → `quotes`, on delete cascade                         |
| `service_id`         | `uuid`              | yes  |            | Composite FK → `services`, `on delete set null (service_id)`       |
| `position`           | `integer`           | no   |            | Display order                                                      |
| `description`        | `text`              | no   |            |                                                                    |
| `quantity`           | `numeric(10,2)`     | no   | `1`        | Check `> 0`                                                        |
| `unit_price_cents`   | `bigint`            | no   |            | Check `>= 0`                                                       |
| `amount_cents`       | `bigint`            | no   | —          | Generated: `round(quantity * unit_price_cents)::bigint`            |
| `is_optional`        | `boolean`           | no   | `false`    | An add-on the client can choose                                    |
| `is_selected`        | `boolean`           | no   | `false`    | For optional lines: whether the client chose it                    |
| `frequency`          | `service_frequency` | no   | `one_time` | Visit cadence agreed for the line                                  |
| `season_start_month` | `smallint`          | yes  |            | First active month, 1-12. Null with the end month = year-round     |
| `season_end_month`   | `smallint`          | yes  |            | Last active month, 1-12. A start after the end wraps over new year |

The two month columns are both set or both null (check
`quote_line_items_season_both_or_neither`). They mirror
`services.season_start_month` / `season_end_month`, and a new line seeded from
a service copies the service's frequency and its season. They freeze with
the rest of the line after draft, copy with a revision, and appear in the
portal JSON as `frequency`, `season_start_month` and `season_end_month`.

A line is **counted** toward totals when `not is_optional or is_selected`.

- **Frozen after draft**: lines can be inserted, updated, or deleted only
  while the quote is `draft`. The single exception is `approve_quote`
  changing `is_selected` on a `sent` quote.
- Changing `quantity` or `unit_price_cents` recomputes the line's tax rows.

Indexes: `(organization_id, quote_id, position)`,
`(organization_id, service_id)`.

## `quote_line_item_taxes`

Has no `id` column. PK: `(organization_id, line_item_id, tax_rate_id)`.

| Column            | Type           | Null | Default | Notes                                                       |
| ----------------- | -------------- | ---- | ------- | ----------------------------------------------------------- |
| `organization_id` | `uuid`         | no   |         |                                                             |
| `line_item_id`    | `uuid`         | no   |         | Composite FK → `quote_line_items`, on delete cascade        |
| `tax_rate_id`     | `uuid`         | no   |         | Composite FK → `tax_rates`, on delete restrict              |
| `percentage`      | `numeric(7,4)` | no   |         | **Set by trigger**: a snapshot of the rate                  |
| `amount_cents`    | `bigint`       | no   |         | **Set by trigger**: `round(line amount × percentage / 100)` |

The app inserts only `(organization_id, line_item_id, tax_rate_id)`.
Inserting a tax for a `tax_exempt` client raises `23514`. Tax rows are also
frozen after draft.

Once any quote tax references a `tax_rates` row, that rate's `percentage` can
no longer be edited (`55000`). The invoices migration extends this check to
invoice taxes.

## RLS

Office staff (owner/admin/dispatcher) only, on all three tables. Workers and
other orgs see nothing. `subtotal_cents`, `tax_cents`, `number`, `sent_at`, and
`approved_*` aren't writable through the API: line and tax changes re-total the
quote once per statement (transition-table triggers that lock the quote row).
A sent quote's client, property, title, message, conditions, and `valid_until`
are fixed; pull it back to draft to change them. `request_id` and `revision`
never change.

Direct `UPDATE (is_selected)` is revoked from `authenticated`. Sending clears
all optional selections under the quote lock before the quote becomes sent;
only guarded approval RPCs can subsequently select optional items. The current
customer page does not offer optional selection and approves with an empty
selection, preserving the delivered counted total.

**Status is not writable through the API.** `update (status, declined_reason)`
is revoked from `authenticated`. Every status change goes through a function
(`send_quote_as`, `pull_back_quote`, `record_phone_approval`, the token
functions below, `private.job_from_quote`, and `private.expire_quotes`, plus
the deprecated `send_quote` and the disabled `approve_quote`/`decline_quote`), and
each one calls `private.sync_request_status` for the quote's request. `conditions`
is the only new column staff can write directly.

## Revisions and request status

A request can have many quotes. `create_quote_draft(request_id, copy_from_quote_id
default null)` locks the request and allocates the next `revision`. The draft takes the
request's client when staff linked one; otherwise it has no client until the
customer approves it (see "Clients and approval"). It leaves `property_id`
null, because `requests.address` is free text.
With a source quote it copies the message, notes, conditions, lines, and line
taxes (not `valid_until`). Sending a revision expires the request's previously
sent one and revokes its link.

`private.sync_request_status(org, request)` derives the request's status from
all its quotes: any `converted` gives `converted`, else any `approved` gives
`approved`, else any `sent` gives `estimated`, else any quote gives `reviewing`.
It never changes a request that is `rejected` or `scheduled`; staff own those
through `requests.status`. A request with no quotes is left alone.

## Clients and approval

Starting a quote never creates a client. A request's quote can stay without one (`client_id` null) while it is
`draft`, `sent`, `declined` or `expired` (check `quotes_client_required`); a
property needs a client (`quotes_property_needs_client`).

- `private.quote_recipient_email` chooses the recipient: the client's email,
  or else the request's `contact_email`; whitespace of any kind counts as no
  address. `send_quote_as` and `rotate_quote_token_as` read it once, keep it
  on the link (`quote_share_tokens.recipient_email`) and return it, and the
  server emails that value and no other. If it isn't a valid address the
  delivery is recorded as failed.
- `portal_token_accept_quote` and `record_phone_approval` attach the client in
  the same update that moves the
  quote to `approved` (the only change `quote_before_update` allows on a sent
  quote). `private.client_for_request` picks it: the client already linked to
  the request; else the oldest non-archived client of the same org with the
  request's email; else a new `active` client built from the request (name,
  email, phone, `lead_source = 'Online request'`, and the request address in
  `notes`). It links the request too, and takes an advisory lock per (org,
  email) so two approvals can't create two clients.
- A declined or expired quote creates no client.

## Staff functions

`security definer`, empty `search_path`, executable by `authenticated` only
(revoked from `public` and `anon`), and each checks that the caller is an
active owner, admin or dispatcher of the quote's (or request's) org. Anyone
else gets `P0002` (not found).

| Function                                                 | Purpose                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `create_quote_draft(request_id, copy_from)`              | New draft revision (see above). Returns the quote id. Refuses a `converted` request (`55000`)                                                                                                                                                                                                                |
| `pull_back_quote(quote_id)`                              | Sent → draft. Revokes the live token                                                                                                                                                                                                                                                                         |
| `record_phone_approval(organization_id, quote_id, note)` | Sent → approved with `approved_via = 'staff_phone'` and the trimmed note (`23514` unless 1 to 500 characters). `55000` if the quote isn't `sent` or is past `valid_until` (org-local). Clears optional selections, links or creates the client, syncs the request. The live link stays. Returns the quote id |
| `send_quote(quote_id, token_hash)`                       | **Deprecated**, dropped by `quote_approval_guard_contract`: staff chose the link's hash. Use `send_quote_as`                                                                                                                                                                                                 |
| `rotate_quote_token(quote_id, new_token_hash)`           | **Deprecated**, dropped by `quote_approval_guard_contract`. Use `rotate_quote_token_as`                                                                                                                                                                                                                      |

### Link minting (service role)

`send_quote_as` and `rotate_quote_token_as` are `security definer`, executable
by `service_role` only, and called by trusted server code behind the staff
`quotes.send` and `quotes.retryDelivery` procedures
([ADR 0020](../decisions/0020-service-role-rpcs-behind-staff-procedures.md)).
`auth.uid()` is null under the service role, so each takes the acting staff
member's id and checks that it is an active owner, admin or dispatcher of
the org (`P0002` otherwise). The database makes the token (32 random bytes,
hex), stores only its SHA-256 hex, and returns the raw token once.

| Function                                                                          | Purpose                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `send_quote_as(organization_id, quote_id, actor_user_id, issued_ip_hash)`         | Draft → sent, with `send_quote`'s checks (`55000`) and optional-selection clearing. Inserts the link with `issued_by`, `recipient_email` and `issued_ip_hash` (`23514` if not 64 hex). Returns `(token_id, token, recipient_email)` |
| `rotate_quote_token_as(organization_id, quote_id, actor_user_id, issued_ip_hash)` | Resend, as `rotate_quote_token`. Returns `(token_id, token, recipient_email)`                                                                                                                                                       |

`send_quote` sends to the client's email, or the request's when the quote has
no client yet. It clears selected optional lines while the quote is still a
locked draft, before changing its status. Totals recalculate in the same
transaction; failed token creation rolls those changes back.

## `quote_messages`

Append-only plain-text conversation for one quote revision. Migration:
`quotes`.
Standard `id`, `organization_id`, `created_at` and `updated_at` columns apply.

| Column              | Type             | Notes                                                                                             |
| ------------------- | ---------------- | ------------------------------------------------------------------------------------------------- |
| `quote_id`          | `uuid`           | Composite FK `(organization_id, quote_id)` → quotes; delete restrict                              |
| `body`              | `text`           | Nonempty, contains a non-whitespace character, maximum 4000 characters                            |
| `sender_kind`       | `text`           | `staff` or `customer`; assigned by the posting RPC                                                |
| `staff_user_id`     | `uuid`, nullable | Staff caller's `auth.uid()`; FK to auth.users, delete set null. Always null for customer messages |
| `client_message_id` | `uuid`           | Client-generated retry key, unique with organization_id, quote_id and sender_kind                 |

Index `(organization_id, quote_id, created_at desc, id desc)` supports history
and the quote FK; `staff_user_id` is indexed too. Office staff can select under
RLS; authenticated callers cannot directly insert, update or delete. Workers,
portal accounts, nonmembers, `anon` and `PUBLIC` have no table access. The safe
application DTO returns only id, body, sender_kind and created_at; staff are
labelled Team and bearer-link authors Customer.

| Function                                                                                   | Access                                      | Behavior                                                                                                                                          |
| ------------------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `post_quote_message(organization_id, quote_id, body, client_message_id)`                   | authenticated active owner/admin/dispatcher | Checks exact organization and quote, assigns session attribution; service_role cannot execute                                                     |
| `portal_token_list_messages(token_hash, before_created_at?, before_id?)`                   | service_role only                           | Validates bearer token; newest 50, ordered by `(created_at, id)` descending. Cursor fields must both be supplied or both omitted                  |
| `portal_token_post_customer_message(token_hash, body, client_message_id, session_user_id)` | service_role only                           | As below, but refuses (`42501`) when `session_user_id` is an active member of the quote's organization: a team account can't post as the customer |
| `portal_token_post_message(token_hash, body, client_message_id)`                           | service_role only                           | **Deprecated**, dropped by `quote_approval_guard_contract`. Derives quote and organization from token; writes customer attribution                |

All functions use an empty search_path and explicit grants/revokes. Both
posting paths lock the quote before checking its live token. Posting requires
sent, approved or declined and a token that is not revoked or expired.
Acceptance/decline does not close the chat; original link expiry does. Staff
retain history after expiry, pullback and supersession. Drafts cannot receive
messages. Rotating a token retains the same quote's thread; revisions have
separate threads.

Retrying the same key, body and staff identity returns the original message;
reusing a key with different content or staff identity raises `23505`. Customer
quota is 10 new messages per 60 seconds and 100 per 24 hours, shared by holders
of that quote's link, including after rotation. Quote locking serializes the
check and insert. Duplicate retries do not consume quota; excess raises
`P0001` / `quote_message_rate_limited`. Invalid tokens give the same `P0002`
for reads and writes. No raw tokens or IP addresses are kept in messages.

## `quote_share_tokens`

One row per issued magic link. `send_quote_as` and `rotate_quote_token_as`
generate a random token and store only its SHA-256 hex hash (`token_hash`,
checked as 64 lowercase hex characters); the raw token goes to trusted server
code once and exists only in the email.

| Column                                     | Type                    | Notes                                                       |
| ------------------------------------------ | ----------------------- | ----------------------------------------------------------- |
| `quote_id`                                 | `uuid`                  | Composite FK → `quotes`, cascade                            |
| `token_hash`                               | `text`                  | Unique                                                      |
| `expires_at`                               | `timestamptz`           | Start of the day after `valid_until`, org-local time        |
| `revoked_at`, `viewed_at`                  | `timestamptz`           | `viewed_at` is stamped on first view                        |
| `delivery_status`                          | `quote_delivery_status` | `pending`, `sent`, `failed`. Set by `record_quote_delivery` |
| `delivery_attempts`                        | `integer`               | Starts at 1; a resend adds 1                                |
| `resend_message_id`, `last_delivery_error` | `text`                  | From the email provider                                     |
| `issued_by`                                | `uuid`                  | FK → `auth.users`, on delete set null. Indexed. The sender  |
| `recipient_email`                          | `text`                  | The address recorded for this link, and the one emailed     |
| `issued_ip_hash`                           | `text`                  | Keyed hash of the sender's network (64 hex). Not readable   |

A partial unique index allows one live (unrevoked) token per quote. RLS: office
staff can select, with column grants that leave out `token_hash` and
`issued_ip_hash`. Nobody can
insert, update or delete through the API.

## Magic-link functions

For the public quote page (`/q/$token`). `security definer`, executable by
`service_role` only (revoked from `public`, `anon` and `authenticated`), reached
through trusted server code. All of them resolve the token with
`private.resolve_quote_token`: hash matches, not revoked, `expires_at` in the
future, and the quote in an allowed status. Any failure raises `P0002`, the
same error for an unknown, expired, revoked, pulled-back or superseded link.

| Function                                                                                                                           | Purpose                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `portal_token_view_quote(token_hash, viewer_user_id)`                                                                              | jsonb: quote, totals, org name, client name (or the request's contact name), lines, `viewer_is_staff`, and `approved_via`/`approved_at` once approved. Allowed for `sent`, `approved`, `declined` and `converted` (shown as `approved`). Stamps `viewed_at` unless the viewer is an active member of the quote's org |
| `portal_token_accept_quote(token_hash, selected_ids, session_user_id, ip_hash, user_agent)`                                        | `sent` → `approved` with `approved_via = 'customer_link'`, setting `is_selected` on optional lines and linking or creating the client (see above). Records the user agent, `approval_staff_session` and `approval_same_network`, and the IP hash in `quote_approval_networks`                                        |
| `portal_token_decline_quote(token_hash, reason, session_user_id)`                                                                  | `sent` → `declined`                                                                                                                                                                                                                                                                                                  |
| `record_quote_delivery(token_id, status, id, err)`                                                                                 | Records the email outcome (`sent` or `failed`) on a live token                                                                                                                                                                                                                                                       |
| `portal_token_get_quote(token_hash)`, `portal_token_approve(token_hash, selected_ids)`, `portal_token_decline(token_hash, reason)` | **Deprecated**, dropped by `quote_approval_guard_contract`; they don't refuse staff or record the approval                                                                                                                                                                                                           |

**Staff refusal.** Accept and decline raise `42501` (`team accounts can't
accept or decline their own company's quotes`) when `session_user_id` is an
active member of the quote's organization, any role. Trusted server code
passes the user of a valid Supabase session cookie on `/q`, or null. A member
of another organization is a customer like anyone else. An invited or
disabled member isn't refused but is flagged (`approval_staff_session`).
`ip_hash` must be 64 hex (`22023`); `approval_same_network` is null when no
`ip_hash` was given or no link of the quote recorded one.

Internal notes are never returned. `approved_by_user_id` stays null for link
approvals; `approved_via` and the `approval_*` columns record how the quote
was approved.

## `quote_approval_networks`

The keyed hash of the network a quote was approved from, for link approvals.
Composite primary key and FK `(organization_id, quote_id)` → `quotes`, on
delete cascade; `ip_hash` (64 hex) and `created_at`. It is a pseudonymous
identifier of the customer, comparable across quotes, that staff don't need,
so RLS is enabled with no policies and every privilege is revoked from
`anon`, `authenticated` and `service_role`. Only `portal_token_accept_quote`
writes it. Staff see the derived `quotes.approval_same_network` instead.

## Portal RPCs

For signed-in portal users. All are `security definer`, limited to
`private.portal_clients()`, and exclude `draft` quotes and internal columns.
`approve_quote` and `decline_quote` also sync the linked request's status.

**`approve_quote` and `decline_quote` are disabled until issue #46.** Since
`20261222031954_quote_approval_guard`, no API role can execute them (bodies
unchanged): a dispatcher could add a second account they control as a portal
user and approve as it. Issue #46 must add the staff refusal,
`approved_via = 'customer_account'` and an audit trail before granting them
again.

| Function                                                                  | Purpose                                                                                         |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `portal_my_quotes()`                                                      | The caller's quotes: number, status, title, message, totals, dates                              |
| `portal_quote_lines(quote_id)`                                            | Lines with amount and tax per line, `is_optional`, `is_selected`                                |
| `approve_quote(quote_id, selected_optional_line_ids uuid[] default '{}')` | `sent` → `approved`. Sets `is_selected` on optional lines. Rejects expired quotes. Returns void |
| `decline_quote(quote_id, reason text default null)`                       | `sent` → `declined`. Returns void                                                               |

Errors: `P0002` quote not found or not yours, `55000` wrong status or
expired, `42501` not signed in.

## Scheduled jobs

`expire-quotes` (pg_cron, `15 * * * *`, hourly so each timezone expires after its
own midnight) calls `private.expire_quotes()`. It moves `sent` quotes whose
`valid_until` is before the org-local date to `expired`, then syncs each linked
request's status.

After scheduling converts an approved quote, the private link continues to show
it as accepted until the original expiry. The customer and staff can continue
the conversation while the token is valid. Decision RPCs still require a sent
quote.
