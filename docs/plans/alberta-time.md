# Plan: repair the Alberta times stored an hour late

## Audit fixes: status

Suspended 2026-12-23. The plan and script below are still the version the re-audit rejected. Remove this section when the fixes are in.

1. **`undo` and `planned_end`: not started.** Fix: save the real old `planned_end` / `planned_departure` (null included) plus whether it was shifted, and skip rows whose current value isn't what the repair left. Test: a route under an hour, first optimized after the repair.
2. **Advice for listed stops on published routes: not started.** Confirmed at main 176d8dd: `JobDrawer.tsx` `saveStart` returns when the time is unchanged, so the advice below does nothing. Leaning to: the coordinator corrects named stops with a small reviewed statement after Eric's yes.
3. **Backup commands: not started.** Known: CLI 3.6.0 has `db dump --remote` and `--dry-run`. Its link and login steps are not checked yet.
4. **One-line additions: not started.** Listed visits (open: re-time in Jobs; closed: leave); wrong times found after `finish` (`reschedule` in `jobs.ts` refuses closed visits, confirmed); winter-to-summer copies stored an hour early (out of scope, counted by `check`); `undo` lists visits edited since the repair.

Also learned: main now has three more migrations than were tested here (`quote_approval_guard`, `saved_route_value`, `route_value_coverage`) and a changed `seed.sql`, so re-test on current main. The test harness was deleted and must be rebuilt: throwaway containers of `supabase/postgres` 17.6.1.156 (old zone rules) and 17.12.0.006 (right ones).

- **Slug / branch**: `alberta-time` / `fix/alberta-time`
- **Tier**: full (live customer data)
- **Status**: draft
- **Confidence**: not ready until the audit fixes are in. Eric settled both choices, and the script ran against the real migrations and demo seed, on rows written by a Postgres with the same old zone data. Not known yet: how many hosted stop times are affected, and the hosted facts that the `check` step prints. Either can stop the run before anything changes.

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
- **D2: the undo list is a table, `private.alberta_time_undo`.** A temporary table would be gone with the connection. It holds ids, the old times, the old `updated_at` and the old `is_exception`, and no API role can read it. It exists from `repair` to `finish`, two working days later. In that time the remote has one table that no migration made. `list_migrations` still equals `supabase/migrations/`, and `db:types` doesn't cover `private`. The PR stays a draft until `finish` has run, so `main` never describes a database that has the table.
- **D3: demo companies are repaired too.** Same rule, same zone.
- **D4: when unsure, leave the row and list it.** A wrong shift sends a crew an hour early.

## Open questions

- None before the build. At run time Eric gives the yes for the repair and sees the list of rows left alone.

## Assumptions

| Assumption                                                                                                                               | User-confirmed?    |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Every company whose zone rules changed uses `America/Edmonton`. `check` prints the zones; a Vancouver or Winnipeg company stops the work | no, checked at run |
| The role that runs hosted SQL owns the four tables. `check` prints it                                                                    | no, checked at run |
| The hosted stop times fall in the tested classes. More than 10 stops listed for real companies stops the work                            | no, checked at run |

## Layers touched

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

The rule starts at 2026-11-01 and has no end date, because routes can be published years ahead. Each row is compared with what the old rules gave (`MST7MDT,M3.2.0,M11.1.0`) and with what is right (UTC-6). Neither reading depends on the server's zone data, so `check` gives the same answer before and after the upgrade.

### How a row is classed

**Visits**, compared with the scheduled date plus the job's start time:

| Stored window                                                        | Class                |
| -------------------------------------------------------------------- | -------------------- |
| at UTC-6                                                             | `right`, left alone  |
| where the old rules put it, and nobody changed it                    | `late`, shifted      |
| an hour late, but changed; or unchanged but matching neither reading | `review`, listed     |
| changed to some other time                                           | `edited`, left alone |

"Nobody changed it" is read from the schema:

- `occurrence_date` and `standing_service_date` can't be written through the API, so a row with either was made by SQL.
- `visit_before_update` sets `is_exception` the first time a generated visit's window changes. A no-show doesn't set it, so an unedited no-show is `late` and an edited one is `review`.
- A row inserted as an exception (`schedule_backlog_job`, route deployment) counts as unchanged while `updated_at = created_at`.
- A skipped or cancelled visit is an exception because of its status. It counts as unchanged only if its day, duration and window length are the original ones and nobody has set its stop's arrival by hand. One case can't be told apart: a visit with no such stop that someone moved to exactly one hour later and then skipped or cancelled. It would shift; the visit is closed.

