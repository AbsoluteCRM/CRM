-- Routing: optimizer runs, per-crew daily routes, the day's roster, and
-- ordered stops. See docs/database/tables/crews-routing.md and ADR 0006.
--
-- RLS: office staff only. Workers see their published routes through
-- worker_* RPCs (ADR 0011).

create type public.route_status as enum ('draft', 'optimized', 'published', 'in_progress', 'completed');
create type public.optimization_status as enum ('queued', 'running', 'succeeded', 'failed');

------------------------------------------------------------------------------
-- optimization_runs (+ payloads, service role only)
------------------------------------------------------------------------------

create table public.optimization_runs (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  route_date date not null,
  status public.optimization_status not null default 'queued',
  provider text not null,
  requested_by uuid default auth.uid() references auth.users (id) on delete set null,
  crew_ids uuid[] not null default '{}',
  unassigned_visit_ids uuid[] not null default '{}',
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);

comment on column public.optimization_runs.crew_ids is
  'Snapshot of the crews sent to the solver (a log, not a relationship).';

create index optimization_runs_org_date_idx on public.optimization_runs (organization_id, route_date desc);
create index optimization_runs_requested_by_idx on public.optimization_runs (requested_by);

-- One active (queued or running) run per organization and date.
create unique index optimization_runs_one_active_idx
  on public.optimization_runs (organization_id, route_date)
  where status in ('queued', 'running');

create trigger set_updated_at
  before update on public.optimization_runs
  for each row execute function extensions.moddatetime(updated_at);

-- Office staff request runs. The optimizer (service role) writes progress,
-- results, and errors.
grant insert (organization_id, route_date, provider, crew_ids) on public.optimization_runs to authenticated;

-- Raw solver request and response. A separate table (not revoked columns)
-- so `select *` on optimization_runs keeps working for staff. Service role
-- only.
create table public.optimization_run_payloads (
  organization_id uuid not null,
  run_id uuid not null,
  request jsonb,
  response jsonb,
  primary key (organization_id, run_id),
  foreign key (organization_id, run_id)
    references public.optimization_runs (organization_id, id) on delete cascade
);

revoke all on public.optimization_run_payloads from authenticated;

------------------------------------------------------------------------------
-- routes
------------------------------------------------------------------------------

create table public.routes (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  crew_id uuid not null,
  route_date date not null,
  status public.route_status not null default 'draft',
  start_location extensions.geography(point, 4326),
  end_location extensions.geography(point, 4326),
  planned_start timestamptz,
  planned_end timestamptz,
  total_distance_m integer check (total_distance_m >= 0),
  total_duration_s integer check (total_duration_s >= 0),
  polyline text,
  optimization_run_id uuid,
  optimized_stop_count integer check (optimized_stop_count >= 0),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, crew_id, route_date),
  -- FK target that carries the date to route_members.
  unique (organization_id, id, route_date),
  foreign key (organization_id, crew_id)
    references public.crews (organization_id, id) on delete restrict,
  foreign key (organization_id, optimization_run_id)
    references public.optimization_runs (organization_id, id) on delete set null (optimization_run_id),
  check (planned_end is null or planned_end >= planned_start)
);

create index routes_org_date_idx on public.routes (organization_id, route_date);
create index routes_optimization_run_idx on public.routes (organization_id, optimization_run_id);

comment on column public.routes.optimized_stop_count is
  'Stops placed by the last optimization. Written only by apply_optimization_results; a different count later means the route was edited.';

create trigger set_updated_at
  before update on public.routes
  for each row execute function extensions.moddatetime(updated_at);

-- crew_id and route_date are fixed: build a new route instead of moving one.
grant insert (organization_id, crew_id, route_date, status, start_location, end_location,
              planned_start, planned_end, optimization_run_id)
  on public.routes to authenticated;
grant update (status, start_location, end_location, planned_start, planned_end, total_distance_m,
              total_duration_s, polyline, optimization_run_id)
  on public.routes to authenticated;

