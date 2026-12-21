# Plan: Flatten the migrations into 15 domain files

- **Slug / branch**: `flatten-migrations` / `db/flatten-migrations`
- **Tier**: full (every schema file, the hosted project's migration
  history, and the security-gated paths `supabase/migrations/**` and
  `src/server/**`)
- **Status**: implemented
- **Confidence**: 95%, because the user approved the flatten and the
  history-only rollout, the coordinator relayed the defaults the user
  accepted (later-added columns go inside `create table`), and the repo and
  hosted-project facts below were checked on 2026-12-11. What is still
  assumed: that nothing else merges into `supabase/migrations/` on `main`
  first (checked again before the live step; Unhappy paths say what happens
  if it does). There is no plan-mode file: this session runs without plan
  mode, so the plan was approved in the thread and lives only here.

## Original request

> Work on all our outstanding issues and get PRs open for me to review. As
> always, PLAN before implementing. Ask questions now if you need anything

> 8: yes

(Item 8 was "flatten the 50 migrations into 15 domain files", from the
2026-12 codebase audit, finding E-01.)

> Plans look good. Begin working

## Goal

`supabase/migrations/` reads as the current schema again. Today 50 files
build it, 26 functions are defined two to four times, and columns, enum
values and a whole prototype table are created and then reworked or dropped
(audit write-up: `docs/audit/2026-12-codebase-audit/e-db-docs.md`,
"Migration flatten proposal"). Replace them with 15 domain files that build
exactly the same database, prove it, and bring the hosted project's
migration history in line without running any DDL on it. Data, storage
objects and Vault secrets on the hosted project are untouched.

## Decisions

| #   | Question                                              | Answer (user's words or a faithful summary)                                                                                                                                                    |
| --- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Flatten the migrations?                               | "8: yes" (Eric, 2026-12-11 13:31 UTC)                                                                                                                                                          |
| Q2  | Columns added after a table was created               | Written into `create table` (the suggested default, accepted with "Plans look good. Begin working" and relayed by the coordinator)                                                             |
| Q3  | Reset the hosted project, or repair its history only? | History only: rewrite `supabase_migrations.schema_migrations`, no DDL. The plan Eric approved said so. The live step still waits for his own explicit yes in the thread, asked when it's ready |
| Q4  | Merge?                                                | No. Open the PR for review; Eric or Nick merges. The PR stays a draft until the hosted history repair has run, so it can't be merged before it                                                 |

Agent defaults (minor; the user may veto them):

- **D1**: Versions `20261210160001` to `20261210160015`. They must sort
  before Nick's `20261210165505_visit_completion_photos` (on the hosted
  project, not on `main`), because his file replaces `authorize_image_upload`
  and a fresh replay must apply it after `15_uploads`. Nothing else on the
  hosted project sorts between them.
- **D2**: Enum values that were added later (`service_unit` `'monthly'`,
  `service_frequency` `'as_needed'`) are declared inline in the positions
  that give the same `enumsortorder` as today.
- **D3**: The superseded fix-file headers, the history narration in
  comments ("Same as 2026… except") and the repeated `revoke`/`grant` after a
  `create or replace` go. "Why" comments stay, taken from the final
  definition. Function bodies, including every comment inside `$$ … $$`,
  are copied byte for byte from their final definition (the fingerprint
  hashes them), so no behaviour can change.
- **D4**: Five pgTAP files named after fix migrations (rather than a
  feature) are renamed
  (`git mv`; contents unchanged except comments that cite file names):
  `review_fixes` → `billing_scheduling`, `followup_hardening` →
  `cross_row_guards`, `hosted_member_metrics` → `member_metrics`,
  `monthly_service_unit` → `service_units`, `quote_send_merge` →
  `quote_send`. `audit_regressions` and `crew_lifecycle` keep their names:
  they name an audit and a feature, not a fix. The feature-named files
  (`geocoding`, `service_areas`, `route_builder_rpcs`, …) keep their names.
  `supabase/tests/README.md`'s "one file per migration domain" becomes "one
  file per feature or domain".
