# 0019. Flatten the migrations a second time, before launch

- **Status**: Proposed (2026-12-11); accepted once the hosted history repair
  runs
- **Date**: 2026-12-11
- **Amends**: [0001](0001-supabase-sql-source-of-truth.md) (the "never edit an
  applied migration" rule, once more) and
  [0010](0010-pre-launch-rebaseline.md) (which said the rebaseline happens
  once).

## Context

After the rebaseline (ADR 0010), the schema grew to 50 migration files. A
third of them only patched earlier ones: 26 functions were defined two to
four times, columns were added, backfilled and dropped, an enum value was
renamed and another added, and some grants were given and then taken back. A
prototype `service_regions` table, a migration with no SQL, and a block that
recreated four columns only if they were missing also lived in the history.
Reading a table's final shape meant reading several files. There are still
no real tenants.

## Decision

Replace the 50 files with 15 domain files (`20261210160001_foundation` to
`20261210160015_uploads`) that hold each object once, in its final form.
Function bodies are copied unchanged from their last definition.

The hosted project keeps its data. Only its migration history changes: the
50 history rows are replaced with the 15 in one transaction, after a backup,
with the owner's approval. The schema itself is not touched. Migrations that
were applied to the hosted project but are not on `main` yet stay as later
files after the 15.

Before the switch, both sets were replayed on a fresh Postgres and their
catalogs compared object by object: columns, constraints, indexes,
functions with their grants, policies, triggers, enums, storage buckets and
cron jobs all match, and every pgTAP test passes on both.

From the first real tenant on, ADR 0001's rule holds for good: applied
migrations are never edited, and there is no further flatten.

## Consequences

- The migrations read as the schema again.
- On a fresh database (a local stack or a preview branch), eight tables put
  their later columns before `created_at` and `updated_at`; on the hosted
  project those columns stay at the end. Nothing depends on column order.
- Two `service_regions` constraints keep the names they have on the hosted
  project (`service_regions_name_check1`,
  `service_regions_organization_id_fkey1`), so both databases match.
- Open branches that touch `supabase/migrations/` must be rebased onto the
  15 files. A branch that adds a new migration keeps it as a later file.
