# Plan: Flatten the migrations into 15 domain files

- **Slug / branch**: `flatten-migrations` / `db/flatten-migrations`
- **Tier**: full (every schema file, the hosted project's migration
  history, and the security-gated paths `supabase/migrations/**` and
  `src/server/**`)
- **Status**: draft
- **Confidence**: 95%, because the user approved the flatten and the
  history-only rollout, the coordinator relayed the defaults the user
  accepted (later-added columns go inside `create table`), and the repo and
  hosted-project facts below were checked on 2026-12-11. What is still
  assumed: that nothing merges into `supabase/migrations/` on `main` between
  this plan and the merge (checked again before the live step).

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
| Q4  | Merge?                                                | No. Open the PR for review; Eric or Nick merges                                                                                                                                                |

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
  definition. Function bodies are otherwise copied byte for byte from their
  final definition, so no behaviour can change.
- **D4**: Five pgTAP files named after migrations that vanish are renamed
  (`git mv`; contents unchanged except comments that cite file names):
  `review_fixes` → `billing_scheduling`, `followup_hardening` →
  `cross_row_guards`, `hosted_member_metrics` → `member_metrics`,
  `monthly_service_unit` → `service_units`, `quote_send_merge` →
  `quote_send`. `audit_regressions` and `crew_lifecycle` keep their names:
  they name an audit and a feature, not a migration.
- **D5**: The equivalence harness (bootstrap stub, replay script, catalog
  fingerprint) lives in the project's shared files, not in the repo. It is a
  one-off proof; the repo keeps only its result in this plan and the PR.

## Open questions

- None that change the files. The live step's timing is settled in Commits
  (step 8) and asked of Eric when it's ready.

## Assumptions

| Assumption                                                                                                   | User-confirmed?                                 |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| The hosted project must keep its data, storage objects and Vault secrets                                     | yes (history-only repair was the approved plan) |
| Nick's `20261210165505` stays a trailing migration and his branch is not touched                             | yes (coordinator rule, 2026-12-10)              |
| Column order (`attnum`) may differ between a fresh replay and the hosted project                             | yes (Q2 accepted that trade)                    |
| No other migration lands on `main` before this PR merges; if one does, it stays a trailing file after the 15 | no (checked at step 8)                          |

## Design refs

- Mock: none (no UI).
- Screens: none.

## Layers touched

- [x] Migration (`supabase/migrations/…`)
- [x] RLS policies / pgTAP tests (renames only; policies unchanged)
- [x] `docs/database` (README, tables provenance, ADR 0017)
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

1. Fail unless the table holds exactly the 50 versions from `main` plus
   `20261210165505` (and any trailing version that landed since, which is
   left alone).
2. Copy the 50 rows into `supabase_migrations.schema_migrations_flatten_backup`.
3. Delete the 50 rows.
4. Insert the 15 rows (`version`, `name`, `statements` = the file's text as
   one element, `created_by` = the same value the existing rows use).
5. Fail unless the table now holds the 15 plus the trailing versions.

No DDL runs on `public`, `private`, `storage` or `cron`. Undo is the same
transaction in reverse from the backup table, kept until the PR merges.
Before the step: export the 50 rows to the project's shared files as a
second backup.

### Docs

- `docs/database/README.md`: replace the history preamble, the "Rebaseline
  (ADR 0010)" paragraph and the "Migration plan" table with the 15-file list.
  Fix the broken ADR 0016 link and the locking bullet the audit flagged
  (E-02), since they sit in the replaced text.
- `docs/database/tables/*.md`: provenance lines that cite vanished files now
  cite the domain file (E-08).
- New `docs/database/decisions/0017-second-flatten.md`, amending ADR 0001 and
  ADR 0010: why, the history-only rollout, the column-order difference, and
  when the never-edit rule takes over for good (from the first real tenant).
- Not touched here, because Nick's #126 changes them: `CLAUDE.md` ("rebaselined
  2026-10-07"), `docs/process/feature-workflow.md`, `docs/database/rls.md`.
  A follow-up after #126 merges updates those two mentions.
- Old plans in `docs/plans/` keep their file names: they are the record of
  what was done then.

### Code comments

`src/server/optimizer/inputs.ts:4`, `src/integrations/routes/routes.ts:78`,
`src/mocks/README.md:34`, `src/types/database-client.ts:6` and
`supabase/tests/crew_lifecycle_test.sql` cite migration file names; they cite
the domain file instead.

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
   allowed difference, and a second check lists every column whose position
   differs so the reviewer can see it is only the folded-in ones.
3. All 18 pgTAP files pass on the new replay (625 checks today).
4. `supabase/seed.sql` loads without error on both replays (it calls the app's
   own functions, so it exercises them end to end; its counts vary run to run
   because it picks some values at random), and `supabase/seed/teardown.sql`
   then runs clean.
5. Nick's `20261210165505_visit_completion_photos.sql` (read from his branch,
   not committed) applies on top of both and the fingerprints still match.
6. The hosted project's fingerprint (read-only) equals the new replay's,
   apart from the differences that already exist today between the old
   replay and the hosted project: Nick's objects, Postgres 17's `MAINTAIN`
   privilege and the platform's grants, the `rls_auto_enable` platform
   function, and comments and line endings in 26 function bodies.
7. `src/types/database.ts` needs no change.
8. After step 8, `list_migrations` shows the 15 versions plus
   `20261210165505`, and the Supabase Preview check on the PR does not fail
   for a reason this PR adds.

## Commits

1. `Add the migration flatten plan` (main agent): this file.
2. `Flatten the migrations into 15 domain files` (main agent): the 15 new
   files, the 50 deletions. Builds and replays on its own.
3. `Rename pgTAP files after their domains` (main agent): the five `git mv`s
   and the comments in test files that cite migration names.
4. `Point comments and docs at the domain files` (main agent): code
   comments, `docs/database` README and tables, ADR 0017.
5. `Record the flatten audit and review verdicts` (main agent).
6. (After Eric's yes, before the merge) the hosted history repair, step 8
   below. It is not a commit; the PR body and this plan record when it ran.

Steps outside commits:

7. Open the PR as a draft, then ready for review once reviewer and security
   pass.
8. Hosted history repair: only after Eric says yes in the thread, and only
   once the PR is approved and about to merge, so `main` and the hosted
   history differ for minutes, not days. Re-run `list_migrations` first. If
   the PR then doesn't merge, undo from the backup.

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
- **Supabase Preview** replays the 15 files on a preview branch. If it fails
  only because the hosted project has Nick's remote-only version (as it does
  on every PR today), that's the existing failure, not this PR's.
- **Concurrency on the hosted project**: none of the CI or deploy jobs write
  `schema_migrations` except the Supabase integration, which only reads it
  on PRs.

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

plus, for the schema (harness in the project's shared files, `flatten/`):

```
bash flatten/replay.sh <old-dir> out-old supabase/tests && bash flatten/replay.sh supabase/migrations out-new supabase/tests && diff out-old/fingerprint.txt out-new/fingerprint.txt
```

## Verification

- Definition of done from the workflow (tsc, lint, prettier, unit tests;
  reviewer and security pass).
- Acceptance criteria 1–8 above, with the numbers in the PR body.
- The advisors are not re-run against a fresh replay (no Supabase stack
  here); the hosted project's schema doesn't change, so its advisor findings
  can't either.

## Audit log

_Not yet audited._

## Scope-change log

_None._