**Routes**: `planned_start` against the crew's start time, same two readings. No match is `review`.

**Stops**, one at a time, by who wrote the times last:

| Last writer                                                                                                                | What happens                                                 |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| The optimizer: `updated_at` equals the run's `finished_at`, set in the same transaction                                    | shifts with its late route                                   |
| The insert: `updated_at = created_at`                                                                                      | shifts with its late route                                   |
| The app, at the start of the visit's window                                                                                | goes where the visit goes; listed if Jobs re-timed the route |
| Jobs "Optimize route" (counted from a fixed 08:00, stored right), or an optimizer stop that was locked or renumbered later | `review`, listed                                             |

An optimizer stop is also listed when an hour earlier would fall before its window opens, and so are the optimizer stops after it. One corrected stop no longer holds back the rest of its route. Because the writer decides and not the clock, a crew that starts at 06:00 and a first drive of over an hour both come out right.

**Listed stops** keep their times. `check` lists them with company, route, date and status, and `repair` saves them in the undo table, so later `check` runs still show them.

- Draft and optimized routes: optimize the route again.
- Published routes: the arrival may read up to an hour late. The order, the visit windows and the route start are not affected. For a stop with a window, saving the visit's time again in Jobs corrects it. "Optimize route" in Jobs also rewrites the times but may change the order, so it is not the advice.
- Past routes: nothing to do.

### Triggers and locks

- `visits.before_update` would mark every repaired visit as an exception, and `set_updated_at` on the three tables would stamp them. Moving a published run then fails with "Shared or changed stops require review". So the script switches off those four triggers and no others.
- It first locks `optimization_runs`, `visits`, `routes` and `route_stops` against writers, and gives up after 5 seconds. It refuses while an optimizer run less than an hour old is queued or running (the app gives up on a run after 15 minutes).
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
--   undo    puts back every row that still holds the repaired time, drops that table
--   finish  drops that table

select set_config('alberta.step', 'check', false);

