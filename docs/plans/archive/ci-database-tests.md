# Plan: Run the pgTAP database tests in CI

- **Slug / branch**: `ci-database-tests` / `chore/ci-database-tests` (issue #83)
- **Tier**: full. The change amends ADR 0001 with a new ADR, and it spans CI,
  a test runner, test files, and the database docs.
- **Status**: implemented
- **Confidence**: 85%. The strategy was left to the agent ("You decide."), and
  every repo fact below was read in the repo or on the hosted project with
  read-only `select`s. Four technical facts can only be settled by running the
  Supabase CLI with Docker, which the planning session couldn't do (no Docker
  daemon). They are listed under Assumptions, each with a stop rule. None of
  them is a question for the user.
- **Plan-mode file**: this file. The planning session had no native plan mode,
  so the plan was written straight to `docs/plans/ci-database-tests.md`.

## Original request

> Work on all our outstanding issues and get PRs open for me to review. As
> always, PLAN before implementing. Ask questions now if you need anything

Issue #83, in short: the 18 pgTAP files in `supabase/tests/*.sql` only run when
someone pastes them into the live project through the Supabase MCP. CI has no
database job, so database regressions aren't caught. The issue's options are a
CI job on a local Postgres (the Supabase CLI with Docker, or plain Postgres with
PostGIS, pgTAP, pg_cron and stub `auth` and `storage` schemas) that applies
`supabase/migrations/` and runs the tests, or Supabase branching per PR. Either
one revisits ADR 0001, so it needs a new ADR.

## Goal

Every pull request and every push to `main` gets a `Database tests (pgTAP)` CI
job. The job starts the Supabase CLI's local Postgres, applies whatever is in
`supabase/migrations/` in order, runs each `supabase/tests/*.sql` file, and
fails on a SQL error, a `not ok` line, or a missing or unmet plan line. A
developer runs the same thing locally with one command, `pnpm db:test`. A new
ADR 0018 records that tests run on a disposable local database, while the
hosted project stays the only place migrations are applied (ADR 0001 holds).

## Decisions

| #   | Question                                                                             | Answer (user's words)                                                                |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Q1  | How should the pgTAP tests run in CI: a local Postgres in CI, or Supabase branching? | "You decide."                                                                        |
| Q2  | Go-ahead to work the outstanding issues                                              | "Work on all our outstanding issues and get PRs open for me to review." (plan first) |

Agent defaults (made under Q1; the user may veto any of them):

- **D1 (main agent's steer)**: GitHub Actions job using the Supabase CLI's own
  local Postgres (`supabase/setup-cli` plus `supabase db start`). Not
  hand-written `auth` and `storage` stubs, and not Supabase branching (costs
  money and touches the hosted project). Reason for rejecting stubs, verified
  in the repo: the migrations depend on GoTrue's real `auth.users` (they read
  `u.phone` and `raw_user_meta_data` in `20261002014238_tenancy_identity.sql`,
  and add a trigger on `auth.users`), on Storage's `storage.buckets`,
  `storage.objects` and `storage.foldername()`, on `vault.decrypted_secrets`
  (`20261103162017_r2_image_upload.sql`), and on `cron.schedule`. The CLI
  builds those schemas with the real services' own migrations, so a stub would
  be a second, drifting copy of Supabase.
- **D2**: The CLI's Postgres major version comes from `supabase/config.toml`
  (`[db] major_version = 17`). The hosted project reports PostgreSQL 17.6
  (read-only `select version()` on 2026-12-11).