- **D5**: The equivalence harness (bootstrap stub, replay script, catalog
  fingerprint, `prove.sh`) lives in the project's shared files
  (`/mnt/project-files/flatten/`), not in the repo. It is a one-off proof; the
  repo keeps its result in this plan and the PR. It replays on Postgres
  16.16 with stubs for `auth`, `storage` and `vault`; the hosted project runs
  17.6 (and `config.toml` says 17). Nothing in the migrations uses a 17-only
  feature, and the hosted comparison (criterion 6) covers the real platform.
  If PR #139 (local Supabase database tests in CI) lands first, its replay
  on real Supabase 17 runs too.
- **D7**: ADR 0019 says the never-edit rule (ADR 0001) holds for good from
  the first real tenant on, so there is no third flatten after launch. This
  is a new standing rule, so it's put to Eric with the PR and dropped if he
  says no.
- **D6**: ADR number 0019. Open PRs #140 and #139 already take 0017 and
  0018; the number is checked again when the PR opens. The ADR index
  (`docs/database/decisions/README.md`) gets its row.

## Open questions

- None that change the files. The live step's timing is settled in Commits
  (step 8) and asked of Eric when it's ready.

## Assumptions

| Assumption                                                                                                                    | User-confirmed?                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| The hosted project must keep its data, storage objects and Vault secrets                                                      | yes (history-only repair was the approved plan)               |
| Nick's `20261210165505` stays a trailing migration and his branch is not touched                                              | yes (coordinator rule, 2026-12-10)                            |
| Column order (`attnum`) may differ between a fresh replay and the hosted project                                              | yes (Q2 accepted that trade)                                  |
| No other migration lands on `main` before this PR merges; if one does, it stays a trailing file after the 15                  | no (checked at step 8)                                        |
| `20261211142218_invite_confirmed_email` (PR #137) is on the hosted project already and stays a trailing migration like Nick's | no (fact checked 2026-12-11; the PR is the security thread's) |

## Design refs

- Mock: none (no UI).
- Screens: none.

## Layers touched

- [x] Migration (`supabase/migrations/…`)
- [x] RLS policies / pgTAP tests (renames only; policies unchanged)
- [x] `docs/database` (README, tables provenance, ADR 0019)
- [ ] Types (`pnpm db:types`): unchanged, checked (see Verification)
- [ ] Middleware
- [ ] tRPC procedures
- [ ] Routes / loaders
- [ ] UI components
- [ ] Stories
- [ ] Tests (app): none
- [ ] Sentry
- [ ] Design record

Security-gated paths touched: `supabase/migrations/**` (every policy, grant
and security-definer function is rewritten into new files) and
`src/server/optimizer/inputs.ts` (a comment). The `security` agent gates the
merge.

## Changes

### Schema

The 15 files and what goes in each follow the audit's proposal tables (a)
and (b) in `docs/audit/2026-12-codebase-audit/e-db-docs.md`, which map
every current file to its target:

| #   | File                                | Contents (final state only)                                                                                                                                                        |
| --- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01  | `20261210160001_foundation`         | Extensions (including `supabase_vault`), `private` schema, default privileges, `uuid_generate_v7`                                                                                  |
| 02  | `20261210160002_tenancy_identity`   | Organizations, profiles, members (availability and metrics columns inline), invitations, pay rates, sequences, RLS helpers, org RPCs, `accept_invitation`, `time_off` and its RPCs |
| 03  | `20261210160003_clients_properties` | Clients, contacts, properties (geocoding columns inline), portal users, `geocode_cache`                                                                                            |
| 04  | `20261210160004_catalog_tax`        | Services with `service_unit`/`service_frequency` declared complete, scalar `frequency`, season and precipitation columns inline; tax rates; default taxes                          |
| 05  | `20261210160005_crews`              | Crews (`disabled_at` inline), crew members, crew-builder RPCs                                                                                                                      |
| 06  | `20261210160006_requests`           | Requests (`info_needed` inline, no `preferred_frequency`), request items, submission log, final `get_portal`, `submit_request`, `submit_request_cart`                              |
| 07  | `20261210160007_quotes`             | Quotes, lines, taxes, share tokens, messages, final quote functions, one `expire-quotes` cron job                                                                                  |
| 08  | `20261210160008_jobs_visits`        | Jobs, job lines, visits, attachments, the `org-files` bucket and policies, final `generate_visits`, `job_from_quote`                                                               |
| 09  | `20261210160009_routing`            | Routes, members, stops, optimization runs, final route guards, crew lifecycle, Route Builder RPCs, `publish_route`                                                                 |
| 10  | `20261210160010_service_areas`      | `normalize_multipolygon`, regions, areas, rotations, `properties.service_area_id` (an `alter`, since areas need crews)                                                             |
| 11  | `20261210160011_route_planning`     | `order_stops`, `generate_draft_routes`, optimizer inputs and results, `schedule_approved_request`                                                                                  |
| 12  | `20261210160012_invoices_payments`  | As today, with the final guard and invoice functions and the tax-rate trigger                                                                                                      |
| 13  | `20261210160013_time_tracking`      | Unchanged                                                                                                                                                                          |
| 14  | `20261210160014_worker_api`         | As today plus `worker_join_visit`                                                                                                                                                  |
| 15  | `20261210160015_uploads`            | Final `authorize_image_upload` and `get_r2_upload_config`                                                                                                                          |

The 50 current files are deleted in the same commit. Objects that existed
only on the way (the prototype `service_regions` table and its function,
`requests.preferred_frequency`, `services.frequencies`, the `'each'` enum
value, the grant-then-revoke column grants) never appear.

### Hosted project (step 8, after Eric's explicit yes)

One `execute_sql` call, in one transaction, touching only
`supabase_migrations.schema_migrations`:

It is a single `do $repair$ … $repair$` block (a tag none of the files
use), so any failed check rolls back everything:

1. Raise unless the table holds all 50 old versions, listed explicitly in
   the block (not read from `main`), and none of the 15 new ones. Versions
   not in that list (Nick's `20261210165505`, the security thread's
   `20261211142218`, anything newer) are left alone. "Trailing" always means
   "not one of the 50", never a version range, because one of the 50
   (`20261210192112`) sorts after the new ones.
2. Copy the 50 rows into `supabase_migrations.schema_migrations_flatten_backup`,
   then `revoke all` on that table from `anon`, `authenticated` and `public`.
3. Delete the 50 rows.
4. Insert the 15 rows: `version`, `name`, `statements` = the file's text as
   one element (the shape 26 of the existing rows have), `created_by`,
   `idempotency_key` and `rollback` null, as on the rows a history repair
   wrote before.
5. Raise unless the table now holds the 15 plus the same trailing versions
   as before.

No DDL runs on `public`, `private`, `storage` or `cron`; creating the backup
table in `supabase_migrations` is the only DDL. Before the step, the 50 rows
are also exported to the project's shared files. Undo is the same block in
reverse from the backup table. The backup table is dropped a week after the
merge, by the main agent, with Eric's yes (it's DDL on the hosted project).

