# Plan: repair the Alberta times stored an hour late

- **Slug / branch**: `alberta-time` / `fix/alberta-time`
- **Tier**: full (live customer data)
- **Status**: approved (Eric, 2026-12-23, after the fifth audit)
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

**Visits**, compared with the scheduled date plus the job's start time:

| Stored window                                                        | Class               |
| -------------------------------------------------------------------- | ------------------- |
| at UTC-6, and nobody changed it                                      | `right`, left alone |
| where the old rules put it, and nobody changed it                    | `late`, shifted     |
| an hour late, but changed; or unchanged but matching neither reading | `review`, listed    |
| set by a person to the right time or some other time                 | `edited`, listed    |
| an hour early, on a summer date                                      | `early`, counted    |

An `early` visit was right in winter and then moved to a summer date by the old database, which read it an hour early. A person can also have chosen that time, so it is out of scope: `check` only counts these.

A time set in Jobs is stored right only if Node had the new rules. With the old ones, 11:00 is stored as 12:00, and 07:00 as 08:00, which then looks right. The database can't tell, so every winter visit whose time a person set is listed with its stored time, the job's time and the day it was last saved. Summer times are the same under both rules. A summer visit is listed only when a person set its time and its job has no start time to compare with; nothing about it needs fixing.

"Nobody changed it" is read from the schema:

- `occurrence_date` and `standing_service_date` can't be written through the API, so a row with either was made by SQL.
- `visit_before_update` sets `is_exception` the first time a generated visit's window changes. A no-show doesn't set it, so an unedited no-show is `late` and an edited one is `review`.
- A row inserted as an exception (`schedule_backlog_job`, route deployment) counts as unchanged while `updated_at = created_at`.
- A skipped or cancelled visit is an exception because of its status. It counts as unchanged only if its day, duration and window length are the original ones and nobody has set its stop's arrival by hand. One case can't be told apart: a visit with no such stop that someone moved to exactly one hour later and then skipped or cancelled. It would shift; the visit is closed. One that reads right may have been set by hand, so it is listed.
- A visit a saved route retired is cancelled too, and its occurrence date moves to `retired_occurrence`. The same test uses that date.
- A visit of an as-needed job carries only `standing_service_date`, and nothing marks it when its time changes. Once completed or annotated it can't be told from a re-timed one, so it is listed, not repaired. `check` prints how many.

**Routes**: `planned_start` against the crew's start time, same two readings. No match is `review`. If the crew's start was moved exactly one hour later after the route was made, a late route reads as right and stays, with its optimizer stops. So before the repair `check` lists each crew edited after such a route was made, with the dates.

**Stops**, one at a time, by who wrote the times last:

| Last writer                                                                                                                                          | What happens                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| The optimizer: `updated_at` equals the run's `finished_at`, set in the same transaction                                                              | shifts with its late route                                                                                                    |
| The insert: `updated_at = created_at`                                                                                                                | shifts with its late route                                                                                                    |
| The app, at the start of the visit's window                                                                                                          | goes where the visit goes; listed if Jobs re-timed the route. If the visit is listed as `edited`, the stop isn't listed again |
| Jobs "Optimize route" (counted from a fixed 08:00, an hour late if Node had the old rules), or an optimizer stop that was locked or renumbered later | `review`, listed                                                                                                              |

An optimizer stop is also listed when an hour earlier would fall before its window opens, and so are the optimizer stops after it. One corrected stop no longer holds back the rest of its route. Because the writer decides and not the clock, a crew that starts at 06:00 and a first drive of over an hour both come out right.

**Listed rows** keep their times. `check` lists them with company, item, date, status and row id, and `repair` saves them in the undo table, so later `check` runs still show them.

