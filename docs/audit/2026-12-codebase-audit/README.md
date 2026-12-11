# Codebase quality audit (December 2026)

- **Date**: 2026-12-11, against `origin/main` at `1590e2e` (area files) and `2c9165d` (README; the only change between them is #131's dependency bumps, re-checked). This refreshes the 2026-12-10 pass (against `1f4c553`, on an unmerged branch) after PRs #128–#131 landed.
- **Scope**: everything under `src/` except generated files (`routeTree.gen.ts`, `types/database.ts`) and shadcn `components/ui/`; tests and stories; `supabase/` (migrations, seed, pgTAP, edge function); docs, config, CI and scripts.
- **Focus**: simplicity, maintainability and readability with no change in behaviour, and "AI slop": comments that restate the code, one-off code split into many small functions, nested loops where one pass does, defensive checks for impossible cases, copy-paste, dead code. Bugs are out of scope except ones noticed in passing.
- **Baseline**: `tsc`, `eslint`, `prettier --check` clean; 61 unit test files, 1,013 tests passing. knip: 4 unused files, 9 unused packages, 82 unused exports, 45 unused exported types. jscpd: 86 duplicated blocks of 8+ lines.

## How it was run

Five read-only reviewers, one per area with no file owned twice, re-checked every 2026-12-10 finding against current code, then opened every file in scope against one rubric: over-commenting, over-modularization, verbosity, algorithmic slop, defensive noise, duplication, dead code, React-under-the-compiler leftovers, consistency with CLAUDE.md, and readability. Each finding has a location, evidence, a proposal, an estimate and a behaviour risk.

| Area                       | File                                     | Findings | Prior: still valid / fixed | Est. lines removable   |
| -------------------------- | ---------------------------------------- | -------- | -------------------------- | ---------------------- |
| A. Backend, server, config | [a-backend.md](a-backend.md)             | 37       | 23 / 1 (+1 partly)         | ~900–950               |
| B. Routes and shell UI     | [b-routes-shell.md](b-routes-shell.md)   | 61       | 32 / 0 (+2 partly)         | ~2,600–2,900           |
| C. Feature UI              | [c-feature-ui.md](c-feature-ui.md)       | 25       | 16 / 1                     | ~720                   |
| D. Tests and stories       | [d-tests-stories.md](d-tests-stories.md) | 25       | 18 / 0                     | ~1,500                 |
| E. Database and docs       | [e-db-docs.md](e-db-docs.md)             | 19       | 12 / 0                     | ~3,900 (incl. flatten) |

The areas overlap, so the totals don't add up. Counted once, about **8,000–9,000 lines** can go with no change users would notice (apart from B-15's label wording); about 3,500 of that is SQL, seed and docs.

## Verdict

The code is not slop-heavy line by line: comments mostly explain _why_, types and lint are clean, and the tests are thorough. The debt is **accumulation**, and it grew since the last pass because the fixes since then added code without removing any:

- **Parallel copies.** When something was rebuilt, the old copy stayed: two address stacks, two email senders, three route-stop types, dead colour modules, the write half of a second property router.
- **Helpers re-written instead of imported.** `plural` in ~25 places while `format.pluralize` is unused; the `ok/failed` mutation wrapper 12+ times; frequency labels 4 times in two wordings; the default crew colour ~12 times.
- **A broken convention, repeated.** 41 hand-written `Sentry.startSpan` wrappers in tRPC procedures, which CLAUDE.md forbids, and 38 hand-written `NOT_FOUND` throws.
- **React leftovers.** Manual memoization under the React Compiler, effects that sync state, ref writes during render, hand-rolled fetch effects.
- **Big files.** `clients.tsx` (1,363 lines), `dashboard.tsx` (883), `teams.tsx` (874), `settings.tsx` (834), each holding several sub-views.
- **Migrations layered fix-on-fix** (50 files, 26 functions defined 2–4 times) and **docs that no longer match the code**.

## Priorities

