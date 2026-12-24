# Plan: Bulk routes, part 2: locate every stop

- **Slug / branch**: `bulk-routing-geocode` / `feat/bulk-routing-geocode`
- **Tier**: full (schema, RLS, trusted code, tRPC, UI)
- **Status**: draft
- **Confidence**: 90%. The rules rest on Eric's answers (Q1 to Q8) and on code read at `7ec22f8`. Still open: Eric's yes to the boards, and the MapTiler account's terms (Open questions).
- **Plan-mode file**: none (written in a worktree session)

This is part 2 of epic #123: the rest of issue #118. The tables, upload and stops table shipped in [part 1](archive/bulk-routing.md). Later parts are in [bulk-routing-epic.md](bulk-routing-epic.md).

## Original request

> Your job is to pick up and work on ALL open github issues for this project. Plan each problem and assign the work to subagents so your thread is kept clean for other works.

Issue #118 asks to:

> Geocode through the existing chain and `geocode_cache` […] in batches with visible progress. Never block the import on a failed row.

> Flag low-confidence results (same rule as property geocoding) and failed rows. Allow a manual pin or address fix per stop.

## Goal

Opening an uploaded list puts every usable stop on the map, with progress, and without a request that runs long. Stops that can't be found, or are found only to a town, join the list's problems. The office corrects the row or places the stop by hand. A company makes at most 5,000 address lookups a day. The PR also closes six small gaps left from part 1's review.

## Decisions

| #   | Question            | Answer                                                                                         |
| --- | ------------------- | ---------------------------------------------------------------------------------------------- |
| Q1  | Stops per plan      | 1,000                                                                                          |
| Q2  | Duplicates          | Kept and flagged                                                                               |
| Q3  | Fixed rows          | Return to the same plan                                                                        |
| Q4  | Daily limit         | 5,000 address lookups a day per company                                                        |
| Q5  | Clients, properties | None are created from uploaded addresses, and no jobs                                          |
| Q6  | Who                 | Owner, admin and dispatcher. Crew members see none of it                                       |
| Q7  | Words on screen     | The fewest plain words. No hints, lead paragraphs, reassurance, or text that repeats a control |
| Q8  | Icons and facts     | An icon instead of words where it does the job. A fact is shown only if someone will act on it |

Agent defaults (minor; the user may veto them):

- **D1 Starts by itself.** Opening a complete list locates its stops. There is no start button and no success message. This includes lists uploaded before this part ships. A list whose import is incomplete is not located, because the page says to delete it.
- **D2 Problems.** "Not found", "Approximate" and "Couldn't locate" (its lookup failed) join the Problems tab and count, here and on the lists page, instead of getting tabs of their own. The check icon ("Ready") now means located. A stop not looked up yet has a clock icon named "Waiting".
- **D3 The daily limit** counts lookups sent to the provider for bulk routes. Cached addresses and repeats within a batch are free. Saving a property isn't counted. The day is the UTC day, so it resets at 6:00 PM in Calgary all year (UTC-6). A reserved lookup that is never sent still counts: the count can be too high, never too low.
- **D4 Edit covers the whole row**, not only the address: Address, Unit, City, Province, Postal code, Packages, Minutes and Notes. It works on problem rows too, which start from the file's cells. The fields are plain. The app's address suggestions call Geoapify from the browser, outside the daily limit.
- **D5 A pin wins** until the address changes. Changing only the unit, packages, minutes or notes keeps the location.
- **D6 Approximate** means not placed by hand and accurate only to `locality` or `unknown`, the rule in `isLowConfidence`.
- **D7 Retries.** After a provider failure the page tries once more by itself after 10 seconds, then shows Retry. An address the provider answered "nothing" for isn't tried again until it is edited.
- **D8 No new permission key.** Procedures keep `requireOrgPermission('manageJobs')`. If PR #142 lands first, they use its `routes.manage`.

## Open questions

- Does Eric approve the boards and this plan?
- Does the MapTiler account allow results to be stored for good, and this volume? One full list is up to 1,000 lookups, and every company shares one account. Nothing in the repo records its plan or terms. Recommended: Eric confirms it before this is switched on in production.
- Applying the migration to the hosted project needs its own yes from Eric (commit 11). The yes given for part 1 doesn't cover it.