-- Every arrival, route start and planned stop time since the change, classed:
--   late    stored by SQL under the old rule: shift it
--   right   already right: leave it
--   edited  a person chose another time: leave it
--   review  can't tell: leave it and list it
-- It works from fixed rules, so it answers the same before and after the upgrade.
create or replace function pg_temp.alberta_rows()
returns table (organization_id uuid, table_name text, row_id uuid, status text, day date,
               class text, start_at timestamptz, end_at timestamptz, old_updated_at timestamptz,
               old_is_exception boolean)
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
          and (b.occurrence_date is not null or b.standing_service_date is not null))
        -- An exception only because it was skipped or cancelled.
        or (b.status in ('skipped', 'cancelled') and b.scheduled_date = b.occurrence_date
          and b.duration_minutes = b.visit_duration_minutes
          and b.window_end - b.window_start = make_interval(mins => b.window_minutes)
          and not exists (select 1 from stops s where s.organization_id = b.organization_id
            and s.visit_id = b.id and not s.as_inserted and not s.by_optimizer)) as untouched
    from booked b
  ), visits as (
    select d.*, case
      when d.window_start = d.right_at then 'right'
      when d.window_start = d.stale_at and d.untouched then 'late'
      when d.window_start = d.right_at + interval '1 hour' or d.untouched or d.wall is null then 'review'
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
    v.window_start, v.window_end, v.updated_at, v.is_exception
  from visits v where v.stale_at is distinct from v.right_at or v.class = 'review'
  union all
  -- The route's end moves only when every optimizer time on it does.
  select r.organization_id, 'routes', r.id, r.status::text, r.route_date, r.class, r.planned_start,
    case when not exists (select 1 from classed c where c.organization_id = r.organization_id
      and c.route_id = r.id and c.by_optimizer and c.class <> 'late') then r.planned_end end,
    r.updated_at, null
  from routes r where r.stale_at <> r.right_at or r.class = 'review'
  union all
  select c.organization_id, 'route_stops', c.id, c.route_status::text, c.route_date, c.class,
    c.planned_arrival, c.planned_departure, c.updated_at, null
  from classed c where c.route_class in ('late', 'review') or c.visit_class in ('late', 'review')
$$;

create temp table if not exists alberta_report (
  line integer generated always as identity, section text, company text, item text, day date,
  status text, class text, n bigint, note text);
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
        old_start timestamptz not null,
        old_end timestamptz,
        old_updated_at timestamptz not null,
        old_is_exception boolean,
        primary key (organization_id, table_name, row_id)
      );
      alter table private.alberta_time_undo enable row level security;
      revoke all on private.alberta_time_undo from public, anon, authenticated, service_role;
      insert into private.alberta_time_undo
      select r.organization_id, r.table_name, r.row_id, r.class = 'late', r.start_at, r.end_at,
        r.old_updated_at, r.old_is_exception
      from pg_temp.alberta_rows() r where r.class in ('late', 'review');
    end if;

    -- Repair: old time to an hour earlier. Undo: the other way, and only where
    -- the row still holds the repaired time.
    with l as materialized (
      select u.organization_id, u.table_name, u.row_id, u.old_end is not null as has_end,
        case step when 'repair' then u.old_start else u.old_start - interval '1 hour' end as from_start,
        case step when 'repair' then u.old_end else u.old_end - interval '1 hour' end as from_end,
        case step when 'repair' then u.old_start - interval '1 hour' else u.old_start end as to_start,
        case step when 'repair' then u.old_end - interval '1 hour' else u.old_end end as to_end
      from private.alberta_time_undo u where u.shifted
    ), v as (
      update public.visits t set window_start = l.to_start, window_end = l.to_end
      from l where l.table_name = 'visits' and t.organization_id = l.organization_id and t.id = l.row_id
        and t.window_start = l.from_start and t.window_end = l.from_end
      returning 1
    ), r as (
      update public.routes t set planned_start = l.to_start,
        planned_end = case when l.has_end then l.to_end else t.planned_end end
      from l where l.table_name = 'routes' and t.organization_id = l.organization_id and t.id = l.row_id
        and t.planned_start = l.from_start and (not l.has_end or t.planned_end = l.from_end)
      returning 1
    ), s as (
      update public.route_stops t set planned_arrival = l.to_start,
        planned_departure = case when l.has_end then l.to_end else t.planned_departure end
      from l where l.table_name = 'route_stops' and t.organization_id = l.organization_id and t.id = l.row_id
        and t.planned_arrival = l.from_start and (not l.has_end or t.planned_departure = l.from_end)
      returning 1
    )
    select (select count(*) from l),
      (select count(*) from v) + (select count(*) from r) + (select count(*) from s)
    into listed, changed;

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
        or (u.old_end is not null and coalesce(v.window_end, r.planned_end, s.planned_departure)
          is distinct from u.old_end - case when u.shifted then interval '1 hour' else interval '0' end)
        or coalesce(v.updated_at, r.updated_at, s.updated_at) is distinct from u.old_updated_at
        or v.is_exception is distinct from u.old_is_exception;
      if n > 0 or changed <> listed or exists (select 1 from pg_temp.alberta_rows() r where r.class = 'late') then
        raise exception 'check failed, nothing changed: % listed, % changed, % wrong', listed, changed, n;
      end if;
    end if;
    insert into alberta_report (section, item, n, note) values
      ('result', step, changed, listed || ' rows listed, ' || listed - changed || ' changed since and left alone');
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
    ('undo table exists', has_undo::text)) x(item, note);

  insert into alberta_report (section, company, item, status, class, n, note)
  select 'count', o.name, r.table_name, r.status, r.class, count(*), min(r.day) || ' to ' || max(r.day)
  from pg_temp.alberta_rows() r join public.organizations o on o.id = r.organization_id
  group by 1, 2, 3, 4, 5 order by 2, 3, 5, 4;

  -- What a person has to look at: from the saved list once there is one.
  create temp table alberta_listed (table_name text, row_id uuid) on commit drop;
  if has_undo then
    insert into alberta_listed select u.table_name, u.row_id from private.alberta_time_undo u where not u.shifted;
  else
    insert into alberta_listed select r.table_name, r.row_id from pg_temp.alberta_rows() r where r.class = 'review';
  end if;
  insert into alberta_report (section, company, item, day, status, note)
  select 'look at', o.name, 'visit ' || j.number, v.scheduled_date, v.status::text,
    'shows ' || to_char(v.window_start at time zone o.timezone, 'HH24:MI') || ', job says ' || coalesce(to_char(j.window_start, 'HH24:MI'), 'no time')
  from alberta_listed l join public.visits v on v.id = l.row_id
  join public.jobs j on j.id = v.job_id join public.organizations o on o.id = v.organization_id
  where l.table_name = 'visits'
  union all
  select 'look at', o.name, 'route ' || c.name, r.route_date, r.status::text,
    'starts ' || to_char(r.planned_start at time zone o.timezone, 'HH24:MI') || ', crew starts ' || to_char(c.default_start_time, 'HH24:MI')
  from alberta_listed l join public.routes r on r.id = l.row_id
  join public.crews c on c.id = r.crew_id join public.organizations o on o.id = r.organization_id
  where l.table_name = 'routes'
  union all
  select 'look at', o.name, 'route ' || c.name || ', stop ' || s.sequence || ', visit ' || j.number, r.route_date, r.status::text,
    'arrival shows ' || to_char(s.planned_arrival at time zone o.timezone, 'HH24:MI')
      || coalesce(', window opens ' || to_char(v.window_start at time zone o.timezone, 'HH24:MI'), ', no window')
  from alberta_listed l join public.route_stops s on s.id = l.row_id
  join public.routes r on r.id = s.route_id join public.crews c on c.id = r.crew_id
  join public.visits v on v.id = s.visit_id join public.jobs j on j.id = v.job_id
  join public.organizations o on o.id = s.organization_id
  where l.table_name = 'route_stops'
  order by 2, 4, 3;
