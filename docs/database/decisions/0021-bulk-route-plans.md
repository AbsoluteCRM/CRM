# 0021. Bulk route plans are standalone lists, parsed in the browser

- **Status**: Accepted (2026-12-23)
- **Date**: 2026-12-23
- **Plan**: [bulk-routing.md](../../plans/archive/bulk-routing.md) (issue #117, epic #123)

## Context

Office staff want to upload a CSV or Excel list of addresses, for example a day of
deliveries, and plan routes over it. The addresses belong to nobody in the CRM, lists
run to 1,000 rows, and some rows are wrong.

## Decision

- **Own tables.** A list is a `bulk_route_plans` row with `bulk_route_stops`. No
  clients, properties, jobs or visits are created. Stop columns are named like
  `properties`, so converting later stays possible.
- **The browser parses, the server checks.** A Web Worker reads the file and sends
  rows in chunks of up to 200. The procedure validates each row again. The file itself
  is never stored.
- **Bad rows are kept**, with the reason and the original cells.
- **Duplicates are worked out when read**, in a view, from a stored `address_key`.
  Nothing has to be recalculated when a stop changes.
- **The row limit is a constraint**: a unique `row_number` between 1 and 1,000. It holds
  for direct API writes and under concurrency, without a trigger or lock, and makes a
  repeated chunk harmless.

## Consequences

- An import that stops halfway leaves an incomplete list, which the overview shows as
  `stored` below `row_total`.
- The parser's libraries run on files from outside, but only in the uploader's own
  browser, never on the server.
- Raising the limit needs a migration for the `row_number` and `row_total` checks.

## Alternatives considered

- **Make properties and jobs from the rows**: fills the client list with addresses that
  aren't clients.
- **Parse on the server**: puts untrusted archives in the app's process and adds file
  storage.
- **Store duplicate flags**: they go stale whenever a row changes.
