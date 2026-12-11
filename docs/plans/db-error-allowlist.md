# Plan: show clients only the database messages we raise on purpose

- **Slug / branch**: `db-error-allowlist` / `fix/db-error-allowlist`
- **Tier**: full. It changes `src/integrations/trpc/**`, a security-gated path, so the `security` agent gates the merge.
- **Status**: implemented
- **Confidence**: 95%. The approach (an allowlist built from the migrations, checked by a test, no database change) is the user's decision. Every current `raise` in `supabase/migrations/` was read and parsed (276 `raise` statements: 273 `raise exception`, 2 `raise warning` and 1 bare `raise;`; 136 distinct messages), and a throwaway prototype of the new `dbError` passed every existing unit test. The prototype was reverted. The remaining choices are agent defaults (D1 to D9), and none of them changes the approach.
- **Plan-mode file**: none; no native plan mode in this session.
- **Issue**: #77 (the one item left: "replace the word match with an explicit marker for user-facing errors").

## Original request

> Work on all our outstanding issues and get PRs open for me to review. As always, PLAN before implementing.

The user approved this approach for #77: "a list of the messages our SQL functions raise, built from the migrations and checked by a test. Nothing in the database would change."

## Goal

`dbError` (`src/integrations/trpc/errors.ts`) currently decides whether a Postgres error message reaches the client by checking it against a list of words (`SYSTEM_MESSAGE`: `violates`, `permission denied`, …). That is a denylist, and it fails in two ways:

- A Postgres-generated message that uses none of the words reaches the client, with whatever table, constraint, function or schema names it contains. Examples are `must be owner of table clients` (42501) and `time zone "Mars/Olympus" not recognized` (22023).
- A `raise exception` message of ours that happens to contain one of the words is replaced with generic text. None does today.

After this change, `dbError` shows a database message to the client only when all of these hold:

- its SQLSTATE maps to a non-500 tRPC code;
- the same SQLSTATE and the message text match a `raise exception` format string in our migrations.

Any other message is replaced with the generic text for its code. The allowlist is a generated, committed file. A unit test rebuilds it from `supabase/migrations/` and fails if the committed file is stale, so a new `raise` that nobody regenerated fails CI. Nothing in the database changes.

## Decisions

| #   | Question                                | Answer (user's words or a faithful summary)                                                                                                                          |
| --- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | How should #77's last item be resolved? | An explicit allowlist of the messages our SQL functions raise, built from the migrations and checked by a test, with no database change (user approved, 2026-12-11). |

Agent defaults (minor; the user may veto them):