## Assumptions

| Assumption                                                                                                                                                              | User-confirmed? |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Production sets `MAPTILER_API_KEY`. Without it no lookup is reserved or sent, and the page says locating stopped                                                        | no              |
| MapTiler answers 429 when throttled and 401 or 403 for a bad key or a spent quota. Its docs could not be reached from this session. An unknown status counts as failure | no              |
| Its rate limit allows 4 lookups at a time. If not, 429 stops the loop and Retry goes on                                                                                 | no              |
| Nothing has been measured: "under 20 seconds a request" follows from the time budget in Changes, and is checked in Verification                                         | no              |
| Part 1's migration is on the hosted project, so this needs a new one                                                                                                    | yes             |

## Design refs

- Boards: the "Locating, editing and placing" row of the bulk routes page in `docs/design/boards`: `BulkRoutesPlanLocating`, `Limit`, `Stopped`, `Edit`, `EditProblem`, `EditSaving`, `EditFailed`, `Pin`, `PinPlaced`, `PinSaving`, `PinFailed` and `MoreFailed`. Not found and approximate are on `BulkRoutesPlan` and `BulkRoutesPlanProblems`; everything located is `BulkRoutesPlanClean`.
- Screens: "One list" in [docs/bulk-routes/ui.md](../bulk-routes/ui.md).

## Layers touched

- [x] Migration (`supabase/migrations/…_bulk_route_geocoding.sql`)
- [x] RLS policies / pgTAP tests
- [x] `docs/database` (tables, ERD, RLS, ADR)
- [x] Types (`pnpm db:types`)
- [ ] Middleware
- [x] tRPC procedures
- [ ] Routes / loaders (the existing page only)
- [x] UI components
- [x] Stories
- [x] Tests
- [ ] Sentry (tRPC tracing covers it)
- [x] Design record (`docs/bulk-routes/ui.md`, shots, decisions)

Security-gated paths touched: `supabase/migrations`, `src/integrations/trpc`, `src/server`, `src/routes/_authed`, `docs/database/rls.md`. The `security` agent gates the merge.

## Changes

### Schema

Migration `bulk_route_geocoding`. Every function sets `search_path = ''` and qualifies every name.

**Columns on `bulk_route_stops`**

| Column                  | Type                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `location`              | `extensions.geography(point, 4326)`                                                       |
| `latitude`, `longitude` | generated from `location`, as on `properties`                                             |
| `geocoded_at`           | `timestamptz`                                                                             |
| `geocode_source`        | `text`                                                                                    |
| `geocode_accuracy`      | `text`, in `rooftop`, `street`, `postal`, `locality`, `unknown`                           |
| `geocode_status`        | `text not null default 'pending'`, in `pending`, `claimed`, `done`, `not_found`, `failed` |
| `geocode_claim_id`      | `uuid`                                                                                    |
| `geocode_claimed_at`    | `timestamptz`                                                                             |
| `stop_status`           | `text`, generated, below                                                                  |

```sql
stop_status text generated always as (
  case
    when invalid_reason is not null then 'invalid'
    when geocode_status in ('pending', 'claimed') then 'waiting'
    when geocode_status in ('failed', 'not_found') then geocode_status
    when geocode_source is distinct from 'manual'
      and geocode_accuracy in ('locality', 'unknown') then 'approximate'
    else 'located'
  end
) stored
```

Checks:

- `(geocode_status = 'done') = (location is not null)`
- `location`, `geocode_source`, `geocode_accuracy` and `geocoded_at` are all null or all set
- `geocode_claim_id` and `geocode_claimed_at` are set exactly when the status is `claimed`
- `invalid_reason is null or geocode_status = 'pending'`

Existing rows become `pending` with no location, which passes every check.

**A changed address loses its location, whoever writes it.** A `before update` trigger, `private.reset_bulk_route_stop_location()`, runs when `address_line1`, `city`, `region` or `postal_code` `is distinct from` its old value, or when `invalid_reason` is set. It nulls `location`, `geocoded_at`, `geocode_source`, `geocode_accuracy`, `geocode_claim_id` and `geocode_claimed_at`, and sets `geocode_status = 'pending'`. It also wins over a location sent in the same update.

