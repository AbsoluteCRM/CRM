# 0017. Client-visible database messages: an allowlist built from the migrations

- **Status**: Accepted (2026-12-11)
- **Date**: 2026-12-11
- **Plan**: [db-error-allowlist.md](../../plans/archive/db-error-allowlist.md) (issue
  #77)

## Context

`dbError` (`src/integrations/trpc/errors.ts`) turns a supabase-js error into a
tRPC error. It used to decide whether the Postgres message reached the client
with a denylist of words (`violates`, `permission denied`, `relation "`, …).
That failed both ways. A message Postgres writes itself that uses none of the
words, such as `must be owner of table clients` or
`time zone "Mars/Olympus" not recognized`, reached the client with the names
in it. And a message of ours that happened to use one of the words would have
been replaced with generic text. Issue #77 asked for an explicit marker for
user-facing errors instead. Eric chose a list of the messages our SQL
functions raise, built from the migrations and checked by a test, with no
database change.

## Decision

- **An allowlist generated from the migrations.** `pnpm db:messages` reads
  every `supabase/migrations/*.sql` file and writes
  `src/integrations/trpc/db-messages/messages.gen.ts`: one `{ sqlstate, format }`
  pair per message raised with `raise exception`, deduplicated and sorted, with
  no file names or line numbers. A raise with no `errcode` is listed under
  P0001, PL/pgSQL's default.
- **A message passes only as one of ours.** `dbError` shows a database message
  only when its SQLSTATE maps to a non-500 tRPC code and the message matches a
  listed format under the same SQLSTATE. Everything else gets the generic text
  for its code, and the original error stays the `cause` for Sentry.
- **Anchored format matching.** Each format becomes an anchored pattern.
  Literal text matches itself, `%%` matches `%`, and each `%` matches 1 to 200
  characters with no double quote and no newline (Postgres quotes identifiers
  in its own messages). A message over 1,000 characters is never tested.
- **Raises that carry Postgres text are withheld.** A raise whose values
  mention `sqlerrm` or `sqlstate` goes in `WITHHELD_DB_MESSAGES` and is never
  matched: today the two `… is not valid GeoJSON: %` messages, which carry
  PostGIS's error text. The generator throws on `get stacked diagnostics` and
  on `sqlerrm` anywhere outside a raise's values, the ways Postgres text could
  reach a variable that a listed `%` later shows.
- **The generator fails loudly.** A small lexer (literals, `E'…'` strings,
  quoted identifiers, nested comments; dollar-quoted bodies read as code)
  parses each raise. Any form it can't read fully, such as `format()`,
  concatenation, `using message =`, a condition name or a non-SQLSTATE
  `errcode`, throws with `file:line` and the form to use. Nothing is skipped.
- **A test keeps it current.** `messages.gen.test.ts` regenerates the module
  and fails if the committed file differs.
- **No database change.**

## Consequences

- Run `pnpm db:messages` and commit the result after adding or changing a
  `raise`. CI fails until you do, and until then the new message is masked,
  not leaked.
- Messages from superseded function versions stay listed until the
  migrations are rebaselined. They are our own text and match only under
  their own SQLSTATE, so this is harmless.
- A `raise` inside dynamic SQL (`execute '… raise …'`) sits in a literal, so
  it isn't listed and its message is masked.
- A custom SQLSTATE or message prefix as the marker was considered and not
  chosen, because it needs a database change to every client-facing raise.