- **D1: Generated file, not hand-written.** `pnpm db:messages` writes `src/integrations/trpc/db-messages/messages.gen.ts` from every `supabase/migrations/*.sql`. The file holds only `{ sqlstate, format }` pairs, deduplicated and sorted by SQLSTATE and then format (plain code-unit order, not locale order). It has no file names, line numbers or timestamps. A new migration that shifts lines or renames files therefore doesn't change the output; only a new or removed message does.
- **D2: Superseded messages stay in the list.** The generator reads the whole migration history, so messages from older function versions stay listed (for example the dropped `service region not found`). That is harmless: each entry is text we wrote ourselves, and it can only match an error carrying the same SQLSTATE. If the migrations are later flattened into one baseline, the superseded messages drop out when that PR reruns `pnpm db:messages`. The staleness test makes that rerun mandatory.
- **D3: The SQLSTATE is part of the match.** An entry is a pair. `quote not found` passes only as P0002, so a Postgres message that matched one of our texts under another code would still be hidden. Raises with no `errcode` are listed under P0001 (PL/pgSQL's default), for example the `portal_*` messages. P0001 maps to `INTERNAL_SERVER_ERROR`, so those never reach a client through `dbError`. `src/server/trusted/portal.ts` maps them separately and is unchanged.
- **D4: How `%` placeholders match.** A format becomes an anchored regex (`^…$`):
  - literal text is regex-escaped (`1..n` and `[west, south, east, north]` match literally);
  - `%%` matches a literal `%`;
  - each `%` matches `[^"\n]{1,200}`: a non-empty run of at most 200 characters with no double quote and no newline.

  Postgres quotes identifiers in its own messages (`relation "x"`, `constraint "y"`), so leaving out `"` is defence in depth if a placeholder is ever fed Postgres text. A message longer than 1,000 characters is never tested and gets the generic text. The bounds keep matching linear-ish; the worst current case has two placeholders.

- **D5: Raises whose values include Postgres error text are withheld.** If any argument expression of a raise mentions `sqlerrm` or `sqlstate`, the generator puts the raise in a separate `WITHHELD_DB_MESSAGES` list with the reason, and `dbError` never matches it. Today these are `boundary is not valid GeoJSON: %` and `center is not valid GeoJSON: %` (22023). Both fill `%` with PostGIS's error text, which could name a function or schema.
  - Clients now get `Some of the values are not valid` for these two.
  - The tRPC input already validates GeoJSON with zod (`serviceAreas.ts` `areaInput`, and the "GeoJSON validation" tests), so this database path is a backstop that the UI rarely reaches.
  - The generator fails on any `get stacked diagnostics` (none exist today), because that is the other way to put Postgres text into a variable.
  - The generator also fails on any `sqlerrm` outside a raise statement's argument list (none exist today), because `v := sqlerrm` or `select sqlerrm into v` would carry Postgres text into a variable that a later allowlisted `%` could show. This applies to `sqlerrm` only: `sqlstate` outside a raise is legitimate (`when sqlstate '22023' then raise;`).
- **D6: The generator fails loudly.** It throws, naming `file:line` and the fix, on any `raise` it can't fully parse. It never skips one. See [Generator rules](#generator-rules).
- **D7: Formatting.** The generator formats its output with the repo's prettier and prettier config, through prettier's API. `pnpm check` and the pre-commit hook then leave the file unchanged, and the staleness test can compare strings exactly.
- **D8: Where the code lives.** Everything lives in `src/integrations/trpc/db-messages/`, so its tests run in the existing `unit` Vitest project (`src/**/*.test.ts`) with no `vite.config.ts` change. `scripts/gen-db-messages.ts` is a thin CLI, run the way `geocode:backfill` runs (`node --import ./scripts/register-ts.mjs`). App code imports only `match.ts`, `messages.gen.ts` and `types.ts`. The `node:fs` and `prettier` imports stay in `generate.ts`, which only the script and tests import. `errors.ts` is imported only by server code; no file outside `src/integrations/trpc/` imports it.
- **D9: Record the decision.** Add ADR 0017 and a Conventions bullet in `docs/database/README.md` saying how to raise a client-facing error and to run `pnpm db:messages` afterwards. CLAUDE.md is not changed, because open PR #126 changes it.

## Open questions

- None that block. The user may veto D5: the alternative is to show the static part of a withheld message, `boundary is not valid GeoJSON`, instead of the generic text. That would mean adding a `clientText` field to withheld entries.

## Assumptions

| Assumption                                                                                                                                                                                                                                                                                                                                   | User-confirmed?         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| supabase-js reports the Postgres SQLSTATE in `error.code` for RPC and trigger errors. `dbError` already relies on this.                                                                                                                                                                                                                      | no (verified in code)   |
| Every PL/pgSQL body in the migrations is dollar-quoted. Verified: 354 `$$` and 6 `$cron$` delimiters, and no single-quoted `as '…'` bodies. A flattened `pg_dump` baseline also dollar-quotes bodies (`$$` or `$_$`) and keeps their text verbatim.                                                                                          | no (verified in repo)   |
| No current `raise` builds its message with `format()`, concatenation, `using message =`, a condition name, or an `E'…'` string. Verified by parsing all 276 `raise` statements (273 `raise exception`, 2 `raise warning`, 1 bare `raise;`): every `raise exception` is `raise exception '<literal>' [, args] [using errcode = '<5 chars>']`. | no (verified in repo)   |
| Seed files (`supabase/seed.sql`, `supabase/seed/*.sql`) are not scanned. Their two raises run only when seeding and never reach `dbError`.                                                                                                                                                                                                   | no                      |
| Open PR #126 adds `20261210165505_visit_completion_photos.sql`, which raises `Visit not found` (P0002), `Upload request conflicts with an existing photo` (23505) and the already-listed `Upload target is not permitted` (42501). Its tests assert only codes for these.                                                                    | no (read on its branch) |

## Design refs

- Mock: none. There is no UI change.
- Screens: none.

## Layers touched

- [ ] Migration: none (user decision)
- [ ] RLS policies / pgTAP tests: none
- [x] `docs/database`: Conventions bullet in `README.md`, ADR 0017, and a row in `decisions/README.md`
- [ ] Types (`pnpm db:types`): none
- [ ] Middleware: none
- [x] tRPC procedures: `dbError` only. No procedure, input or output changes.
- [ ] Routes / loaders: none
- [ ] UI components: none
- [ ] Stories: none (no UI)
- [x] Tests
- [ ] Sentry: unchanged. The original error is still the `cause`.
- [ ] Design record: none (no UI)

Security-gated paths touched: `src/integrations/trpc/**`. The `security` agent gates the merge.

Files not touched, because open PR #126 changes them: `src/integrations/trpc/jobs.ts`, `jobs.test.ts`, `src/integrations/trpc/test/fake-supabase.ts`, `src/types/database.ts`, `CLAUDE.md`, `docs/process/feature-workflow.md`, `docs/database/rls.md`.

## Changes

### Schema

- None.

The template's Middleware section is dropped: nothing in auth, organization scope or `ctx.supabase` changes.

### Generator (`src/integrations/trpc/db-messages/`)

**`types.ts`** holds the shared types.

```ts
export type DbMessage = { sqlstate: string; format: string }
export type WithheldDbMessage = DbMessage & { reason: 'sqlerrm' | 'sqlstate' }
```

**`extract.ts`** is pure: it does no I/O and imports only `./types`.

- It exports `extractRaiseMessages(files: ReadonlyArray<{ name: string; sql: string }>): { allowed: DbMessage[]; withheld: WithheldDbMessage[] }`, deduplicated and sorted as D1 describes.
- It exports `class RaiseParseError extends Error { file; line }`.
- It works as a small lexer over each file. See [Generator rules](#generator-rules).

**`generate.ts`** is for build time only.

- `readMigrations(dir)` reads the `*.sql` files in `dir`, sorted by name.
- `renderDbMessagesModule(result, outFile)` builds the module text and formats it with `prettier.format(text, { ...(await prettier.resolveConfig(outFile)), filepath: outFile })`.
- `generateDbMessagesModule(migrationsDir, outFile): Promise<string>` chains the two.
- It exports `MIGRATIONS_DIR` and `MESSAGES_FILE`, resolved from `import.meta.url`, so the script and the test use the same paths.

**`messages.gen.ts`** is generated and committed. Its shape:

```ts
// Generated by `pnpm db:messages` from supabase/migrations. Do not edit.
// The messages our SQL functions raise on purpose. dbError shows a client
// one of these only with the same SQLSTATE. `%` is a value PL/pgSQL fills
// in. See docs/database/decisions/0017-client-visible-database-messages.md.
import type { DbMessage, WithheldDbMessage } from './types'

export const DB_MESSAGES: ReadonlyArray<DbMessage> = [
  { sqlstate: '22023', format: 'Boundary must be a GeoJSON Polygon' },
  // … 134 entries today
]

// Raised with Postgres error text in a value, so never shown to clients.
export const WITHHELD_DB_MESSAGES: ReadonlyArray<WithheldDbMessage> = [
  {
    sqlstate: '22023',
    format: 'boundary is not valid GeoJSON: %',
    reason: 'sqlerrm',
  },
  {
    sqlstate: '22023',
    format: 'center is not valid GeoJSON: %',
    reason: 'sqlerrm',
  },
]
```

**`match.ts`** is used at runtime.

- `formatToPattern(format: string): RegExp` implements D4.
- `createRaiseMatcher(entries: ReadonlyArray<DbMessage>): (code: string | undefined, message: string) => boolean` builds a `Map<sqlstate, RegExp[]>` once. It returns false when the code is missing, the message is longer than 1,000 characters, or no pattern for that code matches.
- `isOwnRaise` is `createRaiseMatcher(DB_MESSAGES)`.

**`scripts/gen-db-messages.ts`** runs `generateDbMessagesModule(MIGRATIONS_DIR, MESSAGES_FILE)`, writes the result, and prints the counts. On a `RaiseParseError` it prints `file:line: reason` and exits with status 1.

**`package.json`** gets `"db:messages": "node --disable-warning=ExperimentalWarning --import ./scripts/register-ts.mjs scripts/gen-db-messages.ts"`. It needs no env, so it has no `dotenv`.

#### Generator rules

The lexer walks each file once and tracks these states:

- `'…'` literals, with `''` as an escaped quote;
- `E'…'` escape-string literals, with backslash escapes. A literal is an `E'…'` literal only when no identifier character comes immediately before the `E`;
- `"…"` quoted identifiers;
- `-- …` line comments;
- `/* … */` block comments, which may be nested.

Dollar-quote delimiters (`$$`, `$tag$`) are treated as ordinary text, so code inside function bodies is scanned as code. At end of file, an unterminated literal, identifier or comment throws `RaiseParseError` with the line where it opened. That is how a lexer that has lost its place gets caught.

Outside literals and comments, it looks for the keyword `raise` as a whole word: no identifier character (`[A-Za-z0-9_$]`) on either side, and any letter case, so `pg_dump`'s `RAISE EXCEPTION` matches. It then parses the statement up to its terminating `;`, outside literals:

| Form                                                                                                             | Result                                                                                            |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `raise;`                                                                                                         | Ignored. It re-raises the current error with its own code and message.                            |
| `raise debug\|log\|info\|notice\|warning …;`                                                                     | Ignored. These never abort, so they never reach a client.                                         |
| `raise [exception] '<literal>' [, <arg>…] [using <opt> = <expr> [, …]];`                                         | Recorded. Without a level keyword, the level is `exception`.                                      |
| the format is an `E'…'` literal                                                                                  | Throws: escape strings aren't supported.                                                          |
| no string literal after the level (`using message =`, `sqlstate '…'`, a condition name, a variable, `format(…)`) | Throws: write `raise exception '<text>' … using errcode = '<SQLSTATE>'`.                          |
| arguments counted at depth 0 (tracking both `(…)` and `[…]`) ≠ the number of single `%` in the format            | Throws. PL/pgSQL rejects this too, so a mismatch means the parser has a bug.                      |
| `using errcode = '<5 chars [0-9A-Z]>'`                                                                           | That SQLSTATE.                                                                                    |
| `using errcode =` anything else (a condition name such as `'unique_violation'`, or a variable)                   | Throws: use the 5-character SQLSTATE.                                                             |
| no `errcode`                                                                                                     | `P0001`.                                                                                          |
| other `using` options (`detail`, `hint`, `column`, `constraint`, `datatype`, `table`, `schema`)                  | Allowed and ignored, because `dbError` never shows them. `message` throws. Any other name throws. |
| an argument expression mentions `sqlerrm` or `sqlstate` (case-insensitive, whole word)                           | Withheld (D5).                                                                                    |
| `get stacked diagnostics` anywhere                                                                               | Throws, naming D5.                                                                                |
| `sqlerrm` anywhere outside a raise statement's argument list (including its `using` options)                     | Throws, naming D5. `sqlstate` elsewhere is allowed.                                               |

A `raise` inside dynamic SQL (`execute '… raise …'`) sits inside a literal, so it isn't scanned. That fails safe: such a message is masked, not leaked. The ADR says so.

### `dbError` (`src/integrations/trpc/errors.ts`)

- Delete `SYSTEM_MESSAGE` and its comment.
- The message becomes `messages[code] ?? (code === 'INTERNAL_SERVER_ERROR' ? 'Database error' : isOwnRaise(error.code, error.message) ? error.message : GENERIC[code])`.
- `CODES`, `GENERIC`, the `messages` overrides, `cause: error` and `notFound` are unchanged.
- Rewrite the comment above `dbError`: clients see a database message only when it is one of ours (listed in `db-messages/messages.gen.ts`, regenerate with `pnpm db:messages`) under the same SQLSTATE.

### Procedures

| Procedure | Input     | Output    | Roles allowed |
| --------- | --------- | --------- | ------------- |
| (none)    | unchanged | unchanged | unchanged     |

Every `dbError` caller, in 13 router files plus `scope.ts`, keeps its call. Only the client-visible text changes, and only in these cases:

| Case                                                                                                                        | Before                  | After                              |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------- |
| A Postgres-generated message that uses none of the old words (`must be owner of table x`, `time zone "x" not recognized`)   | shown verbatim          | generic text for its code          |
| `boundary is not valid GeoJSON: …` and `center is not valid GeoJSON: …`                                                     | shown with PostGIS text | `Some of the values are not valid` |
| One of our messages under a different SQLSTATE than its raise                                                               | shown                   | generic                            |
| One of our messages whose `%` value contains `"` or a newline or is over 200 characters, or a message over 1,000 characters | shown                   | generic                            |
| Any of our 134 messages under its own SQLSTATE                                                                              | shown                   | shown (unchanged)                  |

No raise message is masked today (checked: none of the 136 contains a `SYSTEM_MESSAGE` word), so nothing changes from masked to shown.

### Routes and UI

| Route  | Screen | States |
| ------ | ------ | ------ |
| (none) | n/a    | n/a    |

### Tests

**`db-messages/extract.test.ts`** covers every row of the Generator rules table with inline SQL. It also checks:

- `''` decoding;
- arguments with nested calls and commas (`f(a, b), c`);
- `%%`;
- a format with `;` inside the literal;
- a `raise` word inside a comment or a string literal (ignored);
- an identifier such as `raise_count` (ignored);
- `sqlerrm` outside a raise's argument list (`v := sqlerrm`, `select sqlerrm into v`, `using detail = sqlerrm`) throws, while `when sqlstate '22023' then raise;` doesn't;
- an argument with an array constructor (`array[a, b]`) counts as one argument;
- an identifier ending in `e` before a literal (`time'12:00'`) isn't an `E'…'` literal;
- an unterminated literal (throws with the opening line);
- pg_dump-style upper case;
- deduplication across two files;
- output order that is the same whatever the file order;
- a `RaiseParseError` that carries `file` and `line`.

**`db-messages/match.test.ts`** covers `formatToPattern` and `createRaiseMatcher` with fixture entries:

- exact match;
- the SQLSTATE must match;
- placeholders: one value, two values, an empty value rejected, a 201-character value rejected, a value with `"` rejected, a value with `\n` rejected;
- regex metacharacters in the literal are literal (`stop sequences must be 1xxn` doesn't match `1..n`);
- an anchored match (a prefix or suffix added to a listed message doesn't match);
- a message over 1,000 characters is rejected;
- a fixture entry that contains `violates` passes. This is the masking bug that #77 describes.

**`db-messages/messages.gen.test.ts`**:

- **Staleness.** `await generateDbMessagesModule(MIGRATIONS_DIR, MESSAGES_FILE)` must equal `readFileSync(MESSAGES_FILE, 'utf8')`. On failure the message reads: `messages.gen.ts is out of date with supabase/migrations: run pnpm db:messages and commit the result`.
- **Spot checks** against the real list:
  - present: `{55000, 'only a sent quote can be pulled back'}`, `{P0002, 'route not found'}`, `{55000, 'this visit is already %'}`, `{22023, 'boundary is larger than % km²'}`;
  - `WITHHELD_DB_MESSAGES` is exactly the two GeoJSON entries.

**`errors.test.ts`** keeps every current case and adds:

- `must be owner of table clients` (42501) → `You do not have permission to do that`;
- `time zone "Mars/Olympus" not recognized` (22023) → `Some of the values are not valid`;
- `quote not found` under 23505 → `That conflicts with existing data`;
- `this visit is already completed` (55000) passes;
- `boundary is not valid GeoJSON: unknown type` (22023) → generic;
- a `messages` override still wins over a listed message.

Caller tests need no change. The prototype run passed all 25 `src/integrations/trpc` test files (692 tests) and the whole `unit` project (60 files, 1,013 tests). Every caller test that asserts a passed-through message uses a real raise text with its real code:

- `member is not in this crew` (P0002);
- `not allowed to build routes` and `not allowed to optimize routes` (42501);
- `that visit is already on a route` (23505);
- `route not found` (P0002);
- `only a draft or optimized route can be changed` (55000);
- `a visit can only be routed on its scheduled date` (23514);
- `This quote includes recurring work. Only one-time visits can be scheduled here.` (23514).

The other fakes (`dup`, `own`, `overlaps`, `violates foreign key`, …) are asserted only by code or by a `messages` override.

### Docs

- `docs/database/decisions/0017-client-visible-database-messages.md`:
  - **Context**: #77 and the denylist.
  - **Decision**: an allowlist generated from the migrations; SQLSTATE plus anchored format matching; the placeholder rules; withheld `sqlerrm` raises; no database change.
  - **Consequences**: run `pnpm db:messages` after adding or changing a raise; superseded messages stay until a rebaseline; dynamic-SQL raises are masked; a custom-SQLSTATE marker was considered and not chosen, because it needs a database change.
- `docs/database/decisions/README.md`: add row 0017 (Accepted).
- `docs/database/README.md` Conventions: add a bullet, **Errors for clients**. It says to raise with `raise exception '<plain text>' [, values] using errcode = '<SQLSTATE>'`, using a code from `CODES` in `src/integrations/trpc/errors.ts` for the error to be shown. It says never to put `sqlerrm` or other Postgres text in a client-facing message, and to run `pnpm db:messages` and commit the result. CI fails until you do.

### Acceptance criteria

1. `SYSTEM_MESSAGE` no longer exists: `grep -rn SYSTEM_MESSAGE src` finds nothing.
2. `pnpm db:messages` on a clean checkout leaves `git status` clean.
3. Adding `raise exception 'probe message' using errcode = '55000';` to any migration makes `messages.gen.test.ts` fail with the "run pnpm db:messages" message. After `pnpm db:messages`, it passes and the diff is one added entry. The implementer checks this by hand and doesn't commit it.
4. Adding `raise exception format('x %s', y);` to a migration makes `pnpm db:messages` exit with status 1 and print `file:line`.
5. `dbError` returns the generic text for each Postgres-generated example in the tests, including the two that passed before, and passes every listed message under its own SQLSTATE.
6. After #126 merges (in either order), its two new messages are added by one `pnpm db:messages` run. The staleness test forces that run in whichever PR merges `main` second, because the merge gate requires `main` merged in and a fresh verify.
7. The Verify command passes.

## Commits

1. `Plan the database message allowlist (#77)` (main agent): this file.
2. `Extract raise messages from the migrations` (implementer): `types.ts`, `extract.ts`, `extract.test.ts`, `generate.ts`, `scripts/gen-db-messages.ts`, and the `db:messages` script in `package.json`.
3. `Generate the list of messages our SQL functions raise` (implementer): `messages.gen.ts` produced by `pnpm db:messages`, and `messages.gen.test.ts`.
4. `Show clients only database messages we raise (#77)` (implementer): `match.ts`, `match.test.ts`, `errors.ts`, and `errors.test.ts`.
5. `Record the client-visible database message decision` (implementer): ADR 0017, the `decisions/README.md` row, and the Conventions bullet.
6. `Mark the db-error-allowlist plan implemented` (main agent): the status and the review log.

## Unhappy paths

- **A new raise, and nobody regenerates.** The staleness test fails in CI with the command to run. Until it is fixed, the new message would be masked (generic text), not leaked.
- **A raise the generator can't parse.** `pnpm db:messages` and the staleness test both throw `RaiseParseError` with `file:line`. Nothing is skipped silently.
- **The lexer loses its place** (an apostrophe inside a dollar-quoted data string such as `comment on … is $$it's$$`). The unterminated-literal check at end of file throws in most cases. A desync that rebalances could hide a raise, which fails safe: that message is masked.
- **A Postgres message that happens to equal one of our formats.** It still needs the same SQLSTATE. A placeholder can't contain `"`, which Postgres uses around identifiers.
- **A huge or hostile message.** Messages over 1,000 characters skip matching. Placeholders are bounded to 200 characters, so the regex work per error stays small. The patterns are compiled once, at module load.
- **#126 merges first, or second.** Whichever PR merges `main` second fails the staleness test until it runs `pnpm db:messages`. That is one step, and no test fixture changes, because #126's tests assert only codes for its new messages.
- **The migrations are flattened into one baseline.** The generator reads whatever `*.sql` files exist and keys on no file names. The flattening PR reruns `pnpm db:messages`: superseded messages drop out, and the staleness test enforces the rerun. Upper-case keywords and `$_$` delimiters from `pg_dump` are handled.

## Out of scope

- A custom SQLSTATE or message prefix in the database: the user chose no database change.
- Changing any `raise` text, or adding `errcode`s to the `portal_*` raises.
- `src/server/trusted/portal.ts`'s and `routes.ts`'s own message mapping (`SUBMIT_ERRORS`, `RunnerError`). They don't use `dbError`.
- Audit finding D-08 (procedure tests re-checking `dbError`'s code table).
- Seed files and pgTAP tests.

## Dependencies not to add

- No SQL parser library (`pg-query-parser`, `libpg-query`, …). The lexer is about 150 lines and covers every form in the repo.
- No `tsx` or `ts-node`. Use Node's type stripping through `scripts/register-ts.mjs`.

## Verify command

```
pnpm db:messages && git diff --exit-code -- src/integrations/trpc/db-messages/messages.gen.ts && pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Verification

The Definition of done from the workflow, plus:

- The Verify command passes fresh on the PR head.
- Acceptance criteria 3 and 4 have been checked by hand and then reverted.
- The `reviewer` and `security` agents pass. Security is gated: it should confirm that no path still passes an unlisted Postgres message to clients.
- Running it in the app: on a dev server, trigger one listed message through the UI and confirm the error toast shows it. Good candidates are `that visit is already on a route` or `a visit can only be routed on its scheduled date` in the route builder; the implementer picks one that is reachable. Then confirm that a Postgres-generated error shows the generic text. A unit test with a faked error is enough for this half, since forcing one live needs a database write.

## Audit log

### Round 1 (`plan-auditor`): pass, confidence high

| #   | Blocking finding (recurring?) | Resolution |
| --- | ----------------------------- | ---------- |
| —   | none                          | —          |

- **Non-blocking**: adopted. (1) The generator throws on any `sqlerrm` outside a raise statement's argument list, not only on `get stacked diagnostics` (D5 and the Generator rules). (2) The argument counter tracks `[…]` depth as well as parentheses. (3) `E'…'` detection requires no identifier character immediately before the `E`. (4) The statement count now reads 276 `raise` statements (273 `raise exception`, 2 `raise warning`, 1 bare `raise;`). (5) Added the `Plan-mode file` line and the reason for dropping the Middleware section.
- **Unresolved**: none.
- **Pre-existing**: none noted.

### Review (`reviewer` and `security`): pass, confidence high

| #   | Blocking finding (recurring?) | Resolution |
| --- | ----------------------------- | ---------- |
| —   | none                          | —          |

- **Non-blocking**: a later change could make the generator also refuse messages built from `pg_context` or `tg_table_name`, the way it refuses `sqlerrm`. None is raised today.
- **Not done**: running it in the app. This session has no `.env.local`, so no dev server can sign in. The unit tests cover both halves (a listed message passes, an unlisted one shows the generic text); the PR asks Eric to try one in the app.

## Scope-change log

_None._