- **D3**: A repo-owned runner, `scripts/db-test.sh` (bash and `psql`), rather
  than `supabase test db` (pg_prove). Reasons: the CLI docs say `supabase test
db` needs the full `supabase start` stack (about ten containers) where we
  only need Postgres; the runner enforces the issue's exact pass rule (plan
  line present and met, no `not ok`, no SQL error) on all three output styles
  the files use (a `_tap` table printed as one `string_agg` cell; a `_tap`
  table printed as one `select line from _tap order by n` row per line, in
  `crew_lifecycle_test.sql`; and direct selects, as in
  `hosted_member_metrics_test.sql`'s `select plan(6)`); and it adds no
  container image or Perl dependency.
- **D4**: Each run resets the local database with `supabase db reset
--no-seed`, so the schema is exactly `supabase/migrations/` and the database
  holds no seed or developer data. CI and local runs use the same script and
  the same reset. This costs one extra migration replay in CI (about tens of
  seconds), in exchange for one code path.
- **D5**: The runner checks itself on every run. Fixture files under
  `scripts/db-test-fixtures/` must pass (`pass_*.sql`) or fail (`fail_*.sql`),
  so a runner that stops detecting failures turns the job red.
- **D6**: The job runs on every pull request and every push to `main`, like
  the two existing jobs. No path filter, so it can be made a required check
  without the "pending forever" problem path filters cause.
- **D7**: Pin the Supabase CLI version in the workflow to the latest release on
  the day of implementation, and record it in `supabase/tests/README.md`.
  devenv's `supabase-cli` (nixpkgs `rolling`) may differ; the runner prints
  `supabase --version` so a mismatch is visible.
- **D8**: Add `pkgs.postgresql_17` to `devenv.nix` for a local `psql`. CI uses
  the runner image's preinstalled `psql` (a v16 client works against a v17
  server for plain SQL files).
- **D9**: Fix the one known live-data dependency that breaks a test (see
  Changes, Tests) in the same PR, so that file passes both on the clean CI
  database and through the MCP on the hosted project. Other unscoped name
  lookups exist in the tests; they are harmless in CI, whose database holds
  only each file's own fixtures, and are left alone.
- **D10**: Number the ADR 0018. PR #140 adds
  `0017-client-visible-database-messages.md`. If 0018 is taken on
  `origin/main` when this PR is finished, use the next free number. The ADR
  gets a row in `docs/database/decisions/README.md`'s index and ADR 0001 gets
  a status note.

## Open questions

These are for the PR to surface. The default until the user answers: the job
runs on every PR and is not a required check.

- **Required check (user only)**: should the new `Database tests (pgTAP)` job
  become a required status check in `main`'s branch protection later? That is
  a repository setting the agents don't change. Recommended: yes, once it has
  been green on `main` for a few runs.
- **CI minutes (user only)**: the job adds an estimated 3 to 6 minutes of
  runner time per push (image pulls plus migrations), in parallel with the
  existing jobs. Recommended: accept it (D6). Say so if you'd rather run it
  only on PRs that touch `supabase/**`.

## Assumptions

| Assumption                                                                                                                                                                                                                                                                                                                                                                | User-confirmed?                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| A1. `supabase db start` (Postgres only) creates GoTrue's `auth` schema and Storage's `storage` schema by running those services' migrations, as `supabase start` does. **Stop rule**: if `auth.users` lacks `phone` or `storage.foldername` is missing, switch to `supabase start -x` excluding every service but the database, auth and storage, and log a scope change. | no (needs Docker to verify)             |
| A2. `supabase db reset --no-seed --yes` works on a stack started with `supabase db start`, needs no prompt in CI, and targets the local database by default (CLI docs: `db reset` defaults to local). **Stop rule**: otherwise use `supabase stop --no-backup` then `supabase db start`.                                                                                  | no                                      |
| A3. The CLI applies the comment-only marker `20261030120000_time_off_day_off_and_clear.sql` and records its version in `supabase_migrations.schema_migrations`. **Stop rule**: if it doesn't record it, stop and update the plan's migration-set guard (Changes, runner step 4) before going on.                                                                          | no                                      |
| A4. `supabase status -o env` prints `DB_URL` for the pinned CLI version. **Stop rule**: otherwise read the port from `supabase/config.toml` (`[db] port = 54590`) and note it in the README.                                                                                                                                                                              | no                                      |
| A5. `ubuntu-latest` has `psql` and Docker preinstalled.                                                                                                                                                                                                                                                                                                                   | no (standard for GitHub runners)        |
| A6. On a clean database every current test file passes, apart from the live-data problems fixed under D9. **Stop rule**: any other failure is reported to the main agent with the file, the failing assertion and its cause, and the main agent decides with the user; no test is skipped or weakened silently.                                                           | no                                      |
| A7. The seed doesn't need to run in CI. `supabase/seed.sql` skips itself when `auth.users` is empty (block 1 at line 336), so even a seeded `db start` adds no rows; D4's reset skips it anyway.                                                                                                                                                                          | verified in the repo                    |
| A8. The hosted project stays the only place migrations are applied, through the MCP `apply_migration` tool (ADR 0001).                                                                                                                                                                                                                                                    | main agent's steer; not changed by this |