The repair goes before the merge, and the PR stays a draft until it has
run. After the repair, the PR's 15 files no longer change; if they had to,
the stored `statements` would be rewritten in the same way.

### Docs

- `docs/database/README.md`: replace the history preamble, the "Rebaseline
  (ADR 0010)" paragraph and the "Migration plan" table with the 15-file list.
  Fix the broken ADR 0016 link and the locking bullet the audit flagged
  (E-02), since they sit in the replaced text.
- `docs/database/tables/*.md`: provenance lines that cite vanished files now
  cite the domain file (E-08).
- New `docs/database/decisions/0019-second-flatten.md` and its index row,
  amending ADR 0001 and
  ADR 0010: why, the history-only rollout, the column-order difference, and
  when the never-edit rule takes over for good (from the first real tenant).
- Not touched here, because Nick's #126 changes them: `CLAUDE.md` ("rebaselined
  2026-10-07"), `docs/process/feature-workflow.md`, `docs/database/rls.md`.
  A follow-up after #126 merges updates the mentions in those three files.
- Old plans in `docs/plans/` keep their file names: they are the record of
  what was done then.

### Code comments

`src/server/optimizer/inputs.ts:3-4`, `src/integrations/routes/routes.ts:78`,
`src/mocks/README.md:34`, `supabase/tests/crew_lifecycle_test.sql` and
`docs/database/tables/billing.md:166` (which cites a renamed test) cite
migration or test file names; they cite the domain file instead.

