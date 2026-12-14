# Database tests

These are pgTAP tests, one file per feature or domain. Each file runs inside
`begin … rollback`, so nothing persists.

## Running

`pnpm db:test` resets your local Supabase database and runs every file here.
The reset rebuilds the database from `supabase/migrations/` with no seed, so
anything in your local database is lost. Run it inside `devenv shell` with
Docker running:

```bash
pnpm db:test                                            # every file
bash scripts/db-test.sh supabase/tests/<file>.sql       # one or more files
supabase stop                                           # stop the local database
```

CI runs the same script in the `Database tests (pgTAP)` job on every pull
request and push to `main`, with Supabase CLI 3.6.0 (pinned in
`.github/workflows/ci.yml`). See
[ADR 0018](../../docs/database/decisions/0018-local-database-tests.md).
devenv's `supabase-cli` may be older than the keys in `supabase/config.toml`;
if it rejects the config, use the pinned CLI version.

The runner (`scripts/db-test.sh`):

1. checks that every migration file is named `<14-digit version>_<name>.sql`;
2. starts the local database if it isn't running, and resets it;
3. checks that `supabase_migrations.schema_migrations` holds exactly the
   versions of the migration files, and that `auth.users` and
   `public.organizations` are empty;
4. runs each file with `psql` and passes it only when `psql` exits cleanly,
   there is exactly one plan line `1..N` with N above 0, no line starts with
   `not ok`, exactly N tests ran, and no line starts with `# Looks like`;
5. runs the fixtures in `scripts/db-test-fixtures/`, which must pass
   (`pass_*.sql`) or fail (`fail_*.sql`) with the reason named on their
   `-- expect-reason:` line, so a runner that stops catching a failure fails
   too.

### On the hosted project

A single file can still run against the hosted project through the Supabase
MCP `execute_sql` tool. Pass it the whole file. Live data there can break a
fixture lookup that isn't scoped to the file's own organizations (see the
writing rules below).

`execute_sql` returns only the **last** result set. So instead of emitting
TAP directly, each assertion is inserted into a temp table (`_tap`), and the
final `select string_agg(...)` prints the TAP output. Every test must print
`ok`, and the last line must be `1..N` with no "Looks like you failed".

## Writing tests

- A test may not depend on rows it didn't create. CI's database is empty.
- Fixture lookups made as `postgres` bypass RLS, so filter them by the
  fixture organization (for example
  `and organization_id = pg_temp.id('org-a')`).
- Fixture users: insert into `auth.users` with fixed UUIDs and
  `@test.local` emails. The `on_auth_user_created` trigger creates their
  profiles.
- Acting as a user:
  ```sql
  select set_config('request.jwt.claims', '{"sub":"<uuid>","role":"authenticated"}', true),
         set_config('role', 'authenticated', true);
  ```
  Switch back with `set_config('role', 'postgres', true)`. Act as `anon` with
  `set_config('role', 'anon', true)`.
- Ids that one user can't see under RLS go in the `_ids` temp table, captured
  as `postgres`.
- For each table, cover:
  - tenant isolation, both reads and writes
  - each role in the [policy matrix](../../docs/database/rls.md#policy-matrix)
  - the composite-FK cross-tenant rejection
  - every trigger-enforced invariant
