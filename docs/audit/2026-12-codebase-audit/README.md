# Codebase quality audit (December 2026)

- **Date**: 2026-12-10, against `origin/main` at `1f4c553`.
- **Scope**:
  - `src/`, excluding the generated `routeTree.gen.ts` and `types/database.ts`, and shadcn `components/ui/`
  - tests and stories
  - `supabase/` (migrations, seed, pgTAP, edge functions)
  - docs, config and scripts
- **Focus**: simplicity, maintainability and readability with no change in behaviour, plus "AI slop". Bugs were out of scope, except egregious ones noticed in passing. A dedicated bug hunt is a separate, later pass.
- **Status**: findings only. Nothing here has been changed. Each batch below becomes its own PR through [the feature workflow](../../process/feature-workflow.md).

## How it was run

1. **Baseline** ([baseline.md](baseline.md)): knip, jscpd duplicate detection, comment density, file sizes, and escape hatch and memoization counts. `tsc` and `eslint` were already clean.
2. **Five read-only auditors**, one per layer, with no file owned twice. All of them used one shared rubric: over-commenting, over-modularization, verbosity, defensive noise, duplication, dead code and readability.

   | Area                       | File                                     | Findings | Est. lines removable                      |
   | -------------------------- | ---------------------------------------- | -------- | ----------------------------------------- |
   | A. Backend, server, config | [a-backend.md](a-backend.md)             | 25       | ~750–800 (~900 with dead tests)           |
   | B. Routes and shell UI     | [b-routes-shell.md](b-routes-shell.md)   | 34       | ~2,100–2,400 (incl. ~700 dead mock store) |
   | C. Feature UI              | [c-feature-ui.md](c-feature-ui.md)       | 17       | ~750                                      |
   | D. Tests and stories       | [d-tests-stories.md](d-tests-stories.md) | 18       | ~1,050 (no unique assertion lost)         |
   | E. Database and docs       | [e-db-docs.md](e-db-docs.md)             | 12       | ~3,700 (incl. migration flatten)          |

3. **Consolidation**:
   - The high-severity claims were re-checked against the code.
   - Every in-scope file appears in a finding or in a "checked clean" list.
   - Findings that more than one area reported are merged under "Cross-cutting themes" below.

The areas overlap, so the totals don't simply add up. Counting each item once, about **7,000–8,000 lines** can go without changing behaviour. About 3,700 of that is SQL, seed and docs.

## Verdict

The code is not slop-heavy in the classic sense. Comment density is moderate and the comments mostly explain _why_. The type checker and lint are clean, and the tests are thorough. The real debt is **accumulation**:

- parallel stacks left behind when a feature was rebuilt;
- small helpers copied instead of imported;
- a mock store that is mostly dead;
- route files that grew to 800–1,300 lines;
- migrations layered fix-on-fix;
- docs that no longer match the code.

## Cross-cutting themes (verified)

1. **Dead parallel stacks.** Each of these was replaced and the old version never deleted:
   - **The `quoteLink` stack:** the public tRPC router `quoteLink` (`src/integrations/trpc/quote-links.ts`), `src/server/trusted/quote-links.ts` and `components/quotes/QuoteLinkView.tsx`, plus its story and tests. Nothing calls them; `/q/$token` renders `PublicQuote` through server functions. Deleting them also removes three unauthenticated endpoints. Sources: A-02, C-02.
   - **The second property router** `trpc/properties.ts`, which disagrees with `clients.properties`. (A-04)
   - **Dead colour modules:** `crm/appThemes.ts` and `portal/palettes.ts`, imported only by their own tests. `colors.ts` is the live copy. (B-03, D-02)
   - **Most of `src/mocks/crm-store.ts`.** (B-01, B-02)
   - **Unused procedures:** `auth.me`, `auth.memberships`, `organization.checkAccess` and the geocoder `suggest` path. (A-06, A-11)