| Listed                                | What to do                                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Visit, scheduled or in progress       | if the time is wrong, set the right one in Jobs; its stop follows                                    |
| Visit, closed                         | nothing: Jobs refuses closed visits                                                                  |
| Stop on a draft or optimized route    | optimize the route again                                                                             |
| Stop on a published route still ahead | if the time is wrong, [correct the stop](#correct-a-listed-stop). Order, windows and start are right |
| Stop on a past route                  | nothing                                                                                              |

A stop that Jobs' "Optimize route" timed is right or an hour late, depending on Node's rules that day. That button also rewrites a route's times but may change the order, so it is not the fix.

### Triggers and locks

- `visits.before_update` would mark every repaired visit as an exception, and `set_updated_at` on the three tables would stamp them. Moving a published run then fails with "Shared or changed stops require review". So the script switches off those four triggers and no others.
- It first locks `optimization_runs`, `visits`, `routes` and `route_stops` against writers, and gives up after 5 seconds. It refuses while an optimizer run less than an hour old is queued or running (the app gives up on a run after 15 minutes).
- `undo` puts a row back only when both its times are exactly what the repair left, empty ones included. A route optimized since the repair, or a stop saved since then, keeps its times. It lists every row it left alone, and every visit someone saved in between.
- No trigger, guard, estimate or fingerprint in the quote and route-value migrations reads a visit's or stop's times or `updated_at`.
- Before it ends, `repair` compares every row with the saved list: the shift is exactly one hour, `updated_at` and `is_exception` equal the values recorded before it, and no `late` row is left. Otherwise it raises, and everything rolls back, triggers and table included.

### Script

Commit 2 moves this block unchanged to `scripts/alberta-time-repair.sql` and leaves a link here.

```sql
-- One-off repair, December 2026: arrival times that Postgres stored an hour
-- late for Alberta companies, because its zone data still put winter at UTC-7.
-- Alberta is UTC-6 all year from 2026-11-01. Plan and runbook:
-- docs/plans/archive/alberta-time.md.
--
-- Run the whole file as the database owner, in one call, after changing the
-- step below. Every step ends with a report.
--   check   changes nothing
--   repair  shifts the late rows; keeps the old times in private.alberta_time_undo
--   undo    puts back every row that still holds the repaired times, lists what
--           people saved since, drops that table
--   finish  drops that table

select set_config('alberta.step', 'check', false);

-- Every arrival, route start and planned stop time since the change, classed:
--   late    stored by SQL under the old rule: shift it
--   right   already right: leave it
--   edited  a person set the time, maybe through an app with old zone data,
--           which stored it an hour late: leave it and list it
--   review  can't tell: leave it and list it
--   early   a summer visit an hour before its job's time: leave it and count it
-- It works from fixed rules, so it answers the same before and after the upgrade.
create or replace function pg_temp.alberta_rows()
returns table (organization_id uuid, table_name text, row_id uuid, status text, day date,
               class text, start_at timestamptz, end_at timestamptz, end_shifts boolean,
               old_updated_at timestamptz, old_is_exception boolean, run_id uuid)
language sql stable set search_path = '' as $$
  with stops as (
    select s.*, r.route_date, r.status as route_status,
      -- Who wrote the times last. apply_optimization_results stamps the run and
      -- its stops with one now(); a stop never updated holds what was inserted.
      coalesce(s.updated_at = o.finished_at, false) as by_optimizer,
      s.updated_at = s.created_at as as_inserted
    from public.route_stops s
    join public.routes r on r.organization_id = s.organization_id and r.id = s.route_id
    join public.organizations g on g.id = s.organization_id and g.timezone = 'America/Edmonton'
    left join public.optimization_runs o on o.organization_id = r.organization_id and o.id = r.optimization_run_id
    where r.route_date >= date '2026-11-01'
  ), booked as (
    select v.*, j.visit_duration_minutes, j.window_minutes, v.scheduled_date + j.window_start as wall
    from public.visits v
    join public.organizations g on g.id = v.organization_id and g.timezone = 'America/Edmonton'
    join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
    where v.scheduled_date >= date '2026-11-01' and v.window_start is not null
  ), dated as (
    select b.*,
      (b.wall at time zone 'UTC') + interval '6 hours' as right_at,
      b.wall at time zone 'MST7MDT,M3.2.0,M11.1.0' as stale_at,
      -- SQL made this window and nobody changed it: only SQL can set these two
      -- dates, and a trigger marks a generated visit when its window changes.
      (b.occurrence_date is not null and not b.is_exception)
        or (b.updated_at = b.created_at
          and (b.occurrence_date is not null or b.standing_service_date is not null)) as as_made,
        -- An exception only because it was skipped or cancelled, or retired by
        -- a saved route, which moves its occurrence date to retired_occurrence.
      (b.status in ('skipped', 'cancelled')
          and b.scheduled_date = coalesce(b.occurrence_date, b.retired_occurrence)
          and b.duration_minutes = b.visit_duration_minutes
          and b.window_end - b.window_start = make_interval(mins => b.window_minutes)
          and not exists (select 1 from stops s where s.organization_id = b.organization_id
            and s.visit_id = b.id and not s.as_inserted and not s.by_optimizer)) as as_closed
    from booked b
  ), visits as (
    select d.*, case
      when d.window_start = d.right_at and d.as_made then 'right'
      when d.window_start = d.stale_at and (d.as_made or d.as_closed) then 'late'
      -- Copied from a winter visit that was right, which the old rules read an hour early.
      when d.stale_at = d.right_at and d.window_start = d.right_at - interval '1 hour' then 'early'
      when d.window_start = d.right_at + interval '1 hour' or d.as_made or d.wall is null then 'review'
      else 'edited' end as class
    from dated d
  ), routes as (
    select r.*, w.right_at, w.stale_at, case
      when r.planned_start = w.right_at then 'right'
      when r.planned_start = w.stale_at then 'late'
      else 'review' end as class
    from public.routes r
    join public.organizations g on g.id = r.organization_id and g.timezone = 'America/Edmonton'
    join public.crews c on c.organization_id = r.organization_id and c.id = r.crew_id
    cross join lateral (select
      ((r.route_date + c.default_start_time) at time zone 'UTC') + interval '6 hours' as right_at,
      (r.route_date + c.default_start_time) at time zone 'MST7MDT,M3.2.0,M11.1.0' as stale_at) w
    where r.route_date >= date '2026-11-01' and r.planned_start is not null
  ), timed as (
    select s.*, r.class as route_class, v.class as visit_class,
      coalesce(s.planned_arrival = v.window_start, false) as at_window,
      case
        -- At the start of its visit's window: goes where the visit goes.
        when s.planned_arrival = v.window_start then
          case v.class when 'late' then 'late' when 'review' then 'review' else 'right' end
        -- Counted from the route's late start. If an hour earlier would be
        -- before the window opens, the plan needs a person.
        when r.class = 'late' and (s.by_optimizer or s.as_inserted)
          and (v.window_start is null or s.planned_arrival - interval '1 hour'
            >= v.window_start - case when v.class = 'late' then interval '1 hour' else interval '0' end)
          then 'late'
        when r.class = 'right' and (s.by_optimizer or s.as_inserted) then 'right'
        -- Set in Jobs ("Optimize route", counted from 08:00) or changed since.
        else 'review' end as own_class
    from stops s
    left join routes r on r.organization_id = s.organization_id and r.id = s.route_id
    left join visits v on v.organization_id = s.organization_id and v.id = s.visit_id
    where s.planned_arrival is not null
  ), planned as (
    select t.*,
      -- An optimizer time that stays put breaks the count for the stops after it.
      coalesce(bool_or(t.by_optimizer and t.own_class <> 'late') over (partition by t.organization_id, t.route_id
        order by t.sequence rows between unbounded preceding and 1 preceding), false) as after_break,
      -- Jobs timed this whole route, so its stops at a window are estimates too.
      bool_or(not t.by_optimizer and not t.as_inserted and not t.at_window)
        over (partition by t.organization_id, t.route_id) as set_in_jobs
    from timed t
  ), classed as (
    select p.*, case
      when p.own_class = 'late' and ((p.by_optimizer and p.after_break)
        or (p.set_in_jobs and not p.by_optimizer and not p.as_inserted)) then 'review'
      else p.own_class end as class
    from planned p
  )
  select v.organization_id, 'visits', v.id, v.status::text, v.scheduled_date, v.class,
    v.window_start, v.window_end, true, v.updated_at, v.is_exception, null::uuid
  from visits v where v.stale_at is distinct from v.right_at or v.class in ('review', 'early')
  union all
  -- The route's end moves only when every optimizer time on it does.
  select r.organization_id, 'routes', r.id, r.status::text, r.route_date, r.class, r.planned_start, r.planned_end,
    r.planned_end is not null and not exists (select 1 from classed c where c.organization_id = r.organization_id
      and c.route_id = r.id and c.by_optimizer and c.class <> 'late'),
    r.updated_at, null, r.optimization_run_id
  from routes r where r.stale_at <> r.right_at or r.class = 'review'
  union all
  select c.organization_id, 'route_stops', c.id, c.route_status::text, c.route_date, c.class,
    c.planned_arrival, c.planned_departure, c.planned_departure is not null, c.updated_at, null, null
  from classed c where c.route_class in ('late', 'review') or c.visit_class in ('late', 'review')
$$;

create temp table if not exists alberta_report (
  line integer generated always as identity, section text, company text, item text, day date,
  status text, class text, n bigint, note text, row_id uuid);
truncate alberta_report;

do $$
declare
  step text := current_setting('alberta.step');
  has_undo boolean := to_regclass('private.alberta_time_undo') is not null;
  listed bigint;
  changed bigint;
  n bigint;
begin
  if step not in ('check', 'repair', 'undo', 'finish') then
    raise exception 'unknown step %', step;
  end if;

  if step in ('repair', 'undo') then
    if step = 'repair' and has_undo then
      raise exception 'already repaired: run undo or finish first';
    end if;
    if step = 'undo' and not has_undo then
      raise exception 'nothing to undo';
    end if;
    if step = 'repair' and exists (
      select 1 from unnest(array['2027-01-12 12:00Z', '2027-07-12 12:00Z']::timestamptz[]) t
      where t at time zone 'America/Edmonton' <> (t at time zone 'UTC') - interval '6 hours'
    ) then
      raise exception 'upgrade Postgres first: its zone data still changes the clocks in Alberta';
    end if;

    -- Writers wait until commit, so nothing else is written while the triggers
    -- are off. They would mark each visit as an exception and stamp updated_at,
    -- which moving a published run and "optimization is stale" both read.
    set local lock_timeout = '5s';
    lock table public.optimization_runs, public.visits, public.routes, public.route_stops
      in share row exclusive mode;
    if exists (select 1 from public.optimization_runs where status in ('queued', 'running')
      and created_at > now() - interval '1 hour') then
      raise exception 'a route optimization is running: wait for it, then run this again';
    end if;
    alter table public.visits disable trigger before_update;
    alter table public.visits disable trigger set_updated_at;
    alter table public.routes disable trigger set_updated_at;
    alter table public.route_stops disable trigger set_updated_at;

    if step = 'repair' then
      create table private.alberta_time_undo (
        organization_id uuid not null references public.organizations (id) on delete cascade,
        table_name text not null,
        row_id uuid not null,
        shifted boolean not null,
        end_shifted boolean not null,
        old_start timestamptz not null,
        old_end timestamptz,
        old_run_id uuid,
        old_updated_at timestamptz not null,
        old_is_exception boolean,
        primary key (organization_id, table_name, row_id)
      );
      alter table private.alberta_time_undo enable row level security;
      revoke all on private.alberta_time_undo from public, anon, authenticated, service_role;
      insert into private.alberta_time_undo
      select r.organization_id, r.table_name, r.row_id, r.class = 'late', r.class = 'late' and r.end_shifts,
        r.start_at, r.end_at, r.run_id, r.old_updated_at, r.old_is_exception
      from pg_temp.alberta_rows() r where r.class in ('late', 'review', 'edited');
    end if;

    -- Repair: old times to an hour earlier. Undo: the other way, and only where
    -- both times are what the repair left, nulls included. A stop saved since
    -- then, or a route optimized since then, was timed again: it stays.
    create temp table alberta_moved (table_name text, row_id uuid) on commit drop;
    with l as materialized (
      select u.organization_id, u.table_name, u.row_id, u.old_run_id, u.old_updated_at,
        u.old_start - case step when 'repair' then interval '0' else interval '1 hour' end as from_start,
        u.old_end - case when step = 'undo' and u.end_shifted then interval '1 hour' else interval '0' end as from_end,
        u.old_start - case step when 'repair' then interval '1 hour' else interval '0' end as to_start,
        u.old_end - case when step = 'repair' and u.end_shifted then interval '1 hour' else interval '0' end as to_end
      from private.alberta_time_undo u where u.shifted
    ), v as (
      update public.visits t set window_start = l.to_start, window_end = l.to_end
      from l where l.table_name = 'visits' and t.organization_id = l.organization_id and t.id = l.row_id
        and t.window_start = l.from_start and t.window_end = l.from_end
      returning t.id
    ), r as (
      update public.routes t set planned_start = l.to_start, planned_end = l.to_end
      from l where l.table_name = 'routes' and t.organization_id = l.organization_id and t.id = l.row_id
        and t.planned_start = l.from_start and t.planned_end is not distinct from l.from_end
        and t.optimization_run_id is not distinct from l.old_run_id
      returning t.id
    ), s as (
      update public.route_stops t set planned_arrival = l.to_start, planned_departure = l.to_end
      from l where l.table_name = 'route_stops' and t.organization_id = l.organization_id and t.id = l.row_id
        and t.planned_arrival = l.from_start and t.planned_departure is not distinct from l.from_end
        and t.updated_at = l.old_updated_at
      returning t.id
    )
    insert into alberta_moved
    select 'visits', id from v union all select 'routes', id from r union all select 'route_stops', id from s;
    get diagnostics changed = row_count;
    select count(*) into listed from private.alberta_time_undo u where u.shifted;

    set constraints all immediate;
    alter table public.visits enable trigger before_update;
    alter table public.visits enable trigger set_updated_at;
    alter table public.routes enable trigger set_updated_at;
    alter table public.route_stops enable trigger set_updated_at;

    -- The repair proves itself or rolls back whole.
    if step = 'repair' then
      select count(*) into n
      from private.alberta_time_undo u
      left join public.visits v on u.table_name = 'visits' and v.id = u.row_id
      left join public.routes r on u.table_name = 'routes' and r.id = u.row_id
      left join public.route_stops s on u.table_name = 'route_stops' and s.id = u.row_id
      where coalesce(v.window_start, r.planned_start, s.planned_arrival)
          is distinct from u.old_start - case when u.shifted then interval '1 hour' else interval '0' end
        or coalesce(v.window_end, r.planned_end, s.planned_departure)
          is distinct from u.old_end - case when u.end_shifted then interval '1 hour' else interval '0' end
        or coalesce(v.updated_at, r.updated_at, s.updated_at) is distinct from u.old_updated_at
        or v.is_exception is distinct from u.old_is_exception;
      if n > 0 or changed <> listed or exists (select 1 from pg_temp.alberta_rows() r where r.class = 'late') then
        raise exception 'check failed, nothing changed: % listed, % changed, % wrong', listed, changed, n;
      end if;
    end if;
    insert into alberta_report (section, item, n, note) values
      ('result', step, changed, listed || ' rows listed, ' || listed - changed || ' changed since and left alone');

    -- What people did between the repair and the undo.
    if step = 'undo' then
      insert into alberta_report (section, company, item, day, status, note, row_id)
      select 'saved since', o.name, x.item, x.day, x.status, x.now_shows || ', ' ||
        case when not u.shifted then 'never repaired' when m.row_id is null then 'left alone' else 'put back' end, u.row_id
      from private.alberta_time_undo u
      join public.organizations o on o.id = u.organization_id
      left join alberta_moved m on m.table_name = u.table_name and m.row_id = u.row_id
      cross join lateral (
        select 'visit ' || j.number as item, v.scheduled_date as day, v.status::text as status,
          'shows ' || coalesce(to_char(v.window_start at time zone o.timezone, 'HH24:MI'), 'no time') as now_shows, v.updated_at
        from public.visits v join public.jobs j on j.id = v.job_id
        where u.table_name = 'visits' and v.id = u.row_id
        union all
        select 'route ' || c.name, r.route_date, r.status::text,
          'starts ' || coalesce(to_char(r.planned_start at time zone o.timezone, 'HH24:MI'), 'no time'), r.updated_at
        from public.routes r join public.crews c on c.id = r.crew_id
        where u.table_name = 'routes' and r.id = u.row_id
        union all
        select 'route ' || c.name || ', stop ' || s.sequence, r.route_date, r.status::text,
          'arrival shows ' || coalesce(to_char(s.planned_arrival at time zone o.timezone, 'HH24:MI'), 'no time'), s.updated_at
        from public.route_stops s join public.routes r on r.id = s.route_id join public.crews c on c.id = r.crew_id
        where u.table_name = 'route_stops' and s.id = u.row_id) x
      where x.updated_at <> u.old_updated_at or (u.shifted and m.row_id is null)
      order by 1, 2, 4, 3;
    end if;
  end if;

  if step in ('undo', 'finish') then
    drop table if exists private.alberta_time_undo;
  end if;
  has_undo := to_regclass('private.alberta_time_undo') is not null;

  insert into alberta_report (section, item, note)
  select 'fact', x.item, x.note from (values
    ('postgres', current_setting('server_version')),
    ('Edmonton, noon UTC in January (must be 06:00)', to_char(timestamptz '2027-01-12 12:00Z' at time zone 'America/Edmonton', 'HH24:MI')),
    ('company zones', (select string_agg(z.timezone || ' x' || z.c, ', ' order by z.timezone)
      from (select timezone, count(*) c from public.organizations group by 1) z)),
    ('may switch triggers off', (select bool_and(pg_has_role(current_user, relowner, 'usage'))::text from pg_class
      where oid in ('public.visits'::regclass, 'public.routes'::regclass, 'public.route_stops'::regclass, 'public.optimization_runs'::regclass))),
    ('triggers off (must be 0)', (select count(*)::text from pg_trigger where tgenabled <> 'O' and not tgisinternal
      and tgrelid in ('public.visits'::regclass, 'public.routes'::regclass, 'public.route_stops'::regclass))),
    ('optimizer runs under way (must be 0)', (select count(*)::text from public.optimization_runs
      where status in ('queued', 'running') and created_at > now() - interval '1 hour')),
    ('as-needed visits on the list: saved since they were made, so not repaired', (select count(*)::text
      from pg_temp.alberta_rows() r join public.visits v on v.id = r.row_id
      where r.table_name = 'visits' and r.class in ('review', 'edited') and v.standing_service_date is not null)),
    ('undo table exists', has_undo::text)) x(item, note);

  insert into alberta_report (section, company, item, status, class, n, note)
  select 'count', o.name, r.table_name, r.status, r.class, count(*), min(r.day) || ' to ' || max(r.day)
  from pg_temp.alberta_rows() r join public.organizations o on o.id = r.organization_id
  group by 1, 2, 3, 4, 5 order by 2, 3, 5, 4;

  -- Before the repair: a route older than its crew's last edit can read right
  -- only because the crew's start time was moved an hour later since.
  if step = 'check' and not has_undo then
    insert into alberta_report (section, company, item, n, note, row_id)
    select 'crew edited', o.name, c.name, count(*), 'crew starts ' || to_char(c.default_start_time, 'HH24:MI')
      || '; its older routes that read right: ' || min(r.day) || ' to ' || max(r.day), c.id
    from pg_temp.alberta_rows() r join public.routes t on t.id = r.row_id
    join public.crews c on c.id = t.crew_id and c.updated_at > t.created_at
    join public.organizations o on o.id = c.organization_id
    where r.table_name = 'routes' and r.class = 'right'
    group by o.name, c.id order by 2, 3;
  end if;

  -- What a person has to look at: from the saved list once there is one. Every
  -- listed row is in Alberta after the change, so it reads at UTC-6.
  create temp table alberta_listed (table_name text, row_id uuid) on commit drop;
  if has_undo then
    insert into alberta_listed select u.table_name, u.row_id from private.alberta_time_undo u where not u.shifted;
  else
    insert into alberta_listed select r.table_name, r.row_id from pg_temp.alberta_rows() r where r.class in ('review', 'edited');
  end if;
  insert into alberta_report (section, company, item, day, status, note, row_id)
  select 'look at', o.name, 'visit ' || j.number, v.scheduled_date, v.status::text,
    'shows ' || to_char(v.window_start at time zone interval '-06:00', 'HH24:MI') || ', job says ' || coalesce(to_char(j.window_start, 'HH24:MI'), 'no time')
      || ', last saved ' || to_char(v.updated_at at time zone interval '-06:00', 'YYYY-MM-DD'), v.id
  from alberta_listed l join public.visits v on v.id = l.row_id
  join public.jobs j on j.id = v.job_id join public.organizations o on o.id = v.organization_id
  where l.table_name = 'visits'
  union all
  select 'look at', o.name, 'route ' || c.name, r.route_date, r.status::text,
    'starts ' || to_char(r.planned_start at time zone interval '-06:00', 'HH24:MI') || ', crew starts ' || to_char(c.default_start_time, 'HH24:MI'), r.id
  from alberta_listed l join public.routes r on r.id = l.row_id
  join public.crews c on c.id = r.crew_id join public.organizations o on o.id = r.organization_id
  where l.table_name = 'routes'
  union all
  select 'look at', o.name, 'route ' || c.name || ', stop ' || s.sequence || ', visit ' || j.number, r.route_date, r.status::text,
    'arrival shows ' || to_char(s.planned_arrival at time zone interval '-06:00', 'YYYY-MM-DD HH24:MI:SS-06')
      || coalesce(', window opens ' || to_char(v.window_start at time zone interval '-06:00', 'HH24:MI'), ', no window'), s.id
  from alberta_listed l join public.route_stops s on s.id = l.row_id
  join public.routes r on r.id = s.route_id join public.crews c on c.id = r.crew_id
  join public.visits v on v.id = s.visit_id join public.jobs j on j.id = v.job_id
  join public.organizations o on o.id = s.organization_id
  where l.table_name = 'route_stops'
  order by 2, 4, 3;
end;
$$;

select section, company, item, day, status, class, n, note, row_id from alberta_report order by line;
```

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

| #   | Who         | Step                                                                                                                                                                                                                                                                  | Stop if                                                                                                                                                         |
| --- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Coordinator | Commits 1 to 4 pushed, CI green, `reviewer` and `security` passed. Merge through the usual gate                                                                                                                                                                       | any of them fails                                                                                                                                               |
| 2   | Eric        | Look in the dashboard under Settings > General > "Upgrade project" that 17.11.0.003 or newer is offered, without starting it. Then pull `main`, stop the app, open a new `devenv shell`, and run the [clock check](#clock-check) there. Start the app from that shell | no such version is offered; it doesn't print 8:00                                                                                                               |
| 3   | Coordinator | `check`. Also save `select jobname, schedule, active from cron.job`                                                                                                                                                                                                   | a zone other than Edmonton that also changed; "may switch triggers off" is not true; more than 10 stops, or any route, listed for real companies                |
| 4   | Eric        | In the evening, back up, then upgrade (see below)                                                                                                                                                                                                                     | the dashboard offers nothing at or above 17.11.0.003                                                                                                            |
| 5   | Coordinator | `check` straight away, and compare `cron.job` with step 3. Send Eric the counts per company, the number of as-needed visits not repaired, the crews edited since, and the list                                                                                        | noon UTC is not 06:00; a cron job is missing or inactive; the counts differ from step 3 by more than the visits made since                                      |
| 6   | Eric        | Answer the crew list (see below), and yes to the repair                                                                                                                                                                                                               | no yes                                                                                                                                                          |
| 7   | Coordinator | `check` once more, then `repair`                                                                                                                                                                                                                                      | the counts differ from the ones Eric saw; `repair` raises (nothing changed; after a lock timeout or a running optimizer, try once more)                         |
| 8   | Eric        | Open one repaired visit in Jobs, Calendar and Route Builder                                                                                                                                                                                                           | a wrong time in Jobs or Calendar: the coordinator runs `undo`. Only Route Builder wrong: the browser's own clock data is old, so check in another browser first |
| 9   | Eric        | Set wrong listed visits right in Jobs. For a wrong stop on a published route, yes to the coordinator's statement                                                                                                                                                      |                                                                                                                                                                 |
| 10  | Coordinator | After two working days: `finish`. Record the run in the PR description: dates, script commit, Postgres version, and whether each step passed. **No counts, company names, ids or addresses**: the repo is public. Eric gets those privately                           | Eric has reported a wrong time                                                                                                                                  |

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

#### Crews edited since

For each crew listed, Eric says whether its start was moved one hour later. If not, nothing to do: only its name or something else changed. If it was, its older routes on those dates stay an hour later, which is the crew's new start. Optimize the ones still ahead that aren't published again; leave the rest.

**Backup (step 4).** The upgrade is what needs one; the repair has its own undo.

1. Database > Backups in the Supabase dashboard: there must be a daily backup from the last 24 hours. The Free plan has none.
2. Just before the upgrade, a dump on Eric's computer. It needs Docker running. From the repo folder, in `devenv shell`:

   ```bash
   pnpm dlx supabase@3.6.0 login
   pnpm dlx supabase@3.6.0 link
   mkdir -p -m 700 ~/absolute-backup
   pnpm dlx supabase@3.6.0 db dump --remote --role-only -f ~/absolute-backup/roles.sql
   pnpm dlx supabase@3.6.0 db dump --remote -f ~/absolute-backup/schema.sql
   pnpm dlx supabase@3.6.0 db dump --remote --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes -f ~/absolute-backup/data.sql
   ls -l ~/absolute-backup
   tail -n 1 ~/absolute-backup/data.sql
   ```

   `login` opens the browser and `link` asks which project. No password is typed: the CLI makes a temporary database login. The last line printed must be `RESET ALL;`, and no file may be empty.

   If the first command can't start on NixOS, use devenv's own CLI (2.111.0): run the same commands from an empty folder outside the repo, with `supabase` for `pnpm dlx supabase@3.6.0` and `--linked` for `--remote`.

   If a dump asks for or fails on the password, run this, paste the database password (it isn't shown or saved in the history), and repeat the dumps:

   ```bash
   read -rs SUPABASE_DB_PASSWORD && export SUPABASE_DB_PASSWORD
   ```

   Keep the folder out of the repo: it holds customer data.

3. In the dashboard: Settings > General > "Upgrade project".

| In the dump                                     | Not in the dump                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| `roles.sql`: role settings, no passwords        | Vault secrets                                                                      |
| `schema.sql`: `public` and `private`            | Uploaded files; only their database rows are                                       |
| `data.sql`: `public`, `private`, users, buckets | Auth settings, Edge Functions and their secrets                                    |
|                                                 | Cron jobs, storage policies, the trigger on `auth.users`: the migrations have them |

To restore into a new project, apply `supabase/migrations/` from current `main` first and then load the data. Loading `schema.sql` instead gives API roles more rights than the migrations do, and no cron jobs.

```bash
psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql \
  --command 'SET session_replication_role = replica' \
  --command 'delete from storage.buckets' --file data.sql --dbname "$NEW_DB_URL"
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
- **`repair` run twice**: the second run raises "already repaired". After `finish` it finds 0 rows.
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

Done while planning, on throwaway containers. The old rows were written on `supabase/postgres` 17.6.1.156, which has the same old rules as the hosted project, with the real Auth (GoTrue v2.199.0) and Storage (v1.106.5) migrations, all 34 of ours, `supabase/seed.sql` and about 90 test rows. They were moved to 17.12.0.006 twice, by copying the data directory and by dump and restore. The scripts tested are the blocks above, each sent as one query string.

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
- `anon`, `authenticated` and `service_role` can't read the undo table.
- Backup: CLI 3.6.0 dumped a running 17.6.1.156 with the three commands, run through `pnpm dlx`, using a database URL in place of `--remote`. devenv's CLI 2.111.0 dumped the same data from an empty folder. The restore above loaded it into a new 17.6.1.156 and a new 17.12.0.006, each with the same real Auth and Storage migrations, then ours. Row counts and checksums match for every table in `public`, `private`, `auth`, `storage` and the migration history, except the run times in Storage's own migration log. So do grants, triggers, cron jobs and storage policies. With the delete before the `SET`, the restore stops with nothing loaded.
- The pgTAP assertion is true on 17.12.0.006 and false on 17.6.1.156.
- The verify command passes on this branch as written.
- The clock check prints 7:00 with the Node that `devenv.lock`'s nixpkgs builds, and 8:00 when it is pointed at the pinned zone files, whose hash matches the devenv block. The devenv change itself and the new Node test passed on an earlier `main`.

Not tested, because it needs the hosted project or Eric's computer: which rules Node has there; whether `pnpm dlx supabase@3.6.0` starts on NixOS; `supabase login`, `link`, the temporary database login and the password fallback; hosted Auth and Storage, which may be on other versions than the ones used here; signing in after a restore; Supabase's own upgrade; and whether hosted `cron` survives it.

Still to do in the build: the verify command with the new tests and devenv change, then the hosted run after the merge.

## Scope-change log

_None._