-- before insert: copies depots and start time from the crew (start time in
-- org-local time).
create function private.route_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.crews;
  tz text;
begin
  select * into c from public.crews where organization_id = new.organization_id and id = new.crew_id;
  select timezone into tz from public.organizations where id = new.organization_id;
  new.start_location := coalesce(new.start_location, c.default_start_location);
  new.end_location := coalesce(new.end_location, c.default_end_location, c.default_start_location);
  new.planned_start := coalesce(new.planned_start, (new.route_date + c.default_start_time) at time zone tz);
  return new;
end;
$$;

create trigger set_defaults
  before insert on public.routes
  for each row execute function private.route_defaults();

-- before update of status: stamps published_at.
create function private.route_status_changed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and old.status is distinct from 'published' then
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end;
$$;

create trigger status_changed
  before update of status on public.routes
  for each row execute function private.route_status_changed();

------------------------------------------------------------------------------
-- route_members (that day's actual roster)
------------------------------------------------------------------------------

create table public.route_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  route_id uuid not null,
  member_id uuid not null,
  route_date date not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, route_id, member_id),
  -- A member is on at most one route per day. A real constraint, so two
  -- concurrent bookings can't both pass.
  unique (organization_id, member_id, route_date),
  foreign key (organization_id, route_id, route_date)
    references public.routes (organization_id, id, route_date) on delete cascade,
  foreign key (organization_id, member_id)
    references public.organization_members (organization_id, id) on delete cascade
);

-- before insert: route_date is copied from the route (the FK proves it).
create function private.route_member_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select route_date into new.route_date from public.routes
  where organization_id = new.organization_id and id = new.route_id;
  return new;
end;
$$;

create trigger set_defaults
  before insert on public.route_members
  for each row execute function private.route_member_defaults();

grant insert (organization_id, route_id, member_id) on public.route_members to authenticated;

-- after insert on routes: seeds the roster from the crew's active members.
-- Members already booked elsewhere that day are skipped.
create function private.route_seed_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.route_members (organization_id, route_id, member_id, route_date)
  select cm.organization_id, new.id, cm.member_id, new.route_date
  from public.crew_members cm
  join public.organization_members m on m.organization_id = cm.organization_id and m.id = cm.member_id
  where cm.organization_id = new.organization_id and cm.crew_id = new.crew_id
    and m.status = 'active'
  on conflict (organization_id, member_id, route_date) do nothing;
  return null;
end;
$$;

create trigger seed_members
  after insert on public.routes
  for each row execute function private.route_seed_members();

------------------------------------------------------------------------------
-- route_stops (a stop IS the visit's crew assignment)
------------------------------------------------------------------------------

create table public.route_stops (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  route_id uuid not null,
  visit_id uuid not null,
  sequence integer not null check (sequence > 0),
  planned_arrival timestamptz,
  planned_departure timestamptz,
  travel_distance_m integer check (travel_distance_m >= 0),
  travel_duration_s integer check (travel_duration_s >= 0),
  is_locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, visit_id),
  constraint route_stops_sequence_key
    unique (organization_id, route_id, sequence) deferrable initially deferred,
  foreign key (organization_id, route_id)
    references public.routes (organization_id, id) on delete cascade,
  foreign key (organization_id, visit_id)
    references public.visits (organization_id, id) on delete cascade,
  check (planned_departure is null or planned_departure >= planned_arrival)
);

create trigger set_updated_at
  before update on public.route_stops
  for each row execute function extensions.moddatetime(updated_at);

grant insert (organization_id, route_id, visit_id, sequence, planned_arrival, planned_departure,
              travel_distance_m, travel_duration_s, is_locked)
  on public.route_stops to authenticated;
grant update (route_id, sequence, planned_arrival, planned_departure, travel_distance_m,
              travel_duration_s, is_locked)
  on public.route_stops to authenticated;

