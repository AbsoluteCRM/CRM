# Plan: repair the Alberta times stored an hour late

- **Slug / branch**: `alberta-time` / `fix/alberta-time`
- **Tier**: full (live customer data)
- **Status**: implemented
- **Confidence**: 95%, because Eric settled both choices and the script ran on current migrations and demo data that a Postgres with the same old zone data wrote. Still assumed: the hosted facts below. `check` prints each one, and each can only stop the run, not change what it does.

## Original request

> Claude asked: Your live database is an hour off for Alberta. Alberta stopped changing its clocks on Nov 1, 2026, and Supabase says its Postgres versions below 17.11.0.003 don't know that; yours is 17.6. Every arrival window it has worked out from a job's schedule since Nov 1 is stored an hour late: a job booked for 8:00 can show as 9:00. [Counts of affected live rows left out: this repo is public.] New winter visits it creates will be wrong too. How should I fix it?
>
> The answer: Upgrade, then repair (Recommended)

## Goal

After Eric upgrades the hosted Postgres, every visit window, route start and planned arrival that the old database stored an hour late reads the time it was meant to. Times a person chose stay as they are, and rows where that can't be told are listed for a person. Two tests catch old zone data from then on.

## Decisions

| #   | Question                            | Answer                                                                            |
| --- | ----------------------------------- | --------------------------------------------------------------------------------- |
| Q1  | How to fix the hour                 | Eric, 2026-12-21: "Upgrade, then repair". The repair itself needs a separate yes. |
| Q2  | Correct past visits and routes too? | Eric, 2026-12-21: yes                                                             |

Agent defaults (Eric may veto):

- **D1: one script, run once by the coordinator.** No migration, no permanent function, no second PR. `scripts/alberta-time-repair.sql` has four steps: `check`, `repair`, `undo`, `finish`. What this gives up:
  - CI doesn't test the script. It was tested by hand (see Verification).
  - The migration history doesn't show the repair. The PR and this plan are the record.
  - A database restored from a backup made before the repair needs the script again.
- **D2: the undo list is a table, `private.alberta_time_undo`.** A temporary table would be gone with the connection. It holds ids, both old times (empty ones too), whether each was shifted, the route's optimizer run, the old `updated_at` and the old `is_exception`, and no API role can read it. It exists from `repair` to `finish`, two working days later. In that time the remote has one table that no migration made. `list_migrations` still equals `supabase/migrations/`, and `db:types` doesn't cover `private`. The PR's record of the run says when it was made and dropped.
- **D3: demo companies are repaired too.** Same rule, same zone.
- **D4: when unsure, leave the row and list it.** A wrong shift sends a crew an hour early.
- **D5: a listed stop on a published route is corrected by a small statement**, run by the coordinator after Eric's yes. Jobs can't do it: saving an unchanged start time does nothing, and saving another time and back marks the visit as changed, which blocks moving that run.

- **D6: the PR merges before the hosted run.** The app turns times into instants with Node's own zone data, and devenv's Node still has the old rules. With those, a repaired 08:00 visit shows 07:00, and setting 08:00 in Jobs stores the late hour again. The app runs only on Eric's computer, and merging is the simplest way to get the fix there. The plan is `implemented` when the script, tests and devenv change are in; the run needs its own yes and is recorded in the PR description as step 10 says.

## Open questions

- None before the build. At run time Eric gives the yes for the repair and sees the list of rows left alone.

## Assumptions

| Assumption                                                                                                                               | User-confirmed?    |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Every company whose zone rules changed uses `America/Edmonton`. `check` prints the zones; a Vancouver or Winnipeg company stops the work | no, checked at run |
| The role that runs hosted SQL owns the four tables. `check` prints it                                                                    | no, checked at run |
| Node on Eric's computer may have old or new rules: not known. Step 2 of the run finds out                                                | no, checked at run |
| The hosted stop times fall in the tested classes. More than 10 stops listed for real companies stops the work                            | no, checked at run |

## Layers touched

The template's Design refs, Schema, Middleware, Procedures and Routes sections are left out: no screen, migration or app code changes.

- [x] `scripts/alberta-time-repair.sql` (new)
- [x] pgTAP and unit tests
- [x] `docs/database/README.md`
- [x] `devenv.nix`

Security-gated paths touched: `src/integrations/trpc/**` (a test only). The `security` agent also reviews the script, because it runs as the database owner.