## Design refs

- Mock: none. No UI.
- Screens: none.

## Layers touched

- [ ] Migration (`supabase/migrations/…`)
- [x] RLS policies / pgTAP tests (one test file's fixture lookups)
- [x] `docs/database` (ADR 0018, ADR index, ADR 0001 status line, README toolchain)
- [ ] Types (`pnpm db:types`)
- [ ] Middleware
- [ ] tRPC procedures
- [ ] Routes / loaders
- [ ] UI components
- [ ] Stories
- [x] Tests (CI job, runner, runner fixtures)
- [ ] Sentry
- [ ] Design record

Security-gated paths touched: none. `.github/workflows/ci.yml`, `scripts/`,
`supabase/tests/`, `devenv.nix`, `package.json` and `docs/database/decisions/`
aren't on the list. The reviewer still checks that the job uses no secrets and
keeps `permissions: contents: read`.

Files changed by open PR #126 that this plan leaves alone: `CLAUDE.md`,
`docs/process/feature-workflow.md`, `docs/database/rls.md`, ADRs 0009 and 0015,
`docs/design/decisions.md`, `src/types/database.ts`,
`src/integrations/trpc/test/fake-supabase.ts`, and the others on that list.
Their updates are under Follow-ups.

`package.json` is also changed by open PRs #138 and #140, and
`docs/database/README.md` and `docs/database/decisions/README.md` by #140.
This PR adds one script line and one index row, so whichever merges second
resolves a one-line conflict.

## Changes

### Schema

None. No migration, no remote write, no type regeneration.

### Runner: `scripts/db-test.sh` (new)

`bash scripts/db-test.sh [test files…]`, run from anywhere in the repo. With no
arguments it runs every `supabase/tests/*.sql` (top level only, sorted by
name). Steps:

1. `set -euo pipefail`; `cd "$(git rev-parse --show-toplevel)"`. Check that
   `docker`, `supabase` and `psql` are on `PATH`, and that `docker info`
   succeeds; otherwise exit 2 with a one-line hint (enter `devenv shell`,
   start Docker). Print `supabase --version` and `psql --version`.
2. **Migration names**: every file in `supabase/migrations/` must match
   `^[0-9]{14}_[A-Za-z0-9_]+\.sql$`. The CLI only applies files named
   `<version>_<name>.sql` (unverified whether it warns or stays silent on
   others, such as the `_NN_<name>.sql` form ADR 0010 used before applying),
   so an offender fails the run with its name.
3. `supabase db start` (expected to be a no-op when it's already running;
   if the pinned CLI errors instead, the runner checks `supabase status`
   first), then
   `supabase db reset --no-seed --yes`. Either failing (a migration that
   doesn't apply) fails the run; the CLI's output names the migration.
4. `DB_URL` always from `supabase status -o env` (never inherited from the
   environment, so a developer's shell can't point the run at another
   database). Then two guards, as `postgres`:
   - **Migration set**: the versions in
     `supabase_migrations.schema_migrations` equal the file versions in
     `supabase/migrations/` (both ways). This copes with #126's
     `20261210165505_visit_completion_photos.sql` (applied on its branch only)
     and with a future flatten of the history, because it reads whatever files
     are there.
   - **Clean database**: `auth.users` and `public.organizations` are empty.
5. For each test file, run
   `PGOPTIONS='-c client_min_messages=warning -c statement_timeout=300000' psql "$DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 -f <file>`,
   capturing stdout and stderr to a temp file. Unaligned, tuples-only output
   prints a `string_agg` cell's embedded newlines as separate lines, and
   prints `select line from _tap` rows and direct `select ok(…)` rows one per
   line, so all three test styles give plain TAP lines. The file **fails** when any of these holds:
   - `psql` exits non-zero (a SQL error, including an error the file itself
     didn't catch);
   - the number of lines matching `^1\.\.[0-9]+$` isn't exactly one ("missing
     plan line" or "more than one plan line");
   - the plan is `1..0`;
   - any line matches `^not ok [0-9]+` (reported with the `#` diagnostic lines
     after it);
   - the count of `^(not )?ok [0-9]+` lines differs from the plan's N
     ("planned N, ran M");
   - any line matches `^# Looks like`.

   Otherwise it **passes** and prints `PASS <file> (N tests)`. On failure it
   prints `FAIL <file>: <reason>` and the captured output. The runner goes on
   to the next file, so one run reports every failing file.

6. **Self-check** (D5): run every `scripts/db-test-fixtures/*.sql` the same
   way. `pass_*.sql` must pass and `fail_*.sql` must fail. Any other outcome
   prints `runner self-check failed: <file>` and fails the run.
7. Print a summary (`N passed, M failed`) and exit 1 if any test file or
   self-check failed, else 0. The local stack is left running for fast reruns;
   the README says `supabase stop` stops it.

When test files are passed as arguments, only those run (step 6 still runs).

Each `fail_*` fixture names the reason it must fail with on a `-- expect-reason:` line, and the self-check compares the start of the runner's reason with it. `fail_not_ok.sql` and `fail_plan_mismatch.sql` call `finish()`, which also prints `# Looks like`, so without the reason check, removing the `not ok` or planned-versus-ran check would still leave the fixture failing (review round 1).

### Runner fixtures: `scripts/db-test-fixtures/` (new)

Each file is `begin; set local search_path = extensions, public; … rollback;`
and needs only pgTAP.

| File                     | Content                                                             | Expected |
| ------------------------ | ------------------------------------------------------------------- | -------- |
| `pass_tap_table.sql`     | `_tap` table, `no_plan()`, two `ok(true)`, `finish()`, `string_agg` | pass     |
| `pass_direct.sql`        | `select plan(2)`, two direct `select ok(true)`, `finish()`          | pass     |
| `fail_not_ok.sql`        | `_tap` style with one `ok(false)`                                   | fail     |
| `fail_no_plan.sql`       | `no_plan()`, `ok(true)` lines, no `finish()`                        | fail     |
| `fail_plan_mismatch.sql` | `select plan(3)`, two `ok(true)`, `finish()`                        | fail     |
| `fail_sql_error.sql`     | one `ok(true)`, then a select from a table that doesn't exist       | fail     |
| `fail_two_plans.sql`     | `select plan(1)`, one `ok(true)`, then a second `1..1` line         | fail     |
| `fail_empty_plan.sql`    | a lone `1..0` line                                                  | fail     |

### Tests: `supabase/tests/optimizer_apply_results_test.sql`

The only fixture lookups that run as `postgres` (so RLS doesn't scope them)
and read rows outside the file's own fixtures. On the hosted project, live
data makes them fail; this is the duplicate `r11` key the issue mentions.

- Lines 134 to 138 (`r11` to `r15`): add
  `and organization_id = pg_temp.id('org-a')` to each
  `from public.routes where route_date = …` lookup.
- Line 157 (`insert into _ids select 's-' || pg_temp.keyof(visit_id), id from public.route_stops`):
  restrict to `where organization_id in (pg_temp.id('org-a'), pg_temp.id('org-b'))`.
  Today `keyof` returns `'?'` for any live stop, so two live stops collide on
  the `_ids` primary key.

The other unscoped counts found (`generate_draft_routes_test.sql` lines 334,
337, 364, 405; the per-role counts in `audit_regressions`, `quote_conversation`,
`quote_request_link`, `route_builder_rpcs`, `service_areas` and
`services_precipitation`) run as a fixture user under RLS, who belongs to no
live org, so they are already safe. No assertion is weakened.

### CI: `.github/workflows/ci.yml`

Add a third job beside `checks` and `storybook`; the triggers, concurrency and
`permissions: contents: read` stay as they are.

```yaml
database:
  name: Database tests (pgTAP)
  runs-on: ubuntu-latest
  timeout-minutes: 20
  steps:
    - uses: actions/checkout@v4
    - uses: supabase/setup-cli@v1
      with:
        version: <exact CLI release pinned on implementation day, D7>
    - run: bash scripts/db-test.sh
```

No secrets, no `supabase login`, no `supabase link`, no pnpm install (the
runner needs no Node).

### Local command and toolchain

- `package.json`: add `"db:test": "bash scripts/db-test.sh"`.
- `devenv.nix`: add `pkgs.postgresql_17` to `packages`, with a comment that
  it provides `psql` for `pnpm db:test` (D8).

### Docs

- **New `docs/database/decisions/0018-local-database-tests.md`**, in the
  format of 0010 and 0016: Status Accepted, **Amends** 0001 (its "There is no
  local Supabase stack for now" and "There's no sandbox" points, for tests
  only). Context: issue #83, tests only ran by MCP, CI had no database job,
  live data broke fixtures. Decision: pgTAP runs on a disposable local
  Postgres from the Supabase CLI, reset from `supabase/migrations/` with no
  seed, in CI on every PR and push to `main` and locally with `pnpm db:test`;
  the hosted project stays the source of truth and the only place migrations
  are applied (MCP `apply_migration`, unchanged); no Supabase branching.
  Consequences: a migration that doesn't replay cleanly from an empty
  database now fails CI; tests must be self-contained; hosted-only drift (for
  example a migration applied on the hosted project but not on `main`) is not
  caught by this job; the local image's minor versions can differ from the
  hosted project's. It also mentions the existing Supabase GitHub integration
  (the `Supabase Preview` check, currently failing on `main` because the
  hosted project has PR #126's migration) and says it is left as is.
- **`docs/database/decisions/README.md`**: an index row for 0018.
- **`docs/database/decisions/0001-supabase-sql-source-of-truth.md`**: status
  line only, adding "the local-stack point is amended by
  [0018](../../database/decisions/0018-local-database-tests.md)".
- **`docs/database/README.md`**, Toolchain and workflow: step 4 becomes "Run
  `pnpm db:test` (Docker; CI runs the same job on every PR)", and the intro
  cites ADR 0018.
- **`supabase/tests/README.md`**: rewrite Running (`pnpm db:test` inside
  `devenv shell` with Docker running; what it resets; `supabase stop`; the
  pinned CLI version; running one file with
  `bash scripts/db-test.sh supabase/tests/<file>.sql`). Keep the MCP section
  as the secondary way, with its caveat that live data can break unscoped
  lookups. Add the pass rule the runner enforces, and two writing rules: a
  test may not depend on rows it didn't create (CI's database is empty), and
  fixture lookups made as `postgres` must filter by the fixture org. Note that
  devenv's `supabase-cli` may be older than the keys in `config.toml`; if it
  rejects the config, use the pinned CLI version.

### Acceptance criteria

1. `.github/workflows/ci.yml` has the `database` job above, it uses no secrets,
   and the workflow still has `permissions: contents: read`.
2. On the PR head the `Database tests (pgTAP)` check is green, and its log
   shows `PASS` for every `supabase/tests/*.sql` file with its test count, the
   migration-set guard passing with the number of migrations applied, and the
   self-check passing.
3. The self-check proves the gate: in the same log, `fail_not_ok.sql`,
   `fail_no_plan.sql`, `fail_plan_mismatch.sql` and `fail_sql_error.sql` are
   each reported as failing for the expected reason, and both `pass_*.sql`
   pass. Breaking the runner's `not ok` or plan check makes the job red.
4. A migration file whose name doesn't match the version pattern, a migration
   the CLI fails to apply, or a version mismatch between files and
   `schema_migrations` each make the run exit non-zero with a message naming
   the file.
5. With Docker running, `pnpm db:test` inside `devenv shell` runs the whole
   suite with no other setup, and a single file runs with
   `bash scripts/db-test.sh supabase/tests/<file>.sql`.
6. `optimizer_apply_results_test.sql` passes in CI, and its `postgres`-role
   fixture lookups read only rows from its fixture orgs.
7. ADR 0018 exists, is in the ADR index, and amends 0001; ADR 0001's status
   line, the database README and `supabase/tests/README.md` match the new
   workflow.
8. `pnpm lint`, `pnpm check`, `pnpm exec tsc --noEmit` and the unit tests still
   pass, and the two existing CI jobs are unchanged.
9. The PR body reports the job's wall time and the pinned CLI version.

## Commits

1. `Add plan for CI database tests` (main agent): this file.
2. `Add a local pgTAP runner with self-check fixtures` (implementer):
   `scripts/db-test.sh`, `scripts/db-test-fixtures/*.sql`, the `db:test`
   script in `package.json`, `pkgs.postgresql_17` in `devenv.nix`.
3. `Scope optimizer test fixture lookups to their orgs` (implementer):
   `supabase/tests/optimizer_apply_results_test.sql`.
4. `Run the pgTAP tests in CI` (implementer): the `database` job in
   `.github/workflows/ci.yml`, with the pinned CLI version.
5. `Record local database tests in ADR 0018` (implementer): the new ADR, the
   ADR index row, the ADR 0001 status line, `docs/database/README.md`,
   `supabase/tests/README.md`.

Push after commit 2 (and after every later commit). If the implementer has no
Docker, commit 4 is pushed early and the CI run on the PR is the test bed for
commits 2 and 3. A failing run is fixed in a new commit, never by weakening a
check.

## Unhappy paths

- **No Docker, no CLI or no `psql` locally**: the runner exits 2 with a hint
  before touching anything.
- **A migration doesn't replay on an empty database** (for example it depends
  on hosted-only state): the reset fails and CI is red. That is the regression
  the job exists to catch; the fix goes in the migration's own PR.
- **A test needs data it didn't create**: the clean-database guard and the
  empty CI database make it fail in CI. The README rule tells authors to make
  it self-contained.
- **A test errors halfway**: `ON_ERROR_STOP` stops that file, the runner marks
  it failed, rolls nothing forward (the file's own transaction is discarded
  with the session) and goes on to the next file.
- **A test hangs on a lock**: `statement_timeout` (5 minutes) fails that
  statement, and the job's `timeout-minutes: 20` caps the run.
- **pg_cron fires during a run** (`expire-quotes` hourly at :15,
  `generate-invoices` daily): it sees only committed data, and the empty
  database has none, so it can't touch a test's uncommitted rows.
- **Image pull fails or is rate-limited**: the job fails at `db start`; rerun
  it. Caching images is out of scope.
- **A developer's local stack has data**: `pnpm db:test` resets it. The README
  says so in its first line about the command.
- **#126 lands, or the history is flattened**: nothing to change; the runner
  applies and checks whatever is in `supabase/migrations/`, and globs whatever
  is in `supabase/tests/`.
- **CLI behaviour differs from A1 to A4**: the stop rule in each assumption
  applies, logged in the Scope-change log.

## Out of scope

- Supabase branching, and any write to the hosted project.
- Running `supabase/seed.sql` in CI (a seed smoke test is a possible follow-up).
- Checking `src/types/database.ts` against the local schema
  (`supabase gen types --local`); that file is on #126's list, so it's a
  follow-up.
- Running the Supabase advisors or `supabase db lint` locally.
- A Vitest integration project against the local database.
- Docker-in-Docker for `.devcontainer/devcontainer.json`.
- Caching Docker images in CI.
- Renaming or merging test files (the flatten work owns that).

## Dependencies not to add

- No npm packages (no `pg`, no `supabase` npm wrapper).
- No pg_prove, Perl, or `supabase test db` image.
- No GitHub Actions beyond `actions/checkout` and `supabase/setup-cli`.
- No secrets or tokens in CI.

## Verify command

Static checks, anywhere:

```
pnpm install --frozen-lockfile && pnpm lint && pnpm check && pnpm exec tsc --noEmit && pnpm exec vitest run --project unit
```

The database suite, on a machine with Docker running, inside `devenv shell`:

```
pnpm db:test
```

And on the PR head in CI (the gate when the verifying session has no Docker):

```
sha=$(gh api repos/AbsoluteCRM/CRM/pulls/139 --jq .head.sha)
for i in $(seq 50); do out=$(gh api "repos/AbsoluteCRM/CRM/commits/$sha/check-runs" --jq '.check_runs[] | select(.name=="Database tests (pgTAP)") | .status + " " + (.conclusion // "")') && [ "${out%% *}" = completed ] && break; sleep 30; done; echo "$sha: $out"; [ "$out" = "completed success" ]
```

It takes the PR's head sha from GitHub, polls every 30 seconds for at most 50
tries (25 minutes) until the check run finishes, then must print
`completed success`. If it runs out of tries while the job is still running,
run it again. (`gh pr checks` uses GraphQL, which these sessions
can't reach, so the REST check-runs endpoint is used.)

## Verification

The Definition of done from the workflow, with these notes:

- Procedure tests, stories and running the app: N/A, no procedure, UI or
  route changes.
- Schema checklist item: N/A, no schema change. The pgTAP suite must still
  pass, in CI.
- The CI log is linked from the PR body as the evidence for acceptance
  criteria 2 and 3.
- Optionally, the main agent runs the edited
  `optimizer_apply_results_test.sql` on the hosted project through
  `execute_sql` (it rolls back) to confirm the `r11` failure is gone there too.

## Follow-ups

After #126 merges (those files are on its list):

- `CLAUDE.md`: add `pnpm db:test` to Commands, and in the CI paragraph say the
  workflow also runs the pgTAP suite in a third job (`Database tests
(pgTAP)`) on the Supabase CLI's local Postgres.
- `docs/process/feature-workflow.md`: Merge drops "There is no CI here"; the
  Definition of done's schema item names `pnpm db:test` or the CI job; Layer
  rules say local pgTAP runs are open to any agent with Docker, while hosted
  runs stay with the main agent.

Not tied to #126:

- Make the job a required check (user's call, see Open questions).
- A seed smoke test, a type-drift check and local advisors (Out of scope).

## Audit log

### Round 1 (`plan-auditor`): needs-changes, confidence medium

| #   | Blocking finding (recurring?)                                                           | Resolution                                                                                        |
| --- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | The Docker-free gate `gh pr checks` uses GraphQL, which these sessions can't reach (no) | fixed: the Verify command polls the REST check-runs endpoint for the `Database tests (pgTAP)` run |

- **Non-blocking**: adopted during the build (ADR index row and the 0001 status note; D3's third output style; always read `supabase status -o env`; push after commit 2; soften D9; note package.json overlap with #138; README note on the devenv CLI version). ADR number: 0017 went to PR #140, so this ADR is 0018.
- **Confidence**: stays at 85% because the runtime assumptions A1 to A4 can only be settled by the first CI run, and each has a stop rule. No user answer can raise it.

### Round 2 (`plan-auditor`): pass, confidence high, non-blocking adopted

- **Non-blocking**, adopted into this text: the round-1 notes above are now in
  the body (D3, runner step 4, Commits, D9, the PR overlap note, the README
  note); ADR 0018 everywhere with its index row; the Verify loop reads the head
  sha from the PR and is capped at 50 tries; ADR 0018 notes the Supabase
  GitHub integration's `Supabase Preview` check and leaves it as is; the two
  user questions are in Open questions with their default.

### Review round 1 (`reviewer`): needs-changes, confidence high

| #   | Blocking finding (recurring?)                                                                                                                                                                                 | Resolution                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The self-check tested only that `fail_*` fixtures failed, not why; `finish()` prints `# Looks like`, so removing the `not ok` or planned-versus-ran check left the job green, against criterion 3 and D5 (no) | fixed in 31668d1: each `fail_*` fixture has an `-- expect-reason:` line, and the self-check compares the start of the runner's reason with it |

- **Non-blocking**: adopted `persist-credentials: false` on the database job's checkout, and the PR body update (wall time, CLI version, CI log). Kept tag pins for actions, matching the existing jobs.

### Review round 2 (`reviewer`): pass, confidence high

- Checked by deleting each runner check in a harness built from the script: each deletion turns a fixture's self-check red.
- **Non-blocking**: adopted. Added `fail_two_plans.sql` and `fail_empty_plan.sql`, so the two plan-line checks have fixtures too, and a `fail_*` fixture with no `-- expect-reason:` line now says so.
- No security-gated path is touched, so `security` doesn't gate this PR.

## Scope-change log

_None._
