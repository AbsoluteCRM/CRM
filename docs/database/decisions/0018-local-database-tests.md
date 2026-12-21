# 0018. pgTAP tests run on a disposable local database

- **Status**: Accepted (2026-12-11)
- **Date**: 2026-12-11
- **Amends**: [0001](0001-supabase-sql-source-of-truth.md) (its "There is no
  local Supabase stack for now" and "There's no sandbox" points, for tests
  only).
- **Plan**: [ci-database-tests.md](../../plans/archive/ci-database-tests.md) (issue
  #83)

## Context

The pgTAP files in `supabase/tests/` only ran when someone pasted them into
the hosted project through the Supabase MCP `execute_sql` tool. CI had no
database job, so a migration that broke an earlier invariant, or a migration
that no longer replayed from an empty database, wasn't caught. Running on the
hosted project also let live data leak into fixtures: a lookup made as
`postgres` in `optimizer_apply_results_test.sql` picked up a live route and
failed on a duplicate `_ids` key.

The migrations depend on the real Supabase services' schemas: GoTrue's
`auth.users` (with its trigger and columns such as `phone`), Storage's
`storage.buckets`, `storage.objects` and `storage.foldername()`,
`vault.decrypted_secrets`, and `pg_cron`. Hand-written stubs of those schemas
would be a second copy of Supabase that drifts.

## Decision

- **pgTAP runs on a disposable local Postgres from the Supabase CLI.**
  `scripts/db-test.sh` (`pnpm db:test`) starts the CLI's local database,
  resets it from `supabase/migrations/` with no seed
  (`supabase db reset --no-seed`), checks that the applied versions match the
  migration files and that the database holds no users or organizations, and
  runs each `supabase/tests/*.sql` file with `psql`. A file fails on a SQL
  error, a `not ok` line, or a missing or unmet plan line. Fixtures under
  `scripts/db-test-fixtures/` check the runner itself on every run.
- **CI runs the same script** in a `Database tests (pgTAP)` job on every pull
  request and every push to `main`, with the Supabase CLI version pinned in
  `.github/workflows/ci.yml`. It uses no secrets and doesn't link to or log in
  to the hosted project.
- **The hosted project stays the source of truth and the only place
  migrations are applied**, through the MCP `apply_migration` tool, as
  [ADR 0001](0001-supabase-sql-source-of-truth.md) says. The local database
  is rebuilt on every run and never holds anything worth keeping.
- **No Supabase branching.** It costs money and touches the hosted project.
- **The existing Supabase GitHub integration is left as is.** Its
  `Supabase Preview` check is separate from this job, and it currently fails
  on `main` because the hosted project already has PR #126's migration. This
  ADR doesn't change or depend on it.

## Consequences

- A migration that doesn't replay cleanly on an empty database fails CI.
- Tests must be self-contained: CI's database holds only what each file
  creates, and fixture lookups made as `postgres` must filter by the fixture
  organization so they also pass on the hosted project.
- Drift that exists only on the hosted project (for example a migration
  applied there but not on `main`) isn't caught by this job.
- The local image's Postgres and extension minor versions can differ from the
  hosted project's; the major version comes from `supabase/config.toml`.
- Running the suite locally needs Docker and the Supabase CLI. The MCP route
  still works for a single file on the hosted project.