**Grants and RLS on `bulk_route_stops`.** SELECT and the column INSERT grants stay as they are, so nobody can insert a located stop. Still no DELETE.

- `grant update (address_line1, address_line2, city, region, postal_code, address_key, quantity, service_minutes, notes, invalid_reason, location, geocoded_at, geocode_source, geocode_accuracy, geocode_status, geocode_claim_id, geocode_claimed_at) on public.bulk_route_stops to authenticated`
- Not updatable: `id`, `organization_id`, `plan_id`, `row_number`, `source_row`, `raw_values`, `created_at`, `updated_at`.
- A new UPDATE policy to `authenticated`, with the same `using` and `with check`: `organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}')))`.
- `anon` gets nothing.

An office user could set a false location through the Data API, but only on their own company's stops, as on `properties`. The shared cache stays service-role only.

**Views.** `create or replace`, with new columns at the end and both still `security_invoker`:

- `bulk_route_stop_rows` adds `latitude`, `longitude`, `geocode_source`, `geocode_accuracy`, `stop_status`.
- `bulk_route_plan_overview` adds `usable` (rows with no `invalid_reason`), `waiting` and `failed`. `problems` becomes the count of `invalid`, `not_found`, `failed` and `approximate`. On a list with nothing located yet it is the same number as today, so the running app isn't affected when the migration is applied before the merge.

**Claiming.** `security invoker`, executable by `authenticated` only.

```sql
create function public.claim_bulk_route_stops(
  p_organization_id uuid, p_plan_id uuid, p_claim_id uuid, p_limit integer
) returns table (
  row_number integer, address_line1 text, city text, region text, postal_code text
)
language sql volatile security invoker set search_path = '' as $$
  with next as (
    select s.id
    from public.bulk_route_stops s
    where s.organization_id = p_organization_id
      and s.plan_id = p_plan_id
      and s.invalid_reason is null
      and (
        s.geocode_status = 'pending'
        or (s.geocode_status = 'claimed'
            and s.geocode_claimed_at < now() - interval '2 minutes')
      )
    order by s.row_number
    limit greatest(0, least(p_limit, 25))
    for update skip locked
  )
  update public.bulk_route_stops s
  set geocode_status = 'claimed', geocode_claim_id = p_claim_id, geocode_claimed_at = now()
  from next
  where s.id = next.id
  returning s.row_number, s.address_line1, s.city, s.region, s.postal_code
$$;
```

Two calls never hold the same stop. While the first holds its row locks, the second skips those rows. If the first has committed, the second checks the row's current version after it gets the lock (`read committed`), finds it `claimed` and fresh, and drops it. A CTE with `for update` is run once and never inlined, so the update touches only the locked rows.

**Finishing.** `finish_bulk_route_stops(p_organization_id uuid, p_plan_id uuid, p_claim_id uuid, p_results jsonb) returns integer`, `security invoker`, `authenticated` only. One update joined to `jsonb_to_recordset(p_results)` (`row_number`, `status`, `longitude`, `latitude`, `source`, `accuracy`), where the row is `claimed` **and** `geocode_claim_id = p_claim_id`. It clears the claim, and sets the location when the status is `done`. A late reply, an edited address and a placed pin have lost the claim, so their results are dropped.

**The daily limit**

```sql
create table public.geocode_usage (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  day date not null,
  lookups integer not null default 0 check (lookups >= 0),
  primary key (organization_id, day)
);
alter table public.geocode_usage enable row level security;
revoke all on public.geocode_usage from anon, authenticated;
grant select, insert, update on public.geocode_usage to service_role;

create function public.reserve_geocode_lookups(
  p_organization_id uuid, p_requested integer, p_daily_limit integer
) returns integer
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_used integer;
  v_granted integer;
begin
  insert into public.geocode_usage (organization_id, day)
  values (p_organization_id, v_day)
  on conflict do nothing;

  select u.lookups into v_used
  from public.geocode_usage u
  where u.organization_id = p_organization_id and u.day = v_day
  for update;

  v_granted := greatest(0, least(p_requested, p_daily_limit - v_used));

  update public.geocode_usage u
  set lookups = u.lookups + v_granted
  where u.organization_id = p_organization_id and u.day = v_day;

  return v_granted;
end;
$$;
```