end;
$$;

select section, company, item, day, status, class, n, note from alberta_report order by line;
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

| #   | Who         | Step                                                                                                                          | Stop if                                                                                                                                          |
| --- | ----------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Coordinator | Commits 1 to 4 pushed, CI green, `reviewer` and `security` passed                                                             | any of them fails                                                                                                                                |
| 2   | Coordinator | `check`. Also save `select jobname, schedule, active from cron.job`                                                           | a zone other than Edmonton that also changed; "may switch triggers off" is not true; more than 10 stops, or any route, listed for real companies |
| 3   | Eric        | In the evening, back up, then upgrade (see below)                                                                             | the dashboard offers nothing at or above 17.11.0.003                                                                                             |
| 4   | Coordinator | `check` straight away, and compare `cron.job` with step 2. Send Eric the counts per company and the list                      | noon UTC is not 06:00; a cron job is missing or inactive; the counts differ from step 2 by more than the visits made since                       |
| 5   | Eric        | Yes to the repair                                                                                                             | no yes                                                                                                                                           |
| 6   | Coordinator | `check` once more, then `repair`                                                                                              | the counts differ from the ones Eric saw; `repair` raises (nothing changed; after a lock timeout or a running optimizer, try once more)          |
| 7   | Coordinator | Open one repaired visit in Jobs, Calendar and Route Builder. Send Eric the listed rows                                        | a wrong time: `undo`, and report                                                                                                                 |
| 8   | Coordinator | After two working days on the corrected boards: `finish`. Note the counts and dates in the PR, merge `main` in, verify, merge | Eric has reported a wrong time                                                                                                                   |

**Backup (step 3).** The upgrade is what needs one; the repair has its own undo.

1. Database > Backups in the Supabase dashboard: there must be a daily backup from the last 24 hours. The Free plan has none.
2. A dump taken just before the upgrade, which works on any plan and doesn't depend on Supabase restoring an older version's backup. From a linked checkout, with the password typed at the prompt: `supabase db dump --remote -f schema.sql`, then `supabase db dump --remote --data-only --use-copy -f data.sql`. Keep the files outside the repo: they hold customer data. Stored photos are not in either backup; the upgrade doesn't change them.

The project is offline during the upgrade. If the upgrade fails, Supabase brings the old database back.

**Expected counts**: left out, because this repo is public. Take them fresh with `check`; Eric has the 2026-12-21 numbers. An edited no-show or an edited skipped visit moves from the late rows to the list. Stops have not been counted.

### Acceptance criteria

1. After `repair`, `check` shows no `late` row, and only the listed rows are left to look at.
2. Only the six time columns changed, each by exactly one hour.
3. A visit booked for 08:00 shows 08:00 in Jobs, Calendar and Route Builder.
4. After `finish`, `private.alberta_time_undo` is gone.

