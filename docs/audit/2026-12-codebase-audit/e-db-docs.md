# E — Database + docs

Scope: supabase/migrations/**, supabase/seed\*, supabase/config.toml (plus supabase/tests/README.md, as before), docs/** (database, design, plans, process, feature ui.md files, deploy.md, ops, uploads), README.md, CLAUDE.md, AGENTS.md, .cursorrules, .claude/agents/**, .github/**, .env.example. Refreshed against 1590e2e (origin/main after PRs #125, #127–#130), previous pass at 1f4c553.

## Summary

- **Migrations grew from 48 files / 10,575 lines to 50 / 10,687, and both new files are layering.** `20261210000000_single_service_frequency` redefines `get_portal` for the third time and `create_request_quote_draft` for the second (8 days after it was created), and drops the `services.frequencies` column that `20261015230000` created. `20261210192112` is a one-line `alter type … add value`. Functions defined more than once: 26 (was 25); superseded body lines: about 1,560 (was 1,472). The flatten proposal below is updated; it still lands at about 8,700 lines (8,550 with the banner trim). It stays a proposal.
- **None of the 12 previous findings was fixed.** The recent PRs touched only `docs/*/ui.md`, plans, `catalog-tax.md`, `quotes.md`, `requests.md` and `deploy.md`. The database README still lists four applied migrations as "pending", links a non-existent ADR, and misstates the locking model. CLAUDE.md still describes a finished mock-store move and a `todos` router that does not exist. The workflow doc still says "There is no CI here" and documents a `ctx.org` API.
- **The dead seed add-ons now cost maintenance.** PR #125 had to edit `supabase/seed/seed_recurring_jobs.sql` (its plan lists it as a file to update) even though seed.md says the add-ons aren't needed. About 1,465 lines of SQL can go.
- **rls.md, the security agent's reference, is wrong in a new place.** Its "by design" advisor row says `authenticated` can execute "all `portal_*`" functions. The `portal_token_*` functions are revoked from `authenticated` and granted to `service_role` only. The same row omits six definer RPCs that _are_ granted to `authenticated` (`delete_crew`, `post_quote_message`, `authorize_image_upload`, and the four time-off RPCs).
- **New doc slop from #128–#130:** the ui.md sections they added are change notes ("used to remount", "no longer mentions jobs", "is gone"), not screen specs. They restate decisions.md D1–D6 a third time (plan, decisions.md, ui.md). Two new ui.md files skip the README's required pointer and screens table. Five LFS screenshots are referenced by nothing.
- **Smaller new items:** `.cursorrules` is scaffold text (a "pokemon" example) with a false claim that CLAUDE.md already corrects. The seed.sql header restates seed.md. Three plans carry stale status lines, and one links absolute paths in a developer's home directory. `.env.example` lacks the Sentry variables CLAUDE.md says it holds.
- **Lines removable:** about 1,990 from migrations (flatten; about 2,140 with the banner trim), about 1,465 from seed add-ons, about 185 from README.md, about 75 from seed.md, about 35 from the seed.sql header, about 25 from .cursorrules, and about 130 from other doc trims. **Total about 3,900.**

---

# Migration flatten proposal (updated; a proposal only, nothing is applied)

## Context and goal

ADR 0010 already replaced 14 files with 11 domain files on 2026-10-07. Six fix files landed **the same day**, on top of the baseline (`review_fixes` … `route_stop_race_fix`). Thirty-two more followed over two months, many of them fix-on-fix:

- `guard_route_stop_date` is defined 4 times, and its last definition reverts its third.
- `send_quote` and `portal_token_get_quote` are each defined 4 times.
- `get_portal`, `create_quote_draft`, `quote_before_update` and `guard_payment_update` are each defined 3 times. `get_portal` gained its third definition on 2026-12-10.
- `create_request_quote_draft` was created on 2026-12-09 and redefined on 2026-12-10.
- `services.frequencies` (an array column) was created on 2026-10-15 and dropped on 2026-12-10 for a scalar `frequency`.
- `submit_request` is dropped and recreated 6 hours after it was created.
- A "reconcile" migration exists only because two branches both redefined `send_quote`.

Each domain file should read as the current schema again.

## (a) Target files, in order

The order respects foreign keys and `language sql` bodies, which are validated when they are created. Plpgsql bodies are not validated at creation, but keep the order anyway so the files read top-down.

| #   | Target file          | Contents (final state)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 01  | `foundation`         | Extensions (add `supabase_vault`, now in r2_image_upload), private schema, default privileges, `uuid_generate_v7`                                                                                                                                                                                                                                                                                                                                            |
| 02  | `tenancy_identity`   | orgs, profiles, members. Members get work_days/start/end and certifications/jobs_completed/hours_worked/rating **in the CREATE TABLE**, with plain CHECKs. Also invitations, pay rates, document_sequences, RLS helpers, final `accept_invitation`, `time_off` and its 5 RPCs, `clear_time_off`                                                                                                                                                              |
| 03  | `clients_properties` | clients, contacts, properties (with `geocode_accuracy` inline and the final `geocode_source` comment), portal users, `geocode_cache`                                                                                                                                                                                                                                                                                                                         |
| 04  | `catalog_tax`        | services: `service_unit` declared with `'monthly'` (not `'each'` plus a rename); `service_frequency` declared with `'as_needed'` (not a later `add value`); a scalar `frequency service_frequency not null default 'one_time'` inline (no `frequencies` array, no add-backfill-drop); season/color/equipment and the precipitation columns and enums inline. tax_rates, service_default_taxes                                                                |
| 05  | `crews`              | crews (with `disabled_at` inline), crew_members (grants once), `move_crew_member`, `set_crew_lead`                                                                                                                                                                                                                                                                                                                                                           |
| 06  | `requests`           | `request_status`/`request_source`, requests (no `preferred_frequency`; `info_needed` inline), request_items, request_submission_log, final (third) `get_portal`, final 8-argument `submit_request`, `submit_request_cart`                                                                                                                                                                                                                                    |
| 07  | `quotes`             | quotes (nullable `client_id`, request_id/revision/conditions inline; no grant-then-revoke of `status`/`declined_reason`), lines (frequency/season inline; `is_selected` never granted), taxes, share tokens, quote_messages, final `quote_before_update`, `create_quote_draft`, `send_quote`, `portal_token_*`, `approve`/`decline`, `sync_request_status`, final `create_request_quote_draft`, `expire_quotes` and **one** `cron.schedule('expire-quotes')` |
| 08  | `jobs_visits`        | jobs, job lines, visits, attachments, the `org-files` bucket and its policies, final `generate_visits`, `job_from_quote`                                                                                                                                                                                                                                                                                                                                     |
| 09  | `routing`            | routes (`optimized_stop_count` inline), route_members, route_stops, optimization_runs (with the one-active partial index), final `guard_route_stop_date`/`visit_rescheduled_unroute`/`reset_job_schedule`, `validate_optimization_run_refs`, crew lifecycle (`guard_route_crew_active`, `crew_history`, `delete_crew`), the Route Builder RPCs (final `add_route_stop`), `publish_route`                                                                     |
| 10  | `service_areas`      | `normalize_multipolygon`, service_regions (the real one only), service_areas, rotations, `ALTER properties ADD service_area_id`, the triggers and RPCs. The ALTER stays an ALTER: properties is created in 03 and areas need crews from 05                                                                                                                                                                                                                   |
| 11  | `route_planning`     | `order_stops`, `generate_draft_routes`, `optimizer_inputs`, `apply_optimization_results`, `schedule_approved_request`                                                                                                                                                                                                                                                                                                                                        |
| 12  | `invoices_payments`  | Everything in the current file, with final `invoice_before_update`, `create_invoice_for_visits`, `guard_payment_invoice`, `guard_invoice_visit`, `guard_payment_update` (void/refund version), the `guard_tax_rate_usable` trigger, cron                                                                                                                                                                                                                     |
| 13  | `time_tracking`      | Unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 14  | `worker_api`         | The current file plus `worker_join_visit`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 15  | `uploads`            | Final `authorize_image_upload` (company_logos branch) and `get_r2_upload_config`                                                                                                                                                                                                                                                                                                                                                                             |

Invoices (12) and time (13) could move earlier, since they depend only on 02–09. Keeping them after routing mirrors today's order and the ERD. Fifteen files is close to ADR 0010's eleven.

Note on 04: today `alter type … add value 'as_needed'` sits alone in its own file because Postgres can't use a new enum value in the transaction that adds it. In a fresh `create type … as enum (…, 'as_needed')` that restriction doesn't apply, so the one-line file simply vanishes.

## (b) Mapping: every current migration to its target file

| Current migration                                           | Goes to                                                                                                                                                                                 |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 20261002014117_foundation                                   | 01                                                                                                                                                                                      |
| 20261002014238_tenancy_identity                             | 02                                                                                                                                                                                      |
| 20261002014330_clients_properties                           | 03                                                                                                                                                                                      |
| 20261002014411_catalog_tax                                  | 04                                                                                                                                                                                      |
| 20261002014414_crews                                        | 05                                                                                                                                                                                      |
| 20261002014522_quotes                                       | 07 (its inline cron body is replaced by `expire_quotes()`)                                                                                                                              |
| 20261002014652_jobs_visits                                  | 08                                                                                                                                                                                      |
| 20261002014945_routing                                      | 09                                                                                                                                                                                      |
| 20261007215236_invoices_payments                            | 12                                                                                                                                                                                      |
| 20261007215256_time_tracking                                | 13                                                                                                                                                                                      |
| 20261007215337_worker_api                                   | 14                                                                                                                                                                                      |
| 20261007221518_review_fixes                                 | Split: generate_visits → 08, reset_job_schedule → 09, worker_join_visit → 14, accept_invitation → 02, tax trigger and invoice functions → 12                                            |
| 20261007222040_followup_hardening                           | Split: payment and invoice-visit guards → 12, route-stop guard and optimization-run refs → 09                                                                                           |
| 20261007223559_pending_payment_fix                          | 12 (superseded; vanishes)                                                                                                                                                               |
| 20261007223741_route_stop_guard_lock_fix                    | 09 (superseded; vanishes)                                                                                                                                                               |
| 20261007223941_void_payment_refund_fix                      | 12 (final `guard_payment_update`)                                                                                                                                                       |
| 20261007224517_route_stop_race_fix                          | 09 (final `guard_route_stop_date`, `visit_rescheduled_unroute`)                                                                                                                         |
| 20261014180000_crew_builder_mutations                       | 05                                                                                                                                                                                      |
| 20261014184500_crew_members_write_grants                    | Vanishes (05 already grants these)                                                                                                                                                      |
| 20261015230000_services_season_fields                       | 04 (inline; the `frequencies` array column and its grants never exist)                                                                                                                  |
| 20261016150000_requests_portal                              | 06                                                                                                                                                                                      |
| 20261016154500_portal_drop_frequency                        | 06 (final `submit_request`; its `get_portal` is now superseded too; the column never exists)                                                                                            |
| 20261018204500_quote_request_link_and_share_tokens          | 06 (info_needed), 07 (rest), 08 (job_from_quote)                                                                                                                                        |
| 20261018220000_quote_line_frequency                         | 07 (inline columns; its function redefinitions are superseded)                                                                                                                          |
| 20261027214207_quote_conversation                           | 07                                                                                                                                                                                      |
| 20261028193420_services_precipitation_settings              | 04 (inline)                                                                                                                                                                             |
| 20261029012936_rename_each_service_unit_to_monthly          | Vanishes (enum declared with `'monthly'` in 04)                                                                                                                                         |
| 20261029170000_quote_client_on_approval                     | 07                                                                                                                                                                                      |
| 20261029190000_team_availability                            | 02                                                                                                                                                                                      |
| 20261030120000_time_off_day_off_and_clear (SQL-less marker) | Vanishes                                                                                                                                                                                |
| 20261030184337_create_service_regions (prototype)           | Vanishes                                                                                                                                                                                |
| 20261030192000_create_service_region_function               | Vanishes                                                                                                                                                                                |
| 20261030200000_crew_lifecycle                               | 05 (column), 09 (trigger and functions)                                                                                                                                                 |
| 20261102193330_geocoding                                    | 03                                                                                                                                                                                      |
| 20261103025941_rename_legacy_service_regions                | Vanishes                                                                                                                                                                                |
| 20261103030208_service_areas                                | 10                                                                                                                                                                                      |
| 20261103030214_convert_legacy_service_regions               | Vanishes                                                                                                                                                                                |
| 20261103120000_route_builder_rpcs                           | 09                                                                                                                                                                                      |
| 20261103150000_generate_draft_routes                        | 11                                                                                                                                                                                      |
| 20261103162017_r2_image_upload                              | 01 (vault extension), 15                                                                                                                                                                |
| 20261103180000_optimizer_apply_results                      | 09 (column, index), 11 (functions)                                                                                                                                                      |
| 20261106150625_reconcile_quote_send_optional_items          | 07 (final `send_quote`)                                                                                                                                                                 |
| 20261106201525_restrict_company_logo_uploads                | 15 (final `authorize_image_upload`)                                                                                                                                                     |
| 20261106203101_reconcile_hosted_member_metrics              | 02 (inline columns and checks; the `DO $$ if not exists` block vanishes)                                                                                                                |
| 20261130180000_clear_time_off                               | 02                                                                                                                                                                                      |
| 20261130190000_approved_request_dispatch                    | 11 (schedule_approved_request), 09 (publish_route), 07 (final portal_token_get_quote, post_quote_message, portal_token_list/post_message)                                               |
| 20261207234847_allow_published_route_additions              | 09 (final `add_route_stop`)                                                                                                                                                             |
| 20261209013546_request_portal_cart                          | 06 (request_items, submit_request_cart), 07 (its `create_request_quote_draft` is superseded)                                                                                            |
| **(new)** 20261210000000_single_service_frequency           | 04 (`frequency` column inline; the add, backfill `update`, set-default/not-null and `drop column frequencies` vanish), 06 (final `get_portal`), 07 (final `create_request_quote_draft`) |
| **(new)** 20261210192112_as_needed_service_frequency        | Vanishes (enum declared with `'as_needed'` in 04)                                                                                                                                       |

## (c) Objects that vanish, and definitions that collapse

**Created and then dropped or renamed (gone entirely):**

- The prototype `public.service_regions` table (Polygon, crew_id), its 2 indexes, trigger, grants and 4 policies, and `public.create_service_region(uuid,text,uuid,jsonb)`. Its later rename to `legacy_service_regions`, the conversion `INSERT`, and the drop all go too.
- `requests.preferred_frequency` and the 9-argument `submit_request(…, service_frequency, …)`.
- **(new)** `services.frequencies service_frequency[]`, its column grants and its "at least one" check. Also the backfill `update … unnest(s.frequencies) with ordinality` in 20261210000000:4-13.
- Enum value `service_unit.'each'`, and **(new)** the separate `add value 'as_needed'`.
- The inline-SQL `expire-quotes` cron body (rescheduled under the same name in 20261018204500).
- The `update (status, declined_reason)` grant on quotes and the `update (is_selected)` grant on quote_line_items. Both are granted in 20261002014522 and revoked later.
- The SQL-less marker `20261030120000`.

**Defined N times, collapsing to the final definition** (superseded lines in brackets):

| Function                               | Definitions   | Final location                          | Superseded lines |
| -------------------------------------- | ------------- | --------------------------------------- | ---------------- |
| `send_quote`                           | 4             | 20261106150625                          | 198              |
| `portal_token_get_quote`               | 4             | 20261130190000                          | 178              |
| `create_quote_draft`                   | 3             | 20261029170000                          | 158              |
| `quote_before_update`                  | 3             | 20261029170000                          | 76               |
| `create_invoice_for_visits`            | 2             | 20261007221518                          | 71               |
| `submit_request`                       | 2             | 20261016154500                          | 64               |
| `invoice_before_update`                | 2             | 20261007221518                          | 61               |
| `guard_route_stop_date`                | 4             | 20261007224517                          | 60               |
| **(new)** `create_request_quote_draft` | 2             | 20261210000000                          | 59               |
| `accept_invitation`                    | 2             | 20261007221518                          | 55               |
| `add_route_stop`                       | 2             | 20261207234847                          | 55               |
| `get_portal`                           | **3** (was 2) | **20261210000000** (was 20261016154500) | **55** (was 26)  |
| `post_quote_message`                   | 2             | 20261130190000                          | 53               |
| `portal_token_post_message`            | 2             | 20261130190000                          | 53               |
| `guard_payment_update`                 | 3             | 20261007223941                          | 43               |
| `generate_visits`                      | 2             | 20261007221518                          | 40               |
| `job_from_quote`                       | 2             | 20261018204500                          | 40               |
| `approve_quote`                        | 2             | 20261018204500                          | 39               |
| `reset_job_schedule`                   | 2             | 20261007221518                          | 38               |
| `authorize_image_upload`               | 2             | 20261106201525                          | 32               |
| `decline_quote`                        | 2             | 20261018204500                          | 29               |
| `portal_token_approve`                 | 2             | 20261029170000                          | 27               |
| `portal_token_list_messages`           | 2             | 20261130190000                          | 27               |
| `guard_invoice_visit`                  | 2             | 20261007222040                          | 20               |
| `visit_rescheduled_unroute`            | 2             | 20261007224517                          | 15               |
| `guard_payment_invoice`                | 2             | 20261007215236→222040                   | 14               |
| **Total**                              | 62 → 26       |                                         | **about 1,560**  |

Also measured: 176 function definitions in total (was 174). Re-count with `grep -oiE "create (or replace )?function +(public|private)\.[a-z_0-9]+" | sort | uniq -c`.

Repeated `revoke`/`grant` after a `create or replace` also go, since `create or replace` keeps ACLs and the files say so themselves (e.g. 20261106150625:80, 20261029170000:411). So do the multi-paragraph fix headers ("Fixes from the reviewer…", "Reconcile main's…", "Same as 20261018220000 except…").

## (d) Estimated size

| Item                                                                                                                 | Lines           |
| -------------------------------------------------------------------------------------------------------------------- | --------------- |
| Today (50 files)                                                                                                     | 10,687          |
| Superseded function definitions                                                                                      | about −1,560    |
| Vanishing files and objects (legacy regions, marker, grant fix, enum renames/adds, convert)                          | about −190      |
| Fix-file headers, banners and repeated ACL statements after `create or replace`                                      | about −150      |
| `DO`-block reconcile, `alter … add column` scaffolding and the frequency add-backfill-drop, folded into CREATE TABLE | about −80       |
| **Flatten only**                                                                                                     | **about 8,700** |
| Optional: trim three-line `-----` banners (230 lines in 115 banners) to the function comment that follows            | about −150      |
| **With the banner trim**                                                                                             | **about 8,550** |

About 19% smaller. The rest is real schema. It is already compact SQL; comment density is about 10% and mostly "why" comments.

## (e) Impact on other parts of the repo

- **`src/types/database.ts`:** if the final schema is equivalent, it must regenerate **byte-identical**. It already has no `create_service_region`, `legacy_*`, `preferred_frequency` or `frequencies`. Use that as an equivalence check. Do not hand-edit it.
- **`supabase/seed.sql`:** unaffected. It calls final-state functions and, since #125, writes the scalar `frequency`. `supabase/seed/*` add-ons: delete them anyway (see E-03).
- **pgTAP (`supabase/tests/`):** behaviour is unchanged, so every test should still pass. But 7 of 18 files are named after migrations that vanish: `review_fixes_test`, `followup_hardening_test`, `hosted_member_metrics_test`, `monthly_service_unit_test`, `quote_send_merge_test`, `audit_regressions_test`, `crew_lifecycle_test`. Rename or merge them into per-domain files (e.g. `billing_test` = followup_hardening + the invoice part of review_fixes). That matches tests/README's own claim of "one file per migration domain", which is false today. `request_portal_cart_test` exercises `submit_request` directly as the "legacy" path; that stays valid only while `submit_request` is kept.
- **`docs/database`:**
  - README: delete the history preamble (lines 3–16), the "Rebaseline (ADR 0010)" paragraph (174–178) and the "Migration plan" section (188–217). Replace them with the 15-file list from (a).
  - tables/*.md: drop the "Migration: `…`" / "Since `2026…`" provenance lines (see E-08).
  - New **ADR 0017** "Second pre-launch flatten", amending ADR 0001 and ADR 0010.
- **Code comments that cite migration filenames** (owned by other areas; listed so the flatten PR updates them; re-verified): `src/types/database-client.ts:6`, `src/server/optimizer/inputs.ts:4`, `src/integrations/routes/routes.ts:78`, `src/mocks/README.md:34`.
- **Edge function `supabase/functions/upload-image`:** depends on `authorize_image_upload` / `get_r2_upload_config`. Unchanged if they are equivalent.

## (f) Risks and preconditions

1. **Confirm "not live".** ADR 0010 could say "there is no production data". This time the evidence points the other way:
   - The README and the 20261103/20261106 files talk about "production", preserving prototype rows, and "existing production data is retained". The #125 and #127 commits are titled "Record production single-frequency migration" and "Record hosted as-needed frequency migration".
   - `docs/deploy.md` targets a real domain and now documents Cloudflare in front of it.
   - The hosted project holds storage objects (company logos, job images) and **Vault secrets** read by `get_r2_upload_config`.

   Ask the user explicitly whether anything on the hosted project must survive.

2. **Prefer a history-only repair to a reset.** Recommended sequence:
   - (i) Write the 15 files.
   - (ii) Replay the old 50 and the new 15 on two fresh databases (local `supabase start`/`db reset`; `supabase/config.toml` and supabase-cli in devenv already support this, or two Supabase branches).
   - (iii) Prove they are equivalent (step 3).
   - (iv) On the hosted project, replace the `supabase_migrations.schema_migrations` rows (`supabase migration repair --status reverted <50 versions>`, then `--status applied <15 versions>`) **without executing DDL**.

   This keeps all data, storage and Vault secrets. It is exactly the 2026-11-06 technique (README: "history-only repair allowlist"). A destructive reset is the fallback only if the user confirms nothing must survive. Even then, re-create Vault secrets and storage buckets and objects, re-seed, and re-invite users.

3. **Equivalence check:**
   - `pg_dump --schema-only -n public -n private` on both databases, plus storage policies (`pg_policies where schemaname='storage'`), `cron.job` (jobname, schedule, command), `pg_default_acl`, the function ACLs (`proacl`), and column ACLs (`attacl`).
   - Also compare `pg_enum` order (`enumsortorder`): declaring `'as_needed'` and `'monthly'` inline must give the same sort order as `add value` did (`add value` appends, so list them last).
   - Then `pnpm db:types` against each must be identical, all 18 pgTAP files must pass on the new database, and the advisors must show no new findings.
   - **Expected, harmless diff:** column order. Folding `ADD COLUMN`s into CREATE TABLE changes `attnum` (now including `services.frequency`). Normalize by sorting columns before diffing. If exact attnum parity is wanted, keep those columns as trailing `alter table … add column` at the end of each file instead.
   - With a repair-only rollout, the hosted project keeps the old column order while fresh replays get the new order. Record this in ADR 0017.
4. **Open branches** (re-checked against local remote-tracking refs; not verified against GitHub or the hosted project):
   - `origin/feat/appointment-completion-photos` **(new)** adds `20261210165505_visit_completion_photos.sql`, which is not on main. It carries a tool-assigned-looking version and its last commit is "Record appointment photo verification and release blockers", so it may already be applied to the hosted project.
   - `features/public-request` and `features/teams` still carry `20261030220000_member_performance.sql`, which is not on main.
   - `claude/quirky-sagan-fdf9td` and `features/minor-connections` carry copies of files now on main.

   Each must land first, be rebased onto the flattened set, or be abandoned. Check `list_migrations` on the hosted project for remote-only versions before any further `apply_migration`, and certainly before the flatten (main agent only; this audit touched no database).

5. **Process.** Use a `db/flatten-migrations` full-tier PR: plan-auditor, then reviewer and security (all gated paths), then the user's explicit approval for the hosted history repair. That approval comes from the user's own message, not from an agent. Write ADR 0017 (not 0011). Update CLAUDE.md ("rebaselined 2026-10-07") and the workflow's Schema note.
6. **Recurrence.** Two more layering files landed in the two days since the last audit. Flattening again won't help if this keeps happening. ADR 0017 should state when the never-edit rule takes over: from the first real tenant on, applied migrations are never edited again.

---

## Status of previous findings

| ID   | Title                                                        | Status                | Note (updated refs)                                                                                                                                                                                                                                               |
| ---- | ------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E-01 | Fix-on-fix migration chain; flatten into 15 domain files     | still valid           | Worse: 2 more layering files (20261210000000, 20261210192112). 26 multiply-defined functions, about 1,560 superseded lines. Estimate about 1,990 (2,140 with the banner trim)                                                                                     |
| E-02 | docs/database/README.md stale in four places, broken link    | still valid           | Untouched since 1f4c553. Preamble :3-16, locking bullet :130-134, rebaseline :174-178, migration plan :188-217, broken ADR 0015 link :217, Domains row 1 still lacks `time_off`                                                                                   |
| E-03 | Obsolete seed add-on scripts                                 | still valid           | 7 files, 1,465 lines (seed_recurring_jobs.sql now 476). #125 had to edit one of them, which shows the maintenance cost. seed.md :176-249                                                                                                                          |
| E-04 | CLAUDE.md "Project state" and env list out of date           | still valid           | :7 (store.ts move done, `todos` router absent, router list); :72 env list. `quoteLink` is no longer missing: f6a073a removed that router. Still missing from the list: availability, auth, organization, properties, jobs, serviceAreas, settings, portal, routes |
| E-05 | feature-workflow.md contradicts the repo                     | still valid           | :247 "no CI", :288-301 `ctx.org`, :371-384 Bootstrapping. Proposal narrowed: leave ADR 0009:30 alone, because decisions/README says ADRs are not rewritten                                                                                                        |
| E-06 | README.md is the create-tsrouter-app tutorial                | still valid           | README.md:1-229 unchanged                                                                                                                                                                                                                                         |
| E-07 | rls.md policy matrix missing tables                          | still valid, extended | Matrix :78-102 still has no rows for `requests`, `request_items`, `quote_messages`, `request_submission_log`. The prose (:130-136) covers requests and the log only. New: the advisor row at :246 is wrong (see below)                                            |
| E-08 | tables/*.md provenance lines wrong or stale                  | still valid           | quotes.md:13/167/198-208, service-areas.md:12 (non-existent filename), tenancy.md:139/209, billing.md:165, crews-routing.md:37/181/245/297, time.md:79, jobs-visits.md:152/193. New: catalog-tax.md:14-18 history narration                                       |
| E-09 | SQL boilerplate the flatten should normalize                 | still valid           | Refs unchanged (applied files are not edited). Still 4 revoke idioms                                                                                                                                                                                              |
| E-10 | Stale comments inside live migrations                        | still valid           | 20261103180000:2, :13, :15                                                                                                                                                                                                                                        |
| E-11 | Duplicated process rules across CLAUDE.md/AGENTS.md/workflow | still valid           | CLAUDE.md:11-24 unchanged                                                                                                                                                                                                                                         |
| E-12 | Smaller docs drift                                           | still valid           | team/ui.md:3 still says "mock store". design/README.md:30-38 now misses 6 specs (clients, dashboard, initial-route, onboarding, settings, team). tests/README.md:3, :9-11. hosted_member_metrics_test has no `_tap`. ADR 0001 part dropped (ADRs are immutable)   |

---

## Findings

### E-01 Fix-on-fix migration chain; flatten into 15 domain files

- Where: supabase/migrations/* (see the proposal above). Worst: the `send_quote`/`portal_token_get_quote` chain (20261018204500, 20261018220000, 20261027214207, 20261029170000, 20261106150625, 20261130190000). The `guard_route_stop_date` chain (20261007222040, 20261007223741, 20261007224517). New: the `get_portal` chain (20261016150000:81, 20261016154500:11, 20261210000000:21) and `create_request_quote_draft` (20261209013546:90, redefined at 20261210000000:51 one day later).
- Category: sql-layering
- Severity: high
- Problem: To know what `get_portal` or `send_quote` does, you have to find the latest of three or four files. About 1,560 lines are superseded bodies. Comments narrate history ("Same as 20261018220000 except the client block", "Reconcile main's client-on-approval send…"). The services catalog column took three shapes in two months (none, `frequencies[]`, `frequency`).
- Proposal: The flatten above. Use a history-only repair on the hosted project after a verified equivalence diff, and write ADR 0017. Nothing in this audit applies it.
- Est. lines removed: about 1,990 (about 2,140 with the banner trim)
- Behaviour risk: med. It is meant to be none, but only a catalog diff proves it, and a reset would lose data.
- Confidence: high

### E-02 docs/database/README.md is stale in four places, with one broken link

- Where:
  - docs/database/README.md:3-16: a history preamble ("Migration history was reconciled on 2026-11-06…") at the top of the design README.
  - :174-178: "Rebaseline (ADR 0010)… Files are named `_NN_<name>.sql` until applied". Not true; all files have versions.
  - :188-217: "Migration plan" table. It stops at #17 and lists `geocoding`, `route_builder_rpcs`, `generate_draft_routes` and `optimizer_apply_results` as **pending**, but all are applied with versions. It omits the other 29 migrations.
  - :217: links `decisions/0015-optimizer-integration.md`, which doesn't exist (the ADR is 0016; 0015 is R2 uploads).
  - :130-134: "Other cross-row guards (payment vs invoice status, billing a visit, routing a stop) read their parent without a lock, a known gap that main shares". Contradicted by 20261007222040_followup_hardening (:33, :56, :85, :116, all `for no key update`) and 20261007224517:18.
  - Domains table row 1 (:34) omits `time_off`, which tenancy.md:207 documents.
- Category: docs
- Severity: high
- Problem: This is the schema's design record, and readers are told to trust it. It misstates the locking model and migration status.
- Proposal: Delete the preamble, the rebaseline paragraph and the plan table. After the flatten, replace them with a 15-row "Migration files" list (or "see `supabase/migrations/`"). Fix the locking bullet to "lock their parent (`for no key update`)". Fix the ADR link. Add `time_off` to row 1.
- Est. lines removed: about 70
- Behaviour risk: none
- Confidence: high

### E-03 Obsolete seed add-on scripts

- Where:
  - supabase/seed/seed_client_history.sql (236 lines), seed_jobs_history.sql (393), seed_recurring_jobs.sql (476), service_usage.sql (158), team_details.sql (99), member_ratings.sql (21), locate_properties_approx.sql (82).
  - docs/database/seed.md:176-249.
- Category: dead-code
- Severity: high
- Problem: seed.md:176-178 says "The add-ons below were written for the older, smaller seed. `seed.sql` now covers what they add, so they aren't needed for the demo; they run against every org". `supabase/config.toml:72` seeds only `./seed.sql`. Four files are referenced by nothing; `seed_client_history.sql` only by another add-on; the other two only by seed.md and old plans. They still cost upkeep: PR #125's plan (docs/plans/archive/single-service-frequency.md:50) had to list `seed_recurring_jobs.sql` among the files to update, and its diff rewrote 8 lines there. Every future schema change will hit the same files.
- Proposal: Delete the 7 files (keep `teardown.sql`). Delete seed.md's "Jobs history" and "Recurring jobs" sections and the bullet introducing them.
- Est. lines removed: about 1,465 SQL and about 75 docs
- Behaviour risk: none. They are data-only scripts and not part of `sql_paths`.
- Confidence: high

### E-04 CLAUDE.md "Project state" and env list are out of date

- Where: CLAUDE.md:7, CLAUDE.md:72 (Env)
- Category: docs
- Severity: med
- Problem:
  - (1) "being moved from `src/components/crm/store.ts` to `src/mocks/`": the move is finished. `src/components/crm/store.ts` doesn't exist. The store is `src/mocks/crm-store.ts`, still imported by 6 non-story files (JobFormModal, DashboardWeather, JobDrawer, plans.ts, onboarding.tsx, dashboard.tsx).
  - (2) "The scaffold's `todos` tRPC router is not to be built on": no `todos` router exists anywhere in `src/`.
  - (3) The router list ("clients, crews, services, requests, quotes, teams, and weather") misses availability, auth, organization, properties, jobs, serviceAreas, settings, portal and routes (`src/integrations/trpc/router.ts`).
  - (4) The env list misses TURNSTILE_SECRET_KEY, MAPTILER_API_KEY, GEOCODER_CHAIN, NOMINATIM_USER_AGENT, OPTIMIZER_PROVIDER, VROOM_URL, OSRM_URL, OPTIMIZER_TIMEOUT_MS, VITE_TURNSTILE_SITE_KEY, VITE_GEOAPIFY_API_KEY, VITE_MAP_PROVIDER and VITE_MAP_API_KEY (`src/env.ts`).
- Proposal: Use "Some pages still render demo data from `src/mocks/` (being retired)". Drop the todos sentence. Replace the router enumeration with "a tRPC router per domain in `src/integrations/trpc/`". Replace the env enumeration with "see `src/env.ts` and `.env.example`; only the two `VITE_SUPABASE_*` vars are required". Enumerations in CLAUDE.md rot; links don't.
- Est. lines removed: about 3 (net simpler)
- Behaviour risk: none
- Confidence: high

### E-05 feature-workflow.md contradicts the repo (CI, Bootstrapping, tenancy API)

- Where:
  - docs/process/feature-workflow.md:247: "There is no CI here, so condition 1 is the build gate". `.github/workflows/ci.yml` runs tsc, lint, prettier, unit and storybook on every PR.
  - :288-301: "The client may name the active org (route param, header, or cookie)… exposed as `ctx.org`… scope to `ctx.org.id`". The real API is `organizationProcedure` with an `organizationId` **input**, adding `ctx.organizationId` / `ctx.role` (`src/integrations/trpc/init.ts:72`, CLAUDE.md "Data flow").
  - :371-384 Bootstrapping table:
    - "Generated types" is done (the row says so itself).
    - "Org-scoped procedure + ctx.supabase" is done, but the row still tells agents to build on the stale `origin/feature/trpc-auth`.
    - "Sentry tRPC middleware" is done (`init.ts:46`).
    - "Trusted client" is done (`src/server/trusted/`). Its "eslint ban on the key elsewhere" was never added (no such rule in eslint.config.js). Its claim "`src/env.ts` reads `import.meta.env`" is wrong (`env.ts:57-60` merges `process.env`).
    - "Vitest unit project" is done.
- Category: docs
- Severity: med
- Problem: Agents follow this file literally. A stale `ctx.org` spec and a "rebase onto feature/trpc-auth" instruction can mislead a plan or audit.
- Proposal:
  - Change :247 to "CI also runs on the PR; condition 1 is still checked locally on the head".
  - Rewrite the Active-org bullets to describe `organizationProcedure` / `ctx.organizationId`.
  - Cut the Bootstrapping table to the two open rows: SSR auth for tRPC, and the seeded E2E user (`E2E_*` is not in `.env.example`).
  - Optionally keep "add an eslint ban on SUPABASE_SERVICE_ROLE_KEY outside src/server/trusted" as an open row.
  - Leave ADR 0009:30 as it is: decisions/README.md says ADRs are superseded, not rewritten.
- Est. lines removed: about 8
- Behaviour risk: none
- Confidence: high

### E-06 README.md is the create-tsrouter-app tutorial

- Where: README.md:1-229
- Category: docs
- Severity: med
- Problem: "Welcome to your new TanStack Start app!" is followed by:
  - generic Tailwind-removal steps referencing `src/routes/demo/`, which doesn't exist (:28);
  - a T3Env tutorial, a `/about` Link tutorial and a root-layout example;
  - a server-function example using `useEffect`, contrary to this repo's patterns;
  - a swapi.dev loader (:205).

  Only the scripts list, the CI sentence (:46) and the Nitro deploy are about this project.

- Proposal: Replace it with about 40 lines: what the product is, prerequisites (devenv, pnpm, `.env.local` keys), `pnpm dev` / test / build, and links to CLAUDE.md, docs/process/feature-workflow.md, docs/database/README.md and docs/deploy.md.
- Est. lines removed: about 185
- Behaviour risk: none
- Confidence: high

### E-07 rls.md: matrix missing four tables, and a wrong "by design" advisor row (extended)

- Where: docs/database/rls.md:78-102 (policy matrix), :246 (advisor table)
- Category: docs
- Severity: med (rls.md is a security-gated path and the `security` agent's reference)
- Problem:
  - The matrix has no row for `requests` (office S/U), `request_items` (office S), `quote_messages` (office S; writes only through RPCs) or `request_submission_log` (service-only, like `geocode_cache`). The prose at :130-136 covers `requests` and the log. `request_items` and `quote_messages` appear nowhere in rls.md.
  - **(new)** :246 says `authenticated` can execute "all `portal_*`" definer functions. In fact `portal_token_get_quote/approve/decline` and `record_quote_delivery` are revoked `from public, anon, authenticated` and granted to `service_role` only (20261018204500:588-599).
  - **(new)** The same row omits definer functions that _are_ granted to `authenticated`:
    - `delete_crew` (20261030200000:91);
    - `post_quote_message`;
    - `authorize_image_upload` (20261103162017:39);
    - `request_time_off`, `record_time_off`, `review_time_off`, `cancel_time_off` (20261029190000:256-261).

    A future advisor run will flag them, and the doc doesn't say they are intended.
- Proposal: Add `requests, request_items` and `quote_messages` matrix rows. Append `request_submission_log` to the service-role-only row. In :246, replace "all `portal_*`" with "the `portal_my_*` and `portal_*_lines` readers (the `portal_token_*` functions are service-role only)", and add the six missing names. Better: say "every `security definer` function granted to `authenticated` (list: `select … from pg_proc where prosecdef …`)" and keep the list in one place.
- Est. lines removed: 0 (+4)
- Behaviour risk: none
- Confidence: high (grants read from the migrations; the hosted ACLs were not queried)

### E-08 docs/database/tables provenance lines are wrong or stale

- Where:
  - tables/service-areas.md:12: "Migration: `supabase/migrations/20261102180000_service_areas.sql`". That file doesn't exist; the real one is `20261103030208_service_areas.sql`.
  - tables/quotes.md:203: "This local migration has not been applied to the hosted project". README:3-7 says it was reconciled with its hosted version.
  - tables/quotes.md:13, :167, :198-208; tenancy.md:139, :209; billing.md:165; crews-routing.md:37, :181, :245, :297; time.md:79; jobs-visits.md:152: "Migration `x`" / "Since `2026…`" provenance.
  - **(new)** catalog-tax.md:14-18: "`monthly`… replaces the former `each` pricing unit (displayed as 'per job'), including existing and archived services and the database default", which is migration history in a reference table.
- Category: docs
- Severity: low
- Problem: Provenance lines in per-table references drift every time a migration lands, and one already points at a non-existent file.
- Proposal: Remove the "Migration:" / "Since `…`" / "applied to the remote" sentences and the `each`→`monthly` history from tables/*.md. Git and the migration folder hold provenance. Do it with the flatten, or now for the broken filename.
- Est. lines removed: about 18
- Behaviour risk: none
- Confidence: high

### E-09 SQL boilerplate the flatten should normalize

- Where:
  - Grant-then-revoke pairs: 20261002014522:150 grants `update(is_selected)`, revoked at 20261027214207:186. Quotes `update(status, declined_reason)` is revoked at 20261018204500:41.
  - `cron.schedule('expire-quotes')` twice: 20261002014522:605 and 20261018204500:754.
  - Redundant re-grant: 20261014184500 restates the grants in 20261002014414.
  - A `DO $$ if not exists (select … pg_constraint)` block for 3 CHECKs: 20261106203101:9-21.
  - Revoke idioms: 4 different `revoke execute … from` lists (`public`; `public, anon`; `public, anon, authenticated`; `public, anon, service_role`). Each was chosen per function, but `public` and `anon` are already covered by foundation's default privileges (20261002014117:28-39).
  - Three-line `----` banners: 115 of them, 230 lines, often directly above a comment that already names the function (e.g. route_builder_rpcs.sql:13-18).
  - Narrating comments in the (vanishing) `create_service_region`: "-- Validate the region name.", "-- Convert GeoJSON into PostGIS geometry."
  - **(new)** 20261210000000:19 grants `insert (frequency), update (frequency)` separately after the column add, instead of the services grant listing it once.
- Category: sql-layering
- Severity: med
- Problem: Grant-then-revoke and double scheduling make the effective ACL and cron state hard to read. Inconsistent revoke lists make the deliberate choice, `service_role` denied versus allowed, hard to see.
- Proposal: In the flatten, grant each column once with its final set, and schedule each cron job once. Use plain CHECK constraints. Standardize on two idioms:
  - office RPC: `revoke … from public, anon, service_role; grant … to authenticated`;
  - trusted RPC: `revoke … from public, anon, authenticated; grant … to service_role`.

  Document them in README Conventions. Drop banners where a function comment follows.

- Est. lines removed: about 200 (counted inside the E-01 estimate, not additive)
- Behaviour risk: low. ACLs must match the equivalence diff.
- Confidence: med (the revoke-idiom simplification must be checked against Supabase's own default grants to `service_role`)

### E-10 Stale comments inside live migrations

- Where: supabase/migrations/20261103180000_optimizer_apply_results.sql:2 and :13 (cite "ADR 0015" / `0015-optimizer-integration.md`; the ADR is 0016), and :15 ("Not applied to any database by the PR that adds it." It is applied.)
- Category: comments
- Severity: low
- Problem: Wrong cross-reference, and a false status claim.
- Proposal: Fix them in the flatten. Applied files can't be edited before then.
- Est. lines removed: 1
- Behaviour risk: none
- Confidence: high

### E-11 Duplicated process rules across CLAUDE.md, AGENTS.md and feature-workflow.md

- Where: CLAUDE.md:11-24 ("Feature workflow", 10 bullets), AGENTS.md:1, docs/process/feature-workflow.md (whole file), .claude/agents/{plan-auditor,reviewer,security}.md ("Standard of proof", "Doubt" sections, identical Supabase tool lists)
- Category: docs
- Severity: low
- Problem:
  - CLAUDE.md restates the workflow's tiers, agents, Done list and merge gate in condensed form. AGENTS.md restates it a third time in one sentence.
  - The condensed versions already differ in detail from the workflow's checklist. For example, CLAUDE.md's Done omits "per-role… portal users and non-members".
  - The three agent files each carry a near-identical "Standard of proof" and "Doubt" block. That is defensible, since each agent must be self-contained, and the blocks are tailored (plan vs diff vs attack path).
- Proposal: Cut CLAUDE.md's section to 4 load-bearing lines (plan mode and the 95% gate; one PR per feature; only the main agent writes to the remote DB; never `--no-verify`), plus "full rules: docs/process/feature-workflow.md". Keep the Tenancy bullet, since it is a code rule. Leave AGENTS.md as the pointer it is, and leave the agent files alone.
- Est. lines removed: about 10
- Behaviour risk: none (but CLAUDE.md is loaded every session, so keep the hard rules inline)
- Confidence: med

### E-12 Smaller docs drift

- Where:
  - docs/team/ui.md:3: "availability and performance still use the mock store". `src/routes/_authed/teams.tsx:54-60` uses `useTeamPerformance` and `#/integrations/teams/availability` and imports nothing from `#/mocks`. PR #129 edited this file and left the line.
  - docs/design/README.md:30-38: the feature-spec table omits **six** specs that have ui.md files: clients, dashboard, initial-route, onboarding (new in #130), settings and team. :40 still says other pages "predate this record". It also calls Route Builder a "Local route planning prototype", while route-builder/ui.md describes real routes.
  - supabase/tests/README.md:3: "one file per migration domain". In fact they are per fix migration.
  - supabase/tests/README.md:9-11: "There's no local Supabase stack". `supabase/config.toml` (a full CLI config with seed paths) and supabase-cli in devenv exist, and seed.md:179 says the seed was validated on a local Supabase Postgres 17. (ADR 0001:24 says the same thing, but ADRs are history: leave it.)
  - supabase/tests/hosted_member_metrics_test.sql does not use the `_tap` collection pattern the README mandates (0 occurrences). It works only because `finish()` is the last statement.
  - **(new)** docs/database/erd.md has no `time_off` entity, although tenancy.md documents the table.
- Category: docs
- Severity: low
- Proposal: Fix each sentence, add the 6 rows, add `time_off` to the tenancy ERD. In the tests README, mention that a local stack is available for running the tests.
- Est. lines removed: about 0 (net edits)
- Behaviour risk: none
- Confidence: high

### E-13 (new) `.cursorrules` is scaffold boilerplate with a false claim, duplicated in CLAUDE.md

- Where: .cursorrules:1-30 (unchanged since the "Init" commit 375f89d)
- Category: docs / duplication
- Severity: low
- Problem: ".cursorrules:5 Error collection is automatic and configured in `src/router.tsx`" is false. `src/router.tsx` has no Sentry code, and CLAUDE.md's Sentry bullet says exactly that. The span example is "Requesting all the pokemon" fetching `api.pokemon.com`. The shadcn section repeats CLAUDE.md's UI bullet. CLAUDE.md already carries the one real rule (wrap `createServerFn` handlers in a span) and corrects the false one, so every line here is either duplicated or wrong.
- Proposal: Delete `.cursorrules`. If someone uses Cursor, have it point at CLAUDE.md in one line. Also drop "(from `.cursorrules`)" and the sentence about its wrong claim from CLAUDE.md's Sentry bullet, which saves about 1 line there.
- Est. lines removed: about 25
- Behaviour risk: none
- Confidence: high

### E-14 (new) seed.sql header restates seed.md

- Where: supabase/seed.sql:1-47 vs docs/database/seed.md:12-60 (Prerequisites, Apply) and :128-148 (How it writes)
- Category: duplication / over-commenting
- Severity: low
- Problem: The 47-line header repeats the login `set_config` block, the `extra_members` rule, the block/re-run semantics, the "how it writes" paragraph and the run command, all of which seed.md documents in more detail. The two already diverge slightly: the header's function list omits `record_quote_delivery`, which seed.md:133 includes.
- Proposal: Keep a ~10-line header: the two orgs, the four `set_config` lines, and "See docs/database/seed.md for what it creates, how it writes, how to run and remove it."
- Est. lines removed: about 35
- Behaviour risk: none
- Confidence: high

### E-15 (new) Feature ui.md additions from #128–#130 are change notes, not screen specs

- Where:
  - docs/calendar/ui.md "Updating a stop"; docs/clients/ui.md (new file, "Long histories"); docs/dashboard/ui.md "Revenue comparison and New request".
  - docs/jobs/ui.md "Drawer drafts, crew picker and photos"; docs/onboarding/ui.md (new file); docs/quotes/ui.md:113-119 "Quote detail drafts".
  - docs/requests/ui.md:132-147 "Linking to a request", "Header search"; docs/settings/ui.md "Drafts survive tab switches"; docs/team/ui.md "Archiving a crew".
- Category: docs (stale-prone narration, duplication)
- Severity: low
- Problem:
  - docs/design/README.md:44-64 says each section is a screen, with Route, Roles, Layout, States, Interactions, Data, Origin and Code, and each ui.md starts with a pointer and a screens table. The new sections are titled after the fix instead, and two new files (clients, onboarding) have no pointer or table.
  - They narrate history, which goes stale like a "changed X" comment: "The earlier 'Team size' step is gone" (onboarding:9-10), "(a line save used to remount the form)" (quotes:116), "its placeholder no longer mentions jobs" (requests:145), "the dialog works as before" (team).
  - "Header search" is a layout component documented in requests/ui.md.
  - D1–D6 are written out three times: the plan (docs/plans/archive/ui-lost-edits.md), docs/design/decisions.md ("Lost-edit fixes: agent defaults D1 to D6"), and again in these ui.md sections.
  - "**Shots**: not captured; the hosted database is not reachable from the implementation environment" (onboarding:38, settings:53) is process status in a spec.
- Proposal: Rewrite each addition in the present tense as States/Interactions bullets under the screen it belongs to. Move "Header search" to a layout or shell section. Link decisions.md for the "why" instead of restating it. Add the pointer and screens table to clients/ui.md and onboarding/ui.md. Replace the "Shots: not captured" lines with nothing; the missing shot is visible from the absent `<img>`.
- Est. lines removed: about 25
- Behaviour risk: none
- Confidence: med (judgment on spec style; the facts quoted were verified against `ShowMore` in ui.tsx:750, `previousMonthToDate` in format.ts:76, StopUpdateModal.tsx:139 and JobFormModal.tsx:103)

### E-16 (new) Five orphaned LFS screenshots

- Where: docs/requests/shots/portal-desktop.png, portal-phone.png, portal-desktop-modal-errors.png, portal-phone-modal-errors.png, portal-phone-not-found.png
- Category: dead-code (assets)
- Severity: low
- Problem: No file under docs/ references them. They were added with the pre-cart portal (8d40013), and the cart rewrite (17acc61) replaced their `<img>` tags. docs/design/README.md asks to keep shots to "the screens and states the spec actually describes", because of LFS quotas.
- Proposal: `git rm` the five files. Every other committed shot is referenced (checked with a grep over every `docs/**/shots/*` basename).
- Est. lines removed: 0 (5 binary files)
- Behaviour risk: none
- Confidence: high

### E-17 (new) Stale and inconsistent plan status markers

- Where:
  - docs/plans/archive/maps-service-areas.md:4: "approved by Eric on 2026-11-02, with implementation started". Every phase plan it spawned is `implemented` (openlayers-maps, service-areas-db, service-areas-editor, property-geocoding, auto-assign-routes, route-optimizer).
  - docs/plans/archive/quote-delivery-merge-repair.md:3-4: "merge remains pending… pending main merge". Merged as PR #49 (38798c4). It also lacks the `- **Status**:` form, so a `grep '\*\*Status\*\*'` misses it.
  - docs/plans/archive/r2-image-upload.md:5: "draft PR retains repository database blockers". Merged as PR #100 (ef3baad).
  - Format drift against `_template.md:10` (`- **Status**: draft | audited | approved | implemented`):
    - `Status: implemented` (as-needed-service-frequency.md);
    - `- **Status** Implemented` (approved-request-dispatch, published-route-additions, request-portal-cart, single-service-frequency);
    - `- Status: …` (quote-delivery-merge-repair).
  - docs/plans/archive/invite-team-member.md:32, :89, :105: three markdown links to absolute paths in a developer's home directory. They are broken for everyone else; the only broken relative link in the docs is E-02's ADR 0015 link.
- Category: docs (stale status)
- Severity: low
- Problem: The workflow (feature-workflow.md "Approval") defines four states and the merge gate checks for `implemented`, so a status line that reads as unfinished or is unparseable misleads both people and agents. The 49 plans (9,765 lines) are the workflow's decision records, so keep them. Only their headers need to be true.
- Proposal: Set the three stale lines to `- **Status**: implemented (merged as PR #N)`. Normalize the six odd-format lines to the template form. Make the three links repo-relative.
- Est. lines removed: 0 (edits)
- Behaviour risk: none
- Confidence: high

### E-18 (new) `.env.example` drifts from the code and from CLAUDE.md

- Where: .env.example
- Category: docs / consistency
- Severity: low
- Problem:
  - CLAUDE.md says `.env.local` holds "the Sentry `VITE_SENTRY_*` / `SENTRY_AUTH_TOKEN` values", and `instrument.server.mjs:41` reads `VITE_SENTRY_DSN`. `.env.example` has neither, nor `VITE_APP_TITLE` (`env.ts`; passed in deploy.yml).
  - `SERVER_URL=` is followed by a stray "# SERVER_URL: https://… in production; http://localhost:3000 locally" line after a blank line. It reads as a header for the next block (Weather).
  - It says the HMAC key is "Random 32+ char", and deploy.md:35 says "32+ random chars", but `env.ts:11` accepts `min(16)`.
- Proposal: Add commented `# VITE_SENTRY_DSN=`, `# SENTRY_AUTH_TOKEN=` and `# VITE_APP_TITLE=` with one-line notes. Move the SERVER_URL comment above the variable. Make `env.ts` `min(32)` or the comments say 16, whichever the user wants. Raising the minimum is a behaviour change for deployments with a 16–31 char key: `behaviour risk: med` for that half.
- Est. lines removed: 0 (+4)
- Behaviour risk: none for the docs; med if the `min()` is changed
- Confidence: high

### E-19 (new) CI repeats its setup and bypasses the package scripts

- Where: .github/workflows/ci.yml:19-31 and :36-47
- Category: duplication / consistency
- Severity: low
- Problem: Both jobs repeat the same five setup steps (checkout, pnpm 10, Node 22 with cache, frozen install). The check steps run `pnpm exec tsc --noEmit` and `pnpm exec vitest run --project unit` instead of the `typecheck` and `test:unit` scripts that package.json defines for exactly this. A change to a script (for example adding a flag) silently doesn't reach CI.
- Proposal: Use `pnpm typecheck`, `pnpm lint`, `pnpm check`, `pnpm test:unit`. Optionally move the shared setup into a local composite action (`.github/actions/setup/action.yml`, about 12 lines), which removes about 8 net lines. With only two jobs, the script change alone is the worthwhile part.
- Est. lines removed: about 0–8
- Behaviour risk: none (the same commands run)
- Confidence: high

## Incidental bugs

None that are egregious. Three hazards to flag:

- **docs/ops/optimizer.md:68 and :96-104 tell you to publish VROOM on `127.0.0.1:3000` and set `VROOM_URL=http://localhost:3000` "if the app runs outside Docker"**. That is the port `pnpm dev` binds (`package.json` `dev … --port 3000`; CLAUDE.md "dev server on :3000"). Followed literally in development, either VROOM or the dev server can't bind. Vite would shift to 3001 while `SERVER_URL`/SSR still expect 3000. Production is unaffected, since the app container only `expose`s 3000 (deploy/docker-compose.yml). Fix: publish VROOM as `127.0.0.1:3100:3000` and set `VROOM_URL=http://localhost:3100` in the outside-Docker example.
- **Unmerged migration on a remote branch:** `origin/feat/appointment-completion-photos` carries `20261210165505_visit_completion_photos.sql` (not on main), and `features/public-request` / `features/teams` still carry `20261030220000_member_performance.sql`. `list_migrations` on 2026-12-11 shows the photos migration on the hosted project and `20261030220000` not, so remote history already has one version main lacks.
- **Demo content vs the new enum (behaviour, not code):** catalog-tax.md:20-21 gives snow removal as the `as_needed` example, but seed.sql still seeds both "Snow clearing" services as `'weekly'` (seed.sql:514, :1767). Changing that changes demo data: `behaviour risk: low`.

## Checked clean

- supabase/migrations (apart from the layering already listed in E-01/E-09/E-10):
  - read in full: 20261002014117_foundation, 20261014180000_crew_builder_mutations, 20261030200000_crew_lifecycle, 20261102193330_geocoding, 20261103030208_service_areas (good "why" comments, consistent policies), 20261103120000_route_builder_rpcs, 20261103150000_generate_draft_routes, 20261103162017_r2_image_upload, 20261130180000_clear_time_off, 20261209013546_request_portal_cart;
  - **(new)** read in full: 20261210000000_single_service_frequency (one comment, a why) and 20261210192112_as_needed_service_frequency;
  - by outline: 20261007215256_time_tracking and 20261007215337_worker_api.
- Large baseline files, reviewed by outline and grep (function, policy and grant inventory), not line by line, with no issues beyond E-01 and E-09: 20261002014238_tenancy_identity, 20261002014330_clients_properties, 20261002014522_quotes, 20261002014652_jobs_visits, 20261002014945_routing, 20261007215236_invoices_payments.
- supabase/config.toml: Supabase CLI default; `sql_paths = ["./seed.sql"]`.
- supabase/seed.sql body: helpers and block structure sound; the #125 frequency edit is consistent (header aside, E-14).
- supabase/seed/teardown.sql
- supabase/tests/*: structure, plus the two #125 edits (monthly_service_unit_test, request_portal_cart_test), which are correct for the scalar column.
- docs/database:
  - ADR 0001–0016 and decisions/README.md: statuses consistent; 0007 is marked superseded.
  - erd.md (apart from `time_off`, E-12).
  - tables/catalog-tax.md, requests.md, quotes.md frequency edits from #125/#127: match the migrations.
  - tables/* otherwise: spot checks under E-08.
  - seed.md (apart from E-03).
- docs/deploy.md, including the new Cloudflare section, verified against deploy/Caddyfile:5-16 (`trusted_proxies`, `client_ip_headers CF-Connecting-IP`, `header_up X-Real-IP {client_ip}`).
- docs/ops/optimizer.md, apart from the port note under Incidental bugs.
- docs/uploads/README.md
- docs/design/decisions.md: a dated log; the new entries are fine as a log (the duplication is filed against ui.md in E-15).
- docs/process/feature-workflow.md, apart from E-05 and E-11.
- docs/plans/*: statuses checked for all 49; only those in E-17 are stale. The newest five (as-needed, errors-and-session, portal-hardening, single-service-frequency, ui-lost-edits) are `implemented` and merged.
- docs/*/ui.md other than the sections in E-12/E-15: route-builder, service-areas, initial-route, services, plus the earlier sections of calendar, jobs, quotes, requests and team.
- .claude/agents/implementer.md, plan-auditor.md, reviewer.md, security.md: frontmatter models match the workflow table; tool names match `.mcp.json`'s `supabase` server.
- AGENTS.md
- .github/workflows/deploy.yml
- Relative markdown links across all tracked `*.md`: only E-02's ADR link and E-17's absolute paths are broken. All `<img>` sources resolve.
