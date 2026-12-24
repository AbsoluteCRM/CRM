# Bulk routes

A **bulk route plan** is an address list someone uploaded, and its **stops** are
the list's rows. They stand alone: no client, property, job or visit is made from
them ([ADR 0021](../decisions/0021-bulk-route-plans.md)).

Standard columns are described in the [README](../README.md#conventions).
Migration: `bulk_route_plans` (`supabase/migrations/20261224021359_bulk_route_plans.sql`).

## `bulk_route_plans`

| Column           | Type      | Null | Default      | Notes                                                                               |
| ---------------- | --------- | ---- | ------------ | ----------------------------------------------------------------------------------- |
| `name`           | `text`    | no   |              | 1–120 chars, not blank                                                              |
| `plan_date`      | `date`    | no   |              | The day the routes are for                                                          |
| `country`        | `text`    | no   |              | Two capitals, for every row                                                         |
| `source_headers` | `text[]`  | no   |              | The file's column headings. 1–100, ≤ 20,000 chars together                          |
| `mapping`        | `jsonb`   | no   |              | An object: which column holds what, and the defaults chosen. ≤ 8,000 chars          |
| `row_total`      | `integer` | no   |              | Rows in the file, 1–1,000. The import is complete when that many stops are stored   |
| `created_by`     | `uuid`    | yes  | `auth.uid()` | FK → `auth.users`, on delete set null. No grant, so it can't be set through the API |

- `unique (organization_id, id)`; indexes `(organization_id, created_at desc)` and
  `(created_by)`.
- There is no status column. A list with fewer stops than `row_total` is incomplete.
- 100 plans per organization is checked in the procedure, not here. Imports started at
  the same moment can pass it, and so can a direct API insert by office staff.

## `bulk_route_stops`

| Column            | Type      | Null | Default | Notes                                                                          |
| ----------------- | --------- | ---- | ------- | ------------------------------------------------------------------------------ |
| `plan_id`         | `uuid`    | no   |         | Composite FK → `bulk_route_plans`, on delete cascade                           |
| `row_number`      | `integer` | no   |         | 1–1,000, counted over the list's rows. Never changes                           |
| `source_row`      | `integer` | no   |         | The row in the person's own file, as Excel numbers it                          |
| `raw_values`      | `text[]`  | no   |         | The cells as read, ≤ 100 and ≤ 16,000 chars together                           |
| `invalid_reason`  | `text`    | yes  |         | Why the row can't be used, 1–200 chars. Null = usable                          |
| `address_line1`   | `text`    | yes  |         | ≤ 200. Null exactly when `invalid_reason` is set                               |
| `address_line2`   | `text`    | yes  |         | ≤ 100                                                                          |
| `city`            | `text`    | yes  |         | ≤ 100. Null when the whole address is in `address_line1`                       |
| `region`          | `text`    | yes  |         | ≤ 60                                                                           |
| `postal_code`     | `text`    | yes  |         | ≤ 20                                                                           |
| `address_key`     | `text`    | yes  |         | ≤ 1,000. Equal keys are the same address. Null exactly when `address_line1` is |
| `quantity`        | `integer` | no   | `1`     | Packages, 0–10,000                                                             |
| `service_minutes` | `integer` | yes  |         | 0–480. Null = the run's default                                                |
| `notes`           | `text`    | yes  |         | ≤ 1,000                                                                        |

- `unique (organization_id, plan_id, row_number)` with the `row_number` check is the
  1,000-stop limit. It also makes sending the same rows again safe: insert with
  `on conflict do nothing`.
- Stops can't be updated or deleted through the API. They go with their plan.

## Views

Both are `security_invoker`, so the tables' policies apply.

- **`bulk_route_stop_rows`**: every stop column, plus `duplicate_of_row`. That is the
  `source_row` of the plan's first stop (lowest `row_number`) with the same
  `address_key`. It is null for that first stop and for problem rows.
- **`bulk_route_plan_overview`**: every plan column, plus `stored`, `problems` and
  `duplicates`.

## Access

Owners, admins and dispatchers read and add both, and delete plans. Workers, portal
users and `anon` have no access.