## Changes

### What is stored wrong

| Stored value                                       | Written by                                                                           | Repaired                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `visits.window_start`, `window_end`                | `private.visit_window`, through every function that makes or moves a visit           | yes                                                     |
| `routes.planned_start`                             | `private.route_defaults` (`20261210160009_routing.sql:132`). The app never writes it | yes                                                     |
| `routes.planned_end`                               | the optimizer, counted from `planned_start`                                          | yes, when all the route's optimizer times are           |
| `route_stops.planned_arrival`, `planned_departure` | the optimizer, the seed, or `jobs.ts`                                                | as described below                                      |
| `saved_route_deployments.input`, `result`          | deploy previews                                                                      | no: a retried request is compared with the stored input |
| `private.route_cursors.wake_at`                    | next local midnight                                                                  | no: every wake rewrites it                              |
| `quote_share_tokens.expires_at`                    | midnight after the quote's last day                                                  | no: the link stays open one hour longer, once           |

The rule starts at 2026-11-01 and has no end date, because routes can be published years ahead. Each row is compared with what the old rules gave (`MST7MDT,M3.2.0,M11.1.0`) and with what is right (UTC-6). Neither reading depends on the server's zone data, so `check` gives the same answer before and after the upgrade.

### How a row is classed

A visit or route can be `late` only on a day and time where the two readings differ. The repair leaves it at the right one, so it can't be `late` a second time, and nor can a stop that follows it. Where the readings agree, a stop stays put too.

**Visits**, compared with the scheduled date plus the job's start time:

| Stored window                                                        | Class               |
| -------------------------------------------------------------------- | ------------------- |
| at UTC-6, and nobody changed it                                      | `right`, left alone |
| where the old rules put it, and nobody changed it                    | `late`, shifted     |
| an hour late, but changed; or unchanged but matching neither reading | `review`, listed    |
| set by a person to the right time or some other time                 | `edited`, listed    |
| an hour early, on a summer date                                      | `early`, counted    |

An `early` visit was right in winter and then moved to a summer date by the old database, which read it an hour early. A person can also have chosen that time, so it is out of scope: `check` only counts these.

A time set in Jobs is stored right only if Node had the new rules. With the old ones, 11:00 is stored as 12:00, and 07:00 as 08:00, which then looks right. The database can't tell, so every winter visit whose time a person set is listed with its stored time, the job's time and the day it was last saved. Summer times are the same under both rules. A summer visit is listed in two cases: it stands an hour after its job's time, because it may have been moved out of winter with the late hour, or its job has no start time to compare with.

"Nobody changed it" is read from the schema:

- `occurrence_date` and `standing_service_date` can't be written through the API, so a row with either was made by SQL.
- `visit_before_update` sets `is_exception` the first time a generated visit's window changes. A no-show doesn't set it, so an unedited no-show is `late` and an edited one is `review`.
- A row inserted as an exception (`schedule_backlog_job`, route deployment) counts as unchanged while `updated_at = created_at`.
- A skipped or cancelled visit is an exception because of its status. It counts as unchanged only if its day, duration and window length are the original ones and nobody has set its stop's arrival by hand. One case can't be told apart: a visit with no such stop that someone moved to exactly one hour later and then skipped or cancelled. It would shift; the visit is closed. One that reads right may have been set by hand, so it is listed.
- A visit a saved route retired is cancelled too, and its occurrence date moves to `retired_occurrence`. The same test uses that date.
- A visit of an as-needed job carries only `standing_service_date`, and nothing marks it when its time changes. Once completed or annotated it can't be told from a re-timed one, so it is listed, not repaired. `check` prints how many.

**Routes**: `planned_start` against the crew's start time, same two readings. No match is `review`, but only where the readings differ: a route never changes its day, so a summer route can't be wrong. If the crew's start was moved exactly one hour later after the route was made, a late route reads as right and stays, with its optimizer stops. So before the repair `check` lists each crew edited after such a route was made, with the dates.

**Stops**, one at a time, by who wrote the times last:

| Last writer                                                                                                                                          | What happens                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| The optimizer: `updated_at` equals the run's `finished_at`, set in the same transaction                                                              | shifts with its late route                                                                                                    |
| The insert: `updated_at = created_at`                                                                                                                | shifts with its late route                                                                                                    |
| The app, at the start of the visit's window                                                                                                          | goes where the visit goes; listed if Jobs re-timed the route. If the visit is listed as `edited`, the stop isn't listed again |
| Jobs "Optimize route" (counted from a fixed 08:00, an hour late if Node had the old rules), or an optimizer stop that was locked or renumbered later | `review`, listed                                                                                                              |