Executable by `service_role` only. The row lock makes calls for one company and day take turns, and each reads the total the one before it committed, so the total never passes the limit. No policies is intended, so the table joins the accepted advisor findings.

**Docs**: `docs/database/tables/bulk-routes.md`, `erd.md`, `rls.md`, `README.md`, and an ADR, "Bulk stops are claimed with a token and lookups are reserved first", with the next free number at the time (#148 and #142 also need numbers).

### Middleware

- None. Every procedure uses `requireOrgPermission('manageJobs')`, which checks active membership before any trusted code gets the organization's id.

### Server code

**Saying what happened.** Today the provider chain and `geocodeAddressCached` return null both for "no such address" and for "the provider failed". The chain gains `lookup()`, which returns one of:

- `{ kind: 'found', result }`: the first provider that finds it wins;
- `{ kind: 'none' }`: every provider answered, and none found it;
- `{ kind: 'error', reason }`: at least one failed and none found it. The reason is `throttled` (429), `refused` (401, 402, 403), `unconfigured`, or `transient` (timeout, network, 5xx, anything unknown).

`GeocoderError` gains the HTTP status. A 400, 404, 414 or 422 is about that one address and counts as `none`. `geocode()` and `geocodeAddressCached` keep their signatures and behaviour, so saving a client and `scripts/geocode-backfill.ts` don't change.

**`src/server/trusted/locate-addresses.ts`** is the only bulk route code that can reach the geocoder. For up to 25 addresses:

1. Group them by `addressHash`, so a repeated address is one lookup.
2. Read all the hashes from `geocode_cache` in one query. The batch read and write are new functions in `geocode-cache.ts`, the only file that touches the table (ADR 0013). If that fails, treat them as misses.
3. With no provider or no service key, stop here: the misses are `unconfigured`, and nothing is reserved.
4. Reserve the number of misses with `reserve_geocode_lookups`. An error grants 0 and is reported as a failure, not as the limit.
5. Look up `misses.slice(0, Math.min(granted, misses.length))`, 4 at a time. Start none after 12 seconds. A lookup times out at 3 seconds, so a request ends well inside 20 seconds and the 2-minute claim. The rest go back to `pending`.
6. Write trusted results to the cache, as property geocoding does.

A lookup needs an entry of the slice in step 5, and the slice needs a grant, so none happens without one. Production has one provider. With several set up for development, one grant covers one address, not one HTTP request, the 20 seconds don't hold (Nominatim takes one request a second), and the first provider that finds an address wins, so a stop can be Approximate where saving a property would try the next one.

### Procedures

All in `src/integrations/trpc/bulk-routes.ts`. Each also filters by `ctx.organizationId`, and a missing plan or row is `NOT_FOUND`.

| Procedure      | Input                                                                                                                             | Output                                                                                             | Roles allowed            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------ |
| `geocodeNext`  | `organizationId`, `planId`                                                                                                        | the plan's counts, `claimed`, `stopped: 'limit' \| 'provider' \| null`, `resumesAt`, `resumesInMs` | owner, admin, dispatcher |
| `retryFailed`  | `organizationId`, `planId`                                                                                                        | the plan's counts                                                                                  | owner, admin, dispatcher |
| `fixStop`      | `organizationId`, `planId`, `rowNumber`, `address`, `unit`, `city`, `region`, `postalCode`, `quantity`, `minutes`, `notes` (text) | nothing                                                                                            | owner, admin, dispatcher |
| `pinStop`      | `organizationId`, `planId`, `rowNumber`, `addressKey`, `longitude`, `latitude`                                                    | nothing                                                                                            | owner, admin, dispatcher |
| `get` (more)   | unchanged                                                                                                                         | adds `mapping`, `usable`, `waiting`, `failed`                                                      | unchanged                |
| `stops` (more) | unchanged                                                                                                                         | adds `addressKey`, `latitude`, `longitude`, `status`                                               | unchanged                |

- **`geocodeNext`** reads the plan, refuses an incomplete one (`PRECONDITION_FAILED`), claims up to 25 stops with a new `claim_id`, locates them, and finishes them all in one call. What each stop becomes:

  | Result                                                                                  | Stop        | Loop                                                           |
  | --------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------- |
  | Found                                                                                   | `done`      | goes on                                                        |
  | None                                                                                    | `not_found` | goes on                                                        |
  | Not granted                                                                             | `pending`   | `limit`, `resumesAt` = the end of the UTC day it was asked for |
  | The reservation failed                                                                  | `pending`   | `provider`                                                     |
  | Out of time                                                                             | `pending`   | goes on                                                        |
  | `throttled`, `refused`, `unconfigured`, or 4 or more addresses `transient` in one batch | `pending`   | `provider`                                                     |
  | Up to 3 addresses `transient`                                                           | `failed`    | goes on                                                        |

  Stops already found are kept in every case. If both a limit and a provider failure happen, `provider` is returned. `claimed` is the number of stops the call took. `resumesInMs` is the wait by the server's clock, at least 1 second, so a wrong clock on the computer can't make the page call in a loop.

- **`retryFailed`** sets the plan's `failed` stops to `pending`.
- **`fixStop`** runs `mapRow` with one fixed column per field and the plan's country, default city and default province, so the reasons are the ones the import gives. The city column is left out when the plan's own mapping has none and no city was typed: such a list has the full address in one cell, and its rows stay editable without a city. `EditStopModal` works out its reason with the same function. An invalid row is `BAD_REQUEST` with that reason. A valid one is saved, with `invalid_reason` cleared and `address_key` worked out again; the trigger drops the old location. It never waits for a lookup: the page's loop locates the row.
- **`pinStop`** sets `done`, source `manual`, accuracy `rooftop`, and clears any claim, where the row has no `invalid_reason` and its `address_key` is still the one sent. Otherwise it is `CONFLICT`: "The address changed. Check it and try again."
- **`stops`** with the `problems` filter uses `stop_status in ('invalid', 'not_found', 'failed', 'approximate')`.

### Routes and UI

| Route                  | Screen   | States                                                                                                                                            |
| ---------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/bulk-routes/$planId` | One list | part 1's, plus locating, daily limit, stopped, not found, couldn't locate, approximate, everything located, editing (4), placing (4), more failed |
| `/bulk-routes`         | Lists    | unchanged; Problems also counts not found, couldn't locate and approximate                                                                        |

- **`src/integrations/bulk-routes/useLocateStops.ts`** calls `geocodeNext` again and again while `waiting > 0` and the import is complete. It follows `useImport`'s token and ref pattern, so a run that was replaced, or a page that was left, can't write state. It puts each reply's counts into `get` and refreshes `stops`. It stops on `limit` and, if the page stays open, goes on after `resumesInMs`. After `provider` or a network error it waits 10 seconds, tries once, then shows the alert. If `claimed` is 0 while stops are waiting, another tab has them, so it asks again in 5 seconds. When a reply leaves nothing waiting, it fetches `get` once more, because a row edited meanwhile may be missing from that reply's counts, and goes on only if that shows a stop waiting. **Retry** calls `retryFailed`, then starts a new run. Leaving never asks.
- **`LocateProgress`**, above the table: the bar with "Locating 125 of 296"; "Daily limit reached at 8 of 296. Resumes at 6:00 PM." in the company's time zone; or "Locating stopped at 125 of 296" with **Retry**, also shown when stops are left `failed`. The first number is `usable - waiting - failed`. It is gone when nothing is waiting or failed. A single edited row that is waiting shows only its clock.
- **`RowStatus`**: the reason, else "Not found", "Couldn't locate" or "Approximate" with "Same address as row 13" under it if both, else the duplicate text, else the clock, else the check. The import preview, which also uses it, is unchanged.
- **`EditStopModal`** and **`PlaceStopModal`**, from two icon buttons per row. A row with no usable address has only the pencil. The map is `PinLocationModal`'s, given options for its title, address line, starting frame and starting pin, without the hint and coordinates. It opens on the approximate point, else around the list's located stops, else Calgary. An approximate point is not placed as a pin, so Save needs a click.

### Part 1's leftovers

- `LateReplies` waits for React to render after the stale reply, so it fails without the `id !== latest.current` guard in `useParseFile.ts`.
- A new `ImportFile` story clicks a link while saving, lets the chunk fail, presses **Retry**, and expects no dialog. It fails without `reset?.()` in the stopped or deleted effect.
- "Show more" that fails shows "Couldn't load more rows" with **Retry** (`isFetchNextPageError`), and the rows already loaded stay.
- Deleting a list that is already gone counts as deleted: the dialog closes and the row goes.
- An xlsx sheet whose largest row number times largest column passes 2,000,000 is refused before it is parsed: "This file is too large. Save it as CSV." `read-excel-file` builds the full grid, so one stray far cell fills the memory. The check reads the `r` of every `<row>` and `<c>`, not the sheet's own `dimension`.
- `ui.md` gains the "Enter a name" reason, Import without its count when over a limit or reading again, and "Its 1 stop is deleted too."

### Acceptance criteria

1. A 1,000-row list is located with progress, and no request takes over 20 seconds.
2. Closing the tab and opening the list again goes on without locating a stop twice, apart from the batch in flight.
3. A company never gets more than 5,000 grants in a UTC day, and a grant of 0 sends nothing.
4. One bad address stops nothing. A provider failure stops the loop and marks no address "Not found".
5. A stop never shows a location that belongs to another address.
6. An edited or placed stop becomes "Ready" without uploading again.
7. A crew member and another company get nothing from any procedure, function or view.
8. Every state matches its board on desktop and phone.

## Commits

1. `Plan locating bulk route stops` (main agent): this plan and the epic's changes. Done with the draft.
2. `Add the locating boards` (main agent): boards, shots, `ui.md`, `decisions.md`. Done with the draft.
3. `Close the gaps from the bulk routes review` (implementer): Part 1's leftovers, with their tests.
4. `Add stop locations and the lookup limit` (main agent): migration, pgTAP, `docs/database`, the ADR, `pnpm db:messages`, and types generated from the local stack.
5. `Tell a missing address from a failed lookup` (implementer): `lookup()`, the HTTP status, tests.
6. `Locate a batch within the daily limit` (implementer): `locate-addresses.ts`, per-function results in `fake-supabase.ts`, tests.
7. `Add the locating procedures` (implementer): the procedures and their tests.
8. `Locate stops while a list is open` (implementer): the hook, progress, statuses, stories.
9. `Edit a row and place a stop on the map` (implementer): the dialogs and stories.
10. `Add the geocoding ops note` (implementer): `docs/ops/geocoding.md`: the key, the limit, how to read `geocode_usage`, and that all companies share one account.
11. `Apply the stop location migration` (the coordinator alone, after Eric's own yes): apply it to the hosted project, rename the file to the assigned version, compare the generated types, run the advisors.
12. `Record the locating design` (main agent): app shots, `ui.md`, status `implemented`, plan moved to the archive.

## Unhappy paths

- **Tab closed mid-batch**: the server finishes and saves its batch. If the server dies too, the claim can be taken again after 2 minutes. At most those 25 lookups are paid for twice, less what reached the cache.
- **Two tabs, or two people**: claims are disjoint, so both make progress. The one that gets nothing waits and asks again.
- **Provider down, throttled or refusing the key**: stops go back to `pending`, the alert offers **Retry**, and nothing is called "Not found".
- **Reservation fails, or there is no service key**: 0 granted and nothing sent. The page shows "Locating stopped", not the daily limit.
- **Daily limit reached**: what was granted is located and the rest wait, including any further down the list that the cache could answer. Editing and placing still work.
- **Midnight passes during a batch**: the grant counts for the day it was made.
- **List deleted meanwhile**: claiming and finishing touch no rows, the reply is `NOT_FOUND`, and the page shows "List not found".
- **Address edited while its lookup is in flight**: the trigger drops the claim, so the reply matches nothing. The new address is `pending`. The old result can still enter the cache, under the old address's hash.
- **Pin placed while the lookup is in flight**: the same. The pin stays.
- **Address edited by someone else while the map is open**: `CONFLICT`, shown in the dialog.
- **Two people edit one row**: the last save wins, as elsewhere in the app.
- **Finishing fails after the lookups**: the claim expires and the results come from the cache. Untrusted ones are looked up again.
- **Sign-out, removal from the company, or switching company mid-run**: the run's token is cancelled, and the next call is refused by the membership check and RLS.
- **An address without a city**: sent without one, as today. A vague match is "Approximate".

## Out of scope

- Sizing, runs, the results map, exports, uploading into an existing plan, assigning drivers (parts 3 to 6).
- Editing or placing several rows at once, and editing while an import is incomplete.
- Counting property lookups towards the limit, a limit for the shared account, and a screen that shows usage.
- Locating in the background with no page open.
- A new geocoding provider, and MapTiler's batch endpoint.

## Dependencies not to add

- A queue, Redis, `pg_cron`, `dblink`, a rate limiter or a second map library. No new package is needed.

## Verify command

The first line unsets the hosted project's keys. `pnpm db:test` resets the local database, so only the local stack's owner runs it.

```
devenv shell -- bash -c 'unset VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY SUPABASE_SERVICE_ROLE_KEY; export PATH="${SUPABASE_CLI_DIR:+$SUPABASE_CLI_DIR:}$PATH"; pnpm lint && pnpm check && pnpm exec tsc --noEmit && LD_LIBRARY_PATH="${CHROMIUM_LIBS:-$LD_LIBRARY_PATH}" pnpm exec vitest run && pnpm db:test'
```

## Verification

The Definition of done from the workflow, plus these. No test calls a real provider: they use a fake geocoder that counts its calls.

| Rule                                  | Test that fails when it breaks                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No lookup without a grant             | `locate-addresses.test.ts`: grants of 0, 3 of 10, an error, and more than asked for. Calls equal `min(granted, misses)`                                                   |
| Repeats and cached addresses are free | The same file: 5 rows, 2 distinct, 1 cached: asks for 1                                                                                                                   |
| The limit holds                       | pgTAP: 4,990 used, 25 asked, 10 granted, then 0; another company and the next day start at 0                                                                              |
| Failure is never "Not found"          | Chain and procedure tests per status code. 4 transient errors stop the loop; 3 don't                                                                                      |
| A batch ends in time                  | Fake timers with a provider that hangs: no lookup starts after 12 seconds, and the rest are `pending`                                                                     |
| A new address has no old location     | pgTAP: change each of the four address columns, with and without a location in the same update; changing the unit keeps the location                                      |
| Late replies are dropped              | pgTAP: finish with an old claim, after an edit, after a pin, and after a stale claim was taken again                                                                      |
| Claims                                | pgTAP: 25 at most, problem rows never, a fresh claim is skipped, a 3-minute-old one is taken                                                                              |
| The confidence rule has one meaning   | A unit test runs every accuracy through `isLowConfidence`, and pgTAP checks the same table against `stop_status`                                                          |
| Access                                | pgTAP per role, `anon` and another company for the table, views and functions. Column by column, which can be updated. Procedure tests: cross-tenant, multi-org, per role |
| A stale pin is refused                | `pinStop` with an old `addressKey` is `CONFLICT` and writes nothing                                                                                                       |
| The loop                              | Stories: goes on to the end; limit; provider failure, its one automatic try, then Retry; another tab holds the stops; left mid-run; deleted; incomplete never starts      |
| Dialogs                               | Stories: each reason, saving, failure keeps what was typed, Save off until a pin is placed, `CONFLICT`                                                                    |

- **Two real sessions.** pgTAP runs in one session and can't show locks. On the local stack, the main agent opens two `psql` sessions. For claims: claim in A without committing, claim in B, and expect different rows and no wait. For the limit: reserve in A with 10 left, reserve in B, see B wait, commit A, and expect B to get 0. The output goes in the PR description.
- Two assertions in `bulk_route_plans_test.sql` change: no column of `bulk_route_stops` can be updated (now the exact list above), and rows can't be updated (now only by office staff, in their own company).
- `fixStop` on a list with no city column: packages change with the city blank, and the location, `address_key` and pin stay. On a list with a default province, a fixed problem row gets it.
- A `failed` row is counted in `problems`, listed by the filter, and shows "Couldn't locate" with both buttons.
- A reply with `limit` and a browser clock set ahead: one call, then the wait.
- In the running app on the local stack with the fake geocoder: the 300-row sample and a 1,000-row list, with the longest request noted. Close the tab midway and reopen, use two tabs, edit a row, place a pin. Desktop and phone.

## Scope-change log

_None._