-- A stop's visit must be scheduled on the route's date. The visit is locked
-- on every stop write, so a concurrent reschedule can't leave the stop on a
-- route for the old date (the worst case is a retryable deadlock, 40P01).
create function private.guard_route_stop_date()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  visit_date date;
begin
  select scheduled_date into visit_date from public.visits
  where organization_id = new.organization_id and id = new.visit_id
  for no key update;

  if visit_date is distinct from
     (select route_date from public.routes where organization_id = new.organization_id and id = new.route_id) then
    raise exception 'a visit can only be routed on its scheduled date' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger guard_date
  before insert or update of visit_id, route_id on public.route_stops
  for each row execute function private.guard_route_stop_date();

-- after update of scheduled_date on visits: a rescheduled visit leaves its
-- old route. The correlated NOT EXISTS lets a READ COMMITTED re-check see a
-- stop that was just moved.
create function private.visit_rescheduled_unroute()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.route_stops rs
  where rs.organization_id = new.organization_id and rs.visit_id = new.id
    and not exists (
      select 1 from public.routes r
      where r.organization_id = rs.organization_id and r.id = rs.route_id
        and r.route_date is not distinct from new.scheduled_date);
  return null;
end;
$$;

create trigger unroute_on_reschedule
  after update of scheduled_date on public.visits
  for each row when (new.scheduled_date is distinct from old.scheduled_date)
  execute function private.visit_rescheduled_unroute();

------------------------------------------------------------------------------
-- reset_job_schedule
------------------------------------------------------------------------------

-- Deletes future generated visits that nobody has touched (and that aren't
-- on a route), so they can be regenerated after the rule changes. Rewinds
-- the watermark. security definer with the same office-role check as
-- generate_visits; a null auth.uid() is trusted server code.
create function public.reset_job_schedule(p_job_id uuid, p_from date default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.jobs;
  from_date date;
  n integer;
begin
  select * into j from public.jobs where id = p_job_id for update;
  if not found then
    raise exception 'job not found' using errcode = 'P0002';
  end if;
  if (select auth.uid()) is not null
     and not private.has_org_role(j.organization_id, '{owner,admin,dispatcher}') then
    raise exception 'job not found' using errcode = 'P0002';
  end if;

  select coalesce(p_from, (now() at time zone o.timezone)::date) into from_date
  from public.organizations o where o.id = j.organization_id;

  delete from public.visits v
  where v.organization_id = j.organization_id and v.job_id = j.id
    and v.occurrence_date is not null
    and not v.is_exception
    and v.status = 'scheduled'
    and v.scheduled_date >= from_date
    and not exists (
      select 1 from public.route_stops rs
      where rs.organization_id = v.organization_id and rs.visit_id = v.id
    );
  get diagnostics n = row_count;

  update public.jobs
  set generated_through = least(generated_through, from_date - 1)
  where organization_id = j.organization_id and id = j.id;

  return n;
end;
$$;

revoke execute on function public.reset_job_schedule(uuid, date) from public, anon;
grant execute on function public.reset_job_schedule(uuid, date) to authenticated, service_role;

------------------------------------------------------------------------------
-- Row level security (office staff)
------------------------------------------------------------------------------

alter table public.optimization_runs enable row level security;
alter table public.optimization_run_payloads enable row level security;
alter table public.routes enable row level security;
alter table public.route_members enable row level security;
alter table public.route_stops enable row level security;

-- optimization_run_payloads: no policies (service role only).

create policy "Office staff can view optimization runs"
  on public.optimization_runs for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can start optimization runs"
  on public.optimization_runs for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

create policy "Office staff can view routes"
  on public.routes for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can add routes"
  on public.routes for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can update routes"
  on public.routes for update to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))))
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can delete routes"
  on public.routes for delete to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

create policy "Office staff can view route members"
  on public.route_members for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can add route members"
  on public.route_members for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can remove route members"
  on public.route_members for delete to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