2. **A convention broken 44 times.** There are 44 hand-written `Sentry.startSpan` wrappers inside tRPC procedures across 10 router files. CLAUDE.md says not to do this, because `Sentry.trpcMiddleware` already traces every procedure. Removing them is mechanical. (A-01)
3. **Copy-paste between modules:**
   - two address-autocomplete and address-field stacks (`components/address/` and `portal/AddressAutocomplete` + `clients/AddressFields`), plus two address zod schemas (C-01, B-04, A-07);
   - `invitations.ts` and `quote-email.ts`, which are the same module twice (A-03, D-16);
   - sign-in and sign-up, about 95% the same (B-05);
   - the `ok/failed` mutation wrapper, written 8+ times (B-06);
   - `plural`, written 7 times, while `format.pluralize` is unused (C-03);
   - the default crew colour literal, about 12 times (C-09, B-15);
   - three `RouteStop` types (B-14);
   - `shiftDate`, three times (A-09);
   - about 35 identical NOT_FOUND throws (A-05).
4. **React leftovers.** React Compiler is on, but about 10 files still memoize by hand. There are also effects used to sync state, a hand-rolled fetch effect, and ref writes during render. (B-19, A-08, C-13, C-16, C-17)
5. **Oversized route files.** `clients.tsx` (1,337 lines), `dashboard.tsx` (891), `teams.tsx` (874) and `settings.tsx` (764) each hold 5–11 sub-views that belong in `components/<domain>/`. (B-08)
6. **Test scaffolding not shared:**
   - Seven or eight router test files hand-roll a Supabase mock that `trpc/test/fake-supabase.ts` already provides. (D-01)
   - Five story files copy the same in-memory tRPC provider. (D-05)
   - The pgTAP tests repeat `(select id from _ids where key = …)` about 650 times. (D-10)
7. **Migrations.** There are 48 files and 10,575 lines. Twenty-five functions are each defined 2–4 times, and four files create, rename, convert and then drop a prototype table. (E-01, and the flatten proposal below)
8. **Docs drift.**
   - `docs/database/README.md` still marks four applied migrations "pending" and links the optimizer ADR as 0015 (it is 0016).
   - CLAUDE.md describes the mock-store move as unfinished (it is done) and a `todos` router that no longer exists.
   - `feature-workflow.md` says "There is no CI here", although `ci.yml` exists, and lists Bootstrapping work that is already done.
   - `rls.md` is missing four tables.
   - `README.md` is still the scaffold tutorial.

   Sources: E-02, E-04 to E-07, E-11.

## Migration flatten (proposal only)

