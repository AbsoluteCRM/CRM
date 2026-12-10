# As-needed service frequency

Status: implemented

## Original request

> I would like to draft a plan for adding a frequency to the services table of "as-needed" the intention being that we can give services this value when they are dependent on conditions ie. snow removal is predicated on a snow day. This will later be used to make static reusable routes that can get deployed with weather conditions.&#x20;
>
> Please provide feedback on this solution for the problem of dynamic appointment generation.

## Scope decision

> For this PR just update the column to accept that additional frequency. We will deal with the rest in future PRs. Please leave it in draft and do not merge to main. We will tie this in with the related PRs.

## Confidence, open questions, and assumptions

At least 95% confidence for a migration-only draft PR. The scope and draft
status are user-confirmed. Use `as_needed` to match `one_time`, as proposed
before the scope confirmation. Keep hosted databases out of this draft and
test against a disposable database. No open product questions for this slice.
The user approved the audited plan.

## Design refs

No UI changes.

## Layers touched

- [x] Migration
- [x] Database catalog reference
- [ ] Application, generated client types, or UI

The migration is security-gated. Review follows the repository workflow.

## Changes

### Schema

Add `supabase/migrations/20261210192112_as_needed_service_frequency.sql` after
the single-service-frequency migration with
`ALTER TYPE public.service_frequency ADD VALUE IF NOT EXISTS 'as_needed';`.
This extends the existing type of `services.frequency`. It also extends the
same type used by `quote_line_items.frequency`. Document the label in the
catalog reference. Existing rows, defaults, grants, and policies require no
migration changes.

### Acceptance criteria

1. After the migration commits, a service row accepts `as_needed`.
2. A service inserted without a frequency still defaults to `one_time`.
   An existing row keeps its frequency and an invalid label is rejected.
3. The PR targets `main` and is left in draft for coordination with related PRs.

## Commits

1. The main agent records the approved plan on `db/as-needed-service-frequency`,
   based on freshly fetched `origin/main`, then opens the draft PR.
2. The implementer adds the migration and updates the database catalog reference.
3. The main agent records verification and review results in the plan.

## Unhappy paths

Use the new label only after the migration transaction commits. Retrying the
migration is safe. Keep application writes and data backfills using
`as_needed` for a follow-up that updates the existing application validators,
display logic, and generated types together. Defer assigning the value in
shared environments until that follow-up is ready. A direct service write can
already expose the value through `get_portal` and copy it to quote lines through
`create_request_quote_draft`. Approved-request dispatch rejects selected
non-one-time work.

## Out of scope

Application support, generated client types, quote and dispatch behavior,
appointment generation, route templates, weather triggers, hosted deployment,
and merging the draft.

## Dependencies not to add

No new runtime or development dependencies.

## Verify command

```sh
git diff --check origin/main...HEAD
pnpm exec prettier --check docs/plans/as-needed-service-frequency.md docs/database/tables/catalog-tax.md
```

## Verification

Apply the checked-in migration to a disposable PostgreSQL database and verify the
acceptance criteria with inserts and reads. Run `supabase test db` and
`supabase db advisors --local` against a disposable local Supabase replay when
available. Record any unavailable checks and the reason in the draft PR.
The following isolated check uses the installed PGlite package and covers the
enum and column contract.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from './node_modules/.pnpm/@electric-sql+pglite@0.4.3/node_modules/@electric-sql/pglite/dist/index.js'

const db = new PGlite()
const migration = readFileSync(
  'supabase/migrations/20261210192112_as_needed_service_frequency.sql',
  'utf8',
)
try {
  await db.exec(`
    CREATE TYPE public.service_frequency AS ENUM ('one_time', 'weekly', 'biweekly', 'monthly');
    CREATE TABLE public.services (
      id integer generated always as identity,
      frequency public.service_frequency not null default 'one_time'
    );
    INSERT INTO public.services (frequency) VALUES ('weekly');
  `)
  await db.exec(`BEGIN; ${migration} COMMIT;`)
  await db.exec(migration)
  await db.exec("INSERT INTO public.services (frequency) VALUES ('as_needed')")
  await db.exec('INSERT INTO public.services DEFAULT VALUES')
  const result = await db.query('SELECT frequency FROM public.services ORDER BY id')
  assert.deepEqual(result.rows.map(({ frequency }) => frequency), [
    'weekly', 'as_needed', 'one_time',
  ])
  await assert.rejects(
    db.exec("INSERT INTO public.services (frequency) VALUES ('invalid')"),
    { code: '22P02' },
  )
} finally {
  await db.close()
}
JS
```

## Audit log

Round 1 found two gaps. The plan now records propagation of early writes
through portal quotes and dispatch, and includes a committed diff check,
exact SQL assertions, and the local Supabase checks.

Round 2 passed with high confidence and no open findings. Record the standard
typecheck, lint, and formatting CI results in the draft PR.

## Scope-change log

The user narrowed the proposal to database acceptance of the enum value and
asked to leave the PR in draft.

## Draft PR verification

The isolated PGlite check passed for the checked-in SQL, including migration
retry, existing data, the default, new-value writes, and invalid-value rejection.
Prettier and the committed diff check passed. The Supabase CLI was unavailable
and the Docker socket was inaccessible, so the local Supabase replay was
unavailable when the draft was opened.

The reviewer and security reviewer both passed the migration and catalog diff
with high confidence and no findings before the hosted rollout.

## Hosted rollout

The user authorized hosted deployment and merging PR #127. Supabase recorded
the migration as `20261210192112`. A live catalog query confirmed that
`services.frequency` accepts `as_needed` and defaults to `one_time`.
Security and performance advisors reported no new findings. The only other
hosted migration outside the PR base belongs to the open appointment
completion photos PR #126. Generated client types and application support
remain deferred under the schema-only scope.

All 18 hosted pgTAP suites passed their assertions. The member metadata
suite's TAP output was captured in a temporary table so the API returned
all six assertions. The optimizer suite's route and stop fixture lookups
were limited to the test organizations for the hosted run. The checked-in
test files were preserved.