create policy "Office staff can view route stops"
  on public.route_stops for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can add route stops"
  on public.route_stops for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can update route stops"
  on public.route_stops for update to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))))
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can delete route stops"
  on public.route_stops for delete to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

------------------------------------------------------------------------------
-- Optimizer runs name only their own organization's crews and visits
------------------------------------------------------------------------------

create function private.validate_optimization_run_refs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select unnest(new.crew_ids)
    except
    select id from public.crews where organization_id = new.organization_id
  ) then
    raise exception 'crew_ids names a crew outside this organization' using errcode = '23503';
  end if;
  if exists (
    select unnest(new.unassigned_visit_ids)
    except
    select id from public.visits where organization_id = new.organization_id
  ) then
    raise exception 'unassigned_visit_ids names a visit outside this organization' using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger validate_refs
  before insert or update of crew_ids, unassigned_visit_ids on public.optimization_runs
  for each row execute function private.validate_optimization_run_refs();

------------------------------------------------------------------------------
-- Crew lifecycle: disable (inactive, stays on the board), archive (hidden,
-- restorable) and permanent delete. A worker's own history lives on
-- visit_time_entries, shifts and the visits they completed, not on the crew,
-- so deleting a crew keeps it. See docs/database/tables/crews-routing.md.
------------------------------------------------------------------------------

-- before insert on routes: disabled and archived crews can't take new work.
create function private.guard_route_crew_active()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.crews
    where organization_id = new.organization_id and id = new.crew_id
      and (disabled_at is not null or archived_at is not null)
  ) then
    raise exception 'this crew is inactive' using errcode = '55000';
  end if;
  return new;
end;
$$;

create trigger guard_crew_active
  before insert on public.routes
  for each row execute function private.guard_route_crew_active();

-- What a crew has done, so the app can recommend disabling or archiving over
-- deleting. Runs as the caller: routes and visits are office-staff only.
create function public.crew_history(p_crew_id uuid)
returns table (past_routes integer, upcoming_routes integer, completed_visits integer, last_route_date date)
language sql
stable
security invoker
set search_path = ''
as $$
  with today as (
    select (now() at time zone o.timezone)::date as d
    from public.crews c join public.organizations o on o.id = c.organization_id
    where c.id = p_crew_id
  )
  select
    (select count(*)::integer from public.routes r, today
       where r.crew_id = p_crew_id and r.route_date < today.d),
    (select count(*)::integer from public.routes r, today
       where r.crew_id = p_crew_id and r.route_date >= today.d),
    (select count(distinct v.id)::integer
       from public.routes r
       join public.route_stops rs on rs.organization_id = r.organization_id and rs.route_id = r.id
       join public.visits v on v.organization_id = rs.organization_id and v.id = rs.visit_id
       where r.crew_id = p_crew_id and v.status = 'completed'),
    (select max(r.route_date) from public.routes r, today
       where r.crew_id = p_crew_id and r.route_date < today.d);
$$;