The full proposal is in [e-db-docs.md](e-db-docs.md#migration-flatten-proposal). It covers the target files, how each of the 48 migrations maps onto them, what disappears, the impact and the risks. In short:

- **Shape.** The 48 files become **15 domain files**, about 8,550–8,700 lines (about 18% smaller). Most of what remains is real schema, so the gain is mostly readability: each function appears once, in its final form.
- **Size of the decision.** The premise of ADR 0010 ("no production data") may no longer hold. The hosted project holds Vault secrets (R2 config), storage objects (logos, job images), and docs that talk about "production". **The recommended route avoids a reset:**
  1. Prove the old and new sets are equivalent on two scratch databases: a schema dump diff, ACLs, cron, storage policies, byte-identical `pnpm db:types`, and all pgTAP tests passing.
  2. Then repair only the migration _history_ on the hosted project, the same technique as the 2026-11-06 reconciliation.

  A destructive reset would be a fallback, and only with explicit approval.

- **The ADR is 0017**, not 0011, which is taken. It amends ADRs 0001 and 0010, and should say when the "never edit applied migrations" rule becomes permanent.
- **Before starting**, five unmerged branches that touch migrations must be rebased or abandoned. Two of them carry a `member_performance` migration that isn't on `main`.
- **Blocker for this session:** the Supabase MCP server was not connecting.

## Incidental bugs (not hunted; noticed in passing)

| Bug                                                                                                                                                                                                                                               | Where                                            | Severity | Verified                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------- | ------------------------------------------- |
| The client timeline shows payment amounts without checking `viewRevenue`, while every other money figure on the page is gated. The server (`client-history`) also returns amounts to any role that can call it.                                   | `routes/_authed/clients.tsx` TimelineTab (~1305) | med      | UI: yes. Server: to confirm in the bug hunt |
| Onboarding saves only the organization name. Address, service areas, team size, services and hours go to the mock store, which the code itself acknowledges. The completion screen gives no "sample data" label, which breaks the CLAUDE.md rule. | `routes/_authed/onboarding.tsx` ~157–172         | med      | yes                                         |
| The quote builder loads the whole client list and never uses it, so a failure of that query blocks the page.                                                                                                                                      | C-06                                             | low      | agent                                       |
| Calendar `updateStop` drops note edits for non-managers but still shows the "updated" toast. JobDrawer photo object URLs are never revoked. `/requests` links lose their search params.                                                           | B incidental, B-23                               | low      | agent                                       |

Multi-step writes that aren't transactional (`jobs.ts`, `quotes.upsertLine`) go against the "multi-step writes are SQL functions" rule. That needs new SQL functions, so it is a feature, not a cleanup. (A-14)

## Proposed fix batches

Ordered by payoff and risk. Each is one PR. The tier follows [feature-workflow.md](../../process/feature-workflow.md#tiers).

| #   | Branch                   | Contents                                                                                                                                                                                     | Tier / gates                                                                | Notes                                                                                                      |
| --- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1   | `chore/dead-code`        | Dead stacks (theme 1), knip's unused exports, deps and files, scaffold CSS, the Footer that renders nothing, dead mock-store code (B-01/02, B-09–13, A-15–17, C-10, D-02, E-03 seed add-ons) | Full: touches tRPC and routes → reviewer + security                         | Removes three public endpoints. Confirm the `PropertyModal` flow (A-04) is abandoned, not unfinished       |
| 2   | `chore/trpc-conventions` | Remove the 44 `Sentry.startSpan` wrappers, add a `notFound()` helper, remove one-use wrappers, use inferred row types (A-01, A-05, A-10, A-18, A-20–23)                                      | Light, but security-gated → security                                        | Mechanical; big line count                                                                                 |
| 3   | `chore/shared-helpers`   | One address module and schema, one email sender, `plural`/labels/colour constants, `ok/failed` helper, `RouteStop` types, date helpers (theme 3)                                             | Full (multi-layer)                                                          | C-09 and C-14 change what users see: decide the crew colour and the "No regular (work) days" wording first |
| 4   | `chore/ui-cleanup`       | Redundant memoization, effect fixes, sign-in/sign-up merge, stat-card/tag-input/hours-editor dedupe, split the four big route files (B-05–08, B-14–34, C-11–17)                              | Full (routes gated) → reviewer + security                                   | Could split in two: cleanup, then route-file split                                                         |
| 5   | `chore/test-fixtures`    | Move to `fake-supabase.ts`, shared story providers and map helpers, one optimizer fixture, `it.each`, pgTAP `pg_temp.id()` (D-01, D-03–18)                                                   | Light                                                                       | Do after 1–4 so tests aren't moved twice                                                                   |
| 6   | `chore/docs-trim`        | Fix doc drift and duplicated process rules; replace README (E-02, E-04–08, E-10–12)                                                                                                          | Light (`rls.md` is security-gated)                                          | Can go first; no code                                                                                      |
| 7   | `db/flatten-migrations`  | The flatten proposal + ADR 0017                                                                                                                                                              | Full + plan-auditor + security + your approval of the hosted history repair | Needs the Supabase MCP working and the open branches resolved                                              |
| —   | Follow-ups (not cleanup) | Bug fixes above; transactional SQL functions for A-14; the dedicated bug hunt                                                                                                                | Per item                                                                    |                                                                                                            |
