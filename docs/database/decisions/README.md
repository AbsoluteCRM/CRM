# Architecture decision records

Each ADR records one decision, the context behind it, and its consequences.
To change a decision, add a new ADR that supersedes the old one; don't
rewrite history.

| #    | Decision                                                                                                             | Status              |
| ---- | -------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 0001 | [Supabase SQL migrations are the schema source of truth](0001-supabase-sql-source-of-truth.md)                       | Accepted            |
| 0002 | [Multi-tenancy with composite FKs and RLS](0002-multi-tenancy-composite-fks-rls.md)                                  | Accepted            |
| 0003 | [UUIDv7 primary keys](0003-uuidv7-ids.md)                                                                            | Accepted            |
| 0004 | [Money as integer cents](0004-money-integer-cents.md)                                                                | Accepted            |
| 0005 | [RRULE recurrence with materialized visits](0005-rrule-materialized-visits.md)                                       | Accepted            |
| 0006 | [External route optimizer, results stored in Postgres](0006-external-route-optimizer.md)                             | Accepted            |
| 0007 | [Prisma queries run under RLS via `withRls()`](0007-prisma-and-rls.md)                                               | Superseded by 0009  |
| 0008 | [Stripe Connect for client payments](0008-stripe-connect.md)                                                         | Accepted            |
| 0009 | [App data access goes through supabase-js, under RLS](0009-supabase-js-data-access.md)                               | Accepted            |
| 0010 | [Rebaseline the migrations before launch](0010-pre-launch-rebaseline.md)                                             | Accepted            |
| 0011 | [Workers use RPCs, not table policies](0011-worker-rpcs.md)                                                          | Accepted            |
| 0012 | [Service areas: PostGIS polygons and a derived property area](0012-service-areas.md)                                 | Accepted            |
| 0013 | [Geocoding: a provider chain, stored results, a shared cache](0013-geocoding-chain-and-cache.md)                     | Accepted            |
| 0014 | [Map provider: OpenLayers on a swappable tile provider](0014-map-provider.md)                                        | Accepted            |
| 0015 | [Public R2 image uploads through an authenticated Edge Function](0015-r2-image-uploads.md)                           | Accepted            |
| 0016 | [Optimizer integration: a trusted runner and one write-back function](0016-optimizer-integration.md)                 | Accepted            |
| 0017 | [Client-visible database messages: an allowlist built from the migrations](0017-client-visible-database-messages.md) | Accepted            |
| 0018 | [pgTAP tests run on a disposable local database](0018-local-database-tests.md)                                       | Accepted            |
| 0019 | [Flatten the migrations a second time, before launch](0019-second-flatten.md)                                        | Accepted            |
| 0020 | [Service-role RPCs behind staff procedures](0020-service-role-rpcs-behind-staff-procedures.md)                       | Accepted 2026-12-21 |
| 0021 | [Bulk route plans are standalone lists, parsed in the browser](0021-bulk-route-plans.md)                             | Accepted            |
| 0022 | [Request alerts: a polling sender](0022-request-alerts.md)                                                           | Accepted            |