## Commits

1. `Add the plan for repairing Alberta times` (main agent).
2. `Add the Alberta time repair script` (implementer): the script, moved out of this plan.
3. `Pin current zone data and test Alberta's winter offset` (implementer): `devenv.nix` and both tests.
4. `Document zone data and archive the plan` (implementer): the README bullet, status `implemented`, and the move to `docs/plans/archive/alberta-time.md`, so the review covers the move. The hosted run is recorded in the PR description, not here.

## Unhappy paths

- **Run before the upgrade**: raises, nothing changes.
- **Someone is saving a visit**: waits up to 5 seconds, then gives up with nothing changed.
- **`repair` run twice**: the second run raises "already repaired". After `finish` it finds 0 rows.
- **Rows changed between `repair` and `undo`**: `undo` skips each row whose times are no longer the repaired ones, and reports how many.
- **A late visit is moved after the upgrade, before the repair**: listed, in winter or summer.
- **The publishing cron runs meanwhile**: it waits for the lock. Rows it makes after the upgrade are right.
- **A wrong time turns up after `finish`**: it is fixed by hand in Jobs, since the undo list is gone.

## Out of scope

- Vancouver and Winnipeg rows, unless step 2 finds such a company.
- A warning when zone data goes stale again. The two tests cover CI and devenv, not the hosted database.
- Route Builder showing times in the device's zone, and UTC dates from `slice(0, 10)`: separate bugs.

## Dependencies not to add

- Any date library or npm zone-data package.

## Verify command

```
devenv shell -- sh -c '
  export PATH="<folder with Supabase CLI 3.6.0>:$PATH"
  unset VITE_SUPABASE_URL VITE_SUPABASE_PUBLISHABLE_KEY SUPABASE_SERVICE_ROLE_KEY
  pnpm exec tsc --noEmit && pnpm lint && pnpm check &&
  LD_LIBRARY_PATH="$PLAYWRIGHT_LIBS" pnpm exec vitest run &&
  pnpm db:test'
```

Supabase CLI 3.6.0 is what CI pins (devenv's 2.111.0 rejects `config.toml`). `PLAYWRIGHT_LIBS` is the library path Chromium needs on NixOS; leave that part out elsewhere. `pnpm db:test` resets the local stack, so only the agent that owns it runs this.

## Verification

Done while planning, on throwaway containers since removed. Postgres 17.6.1.156 has the same old rules as the hosted project: all 30 migrations, `supabase/seed.sql` and about 60 test cases were written there, then copied to 17.12.0.006. The script tested is the block above.

- `check` gave the same classes on both versions. All 1,457 winter demo visits, 300 routes and 1,436 stops were `late`. Nothing in Toronto, Regina or Denver was listed.
- `repair` changed 3,238 rows (1,477 visits, 314 routes, 1,447 stops). Against a full snapshot only their time columns differed; every repaired visit read its job's time.
- Cases that shifted: a visit inserted as an exception; an unedited no-show; a cancelled visit; the other stops of a published optimized route with one corrected stop; an optimized route with no windows and a 06:00 crew; a first drive of 75 minutes; windows across midnight and on 2026-11-01, 2027-03-14 and in 2029.
- Cases listed and left alone: an edited no-show; cancelled visits edited to 09:00 and to 10:30; stops re-timed by Jobs' "Optimize route"; a stop locked after the optimizer ran; optimizer stops at and after a window that was already right.
- A second `repair` was refused. After `finish` it changed 0 rows.
- `undo` after a visit was moved, a route optimized again, a stop re-timed and a stop deleted: those kept their new values, and every other row returned to the snapshot exactly.
- Moving a published run worked after the repair.
- `repair` refused on 17.6.1.156 and during an optimizer run, gave up on a held lock, and rolled back whole when an extra trigger made its own check fail. It also worked as one query string, the way `execute_sql` sends it.
- `anon`, `authenticated` and `service_role` can't read the undo table.
- The pgTAP assertion passes on 17.12.0.006 and fails on 17.6.1.156. The verify command, without `pnpm db:test`, passed with the devenv change and the new Node test (1,402 tests).

Still to do in the build: the verify command with `pnpm db:test`, and steps 2 to 8 of the hosted run.

## Scope-change log

_None._