An optimizer stop is also listed when an hour earlier would fall before its window opens, and so are the optimizer stops after it. One corrected stop no longer holds back the rest of its route. Because the writer decides and not the clock, a crew that starts at 06:00 and a first drive of over an hour both come out right.

**Listed rows** keep their times. `check` lists them with company, item, date, status and row id, and `repair` saves them in the undo table, so later `check` runs still show them.

| Listed                                                      | What to do                                                                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Visit, scheduled or in progress                             | if the time is wrong, set the right one in Jobs; its stop follows                                              |
| Visit, closed                                               | nothing: Jobs refuses closed visits                                                                            |
| Stop on a draft or optimized route                          | optimize the route again                                                                                       |
| Route made and optimized between the upgrade and the repair | not listed. Optimize it again after the repair: its stops may still wait for a visit time that has since moved |
| Stop on a published route still ahead                       | if the time is wrong, [correct the stop](#correct-a-listed-stop). Order, windows and start are right           |
| Stop on a past route                                        | nothing                                                                                                        |

A stop that Jobs' "Optimize route" timed is right or an hour late, depending on Node's rules that day. That button also rewrites a route's times but may change the order, so it is not the fix.

**Odd values.** One company's row must never stop the script for the others, and staff can store almost any date or time. So visits, routes and stops dated 2200 or later are left out and counted per company as `outside`; no sum is done on a time that could be out of range; an impossible time is listed as such, and a very long name is cut in the report.

### Triggers and locks

- `visits.before_update` would mark every repaired visit as an exception, and `set_updated_at` on the three tables would stamp them. Moving a published run then fails with "Shared or changed stops require review". So the script switches off those four triggers and no others.
- It first locks `optimization_runs`, `visits`, `routes` and `route_stops` against writers, and gives up after 5 seconds. `repair` and `undo` refuse while an optimizer run less than an hour old (the app gives up after 15 minutes) is queued or running in a company with rows in the undo table. This one wait is on purpose: the run's result would be counted from the other times. Other companies' runs don't matter.
- `undo` puts a row back only when both its times are exactly what the repair left, empty ones included. A route optimized since the repair, or a stop saved since then, keeps its times. It lists every row it left alone, and every visit someone saved in between.
- No trigger, guard, estimate or fingerprint in the quote and route-value migrations reads a visit's or stop's times or `updated_at`.
- Before it ends, `repair` compares every row with the saved list: the shift is exactly one hour, `updated_at` and `is_exception` equal the values recorded before it, and no `late` row is left. Otherwise it raises, and everything rolls back, triggers and table included. The error names up to 10 of the rows with their table, id and company, so don't copy it into the PR.

### Script

[`scripts/alberta-time-repair.sql`](../../../scripts/alberta-time-repair.sql).

### Correct a listed stop

For named stops on published routes, while the undo table exists. The coordinator fills in the list, sends Eric the stops with both times, and runs it with `execute_sql` after a yes. It can only touch a stop that `repair` listed and left alone, that still shows the given arrival. The departure moves with it, and `updated_at` stays, so the run can still be moved.

```sql
-- One entry per stop. shows: the arrival as the list prints it. should_be: at
-- most an hour earlier. If any entry doesn't match, nothing changes.
do $$
declare
  stops jsonb := '[{"stop": "<row_id>", "shows": "<2027-01-12 09:20:00-06>", "should_be": "<2027-01-12 08:20:00-06>"}]';
  n integer;
begin
  set local lock_timeout = '5s';
  lock table public.route_stops in share row exclusive mode;
  alter table public.route_stops disable trigger set_updated_at;
  update public.route_stops s
  set planned_arrival = x.should_be, planned_departure = s.planned_departure - (s.planned_arrival - x.should_be)
  from jsonb_to_recordset(stops) as x(stop uuid, shows timestamptz, should_be timestamptz),
    public.routes r, private.alberta_time_undo u
  where s.id = x.stop and date_trunc('second', s.planned_arrival) = x.shows
    and x.should_be < x.shows and x.should_be >= x.shows - interval '1 hour'
    and r.organization_id = s.organization_id and r.id = s.route_id and r.status = 'published'
    and u.organization_id = s.organization_id and u.table_name = 'route_stops' and u.row_id = s.id and not u.shifted;
  get diagnostics n = row_count;
  if n = 0 or n <> jsonb_array_length(stops) then
    raise exception 'nothing changed: % of % stops match', n, jsonb_array_length(stops);
  end if;
  alter table public.route_stops enable trigger set_updated_at;
end;
$$;
```

### devenv

A newer Node doesn't fix this: nixpkgs builds Node against its own ICU, and Node 22.24.0 there still has zone data 2026a. Pointing ICU at newer zone files works with the Node already locked, so `devenv.lock` stays as it is. The Dockerfile and CI use the official Node and need no change.

```nix
{ pkgs, ... }:
let
  # nixpkgs' ICU carries 2026a, from before Alberta stopped changing its clocks.
  # Drop this pin once nixpkgs' ICU has 2026f or newer.
  icuTimeZones = pkgs.fetchFromGitHub {
    owner = "unicode-org";
    repo = "icu-data";
    rev = "6eac2f4d349d9f4a0825103bb41845d8e5ab7add";
    sparseCheckout = [ "tzdata/icunew/2026f/44/le" ];
    hash = "sha256-1esVALL252zQSFlQfl3HJLp4OCkA0paMsKUhObrGpVM=";
  };
in
{
  env.ICU_TIMEZONE_FILES_DIR = "${icuTimeZones}/tzdata/icunew/2026f/44/le";
```

### Tests

- `supabase/tests/billing_scheduling_test.sql`: `lower(private.visit_window('2027-01-12', '08:00', 120, 'America/Edmonton'))` is `2027-01-12 14:00Z`.
- `src/integrations/trpc/jobs.test.ts`, "time and shape helpers": `zonedInstant('2027-01-12', '08:00', 'America/Edmonton')` is `2027-01-12T14:00:00.000Z`.

### Docs

- `docs/database/README.md`, Time bullet: wall times become instants through the database's own zone data, so a change in a zone's rules needs a Postgres upgrade and a check of stored rows.

### Hosted run

The coordinator runs the script from the reviewed commit with `execute_sql`, whole file in one call, changing only the step on its first line of SQL.

| #   | Who         | Step                                                                                                                                                                                                                                                                                                                                                                                     | Stop if                                                                                                                                                         |
| --- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Coordinator | Commits 1 to 4 pushed, CI green, `reviewer` and `security` passed. Merge through the usual gate                                                                                                                                                                                                                                                                                          | any of them fails                                                                                                                                               |
| 2   | Eric        | Look in the dashboard under Settings > General > "Upgrade project" that 17.11.0.003 or newer is offered, without starting it. Then pull `main`, stop the app, open a new `devenv shell`, and run the [clock check](#clock-check) there. Start the app from that shell                                                                                                                    | no such version is offered; it doesn't print 8:00                                                                                                               |
| 3   | Coordinator | `check`. Also save `select jobname, schedule, active from cron.job`                                                                                                                                                                                                                                                                                                                      | a zone other than Edmonton that also changed; "may switch triggers off" is not true; more than 10 stops, or any route, listed for real companies                |
| 4   | Eric        | In the evening, back up, then upgrade (see below)                                                                                                                                                                                                                                                                                                                                        | the dashboard offers nothing at or above 17.11.0.003                                                                                                            |
| 5   | Coordinator | `check` straight away, and compare `cron.job` with step 3. Send Eric the counts per company, the number of as-needed visits not repaired, the crews edited since, and the list. Any `outside` rows go to Eric too: the script doesn't look at them. Run the [clock-change day query](#clock-change-days) too, and stop if it returns a row                                               | noon UTC is not 06:00; a cron job is missing or inactive; the counts differ from step 3 by more than the visits made since                                      |
| 6   | Eric        | Answer the crew list (see below), and yes to the repair                                                                                                                                                                                                                                                                                                                                  | no yes                                                                                                                                                          |
| 7   | Coordinator | `check` once more, then `repair`                                                                                                                                                                                                                                                                                                                                                         | the counts differ from the ones Eric saw; `repair` raises (nothing changed; after a lock timeout or a running optimizer, try once more)                         |
| 8   | Eric        | Open one repaired visit in Jobs, Calendar and Route Builder                                                                                                                                                                                                                                                                                                                              | a wrong time in Jobs or Calendar: the coordinator runs `undo`. Only Route Builder wrong: the browser's own clock data is old, so check in another browser first |
| 9   | Eric        | Set wrong listed visits right in Jobs. For a wrong stop on a published route, yes to the coordinator's statement                                                                                                                                                                                                                                                                         |                                                                                                                                                                 |
| 10  | Coordinator | After two working days: `check`, and send Eric its full list privately, because afterwards it lists fewer rows. Then `finish`, and Eric deletes the backup folder (see below). Record the run in the PR description: dates, script commit, Postgres version, and whether each step passed. **No counts, company names, ids or addresses**: the repo is public. Eric gets those privately | Eric has reported a wrong time                                                                                                                                  |

**From step 2 until the repair**, winter visits can show an hour late (9:00 for 8:00), because the app's clock is right and the stored times aren't yet. Don't correct them, and don't change visit times or crew start times in that window. If the run stops there, the coordinator tells Eric what comes next.

#### Clock check

```bash
node -p "new Date('2027-01-15T14:00Z').toLocaleTimeString('en-CA',{timeZone:'America/Edmonton'})"
```

- `8:00:00 a.m.`: go on.
- `7:00:00 a.m.`: the shell has the old rules. Open a new `devenv shell` on current `main` and try again. If it still prints 7:00, stop: nobody checks or edits times, and the upgrade waits, until it prints 8:00.

It doesn't matter what it printed before step 2: times set through an old Node are on the list. Route Builder uses the browser's clock data; if only that screen is an hour early, update the browser, don't undo.

#### Between steps 4 and 7

Keep this short, the same evening if possible, and don't change visits or crew start times:

- A late visit moved in between keeps the wrong hour, and is then listed instead of repaired.
- A route made in between is right. If its crew's start is then moved an hour earlier, the route reads `late` and shifts.
- The upgrade may change the text sorting rules. Supabase then rebuilds indexes in the background, which can make `repair` give up on a lock. Wait and try again.

#### Clock-change days

The script reads a crew's or job's start time as it is now. On the day the old rules change the clocks, a start moved across 02:00 since the route or visit was made can hide a wrong time. This read-only query lists the rows to look at. No rows means it doesn't apply.

```sql
with d as (
  select 'route' as what, r.id, r.organization_id, r.route_date as day, r.planned_start as stored,
    c.default_start_time as start_now, c.updated_at > r.created_at as start_edited_since
  from public.routes r
  join public.crews c on c.organization_id = r.organization_id and c.id = r.crew_id
  union all
  select 'visit', v.id, v.organization_id, v.scheduled_date, v.window_start,
    j.window_start, j.updated_at > v.created_at
  from public.visits v
  join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
)
select d.* from d
join public.organizations o on o.id = d.organization_id and o.timezone = 'America/Edmonton'
where d.day >= '2026-11-01' and d.stored is not null and d.start_edited_since
  and extract(dow from d.day) = 0
  and ((extract(month from d.day) = 3 and extract(day from d.day) between 8 and 14)
    or (extract(month from d.day) = 11 and extract(day from d.day) <= 7));
```

#### Crews edited since

For each crew listed, Eric says whether its start was moved one hour later. If not, nothing to do: only its name or something else changed. If it was, its older routes on those dates stay an hour later, which is the crew's new start. Optimize the ones still ahead that aren't published again; leave the rest.

**Backup (step 4).** The upgrade is what needs one; the repair has its own undo.

1. Database > Backups in the Supabase dashboard: there must be a daily backup from the last 24 hours. The Free plan has none.
2. Just before the upgrade, a dump on Eric's computer. It needs Docker running. From the repo folder, in `devenv shell`:

   ```bash
   pnpm dlx supabase@3.6.0 login
   pnpm dlx supabase@3.6.0 link
   mkdir -p ~/absolute-backup && chmod 700 ~/absolute-backup
   pnpm dlx supabase@3.6.0 db dump --remote --role-only -f ~/absolute-backup/roles.sql
   pnpm dlx supabase@3.6.0 db dump --remote -f ~/absolute-backup/schema.sql
   pnpm dlx supabase@3.6.0 db dump --remote --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes -f ~/absolute-backup/data.sql
   ls -l ~/absolute-backup
   tail -n 1 ~/absolute-backup/data.sql
   pnpm dlx supabase@3.6.0 unlink
   ```

   `login` opens the browser and `link` asks which project. No password is typed: the CLI makes a temporary database login. `tail` must print `RESET ALL;`, and no file may be empty. `unlink` matters: `link` stores the project's old Postgres version in `supabase/.temp`, and local database tests would then run on it and fail.

   If the first command can't start on NixOS, use devenv's own CLI (2.111.0): run the same commands from an empty folder outside the repo, with `supabase` for `pnpm dlx supabase@3.6.0` and `--linked` for `--remote`.

   If a dump asks for or fails on the password, run this, paste the database password (it isn't shown or saved in the history), and repeat from `link`:

   ```bash
   read -rs SUPABASE_DB_PASSWORD && export SUPABASE_DB_PASSWORD
   ```

   Keep the folder out of the repo: it holds customer data, user records with password hashes, and sign-in sessions. Delete it after `finish`: `rm -r ~/absolute-backup`.

3. In the dashboard: Settings > General > "Upgrade project".

| In the dump                                     | Not in the dump                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| `roles.sql`: role settings, no passwords        | Vault secrets                                                                      |
| `schema.sql`: `public` and `private`            | Uploaded files; only their database rows are                                       |
| `data.sql`: `public`, `private`, users, buckets | Auth settings, Edge Functions and their secrets                                    |
|                                                 | Cron jobs, storage policies, the trigger on `auth.users`: the migrations have them |

To restore into a new project, apply `supabase/migrations/` from current `main` first and then load the data. Loading `schema.sql` instead gives API roles more rights than the migrations do, and no cron jobs.

Copy the new project's address from Connect > Session pooler and take the password out of it. `read` asks for the password instead, so it stays out of the shell history and the process list.

```bash
cd ~/absolute-backup
read -rs PGPASSWORD && export PGPASSWORD
NEW_DB_URL='<the address, without the password>'
psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql \
  --command 'SET session_replication_role = replica' \
  --command 'delete from storage.buckets' --file data.sql --dbname "$NEW_DB_URL"
unset PGPASSWORD
```

The `SET` comes first: Storage refuses direct deletes while its triggers are on. The migrations add one bucket, which `data.sql` holds too.

The project is offline during the upgrade. If the upgrade fails, Supabase brings the old database back. The upgrade drops and remakes `pg_cron`, so step 5 compares the jobs.

**Expected counts**: left out, because this repo is public. Take them fresh with `check`; Eric has the 2026-12-21 numbers. Edited no-shows, edited skipped visits and saved as-needed visits move from the late rows to the list. Stops have not been counted.

### Acceptance criteria

1. After `repair`, `check` shows no `late` row, and only the listed rows are left to look at.
2. Only the six time columns changed, each by exactly one hour.
3. A visit booked for 08:00 shows 08:00 in Jobs, Calendar and Route Builder, on a computer that passes the clock check.
4. After `undo`, every row nobody saved since is back exactly, and the rest are listed.
5. After `finish`, `private.alberta_time_undo` is gone.

## Commits

1. `Add the plan for repairing Alberta times` (main agent).
2. `Add the Alberta time repair script` (implementer): the script, moved out of this plan.
3. `Pin current zone data and test Alberta's winter offset` (implementer): `devenv.nix` and both tests.
4. `Document zone data and archive the plan` (implementer): the README bullet, status `implemented`, and the move to `docs/plans/archive/alberta-time.md`, so the review covers the move. The hosted run is recorded in the PR description, not here.

## Unhappy paths

- **Run before the upgrade**: raises, nothing changes.
- **Node has the old rules**: step 2 stops the run before anything is upgraded or changed.
- **A time was set through an old Node**: the visit is listed, and Eric sets it right in Jobs.
- **Someone is saving a visit**: waits up to 5 seconds, then gives up with nothing changed.
- **`repair` run twice**: the second run raises "already repaired". After `finish` it finds 0 rows, but don't run it again later: a job or crew whose start has since been moved an hour earlier would read as late.
- **Rows changed between `repair` and `undo`**: `undo` skips each row whose times are no longer the repaired ones and lists it. A visit saved without a new time is put back, and listed.
- **`undo` after a stop was corrected by hand**: the stop keeps the corrected time, and `undo` doesn't list it. The coordinator's private note to Eric names it.
- **A route first optimized after the repair, then `undo`**: the route and its stops keep the new times.
- **A step fails halfway**: everything it did rolls back, triggers and table included.
- **A listed stop changed before its correction runs**: the statement raises, and nothing changes.
- **A late visit is moved after the upgrade, before the repair**: listed, in winter or summer.
- **The publishing cron runs meanwhile**: it waits for the lock. Visits it creates after the upgrade are right. When it moves a late visit it copies the stored hour, so that visit is listed.
- **A wrong time turns up after `finish`**: an open visit is set right in Jobs. A closed visit can't be changed there and stays, unless Eric asks for a one-off correction.

## Out of scope

- Summer visits stored an hour early: `check` counts them.
- Vancouver and Winnipeg rows, unless step 3 finds such a company.
- A warning when zone data goes stale again. The two tests cover CI and devenv, not the hosted database.
- Route Builder showing times in the device's zone, and UTC dates from `slice(0, 10)`: separate bugs.

## Dependencies not to add

- Any date library or npm zone-data package.

## Verify command

On the PR head, pushed. On NixOS, run it inside `devenv shell`.

```
unset VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY SUPABASE_SERVICE_ROLE_KEY
pnpm install --frozen-lockfile && pnpm exec tsc --noEmit && pnpm lint && pnpm check && pnpm exec vitest run --project unit
```

Then CI on the same commit, which runs the pgTAP and Storybook tests:

```
sha=$(git rev-parse HEAD)
for i in $(seq 50); do out=$(gh api "repos/AbsoluteCRM/CRM/commits/$sha/check-runs" --jq '[.check_runs[] | select(.name=="Database tests (pgTAP)" or .name=="Storybook interaction tests" or .name=="Typecheck, lint, format, unit tests") | .conclusion // "running"] | sort | join(" ")'); case "$out" in *running*|"") sleep 30;; *) break;; esac; done; echo "$sha: $out"; [ "$out" = "success success success" ]
```

It must print `success success success`. If it still says `running` after 25 minutes, run it again. The database tests stay in CI because the local ones reset a shared stack and need Supabase CLI 3.6.0, which devenv doesn't have.

## Verification

Done on throwaway containers. The old rows were written on `supabase/postgres` 17.6.1.156, which has the same old rules as the hosted project, with the real Auth (GoTrue v2.199.0) and Storage (v1.106.5) migrations, all 35 of ours, `supabase/seed.sql` and about 90 test rows. They were moved to 17.12.0.006 twice, by copying the data directory and by dump and restore. The scripts tested are the repair script and the stop correction above, each sent as one query string.

- `check` changes nothing and gives the same classes on both versions and after both moves. Nothing in Toronto, Regina, Denver or Vancouver is classed.
- `repair` changed 3,320 rows (1,520 visits, 319 routes, 1,481 stops) in under a second. Against a full snapshot, only their time columns differ, by one hour; all other tables are unchanged; every repaired visit reads its job's time.
- Shifted: generated, completed, past, unedited no-show and cancelled visits; a visit inserted as an exception; visits retired by a real saved-route conversion; untouched as-needed visits; windows across midnight, on 2026-11-01, 2027-03-14 and in 2029; a 06:00 crew with a 75 minute first drive; the other stops of a published route with one corrected stop.
- Left alone, not listed: summer visits and routes, 2026-10-31. The exception is a hand-set visit on a job without a start time, which is listed at any date.
- Listed with the day last saved: every winter visit a person set, to the right time or another, open or cancelled. This includes 07:00, 08:00 and 11:00 as devenv's own Node, with 2026a, stores them through the app's `zonedInstant`.
- Listed: visits, no-shows and cancelled visits edited to 09:00; a cancelled visit edited to 10:30; a completed as-needed visit; a stop locked after the optimizer ran; stops timed by Jobs' "Optimize route", through an old and a new Node; the stop after a window that was already right; a late visit moved after the upgrade, in winter and summer. A winter visit moved to summer by the old database is counted as `early`. A crew moved from 08:00 to 09:00 after its route was made is listed as edited.
- `undo` returns the exact snapshot, and `repair` then works again. After a first optimization of a 35 minute route whose end was empty, it leaves that route alone; the version before this one failed there with `routes_check`. After a visit is moved, completed or listed and re-timed, a route optimized again or published, and a stop locked or deleted, each row is kept or put back as described and listed.
- Second `repair`, `undo` before `repair` and `undo` after `finish` are refused. `repair` after `finish` changes 0 rows.
- A failure in the middle of `repair` or `undo`, and a failed self-check, roll back everything.
- `repair` gives up on a lock held over 5 seconds, waits for a shorter one and sees its change, and a save that arrives during the repair waits and then lands with its triggers on. It refuses on 17.6.1.156 and during an optimizer run.
- The route value estimate, its fingerprint and the saved route preview are the same before and after `repair`. A published run can be moved after `repair` and after `undo`.
- The stop correction moves only the named stop. It refuses a repaired stop, an unlisted stop, a wrong current time, a later time, more than an hour, an empty time, an unknown id, a draft route, the same stop twice, one bad entry among good ones, the unfilled template, and a second run.
- Odd values, saved with an office user's own rights before the repair and again after it: a visit, route and stop dated 294277, in the last year a date can hold, and at infinity; first, last and infinite times on visits, routes and stops; the widest window on a cancelled visit; a late route with no real end; 24:00 starts; a job without a start time; names of 200,000 characters. In each case all four steps finish, the other late rows are repaired, and `undo` is exact. The first committed script fails 11 of these 17 cases: six stop it, and five give an empty note, a false count or an uncut name.
- Where both readings agree: the stop of a cancelled 08:00 summer visit stays; on 2027-03-14 a cancelled 08:00 visit and its stop on a route from 00:30 no longer stop the run; a summer crew or job edited since brings nothing onto the list. The script before this change fails all three.
- Random rows from 12 fixed seeds: scheduled, completed, skipped, cancelled and no-show visits in summer, in winter and on the clock-change days, with odd times, and more odd edits after the repair. Every time, only visits and routes the old rules had put an hour late moved, no summer stop moved, nothing was late afterwards, and `undo` was exact. The script before this change fails all 12 seeds.
- A failed self-check names the rows, at most 10.
- An optimizer run in a Toronto company blocks neither `repair` nor `undo`; one in an Alberta company with rows blocks both.
- `anon`, `authenticated` and `service_role` can't read the undo table.
- Backup: CLI 3.6.0 dumped a running 17.6.1.156 with the three commands, run through `pnpm dlx`, using a database URL in place of `--remote`. devenv's CLI 2.111.0 dumped the same data from an empty folder. The restore above loaded it into a new 17.6.1.156 and a new 17.12.0.006, each with the same real Auth and Storage migrations, then ours. Row counts and checksums match for every table in `public`, `private`, `auth`, `storage` and the migration history, except the run times in Storage's own migration log. So do grants, triggers, cron jobs and storage policies. With the delete before the `SET`, the restore stops with nothing loaded.
- The pgTAP assertion is true on 17.12.0.006 and false on 17.6.1.156.
- The verify command passes on this branch as written.
- The clock check prints 7:00 with the Node that `devenv.lock`'s nixpkgs builds, and 8:00 when it is pointed at the pinned zone files, whose hash matches the devenv block. After the change, the real `devenv shell` (devenv 2.3.1, from the locked inputs) sets the path and prints 8:00. The zone files were already in its store, so their download through `fetchFromGitHub` is untested.

Also not tested, because it needs the hosted project or Eric's computer: which rules Node has there; whether `pnpm dlx supabase@3.6.0` starts on NixOS; `supabase login`, `link`, the temporary database login and the password fallback; hosted Auth and Storage, which may be on other versions than the ones used here; signing in after a restore; Supabase's own upgrade; and whether hosted `cron` survives it.

All 53 harness tests passed on the committed script, on databases built from scratch. `supabase link` itself was not run; with the version file it leaves behind, CLI 3.6.0 picks that Postgres for local databases, and `unlink` removes the file. Still to do: the hosted run after the merge.

## Scope-change log

- **2026-12-24, after the security review.** One visit or route dated past the year 294276, in any company, stopped every step for all of them. A cancelled visit with an extreme window, and an extreme time on a visit, route or stop, did the same. The script now handles these as described under "Odd values". An optimizer run now blocks only when its company has rows to repair or undo. Also added: `chmod`, `unlink`, the password step and when to delete the backup; the full list before `finish`; when to drop the devenv pin.
- **2026-12-24, after the second security review.** A cancelled or skipped visit on a day where both readings agree was classed `late`. Its stop could move an hour early, or, on a clock-change day, the self-check could stop the run for every company. Now nothing is `late` where the readings agree. Summer routes, and summer visits whose job was edited since, are no longer listed. A failed self-check names its rows.