-- Owners and admins delete a crew for good, with its routes. Route stops go
-- with the routes (their visits become unrouted); shifts keep their hours and
-- lose only the route link; visit time entries and completed visits stay.
-- Returns how many routes were removed.
create function public.delete_crew(p_crew_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  org uuid;
  removed integer;
begin
  select organization_id into org from public.crews where id = p_crew_id for update;
  if org is null or not private.has_org_role(org, '{owner,admin}') then
    raise exception 'crew not found' using errcode = 'P0002';
  end if;

  delete from public.routes where organization_id = org and crew_id = p_crew_id;
  get diagnostics removed = row_count;
  delete from public.crews where organization_id = org and id = p_crew_id;
  return removed;
end;
$$;

revoke execute on function public.crew_history(uuid) from public, anon;
revoke execute on function public.delete_crew(uuid) from public, anon;
grant execute on function public.crew_history(uuid) to authenticated;
grant execute on function public.delete_crew(uuid) to authenticated;

------------------------------------------------------------------------------
-- Route Builder writes. Each function is one transaction, runs as the caller
-- (security invoker, so the office-staff RLS on routes and route_stops
-- decides access), and locks the route row first so edits to one route
-- serialize. See docs/database/tables/crews-routing.md and ADR 0009.
--
-- Rules shared by the functions:
--   * a route that is not found (or is another org's) raises P0002;
--   * only draft and optimized routes can change; a published, in-progress
--     or completed route raises 55000;
--   * stop sequence is deferrable initially deferred, so renumbering needs no
--     temporary values, and the guard triggers still run on every stop write.

------------------------------------------------------------------------------
-- create_route
------------------------------------------------------------------------------

-- A draft route for a crew on a date. The triggers copy depots and the start
-- time from the crew and seed the day's roster.
create function public.create_route(p_organization_id uuid, p_route_date date, p_crew_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_archived timestamptz;
  v_id uuid;
begin
  select archived_at into v_archived from public.crews
  where organization_id = p_organization_id and id = p_crew_id;
  if not found or v_archived is not null then
    raise exception 'crew not found' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.routes
    where organization_id = p_organization_id and crew_id = p_crew_id and route_date = p_route_date
  ) then
    raise exception 'that crew already has a route on this date' using errcode = '23505';
  end if;

  insert into public.routes (organization_id, crew_id, route_date)
  values (p_organization_id, p_crew_id, p_route_date)
  returning id into v_id;
  return v_id;
end;
$$;

------------------------------------------------------------------------------
-- change_route_crew
------------------------------------------------------------------------------

-- routes.crew_id is fixed ("build a new route instead"), so a crew change
-- builds a route for the new crew, re-points the stops, and deletes the old
-- route. The old roster goes first so the seed trigger can place anyone who
-- was on it. Returns the new route's id (the same id when the crew is
-- unchanged). Planned times and travel are cleared: they belonged to the
-- old crew's day.
create function public.change_route_crew(p_organization_id uuid, p_route_id uuid, p_crew_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.routes;
  v_archived timestamptz;
  v_new uuid;
begin
  select * into r from public.routes
  where organization_id = p_organization_id and id = p_route_id
  for update;
  if not found then
    raise exception 'route not found' using errcode = 'P0002';
  end if;
  if r.status not in ('draft', 'optimized') then
    raise exception 'only a draft or optimized route can be changed' using errcode = '55000';
  end if;
  if r.crew_id = p_crew_id then
    return r.id;
  end if;

  select archived_at into v_archived from public.crews
  where organization_id = p_organization_id and id = p_crew_id;
  if not found or v_archived is not null then
    raise exception 'crew not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.routes
    where organization_id = p_organization_id and crew_id = p_crew_id and route_date = r.route_date
  ) then
    raise exception 'that crew already has a route on this date' using errcode = '23505';
  end if;

  delete from public.route_members
  where organization_id = p_organization_id and route_id = r.id;

  insert into public.routes (organization_id, crew_id, route_date, status)
  values (p_organization_id, p_crew_id, r.route_date, r.status)
  returning id into v_new;

  update public.route_stops
  set route_id = v_new,
      planned_arrival = null, planned_departure = null,
      travel_distance_m = null, travel_duration_s = null
  where organization_id = p_organization_id and route_id = r.id;

  delete from public.routes where organization_id = p_organization_id and id = r.id;
  return v_new;
end;
$$;

------------------------------------------------------------------------------
-- add_route_stop
------------------------------------------------------------------------------

-- Puts a scheduled, unrouted visit on a route at p_position (1-based,
-- clamped; null = last) and shifts later stops down. The date guard trigger
-- rejects a visit whose scheduled_date differs from the route's date (23514).
-- Returns the stop id. A published route takes new stops only at the end,
-- without renumbering: it can have gaps after a visit is rescheduled.
create function public.add_route_stop(
  p_organization_id uuid, p_route_id uuid, p_visit_id uuid, p_position integer default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status public.route_status;
  v_visit_status public.visit_status;
  v_count integer;
  v_pos integer;
  v_id uuid;
begin
  select status into v_status from public.routes
  where organization_id = p_organization_id and id = p_route_id
  for update;
  if not found then
    raise exception 'route not found' using errcode = 'P0002';
  end if;
  if v_status not in ('draft', 'optimized', 'published') then
    raise exception 'stops can only be added to a draft, optimized or published route' using errcode = '55000';
  end if;

  select status into v_visit_status from public.visits
  where organization_id = p_organization_id and id = p_visit_id
  for no key update;
  if not found then
    raise exception 'visit not found' using errcode = 'P0002';
  end if;
  if v_visit_status <> 'scheduled' then
    raise exception 'only a scheduled visit can be routed' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.route_stops
    where organization_id = p_organization_id and visit_id = p_visit_id
  ) then
    raise exception 'that visit is already on a route' using errcode = '23505';
  end if;

  if v_status = 'published' then
    -- Published routes can have gaps after a visit is rescheduled.
    -- Append without changing the sequence of any existing stop.
    select coalesce(max(sequence), 0) + 1 into v_pos from public.route_stops
    where organization_id = p_organization_id and route_id = p_route_id;
  else
    select count(*) into v_count from public.route_stops
    where organization_id = p_organization_id and route_id = p_route_id;
    v_pos := least(greatest(coalesce(p_position, v_count + 1), 1), v_count + 1);

    update public.route_stops
    set sequence = sequence + 1
    where organization_id = p_organization_id and route_id = p_route_id and sequence >= v_pos;
  end if;

  insert into public.route_stops (organization_id, route_id, visit_id, sequence)
  values (p_organization_id, p_route_id, p_visit_id, v_pos)
  returning id into v_id;
  return v_id;
end;
$$;

------------------------------------------------------------------------------
-- move_route_stop
------------------------------------------------------------------------------

-- Moves a stop to p_position (1-based, clamped) on p_to_route_id, which may
-- be its own route (a reorder). Both routes are locked in id order, so two
-- opposite moves can't deadlock on the routes. Both must be editable and on
-- the same date. The gap closes on the source and the slot opens on the
-- target; the moved stop's planned times and travel are cleared.
create function public.move_route_stop(
  p_organization_id uuid, p_stop_id uuid, p_to_route_id uuid, p_position integer
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_from uuid;
  v_old integer;
  v_from_status public.route_status;
  v_to_status public.route_status;
  v_from_date date;
  v_to_date date;
  v_count integer;
  v_pos integer;
begin
  select route_id into v_from from public.route_stops
  where organization_id = p_organization_id and id = p_stop_id;
  if not found then
    raise exception 'stop not found' using errcode = 'P0002';
  end if;

  perform 1 from public.routes
  where organization_id = p_organization_id and id in (v_from, p_to_route_id)
  order by id
  for update;

  select status, route_date into v_from_status, v_from_date from public.routes
  where organization_id = p_organization_id and id = v_from;
  select status, route_date into v_to_status, v_to_date from public.routes
  where organization_id = p_organization_id and id = p_to_route_id;
  if v_from_status is null or v_to_status is null then
    raise exception 'route not found' using errcode = 'P0002';
  end if;
  if v_from_status not in ('draft', 'optimized') or v_to_status not in ('draft', 'optimized') then
    raise exception 'only a draft or optimized route can be changed' using errcode = '55000';
  end if;
  if v_from_date <> v_to_date then
    raise exception 'a visit can only be routed on its scheduled date' using errcode = '23514';
  end if;

  -- Re-read under the routes' locks: another move may have won.
  select sequence into v_old from public.route_stops
  where organization_id = p_organization_id and id = p_stop_id and route_id = v_from
  for update;
  if not found then
    raise exception 'that stop changed; reload and try again' using errcode = '55000';
  end if;

  select count(*) into v_count from public.route_stops
  where organization_id = p_organization_id and route_id = p_to_route_id;

  if v_from = p_to_route_id then
    v_pos := least(greatest(coalesce(p_position, v_count), 1), v_count);
    if v_pos > v_old then
      update public.route_stops set sequence = sequence - 1
      where organization_id = p_organization_id and route_id = v_from
        and sequence > v_old and sequence <= v_pos;
    elsif v_pos < v_old then
      update public.route_stops set sequence = sequence + 1
      where organization_id = p_organization_id and route_id = v_from
        and sequence >= v_pos and sequence < v_old;
    end if;
    update public.route_stops
    set sequence = v_pos,
        planned_arrival = case when v_pos <> v_old then null else planned_arrival end,
        planned_departure = case when v_pos <> v_old then null else planned_departure end,
        travel_distance_m = case when v_pos <> v_old then null else travel_distance_m end,
        travel_duration_s = case when v_pos <> v_old then null else travel_duration_s end
    where organization_id = p_organization_id and id = p_stop_id;
  else
    v_pos := least(greatest(coalesce(p_position, v_count + 1), 1), v_count + 1);
    update public.route_stops set sequence = sequence - 1
    where organization_id = p_organization_id and route_id = v_from and sequence > v_old;
    update public.route_stops set sequence = sequence + 1
    where organization_id = p_organization_id and route_id = p_to_route_id and sequence >= v_pos;
    update public.route_stops
    set route_id = p_to_route_id, sequence = v_pos,
        planned_arrival = null, planned_departure = null,
        travel_distance_m = null, travel_duration_s = null
    where organization_id = p_organization_id and id = p_stop_id;
  end if;
end;
$$;

------------------------------------------------------------------------------
-- reorder_route_stops
------------------------------------------------------------------------------

-- Applies a full order: p_stop_ids must be exactly the route's stops, each
-- once (22023 otherwise). Stops whose position changed lose their planned
-- times and travel.
create function public.reorder_route_stops(p_organization_id uuid, p_route_id uuid, p_stop_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status public.route_status;
  v_count integer;
begin
  select status into v_status from public.routes
  where organization_id = p_organization_id and id = p_route_id
  for update;
  if not found then
    raise exception 'route not found' using errcode = 'P0002';
  end if;
  if v_status not in ('draft', 'optimized') then
    raise exception 'only a draft or optimized route can be changed' using errcode = '55000';
  end if;

  select count(*) into v_count from public.route_stops
  where organization_id = p_organization_id and route_id = p_route_id;

  if coalesce(cardinality(p_stop_ids), 0) <> v_count
     or (select count(distinct x) from unnest(p_stop_ids) x) <> v_count
     or exists (
       select 1 from unnest(p_stop_ids) x
       where x not in (
         select id from public.route_stops
         where organization_id = p_organization_id and route_id = p_route_id
       )
     ) then
    raise exception 'the stop list must name every stop on the route exactly once' using errcode = '22023';
  end if;

  update public.route_stops s
  set sequence = o.ord::integer,
      planned_arrival = null, planned_departure = null,
      travel_distance_m = null, travel_duration_s = null
  from unnest(p_stop_ids) with ordinality as o(id, ord)
  where s.organization_id = p_organization_id and s.route_id = p_route_id
    and s.id = o.id and s.sequence is distinct from o.ord::integer;
end;
$$;

------------------------------------------------------------------------------
-- remove_route_stop
------------------------------------------------------------------------------

-- Takes a stop off its route (the visit becomes unrouted) and closes the gap.
create function public.remove_route_stop(p_organization_id uuid, p_stop_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_route uuid;
  v_status public.route_status;
  v_seq integer;
begin
  select route_id into v_route from public.route_stops
  where organization_id = p_organization_id and id = p_stop_id;
  if not found then
    raise exception 'stop not found' using errcode = 'P0002';
  end if;

  select status into v_status from public.routes
  where organization_id = p_organization_id and id = v_route
  for update;
  if not found then
    raise exception 'route not found' using errcode = 'P0002';
  end if;
  if v_status not in ('draft', 'optimized') then
    raise exception 'only a draft or optimized route can be changed' using errcode = '55000';
  end if;

  delete from public.route_stops
  where organization_id = p_organization_id and id = p_stop_id and route_id = v_route
  returning sequence into v_seq;
  if not found then
    raise exception 'that stop changed; reload and try again' using errcode = '55000';
  end if;

  update public.route_stops set sequence = sequence - 1
  where organization_id = p_organization_id and route_id = v_route and sequence > v_seq;
end;
$$;

------------------------------------------------------------------------------
-- delete_route
------------------------------------------------------------------------------

-- Deletes a draft route that has no stops (its roster goes with it).
create function public.delete_route(p_organization_id uuid, p_route_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status public.route_status;
begin
  select status into v_status from public.routes
  where organization_id = p_organization_id and id = p_route_id
  for update;
  if not found then
    raise exception 'route not found' using errcode = 'P0002';
  end if;
  if v_status <> 'draft' then
    raise exception 'only a draft route can be deleted' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.route_stops
    where organization_id = p_organization_id and route_id = p_route_id
  ) then
    raise exception 'remove the route''s stops before deleting it' using errcode = '55000';
  end if;

  delete from public.routes where organization_id = p_organization_id and id = p_route_id;
end;
$$;

------------------------------------------------------------------------------
-- Grants: signed-in users only (RLS limits them to office staff).
------------------------------------------------------------------------------

revoke execute on function public.create_route(uuid, date, uuid) from public, anon, service_role;
revoke execute on function public.change_route_crew(uuid, uuid, uuid) from public, anon, service_role;
revoke execute on function public.add_route_stop(uuid, uuid, uuid, integer) from public, anon, service_role;
revoke execute on function public.move_route_stop(uuid, uuid, uuid, integer) from public, anon, service_role;
revoke execute on function public.reorder_route_stops(uuid, uuid, uuid[]) from public, anon, service_role;
revoke execute on function public.remove_route_stop(uuid, uuid) from public, anon, service_role;
revoke execute on function public.delete_route(uuid, uuid) from public, anon, service_role;

grant execute on function public.create_route(uuid, date, uuid) to authenticated;
grant execute on function public.change_route_crew(uuid, uuid, uuid) to authenticated;
grant execute on function public.add_route_stop(uuid, uuid, uuid, integer) to authenticated;
grant execute on function public.move_route_stop(uuid, uuid, uuid, integer) to authenticated;
grant execute on function public.reorder_route_stops(uuid, uuid, uuid[]) to authenticated;
grant execute on function public.remove_route_stop(uuid, uuid) to authenticated;
grant execute on function public.delete_route(uuid, uuid) to authenticated;

------------------------------------------------------------------------------
-- publish_route: hands a draft or optimized route with at least one stop to
-- the crew. Publishing an already published route returns it unchanged.
------------------------------------------------------------------------------

create function public.publish_route(p_organization_id uuid, p_route_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_status public.route_status;
begin
  if not private.has_org_role(p_organization_id, '{owner,admin,dispatcher}') then
    raise exception 'Route not found' using errcode = 'P0002';
  end if;

  select status into current_status from public.routes
  where organization_id = p_organization_id and id = p_route_id
  for update;
  if not found then
    raise exception 'Route not found' using errcode = 'P0002';
  end if;
  if current_status = 'published' then
    return p_route_id;
  end if;
  if current_status not in ('draft', 'optimized') then
    raise exception 'Only a draft or optimized route can be published' using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.route_stops
    where organization_id = p_organization_id and route_id = p_route_id
  ) then
    raise exception 'Add a stop before publishing this route' using errcode = '23514';
  end if;

  update public.routes set status = 'published'
  where organization_id = p_organization_id and id = p_route_id;
  return p_route_id;
end;
$$;

revoke execute on function public.publish_route(uuid, uuid) from public, anon, service_role;
grant execute on function public.publish_route(uuid, uuid) to authenticated;