| Priority | What                                                                                                                                                   | Why first                                       | Findings                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| P1       | Dead code: dead modules and exports, unused packages (not the shadcn ones), unused procedures, scaffold CSS, the no-op default Footer                  | Biggest cut, no behaviour risk                  | A-06, A-11, A-15, A-17, B-03, B-09–B-13, C-10, C-24 (Leaflet part), D-02                           |
| P1       | tRPC conventions: remove the 41 span wrappers, one `notFound()` helper, one org-scope check, inferred row types                                        | Breaks a written rule; mechanical               | A-01, A-05, A-10, A-20, A-21, A-26, A-27, A-28, A-29                                               |
| P2       | Shared helpers: one address module, one email sender, one set of labels and colours, `plural`, mutation-toast helpers, `RouteStop` types, date helpers | Copies have already drifted apart               | A-03, A-07, A-09, A-30, A-31, B-04–B-06, B-14, B-15, B-35, B-36, B-38, C-01, C-03–C-05, C-08, C-09 |
| P2       | React cleanup: memoization, effects, ref writes, fetch effects, algorithmic slop                                                                       | Noise under the compiler; small wins each       | B-19, B-37, B-54, C-13, C-15, C-16, C-20, C-23 (C-17 is covered by B-36)                           |
| P3       | Split the four big route files into `components/<domain>/` (issue #80)                                                                                 | Readability; large diff, do after P1–P2         | B-08, C-25                                                                                         |
| P3       | Test and story fixtures: shared Supabase fake, story providers, `it.each`, pgTAP id helper                                                             | After the source moves, so tests move once      | D-01, D-03–D-18, D-20–D-25                                                                         |
| P3       | Dead seed add-ons (~1,465 SQL lines, `supabase/seed/*`)                                                                                                | Unused, still costing upkeep                    | E-03                                                                                               |
| P3       | Docs drift: database README, CLAUDE.md, workflow doc, `rls.md`, root README, `.cursorrules`, stale plan statuses                                       | Misleads people and agents                      | E-02, E-04–E-19                                                                                    |
| Decision | Mock store and the demo "New job" modal; the story-only `PropertyModal` flow; shadcn files and `class-variance-authority`/`radix-ui` kept or retired   | Product choices                                 | B-01, B-58, A-04, D-19, C-24 (shadcn part)                                                         |
| Decision | Migration flatten (proposal in [e-db-docs.md](e-db-docs.md))                                                                                           | Touches the hosted database's migration history | E-01                                                                                               |

Findings with no row here ride with the batch that touches their file.

## Fix batches

Each batch is one PR through [the feature workflow](../../process/feature-workflow.md), merged one at a time, with `main` re-verified before each merge.

| #   | Branch                    | Contents                                                          | Waits on                                                  | Status                                                                                                                                                       |
| --- | ------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `chore/dead-code`         | P1 dead code that needs no decision                               | —                                                         | Merged in #134: B-03, B-09 (part), B-11–B-13, C-10, C-24 (Leaflet), D-02 and part of A-17. A-06, A-11 and A-15 are still open (batch 3); B-10 waits for #126 |
| 2   | `chore/trpc-conventions`  | P1 tRPC conventions, plus issue #86 (nullable RPC argument types) | #132 (touches the same routers); `jobs.ts` waits for #126 | Merged in #135, with A-21 and A-27. `jobs.ts` still waits for #126                                                                                           |
| 3   | `chore/shared-helpers`    | P2 shared helpers                                                 | Batch 1; `JobDrawer.tsx` parts wait for #126              |                                                                                                                                                              |
| 4   | `chore/react-cleanup`     | P2 React cleanup                                                  | Batch 3                                                   |                                                                                                                                                              |
| 5   | `chore/split-route-files` | P3 route-file split (#80)                                         | Batches 1–4                                               |                                                                                                                                                              |
| 6   | `chore/test-fixtures`     | P3 test and story fixtures                                        | Batches 1–5                                               |                                                                                                                                                              |
| 7   | `chore/docs-trim`         | P3 docs drift and the dead seed add-ons (E-03)                    | #126 (it edits CLAUDE.md, `rls.md` and the workflow doc)  |                                                                                                                                                              |
| —   | per decision              | Mock store, `PropertyModal`, shadcn, migration flatten            | The owner's decision                                      | Decided 2026-12-11: delete the shadcn files; flatten approved                                                                                                |

#126 is the appointment-completion-photos PR. Its migration is already on the hosted project, so any batch touching the files it changes waits for it to merge and then rebases onto it.

## Incidental bugs (noticed in passing, not hunted)

- Who may see payment amounts is a product question: the client timeline shows them while the rest of the Clients page hides money from roles without `viewRevenue`. Decide whether dispatchers may see revenue, then align the database rules, the procedures and the UI.
- The landing page "Book a demo" form says "we'll email you" but sends nothing.
- `accept-invite.tsx` allows sign-up only from one hard-coded origin and `localhost:3000`.
- The ESLint `unicorn` block uses `extends` outside `defineConfig`, so it would crash ESLint on any non-ignored `.js` file.
- `docs/ops/optimizer.md` puts VROOM on `localhost:3000`, the dev server's port.

The December bug hunt (on the same unmerged branch) covers bugs; its high-severity fixes landed in #128–#130.
