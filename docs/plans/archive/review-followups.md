# Plan: Review follow-ups for the audit batches

- **Slug / branch**: `review-followups` / `chore/review-followups`
- **Tier**: full (touches CSS, tRPC, a team-access guard and docs, so more
  than one layer)
- **Status**: implemented
- **Confidence**: 96%, because every change comes from a grounded finding in
  the after-merge review of #133–#135 and the user approved this PR as
  "Review follow-ups" in the plan they accepted; behaviour stays the same
  except the member-id guard, which only gets stricter.

## Original request

> Work on all our outstanding issues and get PRs open for me to review. As
> always, PLAN before implementing. Ask questions now if you need anything

> Plans look good. Begin working

## Goal

Fix what the adversarial review of the merged audit PRs (#133, #134, #135)
found: leftovers in the files those PRs touched, a type regression from a
removed package, a stale audit write-up, and one pre-existing guard that
compares uuids case-sensitively. No visible change.

## Decisions

| #   | Question                             | Answer                                                                                        |
| --- | ------------------------------------ | --------------------------------------------------------------------------------------------- |
| Q1  | Is a review follow-ups PR wanted     | Yes: PR 1 of the plan Eric approved ("Plans look good. Begin working")                        |
| Q2  | Delete the unused shadcn files (#81) | Yes: the suggested default in that same approved plan (recorded in the audit README's status) |
| Q3  | Flatten the migration history (E-01) | "8: yes" (Eric, 2026-12-11, answering the coordinator's list)                                 |

Agent defaults (minor; the user may veto them):

- **D1**: The guard fix lower-cases the id in the input schema
  (`z.uuid().toLowerCase()`), not at each comparison, so every later use of
  the id is normalised too.
- **D2**: Unstarted batches show an empty status cell rather than "Not
  started", which would go stale.

## Open questions

- None.

## Assumptions

| Assumption                                                                                                         | User-confirmed? |
| ------------------------------------------------------------------------------------------------------------------ | --------------- |
| postgrest-js drops `undefined` keys from update and single-row insert bodies (JSON.stringify); verified in 2.117.2 | no (repo fact)  |
| `ctx.memberId` is the lower-case uuid the database returns                                                         | no (repo fact)  |

## Design refs

- Mock: none (no UI change).
- Screens: `docs/calendar/ui.md` Roles and Data lines.

## Layers touched

- [x] tRPC procedures
- [x] UI components (CSS, file rename, mock fixture)
- [x] Tests
- [x] Design record (`docs/calendar/ui.md`)

Security-gated paths touched: `src/integrations/trpc/**`. The `security`
agent gates the merge.

## Changes

### Procedures

| Procedure                            | Change                                                        | Roles allowed            |
| ------------------------------------ | ------------------------------------------------------------- | ------------------------ |
| `teams.updateMember`, `removeMember` | `memberId` lower-cased in the schema before the self-guard    | owner, admin (unchanged) |
| `quotes.upsertLine`                  | `frequency` passed plainly (undefined is dropped on the wire) | unchanged                |
| 29 sites in 12 routers               | `if (…) throw notFound('X')` on one line (not `jobs.ts`)      | unchanged                |

Also: `scope.ts` comment corrected; `summarizeRun` loses its unused `now`
parameter; `client-history` drops the `jobRows` alias; `CompanySettingsPatch`
(no importer) deleted.

### Routes and UI

- `src/styles.css`: the `code` background is one `rgba` (it mixed two
  whites); `.prose pre`, the base-layer `body` rule (always overridden), the
  duplicate `--border` and the self-referencing `@theme --border` go.
- `@tailwindcss/typography` removed (nothing uses `prose`); `@types/geojson`
  restored as a devDependency (OpenLayers' GeoJSON declarations import it).
- `layout/Footer.tsx` renamed `AppFooter.tsx`; `mock-routes.ts` uses
  `fromMinutes`; `colors.test.ts` builds its theme once.

### Docs

- Audit README: status column on Fix batches, split overlapping priority
  rows, a line for findings without a row, the payment-amounts note as a
  product question without line references, smaller contradictions fixed in
  the area files.

### Acceptance criteria

1. tsc, lint, prettier and the unit and Storybook projects pass.
2. An upper-case member id reaches the database lower-cased.
3. No rendered style changes (the `code` background alpha goes from 0.918 to
   0.92, under one 8-bit step on any backdrop).

## Commits

All by the main agent (no remote-database steps).

1. `Drop dead CSS and the typography plugin, restore GeoJSON types`
2. `Compare team member ids in lower case`
3. `Tidy leftovers from the tRPC conventions batch`
4. `Tidy leftovers from the dead-code batch`
5. `Bring the audit write-up up to date with #134 and #135`
6. `Add the review follow-ups plan`

## Unhappy paths

- A malformed member id still fails `z.uuid()` before the transform.
- `frequency` is undefined only on an update whose service is unchanged; it
  is then dropped from the body and the column is left alone, as before.
  Inserts always send it.

## Out of scope

- `jobs.ts`, `JobDrawer.tsx` and other files Nick's #126 changes.
- Batch 3+ work, the `.dark` block (with #81), `WeekCalendar`'s manual memo
  (batch 4).

## Dependencies not to add

- None added beyond restoring `@types/geojson`.

## Verify command

```
pnpm exec tsc --noEmit && pnpm lint && pnpm check && pnpm exec vitest run --project unit && pnpm build
```

## Verification

- The Storybook project runs in CI (no Chromium locally).
- Running-app check not possible here (no `.env.local`); the changes are
  covered by types, tests and stories.

## Audit log

The code was written before this plan file (the user approved the PR's scope
in a multi-PR plan first), so the audit ran on the plan and the build
together.

### Round 1 (`plan-auditor`): needs-changes, confidence high

| #   | Blocking finding                                                                                            | Resolution                                                            |
| --- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1   | The `Footer.tsx` rename landed in commit 2 while its importers changed in commit 4, so 2 and 3 didn't build | Fixed: commits rebuilt so the rename and its importers share commit 4 |

- **Non-blocking, adopted**: the unhappy-path and colour wording, "29 sites",
  who makes each commit, this note on order, Q2 and Q3 in Decisions.
- **Non-blocking, noted**: a test that the caller's own upper-case id is
  refused needs the shared Supabase fake to return a uuid member id, and
  that file (`test/fake-supabase.ts`) is changed by #126. It waits for that
  merge. The `list_migrations` claim in e-db-docs.md was read by the main
  agent on 2026-12-11.

### Review (`reviewer` and `security`): reviewer needs-changes (same commit-order finding), security pass

| #   | Blocking finding        | Resolution                    |
| --- | ----------------------- | ----------------------------- |
| 1   | Same as audit finding 1 | Fixed with the commit rebuild |

- **Non-blocking, adopted**: `quotes.ts` uses `z.uuid().toLowerCase()` like
  teams; `mock-routes.ts` inlines its start time; A-17 in the audit no longer
  proposes removing `@types/geojson`; the README's batch 1 status matches the
  P1 row.

### Round 2 (`plan-auditor`, on 3f61ffb): pass, confidence high

- **Non-blocking, noted**: the shipped `code` alpha is 0.9196 before and
  0.9216 after (Lightning CSS precomputes the mix), still under one 8-bit
  step; A-06, A-11 and A-15 sit in the P1 row while the status sends them to
  batch 3; add the self-guard test once #126 merges.

### Review round 2 (`reviewer` and `security`, on 3f61ffb): both pass

- Every commit builds on its own (tsc on each commit's tree).
- `z.uuid().toLowerCase().nullable()` behaves like the old transform for
  null, upper-case, malformed and non-string input.

## Scope-change log

_None._
