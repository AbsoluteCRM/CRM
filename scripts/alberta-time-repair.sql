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
-- Only a visit or route whose old and new readings differ can be late. Shifted, it
-- holds the new one, so it can't be late again, and nor can a stop that follows it.
-- It works from fixed rules, so it answers the same before and after the upgrade.
-- One company's odd row must not stop the others: dates from 2200 on are left out
-- and counted, and times are never moved or subtracted before their range is known.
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
    where r.route_date >= date '2026-11-01' and r.route_date < date '2200-01-01'
  ), booked as (
    select v.*, j.visit_duration_minutes, j.window_minutes, v.scheduled_date + j.window_start as wall
    from public.visits v
    join public.organizations g on g.id = v.organization_id and g.timezone = 'America/Edmonton'
    join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
    where v.scheduled_date >= date '2026-11-01' and v.scheduled_date < date '2200-01-01' and v.window_start is not null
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
          and extract(epoch from b.window_end) - extract(epoch from b.window_start) = b.window_minutes * 60
          and not exists (select 1 from stops s where s.organization_id = b.organization_id
            and s.visit_id = b.id and not s.as_inserted and not s.by_optimizer)) as as_closed
    from booked b
  ), visits as (
    select d.*, case
      when d.window_start = d.right_at and d.as_made then 'right'
      when d.window_start = d.stale_at and d.stale_at <> d.right_at and (d.as_made or d.as_closed) then 'late'
      -- Copied from a winter visit that was right, which the old rules read an hour early.
      when d.stale_at = d.right_at and d.window_start = d.right_at - interval '1 hour' then 'early'
      when d.window_start = d.right_at + interval '1 hour' or (d.as_made and d.stale_at <> d.right_at) or d.wall is null then 'review'
      else 'edited' end as class
    from dated d
  ), routes as (
    select r.*, w.right_at, w.stale_at, case
      -- Where both readings agree there is no hour to repair. Not caught: on a clock-change
      -- day, a crew start moved across 02:00 since the route was made.
      when r.planned_start = w.right_at or w.stale_at = w.right_at then 'right'
      when r.planned_start = w.stale_at then 'late'
      else 'review' end as class
    from public.routes r
    join public.organizations g on g.id = r.organization_id and g.timezone = 'America/Edmonton'
    join public.crews c on c.organization_id = r.organization_id and c.id = r.crew_id
    cross join lateral (select
      ((r.route_date + c.default_start_time) at time zone 'UTC') + interval '6 hours' as right_at,
      (r.route_date + c.default_start_time) at time zone 'MST7MDT,M3.2.0,M11.1.0' as stale_at) w
    where r.route_date >= date '2026-11-01' and r.route_date < date '2200-01-01' and r.planned_start is not null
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
          and s.planned_arrival >= '2026-01-01Z' and s.planned_arrival < '2201-01-01Z'
          and (v.window_start is null or extract(epoch from s.planned_arrival)
            >= extract(epoch from v.window_start) + case when v.class = 'late' then 0 else 3600 end)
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
  from routes r where r.stale_at <> r.right_at
  union all
  select c.organization_id, 'route_stops', c.id, c.route_status::text, c.route_date, c.class,
    c.planned_arrival, c.planned_departure, c.planned_departure is not null, c.updated_at, null, null
  from classed c where c.route_class in ('late', 'review') or c.visit_class in ('late', 'review')
$$;

-- A time as people in Alberta read it: UTC-6 on every date listed here.
create or replace function pg_temp.alberta_shows(t timestamptz, format text) returns text
language sql stable set search_path = '' as $$
  select case when t is null then 'no time'
    when t >= '1900-01-01Z' and t < '2300-01-01Z' then to_char(t at time zone interval '-06:00', format)
    else 'an impossible time' end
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
  still_late bigint;
  first_rows text;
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

    -- Its result would be counted from the old times. Other companies don't matter.
    if exists (select 1 from public.optimization_runs o where o.status in ('queued', 'running')
      and o.created_at > now() - interval '1 hour'
      and exists (select 1 from private.alberta_time_undo u where u.organization_id = o.organization_id)) then
      raise exception 'a route optimization is running: wait for it, then run this again';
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
      with bad as (
        select 'wrong' as why, u.organization_id, u.table_name, u.row_id
        from private.alberta_time_undo u
        left join public.visits v on u.table_name = 'visits' and v.id = u.row_id
        left join public.routes r on u.table_name = 'routes' and r.id = u.row_id
        left join public.route_stops s on u.table_name = 'route_stops' and s.id = u.row_id
        where coalesce(v.window_start, r.planned_start, s.planned_arrival)
            is distinct from u.old_start - case when u.shifted then interval '1 hour' else interval '0' end
          or coalesce(v.window_end, r.planned_end, s.planned_departure)
            is distinct from u.old_end - case when u.end_shifted then interval '1 hour' else interval '0' end
          or coalesce(v.updated_at, r.updated_at, s.updated_at) is distinct from u.old_updated_at
          or v.is_exception is distinct from u.old_is_exception
        union all
        select 'still late', r.organization_id, r.table_name, r.row_id from pg_temp.alberta_rows() r where r.class = 'late'
      ), numbered as (
        select b.*, left(o.name, 80) as company, row_number() over (order by b.why, o.name, b.table_name, b.row_id) as k
        from bad b left join public.organizations o on o.id = b.organization_id
      )
      select count(*) filter (where why = 'wrong'), count(*) filter (where why = 'still late'),
        string_agg(concat(why, ': ', table_name, ' ', row_id, ' (', company, ')'), '; ' order by k) filter (where k <= 10)
      into n, still_late, first_rows from numbered;
      if n + still_late > 0 or changed <> listed then
        raise exception 'check failed, nothing changed: % listed, % changed, % wrong, % still late. First 10: %',
          listed, changed, n, still_late, coalesce(first_rows, 'none');
      end if;
    end if;
    insert into alberta_report (section, item, n, note) values
      ('result', step, changed, listed || ' rows listed, ' || listed - changed || ' changed since and left alone');

    -- What people did between the repair and the undo.
    if step = 'undo' then
      insert into alberta_report (section, company, item, day, status, note, row_id)
      select 'saved since', left(o.name, 80), x.item, x.day, x.status, x.now_shows || ', ' ||
        case when not u.shifted then 'never repaired' when m.row_id is null then 'left alone' else 'put back' end, u.row_id
      from private.alberta_time_undo u
      join public.organizations o on o.id = u.organization_id
      left join alberta_moved m on m.table_name = u.table_name and m.row_id = u.row_id
      cross join lateral (
        select 'visit ' || j.number as item, v.scheduled_date as day, v.status::text as status,
          'shows ' || pg_temp.alberta_shows(v.window_start, 'HH24:MI') as now_shows, v.updated_at
        from public.visits v join public.jobs j on j.id = v.job_id
        where u.table_name = 'visits' and v.id = u.row_id
        union all
        select 'route ' || left(c.name, 80), r.route_date, r.status::text,
          'starts ' || pg_temp.alberta_shows(r.planned_start, 'HH24:MI'), r.updated_at
        from public.routes r join public.crews c on c.id = r.crew_id
        where u.table_name = 'routes' and r.id = u.row_id
        union all
        select 'route ' || left(c.name, 80) || ', stop ' || s.sequence, r.route_date, r.status::text,
          'arrival shows ' || pg_temp.alberta_shows(s.planned_arrival, 'HH24:MI'), s.updated_at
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
    ('optimizer runs under way, all companies (0: none can block)', (select count(*)::text from public.optimization_runs
      where status in ('queued', 'running') and created_at > now() - interval '1 hour')),
    ('as-needed visits on the list: saved since they were made, so not repaired', (select count(*)::text
      from pg_temp.alberta_rows() r join public.visits v on v.id = r.row_id
      where r.table_name = 'visits' and r.class in ('review', 'edited') and v.standing_service_date is not null)),
    ('undo table exists', has_undo::text)) x(item, note);

  insert into alberta_report (section, company, item, status, class, n, note)
  select 'count', left(o.name, 80), r.table_name, r.status, r.class, count(*), min(r.day) || ' to ' || max(r.day)
  from pg_temp.alberta_rows() r join public.organizations o on o.id = r.organization_id
  group by 1, 2, 3, 4, 5 order by 2, 3, 5, 4;

  insert into alberta_report (section, company, item, class, n, note)
  select 'count', left(o.name, 80), x.item, 'outside', count(*), 'dated 2200 or later, not looked at'
  from (select v.organization_id, 'visits' as item from public.visits v
      where v.scheduled_date >= date '2200-01-01' and v.window_start is not null
    union all
    select r.organization_id, 'routes' from public.routes r
      where r.route_date >= date '2200-01-01' and r.planned_start is not null
    union all
    select s.organization_id, 'route_stops' from public.route_stops s
      join public.routes r on r.organization_id = s.organization_id and r.id = s.route_id
      where r.route_date >= date '2200-01-01' and s.planned_arrival is not null) x
  join public.organizations o on o.id = x.organization_id and o.timezone = 'America/Edmonton'
  group by 2, 3 order by 2, 3;

  -- Before the repair: a route older than its crew's last edit can read right
  -- only because the crew's start time was moved an hour later since.
  if step = 'check' and not has_undo then
    insert into alberta_report (section, company, item, n, note, row_id)
    select 'crew edited', left(o.name, 80), left(c.name, 80), count(*), 'crew starts ' || to_char(c.default_start_time, 'HH24:MI')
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
  select 'look at', left(o.name, 80), 'visit ' || j.number, v.scheduled_date, v.status::text,
    'shows ' || pg_temp.alberta_shows(v.window_start, 'HH24:MI') || ', job says ' || coalesce(to_char(j.window_start, 'HH24:MI'), 'no time')
      || ', last saved ' || pg_temp.alberta_shows(v.updated_at, 'YYYY-MM-DD'), v.id
  from alberta_listed l join public.visits v on v.id = l.row_id
  join public.jobs j on j.id = v.job_id join public.organizations o on o.id = v.organization_id
  where l.table_name = 'visits'
  union all
  select 'look at', left(o.name, 80), 'route ' || left(c.name, 80), r.route_date, r.status::text,
    'starts ' || pg_temp.alberta_shows(r.planned_start, 'HH24:MI') || ', crew starts ' || to_char(c.default_start_time, 'HH24:MI'), r.id
  from alberta_listed l join public.routes r on r.id = l.row_id
  join public.crews c on c.id = r.crew_id join public.organizations o on o.id = r.organization_id
  where l.table_name = 'routes'
  union all
  select 'look at', left(o.name, 80), 'route ' || left(c.name, 80) || ', stop ' || s.sequence || ', visit ' || j.number, r.route_date, r.status::text,
    'arrival shows ' || pg_temp.alberta_shows(s.planned_arrival, 'YYYY-MM-DD HH24:MI:SS-06')
      || case when v.window_start is null then ', no window' else ', window opens ' || pg_temp.alberta_shows(v.window_start, 'HH24:MI') end, s.id
  from alberta_listed l join public.route_stops s on s.id = l.row_id
  join public.routes r on r.id = s.route_id join public.crews c on c.id = r.crew_id
  join public.visits v on v.id = s.visit_id join public.jobs j on j.id = v.job_id
  join public.organizations o on o.id = s.organization_id
  where l.table_name = 'route_stops'
  order by 2, 4, 3;
end;
$$;

select section, company, item, day, status, class, n, note, row_id from alberta_report order by line;