### Acceptance criteria

1. The 15 files replay on a fresh database without error, and so do the old
   50, with the same bootstrap.
2. The catalog fingerprint of both replays is identical: every column (type,
   not-null, default, generated, identity, column ACL), constraint, index,
   function (definition, ACL, owner), view, table (kind, ACL, owner, RLS
   flags, replica identity, options), sequence parameters, enum and its value
   order, domain and composite type, policy (public, private, storage),
   trigger, comment, default privilege, schema ACL, extension, publication
   membership, storage bucket and cron job. Column position is the one
   allowed difference; `prove.sh` prints the old and new column order of
   each table where it differs, so the reviewer can see it is only the
   folded-in columns that moved.
3. All 18 pgTAP files pass on the new replay (625 checks today).
4. `supabase/seed.sql` loads without error on both replays (it calls the app's
   own functions, so it exercises them end to end; its counts vary run to run
   because it picks some values at random), and `supabase/seed/teardown.sql`
   then runs clean.
5. Nick's `20261210165505_visit_completion_photos.sql` (read from his
   branch at `c3e371d`, not committed) applies on top of both, his
   `visit_completion_photos_test.sql` passes on both, and the fingerprints
   still match.
6. The hosted project's fingerprint (read-only) equals the new replay's,
   apart from the differences that already exist today between the old
   replay and the hosted project: Nick's objects, `accept_invitation` (PR
   #137's trailing migration), Postgres 17's `MAINTAIN` privilege and the
   platform's grants, the `rls_auto_enable` platform function, and comments
   and line endings in 26 function bodies.
7. `src/types/database.ts` needs no change. This is implied by 2, not
   tested separately: the types are generated from the hosted project,
   whose schema doesn't change, and they list columns alphabetically, so
   column position can't reach them.
8. After step 8, `list_migrations` shows the 15 versions plus the trailing
   ones, and nothing else.

## Commits

1. `Add the migration flatten plan` (main agent): this file, and later its
   audit rounds.
2. `Flatten the migrations into 15 domain files` (main agent): the 15 new
   files, the 50 deletions. Builds and replays on its own.
3. `Rename pgTAP files after their domains` (main agent): the five `git mv`s
   and the comments in test files that cite migration names.
4. `Point comments and docs at the domain files` (main agent): code
   comments, `docs/database` README and tables, ADR 0019.
5. `Record the flatten audit and review verdicts` (main agent). Sets the
   Status to `implemented` once the review passes.
6. (After Eric's yes, before the merge) the hosted history repair, step 8
   below. It is not a commit; the PR body and this plan record when it ran.

Steps outside commits:

7. Open the PR as a draft. Its body opens with "Draft on purpose: the
   hosted history repair runs first, on Eric's yes. Review it as normal."
8. Once reviewer and security pass and the PR is approved (a GitHub review
   on the draft, or Eric's word in the thread), ask Eric in the
   thread for his yes to the hosted history repair (separately from the
   approval, and quote his yes in this plan). Then re-run `list_migrations`,
   export the 50 rows, run the repair, check `list_migrations`, and mark the
   PR ready for review so it can merge. If it then doesn't merge, undo from
   the backup.

Recording the repair in this plan after reviewer and security pass is a
docs-only commit to this file; it doesn't change the files they reviewed,
so it doesn't void their passes (the reviewer re-checks the diff if asked).

## Unhappy paths

- **A replay fails partway**: the harness stops at the failing file and
  prints the error; nothing is committed until both replays pass.
- **Fingerprints differ**: each differing object is listed by name; fix the
  file, never the harness, unless the harness is shown to be wrong (and then
  the change applies to both replays).
- **Something lands in `supabase/migrations/` on `main` first**: merge `main`
  in. A new trailing file stays as it is (its version sorts after the 15). A
  change to one of the 50 files would be folded in and the proof re-run.
- **The history repair's checks fail** (unexpected rows): the transaction
  raises and rolls back; stop and tell Eric.
- **The PR doesn't merge after the repair**: run the undo from the backup
  table; the hosted history is then exactly as before.
- **The PR merges before the repair** (it shouldn't, as a draft): run the
  repair at once. Its check 1 lists the 50 old versions explicitly, so it
  doesn't depend on what `main` holds. Until it runs, other agents' database
  work stops at the workflow's `list_migrations` comparison, which is the
  safe outcome.
- **The Supabase GitHub integration**: preview branches are off for PRs
  (the check reports "skipped"), so it doesn't replay these files. On pushes
  to `main` it compares the hosted history with `supabase/migrations/` and
  today fails with "Remote migration versions not found in local migrations
  directory" (Nick's version). After the repair and merge it reports the
  same thing, for the same trailing versions, until #126 and #137 merge. It
  never applies the 15 files, because the hosted history already has them.
- **Concurrency on the hosted project**: no CI or deploy job writes
  `schema_migrations`. Nick and the security thread (the others who apply
  migrations) are told before the repair runs. Between the repair and the
  merge, other branches' `list_migrations` comparison and the CLI's
  `db push` see the 15 as unknown, so the repair runs only when Eric is
  ready to merge straight after.
- **The backup table can't be created** (the role lacks `create` on
  `supabase_migrations`): the block rolls back. Check
  `has_schema_privilege('supabase_migrations', 'CREATE')` read-only before
  asking Eric, and if it's false, keep the backup only as the exported file.
  In the same read-only check, confirm `anon` and `authenticated` have no
  `usage` on `supabase_migrations`.
- **PR #140** generates a message allowlist from `supabase/migrations/` and
  tests it. Two of its messages come only from the prototype
  `create_service_region` that vanishes here. Whichever PR lands second runs
  `pnpm db:messages` and commits the result.
- **PRs #139 and #140** edit the ADR index (`decisions/README.md`), and
  #139 also edits ADR 0001's status line, `supabase/tests/README.md` and
  `optimizer_apply_results_test.sql`. Whichever lands second resolves the
  conflicts. #137 edits `review_fixes_test.sql`, which D4 renames; after a
  merge, check its edit sits in `billing_scheduling_test.sql`.
- **Old branches** `claude/quirky-sagan-fdf9td` and
  `features/minor-connections` carry copies of files now on `main`, and
  `features/public-request` and `features/teams` carry a
  `20261030220000_member_performance.sql` that was never applied (the hosted
  history doesn't have it). They are abandoned; nothing here changes for
  them.

## Out of scope

- Any schema change, however small. Behaviour is identical by construction.
- The seed add-ons (audit E-03) and the docs trim (E-02 parts outside the
  replaced README text, E-04, E-05): a separate PR after #126.
- `CLAUDE.md`, `feature-workflow.md`, `rls.md`: after #126 merges.
- Reordering columns on the hosted project to match fresh replays.

## Dependencies not to add

- None are added. The harness uses packages installed only on the cloud
  machine that runs it (Postgres 16.16, PostGIS, pg_cron, pgTAP).

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run --project unit && pnpm exec tsc --noEmit
```

plus, for the schema, from the repo root. It compares the working tree with
the merge base of `HEAD` and `origin/main` (the last `main` merged in, which
still has the old files and any trailing ones), then repeats both replays
with the migrations that are on the hosted project but not yet on `main`
(#126's photos, #137's invite check) on top, with their tests, unless a side
already has them, and exits non-zero on any failed
file, pgTAP check, seed or teardown, or fingerprint difference:

```
bash /mnt/project-files/flatten/prove.sh .
```

## Verification

- Definition of done from the workflow (tsc, lint, prettier, unit tests;
  reviewer and security pass).
- Acceptance criteria 1–8 above, with the numbers in the PR body.
- The advisors are not re-run against a fresh replay (no Supabase stack
  here); the hosted project's schema doesn't change, so its advisor findings
  can't either.

## Review log

### `reviewer`: pass, confidence high

Reproduced the proof (rc 0; 1749 and 1783 objects equal, 625 and 26 tests
on each side). No old file names left outside plans and the audit; column
order can't change behaviour (every `select *` targets its own row type);
cron jobs, grants and enum values are each set once and in order; doc
provenance and ADR 0019's claims match the files.

- **Non-blocking, adopted**: ADR 0019 is `Proposed` until the repair runs,
  since D7 is still Eric's to veto; three header comments that cited ADR
  0010 for worker RPCs now cite 0011 (comments outside bodies, fingerprint
  unchanged). The 15 files are frozen from here: the repair stores their
  text, so nothing after this commit touches `supabase/migrations/`.
- **Still to come, by design**: acceptance criteria 6 (hosted fingerprint)
  and 8 (`list_migrations` after the repair) wait for Eric's yes.

### `security`: pass, confidence high

Rebuilt both sets and compared RLS, table and column ACLs, policies,
security definer flags, `search_path`, function ACLs, default and schema
ACLs, buckets and cron jobs independently of the fingerprint: identical.
Merged column grants match the old net result column for column. No
secrets in the files.

- **Non-blocking, adopted**: the repair revokes all on the backup table
  and checks `anon`/`authenticated` have no `usage` on
  `supabase_migrations` first; each file's text gets a quoting tag that
  doesn't occur in it (already planned).

## Hosted repair record

Ran on 2026-12-11 after Eric's yes in the thread, with Nick told first on
his PR.

- **Before**: 52 rows (the 50 old versions plus `20261210165505` and
  `20261211142218`). Each row's version, name, statement count and
  statement hash was saved to the project's shared files.
- **Repair**: one `do $repair$` block in one transaction, as in Changes
  above: all five checks passed, the 50 rows went to
  `supabase_migrations.schema_migrations_flatten_backup` (no grants for
  `anon`, `authenticated` or `public`), and the 15 rows went in with
  `statements` set to each file's text and the other columns null.
- **After**: `list_migrations` shows the 15 new versions, then
  `20261210165505` and `20261211142218`. Each stored statement's hash
  matches its file.
- **Deviation (minor)**: no database-side fetch exists (`pg_net` and `http`
  aren't installed), so each file's text was first copied into a holding
  table, `supabase_migrations.flatten_staging`, in parts of 18 KB or less,
  and checked by hash before the repair read it. That table is dropped
  after the repair. The shared-files export holds hashes; the full old rows
  are in the backup table.
- **Still to do**: drop the backup table a week after the merge, with
  Eric's yes.

## Audit log

### Round 1 (`plan-auditor`): needs-changes, confidence high

| #   | Blocking finding (recurring?)                                                                                                                      | Resolution                                                                                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The verify command had a placeholder, mixed working directories, read scripts from a scratch folder, and passed when pgTAP or the seed failed (no) | Fixed: `prove.sh` is self-contained, reads its own folder, runs old/new with and without Nick's migration and test, and exits non-zero on any failure or difference. The command is now exact |
| 2   | The fingerprint skipped the `on_auth_user_created` trigger on `auth.users` (no)                                                                    | Fixed: triggers on `auth.users` are fingerprinted                                                                                                                                             |
| 3   | The plan said the Supabase integration replays the files on PRs; it doesn't (no)                                                                   | Fixed: Unhappy paths describe what it does (skipped on PRs, history check on `main`); criterion 8 now checks `list_migrations`                                                                |
| 4   | Nothing stopped a merge before the repair (no)                                                                                                     | Fixed: the PR stays a draft until the repair runs; a merged-first path is added, and the repair's guard lists the 50 versions explicitly                                                      |
| 5   | ADR 0017 (and 0018) are taken by open PRs, and the index wasn't updated (no)                                                                       | Fixed: ADR 0019 plus its index row, re-checked at PR time                                                                                                                                     |

- **Non-blocking, adopted**: one `do` block for atomicity; row shape copied
  from existing rows (read on the hosted project: `created_by`,
  `idempotency_key` and `rollback` null on repaired rows, one-element
  `statements` on 26 rows); backup-table cleanup owner; #140 messages and
  #139 conflicts; PG16 vs 17 noted (D5); factual slips (`database-client.ts`
  cites no migration, `inputs.ts:3-4`, `billing.md:166`); D4 criterion
  reworded and tests README; Nick's test added to criterion 5; criterion 7
  marked as implied; old member-performance branches recorded; plan-mode
  line explained; a repair-record commit doesn't void the passes.
- **Process**: Eric approved the summary of this plan before the audit.
  The round 1 fixes tighten the proof and the merge gate without changing
  what ships or what runs on the hosted project, so they don't need a new
  approval; Eric's yes to the hosted step is still asked separately.
- **Unresolved**: the row shape question was settled by a read-only query
  (above).
- **Pre-existing**: Supabase Preview fails on `main` because of Nick's
  remote-only version.

### Round 3 (`plan-auditor`): pass, confidence high

- **Non-blocking, adopted**: `prove.sh` reads the trailing files only when
  it needs them and now covers #137's `20261211142218` as well as Nick's
  (the coordinator asked for the same); D3 says comments inside bodies stay
  byte for byte; the two other old branches are listed; Commit 5 sets
  `implemented`.
- **Non-blocking, noted for the PR**: #139, #140, #136 and #137 also touch
  `docs/database/README.md` or `tables/*.md`, so whichever lands second
  resolves those conflicts; provenance lines are re-pointed rather than
  dropped (both meet E-08); the repair's payload size and dollar tag are
  checked before asking Eric; the unit-only Verify command is explained in
  the PR's Definition of done (no UI or stories change).

### Round 2 (`plan-auditor`): needs-changes, confidence high

| #   | Blocking finding (recurring?)                                                                                                 | Resolution                                                                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The proof was pinned to `e7d38fb` and always added Nick's file, so it would fail falsely once `main` gained #126 or #137 (no) | Fixed: `prove.sh` defaults to the merge base with `origin/main` and adds the photos files only when neither side has them; Verify command updated |
| 2   | Two lines still said ADR 0017 (yes, residual of round 1 #5)                                                                   | Fixed: every mention is 0019                                                                                                                      |

- **Non-blocking, adopted**: "trailing" defined as "not one of the 50" in
  the repair; backup-table privilege check and fallback; Nick told before
  the repair and the repair run only when a merge follows; D7 (never-edit
  from the first tenant) listed as a default Eric can veto; #139/#140/#137
  conflict notes corrected; column-order output now shows the columns;
  "approved" on a draft defined; "three files".
- **Process**: the auditor asked whether Eric's pre-audit approval stands.
  The audit rounds changed how the result is proven and gated, not what
  ships or what runs on the hosted project; logged here as relying on his
  approval, and he sees this plan when asked for the hosted step.

## Scope-change log

_None._
