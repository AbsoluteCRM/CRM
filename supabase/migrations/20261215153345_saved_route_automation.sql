-- A one-off can wait for dispatch without a placeholder visit.
alter table public.jobs alter column start_date drop not null,
  add constraint jobs_undated_one_off check (start_date is not null or
    (kind = 'one_off' and end_date is null and generated_through is null));
drop trigger create_one_off_visit on public.jobs;
create trigger create_one_off_visit after insert on public.jobs
  for each row when (new.kind = 'one_off' and new.start_date is not null)
  execute function private.job_create_one_off_visit();
create trigger schedule_one_off_visit after update of start_date on public.jobs
  for each row when (old.start_date is null and new.start_date is not null and new.kind = 'one_off')
  execute function private.job_create_one_off_visit();

alter table public.saved_route_schedules
  add column publish_mode text not null default 'manual',
  add column lead_days integer,
  add constraint route_publish_window check (
    (publish_mode = 'manual' and lead_days is null) or
    (publish_mode = 'full' and end_date is not null and lead_days is null) or
    (publish_mode = 'rolling' and lead_days is not null and lead_days between 0 and 365));

create table private.route_cursors (
  organization_id uuid not null, saved_route_id uuid not null, next_day date not null,
  wake_at timestamptz not null default now(),
  primary key (organization_id,saved_route_id),
  foreign key (organization_id,saved_route_id) references public.saved_route_schedules on delete cascade
);
alter table private.route_cursors enable row level security;
create index route_cursor_wake on private.route_cursors(wake_at);
create table public.saved_route_runs (
  organization_id uuid not null, saved_route_id uuid not null, occurrence_date date not null,
  deployment_date date not null, revision integer not null,
  state text not null default 'pending' check (state in ('pending','held','published','empty','failed')),
  reason text, attempts integer not null default 0, retry_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id,saved_route_id,occurrence_date),
  foreign key (organization_id,saved_route_id) references public.saved_routes(organization_id,id) on delete cascade
);
create index saved_run_pending on public.saved_route_runs(retry_at) where state='pending';
create index saved_run_month on public.saved_route_runs(organization_id,deployment_date);
alter table public.saved_route_runs enable row level security;
revoke all on public.saved_route_runs, private.route_cursors from public,anon,authenticated,service_role;
grant select on public.saved_route_runs to authenticated;
create policy office_read on public.saved_route_runs for select to authenticated
  using (private.has_org_role(organization_id,'{owner,admin,dispatcher}'));

create function private.refresh_route_queue(p_org uuid,p_id uuid) returns void
language plpgsql set search_path='' as $$
declare s public.saved_route_schedules; today date; rev int;
begin
  delete from private.route_cursors where organization_id=p_org and saved_route_id=p_id;
  delete from public.saved_route_runs where organization_id=p_org and saved_route_id=p_id and state <> 'published';
  select revision,(now() at time zone o.timezone)::date into rev,today from public.saved_routes d
    join public.organizations o on o.id=d.organization_id
    where d.organization_id=p_org and d.id=p_id and d.archived_at is null;
  if not found then return; end if;
  select * into s from public.saved_route_schedules where organization_id=p_org and saved_route_id=p_id;
  if not found or s.publish_mode='manual' then return; end if;
  insert into private.route_cursors(organization_id,saved_route_id,next_day)
    values(p_org,p_id,greatest(today,s.start_date));
end;
$$;
revoke all on function private.refresh_route_queue(uuid,uuid) from public,anon,authenticated,service_role;

-- At most 61 days separate consecutive matching monthly dates (31st).
-- Compare neighbours outside the publication window too, so lead time cannot
-- change which run owns a suggested date.
create function private.route_sources(s public.saved_route_schedules, anchor date,
  rule text, first_day date, last_day date) returns date[]
language sql stable set search_path='' as $$
  with runs as (
    select anchor+i as day from generate_series(-62,62) i
    where private.saved_route_matches(s,anchor+i)
      and anchor+i between first_day and coalesce(last_day,'infinity'::date)
  ), bounds as (
    select max(day) filter(where day<anchor) as prev, min(day) filter(where day>anchor) as following from runs
  )
  select coalesce(array_agg(anchor+i order by abs(i),i),'{}'::date[])
  from bounds, generate_series(-62,62) i
  where anchor+i between greatest(first_day,s.start_date) and least(last_day,s.end_date,'infinity'::date)
    and (prev is null or abs(i)<abs(anchor+i-prev))
    and (following is null or abs(i)<=abs(anchor+i-following))
    and private.job_due_on(rule,first_day,anchor+i)
$$;
revoke all on function private.route_sources(public.saved_route_schedules,date,text,date,date) from public,anon,authenticated,service_role;
create or replace function private.save_route_definition(
  p_org uuid, p_id uuid, p_revision integer, p_name text, p_crew uuid, p_jobs uuid[], p_schedule jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved_id uuid := p_id;
  start_day date;
  end_day date;
  days smallint[];
begin
  perform private.require_saved_route_office(p_org);
  if p_name is null or length(btrim(p_name)) not between 1 and 120
     or coalesce(cardinality(p_jobs), 0) > 500
     or (p_schedule is not null and jsonb_typeof(p_schedule) <> 'object') then
    raise exception 'invalid saved route' using errcode = '22023';
  end if;
  if p_crew is not null and not exists (
    select 1 from public.crews where organization_id = p_org and id = p_crew
      and disabled_at is null and archived_at is null
  ) then raise exception 'crew not found' using errcode = 'P0002'; end if;
  if coalesce(cardinality(p_jobs), 0) <> (
    select count(*) from public.jobs where organization_id = p_org and id = any(p_jobs)
  ) then raise exception 'one or more jobs are invalid' using errcode = '22023'; end if;

  if saved_id is null then
    insert into public.saved_routes(organization_id, name, default_crew_id)
    values (p_org, btrim(p_name), p_crew) returning id into saved_id;
  else
    update public.saved_routes set name = btrim(p_name), default_crew_id = p_crew, revision = revision + 1
    where organization_id = p_org and id = saved_id and revision = p_revision and archived_at is null;
    if not found then raise exception 'saved route changed; reload it' using errcode = '40001'; end if;
  end if;

  delete from public.saved_route_jobs where organization_id = p_org and saved_route_id = saved_id;
  insert into public.saved_route_jobs(organization_id, saved_route_id, job_id, position)
  select p_org, saved_id, job_id, position::int from unnest(p_jobs) with ordinality j(job_id, position);

  if p_schedule is not null and not (p_schedule ? 'publishMode') and exists(
    select 1 from public.saved_route_schedules where organization_id=p_org and saved_route_id=saved_id and publish_mode<>'manual'
  ) then raise exception 'Reload the schedule before editing' using errcode='40001'; end if;
  if p_schedule is null then
    delete from public.saved_route_schedules where organization_id = p_org and saved_route_id = saved_id;
  else
    start_day := (p_schedule->>'startDate')::date;
    end_day := (p_schedule->>'endDate')::date;
    if not private.valid_saved_route_date(start_day)
      or (end_day is not null and not private.valid_saved_route_date(end_day)) then
      raise exception 'invalid schedule date' using errcode = '22023';
    end if;
    if p_schedule->>'cadence' <> 'monthly' then
      select array_agg(distinct weekday::smallint order by weekday::smallint) into days
      from jsonb_array_elements_text(p_schedule->'weekdays') as w(weekday);
    end if;
    insert into public.saved_route_schedules
      (organization_id, saved_route_id, cadence, weekdays, month_day, start_date, end_date)
    values (p_org, saved_id, p_schedule->>'cadence', days, (p_schedule->>'monthDay')::smallint, start_day, end_day)
    on conflict (organization_id, saved_route_id) do update set
      cadence = excluded.cadence, weekdays = excluded.weekdays, month_day = excluded.month_day,
      start_date = excluded.start_date, end_date = excluded.end_date, publish_mode='manual', lead_days=null;
  end if;
  if coalesce(p_schedule->>'publishMode','manual') <> 'manual' and p_crew is null then
    raise exception 'Choose an active crew for automatic publishing' using errcode='22023';
  end if;
  update public.saved_route_schedules set publish_mode=coalesce(p_schedule->>'publishMode','manual'),
    lead_days=(p_schedule->>'leadDays')::integer where organization_id=p_org and saved_route_id=saved_id;
  perform private.refresh_route_queue(p_org,saved_id);
  return saved_id;
end;
$$;

create or replace function private.archive_route_definition(p_org uuid, p_id uuid, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_saved_route_office(p_org);
  update public.saved_routes set archived_at = now(), revision = revision + 1
  where organization_id = p_org and id = p_id and revision = p_revision and archived_at is null;
  if not found then raise exception 'saved route changed; reload it' using errcode = '40001'; end if;
  perform private.refresh_route_queue(p_org,p_id);
end;
$$;

create or replace function private.set_saved_route_override(
  p_org uuid, p_id uuid, p_occurrence date, p_revision integer, p_action text, p_date date
) returns void language plpgsql security definer set search_path = '' as $$
declare
  schedule public.saved_route_schedules;
begin
  perform private.require_saved_route_office(p_org);
  if not private.valid_saved_route_date(p_occurrence) or p_action is null
    or p_action not in ('skip', 'move', 'restore')
    or (p_action = 'move' and (not private.valid_saved_route_date(p_date) or p_date = p_occurrence))
    or (p_action <> 'move' and p_date is not null) then
    raise exception 'invalid occurrence change' using errcode = '22023';
  end if;
  perform 1 from public.saved_routes
    where organization_id = p_org and id = p_id and revision = p_revision and archived_at is null for update;
  if not found then raise exception 'saved route changed; reload it' using errcode = '40001'; end if;
  select * into schedule from public.saved_route_schedules
    where organization_id = p_org and saved_route_id = p_id;
  if not private.saved_route_matches(schedule, p_occurrence) then
    raise exception 'projected occurrence not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.saved_route_deployments
    where organization_id = p_org and saved_route_id = p_id and occurrence_date = p_occurrence
      and is_current) then
    raise exception 'adjust deployed work on the daily route' using errcode = '55000';
  end if;
  if p_action = 'restore' then
    delete from public.saved_route_occurrence_overrides
    where organization_id = p_org and saved_route_id = p_id and occurrence_date = p_occurrence;
  else
    insert into public.saved_route_occurrence_overrides values (p_org, p_id, p_occurrence, p_date)
    on conflict (organization_id, saved_route_id, occurrence_date) do update
      set deployment_date = excluded.deployment_date;
  end if;
  update public.saved_routes set revision = revision + 1 where organization_id = p_org and id = p_id;
  perform private.refresh_route_queue(p_org,p_id);
end;
$$;

create or replace function private.create_route_service_job(
  p_org uuid, p_client uuid, p_property uuid, p_service uuid, p_kind public.job_kind, p_start date, p_end date,
  p_price bigint, p_duration integer, p_instructions text, p_window_start time, p_window_minutes integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  service public.services;
  job_id uuid;
  line_id uuid;
  rule text;
begin
  perform private.require_saved_route_office(p_org);
  if (not private.valid_saved_route_date(p_start) and not (p_kind='one_off' and p_start is null and p_end is null))
    or (p_end is not null and (not private.valid_saved_route_date(p_end) or p_end < p_start))
    or p_price is null or p_price not between 0 and 999999999
    or p_duration is null or p_duration not between 1 and 1440
    or length(coalesce(p_instructions, '')) > 4000
    or ((p_window_start is null) <> (p_window_minutes is null))
    or p_window_minutes not between 1 and 1440 then
    raise exception 'invalid job details' using errcode = '22023';
  end if;
  if not exists (select 1 from public.properties
    where organization_id = p_org and id = p_property and client_id = p_client) then
    raise exception 'customer property not found' using errcode = 'P0002';
  end if;
  select * into service from public.services where organization_id = p_org and id = p_service and archived_at is null;
  if not found then raise exception 'service not found' using errcode = 'P0002'; end if;

  if p_kind='one_off' and service.frequency='one_time' then
    rule := null;
  elsif p_kind = 'as_needed' and service.frequency = 'as_needed' then
    rule := null;
  elsif p_kind = 'recurring' and service.frequency in ('weekly','biweekly','monthly') then
    rule := case when service.frequency = 'monthly' then 'FREQ=MONTHLY;BYMONTHDAY=' || extract(day from p_start)::int
      else 'FREQ=WEEKLY;' || case when service.frequency = 'biweekly' then 'INTERVAL=2;' else '' end
        || 'BYDAY=' || (array['MO','TU','WE','TH','FR','SA','SU'])[extract(isodow from p_start)::int] end;
  else
    raise exception 'select a service that matches the job schedule' using errcode = '22023';
  end if;

  insert into public.jobs (organization_id, client_id, property_id, kind, title, instructions, rrule,
    start_date, end_date, window_start, window_minutes, visit_duration_minutes, created_by)
  values (p_org, p_client, p_property, p_kind, service.name, nullif(btrim(p_instructions), ''), rule,
    p_start, p_end, p_window_start, p_window_minutes, p_duration, auth.uid())
  returning id into job_id;

  insert into public.job_line_items (organization_id, job_id, service_id, position, description, unit_price_cents)
  values (p_org, job_id, service.id, 1, service.name, p_price) returning id into line_id;

  insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id)
  select p_org, line_id, s.tax_rate_id from public.service_default_taxes s
  join public.tax_rates t on t.organization_id = s.organization_id and t.id = s.tax_rate_id
  where s.organization_id = p_org and s.service_id = p_service and t.archived_at is null;
  return job_id;
end;
$$;
create or replace function private.route_preview_core(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  definition public.saved_routes;
  schedule public.saved_route_schedules;
  target public.routes;
  j record;
  v public.visits;
  choices uuid[];
  chosen uuid;
  assigned_route uuid;
  due_date date := coalesce(p_occurrence, p_date);
  effective date;
  due boolean;
  sources date[];
  requested date;
  in_service boolean;
  action text;
  reason text;
  items jsonb := '[]';
  suggestions jsonb;
  regions jsonb;
  count_eligible integer := 0;
  crew_available boolean := false;
  suggested uuid;
begin

  if not private.valid_saved_route_date(p_date)
    or not private.valid_saved_route_date(due_date)
    or jsonb_typeof(coalesce(p_choices, '{}')) <> 'object' then
    raise exception 'invalid deployment selection' using errcode = '22023';
  end if;
  select * into definition from public.saved_routes where organization_id = p_org and id = p_id and archived_at is null;
  if not found then raise exception 'saved route not found' using errcode = 'P0002'; end if;

  if p_occurrence is not null then
    select * into schedule from public.saved_route_schedules where organization_id = p_org and saved_route_id = p_id;
    if not private.saved_route_matches(schedule, p_occurrence) then
      raise exception 'projected occurrence not found' using errcode = 'P0002';
    end if;
    select deployment_date into effective from public.saved_route_occurrence_overrides
      where organization_id = p_org and saved_route_id = p_id and occurrence_date = p_occurrence;
    if not found then effective := p_occurrence; end if;
    if effective is distinct from p_date then
      raise exception 'projected occurrence changed; refresh the month' using errcode = '40001';
    end if;
    if exists (select 1 from public.saved_route_deployments d
      where d.organization_id = p_org and d.saved_route_id = p_id and d.occurrence_date = p_occurrence
        and d.is_current and d.route_id is not null and d.deployment_date = p_date
        and p_crew is not null and not exists (select 1 from public.routes r
          where r.organization_id = p_org and r.id = d.route_id and r.crew_id = p_crew)
        and exists (select 1 from public.saved_route_deployment_visits dv
          join public.route_stops rs on rs.organization_id = dv.organization_id and rs.visit_id = dv.visit_id
          where dv.organization_id = p_org and dv.deployment_id = d.id and rs.route_id = d.route_id)
    ) then
      raise exception 'this occurrence is already on another crew route' using errcode = '55000';
    end if;
  end if;

  if p_crew is not null then
    select exists (select 1 from public.crews
      where organization_id = p_org and id = p_crew and archived_at is null and disabled_at is null)
    into crew_available;
    if not crew_available then raise exception 'crew not found' using errcode = 'P0002'; end if;
    select * into target from public.routes
      where organization_id = p_org and crew_id = p_crew and route_date = p_date;
  end if;

  for j in
    select job.*, client.display_name, property.address_line1, property.city,
           area.name as area_name, coalesce(rotation_crew.id, default_crew.id) as area_crew
    from public.saved_route_jobs saved
    join public.jobs job on job.organization_id = saved.organization_id and job.id = saved.job_id
    join public.properties property on property.organization_id = job.organization_id and property.id = job.property_id
    join public.clients client on client.organization_id = job.organization_id and client.id = job.client_id
    left join public.service_areas area on area.organization_id = property.organization_id
      and area.id = property.service_area_id and area.archived_at is null
    left join public.service_area_rotations rotation on rotation.organization_id = area.organization_id
      and rotation.service_area_id = area.id and rotation.weekday = extract(isodow from p_date)::smallint
    left join public.crews rotation_crew on rotation_crew.organization_id = p_org
      and rotation_crew.id = rotation.crew_id and rotation_crew.archived_at is null and rotation_crew.disabled_at is null
    left join public.crews default_crew on default_crew.organization_id = p_org
      and default_crew.id = area.crew_id and default_crew.archived_at is null and default_crew.disabled_at is null
    where saved.organization_id = p_org and saved.saved_route_id = p_id order by saved.position
  loop
    v := null;
    assigned_route := null;
    reason := null;
    action := 'blocked';
    choices := '{}';
    chosen := (p_choices->>j.id::text)::uuid;
    due_date := coalesce(p_occurrence,p_date);
    sources := '{}';
    requested := (p_choices->'sources'->>j.id::text)::date;
    due := j.kind='recurring' and private.job_due_on(j.rrule,j.start_date,due_date);
    in_service := j.kind='one_off' or (p_date>=j.start_date and (j.end_date is null or p_date<=j.end_date));
    if j.kind='recurring' and due is not null and in_service then
      if requested is not null then
        if not private.job_due_on(j.rrule,j.start_date,requested) or requested>j.end_date then
          raise exception 'Invalid suggested date' using errcode='22023';
        end if;
        sources := array[requested];
      elsif p_occurrence is not null then
        sources := private.route_sources(schedule,p_occurrence,j.rrule,j.start_date,j.end_date);
      else
        select coalesce(array_agg(p_date+i order by abs(i),i),'{}') into sources
        from generate_series(-62,62) i where private.job_due_on(j.rrule,j.start_date,p_date+i)
          and (j.end_date is null or p_date+i<=j.end_date)
          and not exists (select 1 from public.visits x where x.organization_id=p_org and x.job_id=j.id
            and x.occurrence_date=p_date+i and x.status<>'scheduled');
      end if;
      due_date := sources[1];
      due := due_date is not null;
    end if;

    if j.status <> 'active' then
      reason := 'job_inactive';
    elsif not in_service then
      action := 'excluded';
      reason := 'outside_agreement';
    elsif j.kind='recurring' and requested is null and p_occurrence is null and exists (
      select 1 from public.visits x where x.organization_id=p_org and x.job_id=j.id and x.scheduled_date=p_date
        and x.status<>'scheduled'
    ) then
      reason := 'visit_closed';
    elsif j.kind='recurring' and due=false then
      action := 'excluded';
      reason := case when p_occurrence is null then 'no_remaining_service' else 'off_cycle' end;
    elsif p_occurrence is not null and cardinality(sources)>1 then
      reason := 'multiple_occurrences';
    elsif j.kind='recurring' and due and exists (
      select 1 from public.visits x where x.organization_id=p_org and x.job_id=j.id
        and x.scheduled_date=p_date and x.occurrence_date<>due_date and (p_occurrence is not null or requested is not null)
    ) then
      reason := 'visit_moved';
    else
      -- An existing recurring occurrence is authoritative even when moved or closed.
      if j.kind='one_off' then
        select * into v from public.visits where organization_id=p_org and job_id=j.id order by scheduled_date limit 1;
        if v.id is not null and (v.status<>'scheduled' or (p_occurrence is not null and v.scheduled_date<>p_date)) then
          action := 'excluded'; reason := 'one_off_scheduled';
        end if;
      elsif j.kind = 'recurring' then
        select * into v from public.visits where organization_id = p_org and job_id = j.id and occurrence_date = due_date;
      end if;

      if v.id is null or (v.status = 'scheduled' and v.scheduled_date = p_date) then
        select coalesce(array_agg(id order by id), '{}') into choices from public.visits
        where organization_id = p_org and job_id = j.id and scheduled_date = p_date
          and (j.kind = 'as_needed' or status = 'scheduled')
          and (j.kind <> 'recurring' or p_occurrence is null or due_date = p_date
            or occurrence_date = due_date or (due and occurrence_date is null));
        if chosen is not null and not (chosen = any(choices)) then
          v := null;
          reason := 'visit_choice_changed';
        elsif cardinality(choices) > 1 and chosen is null then
          v := null;
          reason := 'choose_visit';
        elsif cardinality(choices) > 0 then
          select * into v from public.visits
            where organization_id = p_org and id = coalesce(chosen, choices[1]);
        elsif j.kind = 'as_needed' then
          select * into v from public.visits
            where organization_id = p_org and job_id = j.id and standing_service_date = p_date;
        end if;
      elsif chosen is not null and chosen <> v.id then
        reason := 'visit_choice_changed';
      end if;

      if reason is null and v.id is not null then
        select route_id into assigned_route from public.route_stops where organization_id = p_org and visit_id = v.id;
        if v.status <> 'scheduled' then
          reason := 'visit_closed';
        elsif v.scheduled_date = p_date and assigned_route is not null and assigned_route = target.id then
          action := 'attached';
        elsif assigned_route is not null then
          reason := 'visit_routed';
        elsif v.scheduled_date = p_date then
          action := 'reuse';
        elsif (j.kind='recurring' and due_date<>p_date and v.scheduled_date=due_date) or j.kind='one_off' then
          if v.is_exception or nullif(btrim(v.instructions), '') is not null then
            reason := 'visit_edited';
          else
            action := 'move';
          end if;
        else
          reason := 'visit_moved';
        end if;
      elsif reason is null then
        if j.kind='as_needed' or (j.kind='one_off' and j.start_date is null) then
          action := 'create';
        elsif j.kind = 'recurring' and due and in_service then
          if j.rrule like 'FREQ=MONTHLY;%' and extract(isodow from due_date) = 7 and exists (
            select 1 from public.visits legacy where legacy.organization_id = p_org and legacy.job_id = j.id
              and legacy.occurrence_date = due_date + 1
              and not private.job_due_on(j.rrule, j.start_date, legacy.occurrence_date)
          ) or j.rrule like 'FREQ=WEEKLY;INTERVAL=2;%' and due_date <= j.generated_through and exists (
            select 1 from public.visits legacy where legacy.organization_id = p_org and legacy.job_id = j.id
              and legacy.occurrence_date in (due_date - 7, due_date + 7)
              and not private.job_due_on(j.rrule, j.start_date, legacy.occurrence_date)
          ) then
            reason := 'legacy_occurrence';
          else
            action := 'create';
          end if;
        elsif j.kind = 'recurring' and due is null and in_service then
          reason := 'unsupported_recurrence';
        else
          action := 'excluded';
          reason := 'not_due';
        end if;
      end if;
    end if;

    if action in ('attached', 'reuse', 'move', 'create') then
      count_eligible := count_eligible + 1;
    end if;
    items := items || jsonb_build_array(jsonb_build_object(
      'sourceDate', due_date, 'jobId', j.id, 'title', j.title, 'clientName', j.display_name, 'address', j.address_line1, 'city', j.city,
      'area', j.area_name, 'areaCrewId', j.area_crew, 'action', action, 'reason', reason,
      'visitId', v.id, 'existingDate', v.scheduled_date, 'assignedRouteId', assigned_route,
      'jobUpdatedAt', j.updated_at, 'visitUpdatedAt', v.updated_at,
      'visitChoices', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', candidate.id, 'windowStart', candidate.window_start, 'status', candidate.status
      ) order by candidate.window_start nulls last, candidate.id), '[]')
        from public.visits candidate where candidate.organization_id = p_org and candidate.id = any(choices))
    ));
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('crewId', grouped.crew, 'count', grouped.n, 'areas', grouped.areas)
    order by grouped.n desc, grouped.crew), '[]')
  into suggestions
  from (
    select (item->>'areaCrewId')::uuid as crew, count(*) as n, jsonb_agg(distinct item->'area') as areas
    from jsonb_array_elements(items) as a(item)
    where item->>'areaCrewId' is not null and item->>'action' in ('attached','reuse','move','create')
    group by item->>'areaCrewId'
  ) grouped;
  if jsonb_array_length(suggestions) = 1 and (suggestions->0->>'count')::integer = count_eligible then
    suggested := (suggestions->0->>'crewId')::uuid;
  end if;
  select coalesce(jsonb_agg(distinct item->'area'), '[]') into regions
  from jsonb_array_elements(items) as a(item) where item->>'area' is not null;

  return jsonb_build_object('savedRouteId', p_id, 'name', definition.name, 'revision', definition.revision,
    'date', p_date, 'occurrenceDate', p_occurrence, 'crewId', p_crew, 'defaultCrewId', definition.default_crew_id,
    'suggestedCrewId', suggested, 'suggestions', suggestions, 'areas', regions,
    'routeId', target.id, 'routeStatus', target.status, 'items', items);
end;
$$;

create or replace function private.route_deploy_core(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb,
  p_review jsonb, p_request uuid, p_allow_published boolean
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  input_snapshot jsonb := jsonb_build_object('route', p_id, 'date', p_date, 'occurrence', p_occurrence,
    'crew', p_crew, 'choices', coalesce(p_choices, '{}'), 'review', p_review, 'published', p_allow_published);
  prior public.saved_route_deployments;
  previous_id uuid;
  receipt_id uuid;
  review jsonb;
  result jsonb;
  item jsonb;
  job public.jobs;
  service_window tstzrange;
  org_timezone text;
  target uuid;
  coverage uuid[] := '{}';
  added uuid[] := '{}';
  visit uuid;
  source_date date := coalesce(p_occurrence, p_date);
  target_status public.route_status;
  final_pos integer;
  new_count integer;
  covered_count integer;
  blocked_count integer;
begin

  if p_crew is null or p_request is null or p_review is null or not private.valid_saved_route_date(p_date) then
    raise exception 'a reviewed crew and date are required' using errcode = '22023';
  end if;

  -- Serialize retries even if they refer to different definitions.
  perform pg_advisory_xact_lock(hashtextextended('saved_route_request:' || p_org::text || ':' || p_request::text, 0));
  select * into prior from public.saved_route_deployments where organization_id = p_org and request_id = p_request;
  if found then
    if prior.actor_id is distinct from actor or prior.input is distinct from input_snapshot then
      raise exception 'request was already used; open a new preview' using errcode = '40001';
    end if;
    return prior.result;
  end if;

  perform 1 from public.saved_routes where organization_id = p_org and id = p_id and archived_at is null for update;
  if not found then raise exception 'saved route not found' using errcode = 'P0002'; end if;
  perform 1 from public.crews where organization_id = p_org and id = p_crew and archived_at is null
    and disabled_at is null for share;
  if not found then raise exception 'crew not found' using errcode = 'P0002'; end if;
  select id, status into target, target_status from public.routes where organization_id = p_org
    and crew_id = p_crew and route_date = p_date for update;

  perform j.id from public.jobs j join public.saved_route_jobs sj
    on j.organization_id = sj.organization_id and j.id = sj.job_id
    where sj.organization_id = p_org and sj.saved_route_id = p_id order by j.id for update of j;
  perform v.id from public.visits v join public.saved_route_jobs sj
    on v.organization_id = sj.organization_id and v.job_id = sj.job_id
    where sj.organization_id = p_org and sj.saved_route_id = p_id
      and (v.scheduled_date=p_date or v.standing_service_date=p_date or v.id in (
        select (item_value->>'visitId')::uuid from jsonb_array_elements(p_review->'items') as entries(item_value))
        or v.occurrence_date between source_date-70 and source_date+70)
    order by v.id for no key update of v;

  review := private.route_preview_core(p_org, p_id, p_date, p_occurrence, p_crew, p_choices);
  -- Older clients omit sourceDate. Only accept the old representation when
  -- every suggested date is exactly the occurrence that client reviewed.
  if not (p_review->'items'->0 ? 'sourceDate') and not exists (
    select 1 from jsonb_array_elements(review->'items') e
    where (e->>'sourceDate')::date is distinct from source_date
  ) then
    p_review := jsonb_set(p_review,'{items}',coalesce((select jsonb_agg(e || jsonb_build_object('sourceDate',source_date))
      from jsonb_array_elements(p_review->'items') e),'[]'::jsonb));
  end if;
  if review is distinct from p_review or (review->>'routeId')::uuid is distinct from target then
    raise exception 'deployment preview changed; review again' using errcode = '40001';
  end if;
  if target_status in ('in_progress', 'completed') then
    raise exception 'that daily route is locked' using errcode = '55000';
  end if;

  select count(*) filter (where e->>'action' in ('reuse','move','create')),
         count(*) filter (where e->>'action' = 'attached'),
         count(*) filter (where e->>'action' = 'blocked')
  into new_count, covered_count, blocked_count from jsonb_array_elements(review->'items') as i(e);

  if new_count = 0 and (p_occurrence is null or covered_count = 0 or blocked_count > 0) then
    return jsonb_build_object('status', 'no_changes', 'routeId', target, 'visitIds', '[]'::jsonb, 'items', review->'items');
  end if;
  if new_count > 0 and target_status = 'published' and p_allow_published is distinct from true then
    raise exception 'confirm the additions to this published route' using errcode = '55000';
  end if;
  if target is null then
    -- Either its explicit duplicate check or the unique index can win the race.
    begin
      target := public.create_route(p_org, p_date, p_crew);
    exception when unique_violation then
      raise exception 'deployment preview changed; review again' using errcode = '40001';
    end;
  end if;

  select coalesce(max(sequence), 0) into final_pos from public.route_stops
    where organization_id = p_org and route_id = target;
  select timezone into org_timezone from public.organizations where id = p_org;

  for item in select value from jsonb_array_elements(review->'items')
  loop
    source_date := (item->>'sourceDate')::date;
    visit := (item->>'visitId')::uuid;
    if item->>'action' = 'attached' then
      coverage := array_append(coverage, visit);
      continue;
    end if;
    if item->>'action' not in ('reuse', 'move', 'create') then continue; end if;

    if item->>'action' <> 'reuse' then
      select * into job from public.jobs where organization_id = p_org and id = (item->>'jobId')::uuid;
      if job.kind='one_off' and job.start_date is null then
        update public.jobs set start_date=p_date,generated_through=p_date where organization_id=p_org and id=job.id;
        select id into strict visit from public.visits where organization_id=p_org and job_id=job.id and occurrence_date=p_date;
      elsif item->>'action' = 'move' then
        -- Preserve the window on the selected visit, even if its job defaults changed.
        select private.visit_window(p_date, (window_start at time zone org_timezone)::time,
          round(extract(epoch from (window_end - window_start)) / 60)::int, org_timezone)
        into service_window from public.visits where organization_id = p_org and id = visit;
        update public.visits set scheduled_date = p_date,
          window_start = lower(service_window), window_end = upper(service_window)
        where organization_id = p_org and id = visit;
      else
        service_window := private.visit_window(p_date, job.window_start, job.window_minutes, org_timezone);
        insert into public.visits (
          organization_id, job_id, scheduled_date, occurrence_date, standing_service_date,
          is_exception, window_start, window_end, duration_minutes
        ) values (
          p_org, job.id, p_date, case when job.kind = 'recurring' then source_date end,
          case when job.kind = 'as_needed' then p_date end,
          job.kind = 'recurring' and source_date <> p_date,
          lower(service_window), upper(service_window), job.visit_duration_minutes
        ) returning id into visit;
      end if;
    end if;

    final_pos := final_pos + 1;
    insert into public.route_stops(organization_id, route_id, visit_id, sequence) values (p_org, target, visit, final_pos);
    coverage := array_append(coverage, visit);
    added := array_append(added, visit);
  end loop;

  if p_occurrence is not null then
    select id into previous_id from public.saved_route_deployments where organization_id = p_org
      and saved_route_id = p_id and occurrence_date = p_occurrence and is_current and route_id = target;
    update public.saved_route_deployments set is_current = false where organization_id = p_org
      and saved_route_id = p_id and occurrence_date = p_occurrence and is_current;
  end if;
  result := jsonb_build_object('status', case when new_count > 0 then 'deployed' else 'covered' end,
    'routeId', target, 'visitIds', to_jsonb(added), 'items', review->'items');
  insert into public.saved_route_deployments(
    organization_id, saved_route_id, request_id, occurrence_date, deployment_date,
    route_id, actor_id, input, result
  ) values (p_org, p_id, p_request, p_occurrence, p_date, target, actor, input_snapshot, result)
  returning id into receipt_id;
  insert into public.saved_route_deployment_visits(organization_id, deployment_id, visit_id)
  select p_org, receipt_id, retained.visit_id from (
    select v as visit_id from unnest(coverage) as selected(v)
    union
    select visit_id from public.saved_route_deployment_visits
      where organization_id = p_org and deployment_id = previous_id and visit_id is not null
  ) retained
  union all
  select p_org, receipt_id, null::uuid from public.saved_route_deployment_visits
    where organization_id = p_org and deployment_id = previous_id and visit_id is null;
  return result;
end;
$$;

create or replace function private.preview_saved_route(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_saved_route_office(p_org);
  return private.route_preview_core(p_org,p_id,p_date,p_occurrence,p_crew,p_choices);
end;
$$;
create or replace function private.deploy_saved_route(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb,
  p_review jsonb, p_request uuid, p_allow_published boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_saved_route_office(p_org);
  return private.route_deploy_core(p_org,p_id,p_date,p_occurrence,p_crew,p_choices,p_review,p_request,p_allow_published);
end;
$$;
revoke all on function private.route_preview_core(uuid,uuid,date,date,uuid,jsonb),
 private.route_deploy_core(uuid,uuid,date,date,uuid,jsonb,jsonb,uuid,boolean) from public,anon,authenticated,service_role;

-- Only the database scheduler can enter this path. Do not impersonate an office user.
create function private.publish_saved_routes() returns void language plpgsql
set search_path='' as $$
declare
  c record; run public.saved_route_runs; def public.saved_routes; schedule public.saved_route_schedules;
  today date; horizon date; until_day date; review jsonb; receipt jsonb; hold text;
  current_day_route public.routes; effective date;
begin
  for c in select q.*,o.timezone from private.route_cursors q
    join public.organizations o on o.id=q.organization_id
    join public.saved_routes d on d.organization_id=q.organization_id and d.id=q.saved_route_id
    where q.wake_at<=now() and d.archived_at is null order by q.wake_at
    limit 10 for update of d,q skip locked
  loop
    select * into strict schedule from public.saved_route_schedules
      where organization_id=c.organization_id and saved_route_id=c.saved_route_id;
    today := (now() at time zone c.timezone)::date;
    horizon := least(schedule.end_date,today+schedule.lead_days);
    until_day := least(horizon,greatest(today,c.next_day)+30);
    insert into public.saved_route_runs(organization_id,saved_route_id,occurrence_date,deployment_date,revision)
    select c.organization_id,c.saved_route_id,dates.original,dates.actual,d.revision
    from (
      select greatest(today,c.next_day)+i as original,greatest(today,c.next_day)+i as actual
      from generate_series(0,until_day-greatest(today,c.next_day)) i
      where not exists (select 1 from public.saved_route_occurrence_overrides x
        where x.organization_id=c.organization_id and x.saved_route_id=c.saved_route_id
          and x.occurrence_date=greatest(today,c.next_day)+i)
      union all
      select occurrence_date,deployment_date from public.saved_route_occurrence_overrides x
        where x.organization_id=c.organization_id and x.saved_route_id=c.saved_route_id
          and deployment_date between today and until_day
    ) dates join public.saved_routes d on d.organization_id=c.organization_id and d.id=c.saved_route_id
    where private.saved_route_matches(schedule,dates.original)
      and not exists (select 1 from public.saved_route_deployments dep
        where dep.organization_id=c.organization_id and dep.saved_route_id=c.saved_route_id
        and dep.occurrence_date=dates.original and dep.is_current)
    on conflict do nothing;
    update private.route_cursors set next_day=greatest(c.next_day,until_day+1),
      wake_at=case when until_day<horizon then clock_timestamp()
        when until_day=schedule.end_date then 'infinity'::timestamptz
        else (today+1)::timestamp at time zone c.timezone end
      where organization_id=c.organization_id and saved_route_id=c.saved_route_id;
  end loop;

  for run in select q.* from public.saved_route_runs q
    join public.saved_routes d on d.organization_id=q.organization_id and d.id=q.saved_route_id
    where q.state='pending' and q.retry_at<=now()
    order by q.retry_at,q.deployment_date,q.saved_route_id limit 20 for update of d,q skip locked
  loop
    begin
      select * into strict def from public.saved_routes where organization_id=run.organization_id and id=run.saved_route_id;
      select (now() at time zone timezone)::date into today from public.organizations where id=run.organization_id;
      select * into schedule from public.saved_route_schedules
        where organization_id=run.organization_id and saved_route_id=run.saved_route_id;
      effective := run.deployment_date;
      if def.archived_at is not null or def.revision<>run.revision or schedule.publish_mode is null
        or schedule.publish_mode='manual' or effective<today or effective>least(schedule.end_date,today+schedule.lead_days)
        or exists (select 1 from public.saved_route_deployments dep where dep.organization_id=run.organization_id
          and dep.saved_route_id=run.saved_route_id and dep.occurrence_date=run.occurrence_date and dep.is_current) then
        delete from public.saved_route_runs where organization_id=run.organization_id and saved_route_id=run.saved_route_id
          and occurrence_date=run.occurrence_date;
        continue;
      end if;
      select * into current_day_route from public.routes where organization_id=run.organization_id
        and crew_id=def.default_crew_id and route_date=effective for update;
      hold := null;
      if current_day_route.status is not null and current_day_route.status<>'published' then
        hold := 'route_'||current_day_route.status::text;
      elsif def.default_crew_id is null or not exists (select 1 from public.crews where organization_id=run.organization_id
        and id=def.default_crew_id and disabled_at is null and archived_at is null) then
        hold := 'crew_unavailable';
      else
        review := private.route_preview_core(run.organization_id,def.id,effective,run.occurrence_date,def.default_crew_id,'{}');
        if (review->>'routeId')::uuid is distinct from current_day_route.id then
          raise exception 'Daily route changed' using errcode='40001';
        end if;
        select e->>'reason' into hold from jsonb_array_elements(review->'items') e where e->>'action'='blocked' limit 1;
      end if;
      if hold is null then
        receipt := private.route_deploy_core(run.organization_id,def.id,effective,run.occurrence_date,
          def.default_crew_id,'{}',review,gen_random_uuid(),true);
        if receipt->>'status'='no_changes' then
          run.state := 'empty';
        else
          update public.routes r set status='published' where organization_id=run.organization_id
            and id=(receipt->>'routeId')::uuid and status in ('draft','published')
            and exists (select 1 from public.route_stops st where st.organization_id=r.organization_id and st.route_id=r.id);
          if not found then raise exception 'No publishable route'; end if;
          run.state := 'published';
        end if;
      else
        run.state := 'held';
      end if;
    exception when others then
      hold := sqlstate;
      run.state := case when run.attempts>=4 then 'failed' else 'pending' end;
    end;
    update public.saved_route_runs set state=run.state, attempts=run.attempts+1,
      reason=hold,retry_at=now()+interval '1 minute'*(2^run.attempts), updated_at=now()
      where organization_id=run.organization_id and saved_route_id=run.saved_route_id and occurrence_date=run.occurrence_date;
  end loop;
end;
$$;
revoke all on function private.publish_saved_routes() from public,anon,authenticated,service_role;
select cron.schedule('publish-saved-routes','* * * * *','select private.publish_saved_routes()');

create function private.retry_route_run(p_org uuid,p_id uuid,p_occurrence date,p_revision integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_saved_route_office(p_org);
  perform 1 from public.saved_routes where organization_id=p_org and id=p_id and revision=p_revision and archived_at is null for update;
  if not found then raise exception 'Reload the saved route' using errcode='40001'; end if;
  update public.saved_route_runs set state='pending',attempts=0,reason=null,retry_at=now(),updated_at=now()
    where organization_id=p_org and saved_route_id=p_id and occurrence_date=p_occurrence
      and revision=p_revision and state in ('failed','held','empty');
  if not found then raise exception 'Run is no longer awaiting review' using errcode='40001'; end if;
end;
$$;
create function public.retry_route_run(p_org uuid,p_id uuid,p_occurrence date,p_revision integer)
returns void language sql security invoker set search_path='' as $$
 select private.retry_route_run(p_org,p_id,p_occurrence,p_revision)
$$;
revoke all on function public.retry_route_run(uuid,uuid,date,integer),private.retry_route_run(uuid,uuid,date,integer) from public,anon,service_role;
grant execute on function public.retry_route_run(uuid,uuid,date,integer),private.retry_route_run(uuid,uuid,date,integer) to authenticated;

create function private.job_backlog(p_org uuid,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date;
begin
  perform private.require_saved_route_office(p_org);
  select (now() at time zone timezone)::date into today from public.organizations where id=p_org;
  return (with work as (
    select j.id job_id,null::uuid visit_id,null::date due_date,null::date occurrence_date
      from public.jobs j where j.organization_id=p_org and j.status='active' and j.kind='one_off' and j.start_date is null
      and not exists(select 1 from public.visits v where v.organization_id=p_org and v.job_id=j.id)
    union all
    select j.id,v.id,v.scheduled_date,v.occurrence_date from public.jobs j
      join public.visits v on v.organization_id=j.organization_id and v.job_id=j.id
      where j.organization_id=p_org and j.status='active' and j.kind<>'as_needed'
        and ((v.status='scheduled' and v.scheduled_date<=today) or v.status='unscheduled')
        and not exists(select 1 from public.route_stops st where st.organization_id=p_org and st.visit_id=v.id)
    union all
    select j.id,null,j.start_date+i,j.start_date+i from public.jobs j
      cross join lateral generate_series(0,least(j.end_date,today)-j.start_date) i
      where j.organization_id=p_org and j.status='active' and j.kind='recurring'
      and private.job_due_on(j.rrule,j.start_date,j.start_date+i)
      and not exists(select 1 from public.visits v where v.organization_id=p_org and v.job_id=j.id
        and (v.occurrence_date=j.start_date+i or (v.occurrence_date between j.start_date+i-7 and j.start_date+i+7
          and not private.job_due_on(j.rrule,j.start_date,v.occurrence_date))))
  ), page as (
    select w.*,j.title,j.kind,c.display_name client_name from work w
      join public.jobs j on j.id=w.job_id and j.organization_id=p_org
      join public.clients c on c.organization_id=p_org and c.id=j.client_id
      order by w.due_date nulls first,w.job_id,w.visit_id
      limit least(101,greatest(1,p_limit)) offset greatest(0,p_offset)
  ) select coalesce(jsonb_agg(page),'[]') from page);
end;
$$;
create function public.job_backlog(p_org uuid,p_offset integer,p_limit integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.job_backlog(p_org,p_offset,p_limit)
$$;

create function private.schedule_backlog_job(p_org uuid,p_job uuid,p_visit uuid,p_occurrence date,p_date date,p_crew uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare j public.jobs; v public.visits; target uuid; w tstzrange; tz text; today date;
begin
  perform private.require_saved_route_office(p_org);
  select timezone,(now() at time zone timezone)::date into tz,today from public.organizations where id=p_org;
  if not private.valid_saved_route_date(p_date) then raise exception 'Invalid date' using errcode='22023'; end if;
  if p_crew is not null then
    perform 1 from public.crews where organization_id=p_org and id=p_crew and archived_at is null and disabled_at is null for share;
    if not found then raise exception 'Crew unavailable' using errcode='P0002'; end if;
    select id into target from public.routes where organization_id=p_org and crew_id=p_crew and route_date=p_date for update;
    if target is null then target:=public.create_route(p_org,p_date,p_crew); end if;
  end if;
  select * into j from public.jobs where organization_id=p_org and id=p_job and status='active' and kind<>'as_needed' for update;
  if not found then raise exception 'Job unavailable' using errcode='P0002'; end if;
  if j.kind='recurring' and (p_date<j.start_date or p_date>j.end_date) then
    raise exception 'Outside service agreement' using errcode='22023';
  end if;
  if p_visit is not null then
    select * into v from public.visits where organization_id=p_org and job_id=p_job and id=p_visit
      and occurrence_date is not distinct from p_occurrence
      and ((status='scheduled' and scheduled_date<=today) or status='unscheduled') for update;
    if not found or exists(select 1 from public.route_stops where organization_id=p_org and visit_id=p_visit) then
      raise exception 'Backlog changed' using errcode='40001';
    end if;
    w:=private.visit_window(p_date,coalesce((v.window_start at time zone tz)::time,j.window_start),
      coalesce(round(extract(epoch from (v.window_end-v.window_start))/60)::int,j.window_minutes),tz);
    update public.visits set status='scheduled',scheduled_date=p_date,window_start=lower(w),window_end=upper(w)
      where organization_id=p_org and id=p_visit;
  elsif j.kind='one_off' and j.start_date is null and p_occurrence is null
    and not exists(select 1 from public.visits where organization_id=p_org and job_id=p_job) then
    update public.jobs set start_date=p_date,generated_through=p_date where organization_id=p_org and id=p_job;
    select * into strict v from public.visits where organization_id=p_org and job_id=p_job and occurrence_date=p_date;
  elsif j.kind='recurring' and p_occurrence<=least(today,j.end_date)
    and private.job_due_on(j.rrule,j.start_date,p_occurrence) then
    w:=private.visit_window(p_date,j.window_start,j.window_minutes,tz);
    insert into public.visits(organization_id,job_id,scheduled_date,occurrence_date,is_exception,window_start,window_end)
      values(p_org,p_job,p_date,p_occurrence,p_date<>p_occurrence,lower(w),upper(w)) returning * into v;
  else raise exception 'Backlog changed' using errcode='40001';
  end if;
  if target is not null then perform public.add_route_stop(p_org,target,v.id); end if;
  return v.id;
end;
$$;
create function public.schedule_backlog_job(p_org uuid,p_job uuid,p_visit uuid,p_occurrence date,p_date date,p_crew uuid)
returns uuid language sql security invoker set search_path='' as $$
 select private.schedule_backlog_job(p_org,p_job,p_visit,p_occurrence,p_date,p_crew)
$$;
revoke all on function public.job_backlog(uuid,integer,integer),private.job_backlog(uuid,integer,integer),
 public.schedule_backlog_job(uuid,uuid,uuid,date,date,uuid),private.schedule_backlog_job(uuid,uuid,uuid,date,date,uuid)
 from public,anon,service_role;
grant execute on function public.job_backlog(uuid,integer,integer),private.job_backlog(uuid,integer,integer),
 public.schedule_backlog_job(uuid,uuid,uuid,date,date,uuid),private.schedule_backlog_job(uuid,uuid,uuid,date,date,uuid)
 to authenticated;

-- A dispatcher may change only visits actually added by this deployment.
-- Each change is transactional, including removing an otherwise empty old day.
create function private.edit_published_run(p_org uuid,p_id uuid,p_occurrence date,p_revision integer,
  p_action text,p_date date,p_remove uuid[]) returns void language plpgsql security definer set search_path='' as $$
declare dep public.saved_route_deployments; old_day public.routes; target public.routes;
  tz text; today date; rec record; n int:=0; pos int; w tstzrange;
begin
  perform private.require_saved_route_office(p_org);
  if p_action is null or p_action not in ('skip','move','remove')
    or (p_action='move')<>(p_date is not null) or (p_action='remove')<>(coalesce(cardinality(p_remove),0)>0) then
    raise exception 'Invalid published change' using errcode='22023';
  end if;
  select timezone,(now() at time zone timezone)::date into tz,today from public.organizations where id=p_org;
  perform 1 from public.saved_routes where organization_id=p_org and id=p_id and revision=p_revision and archived_at is null for update;
  if not found then raise exception 'Saved route changed' using errcode='40001'; end if;
  select * into dep from public.saved_route_deployments where organization_id=p_org and saved_route_id=p_id
    and occurrence_date=p_occurrence and is_current for update;
  select * into old_day from public.routes where organization_id=p_org and id=dep.route_id and status='published'
    and route_date>today for update;
  if not found then raise exception 'Only future published runs can change' using errcode='55000'; end if;
  if p_action='move' then
    if not private.valid_saved_route_date(p_date) or p_date<=today or p_date=old_day.route_date then
      raise exception 'Choose a different future date' using errcode='22023';
    end if;
    perform 1 from public.crews where organization_id=p_org and id=old_day.crew_id and archived_at is null and disabled_at is null for share;
    if not found then raise exception 'Crew unavailable' using errcode='55000'; end if;
    select * into target from public.routes where organization_id=p_org and crew_id=old_day.crew_id and route_date=p_date for update;
    if not found then
      target.id:=public.create_route(p_org,p_date,old_day.crew_id);
    elsif target.status<>'published' then raise exception 'Target day requires review' using errcode='55000';
    end if;
    select coalesce(max(sequence),0) into pos from public.route_stops where organization_id=p_org and route_id=target.id;
  end if;
  for rec in select v.*,st.id as stop_id,st.is_locked,st.updated_at as edited,j.start_date,j.end_date,j.kind,j.status as job_status
    from public.saved_route_deployment_visits dv
    join public.visits v on v.organization_id=dv.organization_id and v.id=dv.visit_id
    join public.jobs j on j.organization_id=v.organization_id and j.id=v.job_id
    join public.route_stops st on st.organization_id=v.organization_id and st.visit_id=v.id and st.route_id=old_day.id
    where dv.organization_id=p_org and dv.deployment_id=dep.id and (p_action<>'remove' or v.id=any(p_remove))
    order by st.sequence for update of v,st,j
  loop
    if rec.is_locked or rec.status<>'scheduled' or rec.updated_at>dep.created_at or rec.edited>dep.created_at
      or not (dep.result->'visitIds' ? rec.id::text) or exists(
        select 1 from public.saved_route_deployment_visits link join public.saved_route_deployments other
        on other.organization_id=link.organization_id and other.id=link.deployment_id
        where link.organization_id=p_org and link.visit_id=rec.id and other.id<>dep.id and other.is_current)
      then raise exception 'Shared or changed stops require review' using errcode='55000';
    end if;
    delete from public.route_stops where organization_id=p_org and id=rec.stop_id;
    if p_action='move' then
      if rec.job_status<>'active' or (rec.kind<>'one_off' and (p_date<rec.start_date or p_date>rec.end_date))
        or exists(select 1 from public.visits where organization_id=p_org and job_id=rec.job_id and scheduled_date=p_date)
        then raise exception 'Service date conflict' using errcode='55000'; end if;
      w:=private.visit_window(p_date,(rec.window_start at time zone tz)::time,
        round(extract(epoch from (rec.window_end-rec.window_start))/60)::int,tz);
      update public.visits set scheduled_date=p_date,window_start=lower(w),window_end=upper(w),
        standing_service_date=case when rec.kind='as_needed' then p_date end where organization_id=p_org and id=rec.id;
      pos:=pos+1;
      insert into public.route_stops(organization_id,route_id,visit_id,sequence) values(p_org,target.id,rec.id,pos);
    else
      update public.visits set status='skipped' where organization_id=p_org and id=rec.id;
    end if;
    n:=n+1;
  end loop;
  if n=0 or n<>(case when p_action='remove' then cardinality(p_remove) else
    (select count(*) from public.saved_route_deployment_visits where organization_id=p_org and deployment_id=dep.id) end)
    then raise exception 'Coverage changed' using errcode='40001'; end if;
  if p_action='move' then
    perform public.publish_route(p_org,target.id);
    update public.saved_route_deployments set route_id=target.id,deployment_date=p_date where organization_id=p_org and id=dep.id;
    update public.saved_route_runs set deployment_date=p_date,updated_at=now()
      where organization_id=p_org and saved_route_id=p_id and occurrence_date=p_occurrence;
  end if;
  if p_action<>'remove' then
    if p_date=p_occurrence then
      delete from public.saved_route_occurrence_overrides where organization_id=p_org and saved_route_id=p_id and occurrence_date=p_occurrence;
    else
      insert into public.saved_route_occurrence_overrides values(p_org,p_id,p_occurrence,p_date)
      on conflict(organization_id,saved_route_id,occurrence_date) do update set deployment_date=excluded.deployment_date;
    end if;
  end if;
  if not exists(select 1 from public.route_stops where organization_id=p_org and route_id=old_day.id) then
    delete from public.routes where organization_id=p_org and id=old_day.id;
  end if;
  update public.saved_routes set revision=revision+1 where organization_id=p_org and id=p_id;
  perform private.refresh_route_queue(p_org,p_id);
end;
$$;
create function public.edit_published_run(p_org uuid,p_id uuid,p_occurrence date,p_revision integer,
  p_action text,p_date date,p_remove uuid[]) returns void language sql security invoker set search_path='' as $$
 select private.edit_published_run(p_org,p_id,p_occurrence,p_revision,p_action,p_date,p_remove)
$$;
revoke all on function public.edit_published_run(uuid,uuid,date,integer,text,date,uuid[]),
 private.edit_published_run(uuid,uuid,date,integer,text,date,uuid[]) from public,anon,service_role;
grant execute on function public.edit_published_run(uuid,uuid,date,integer,text,date,uuid[]),
 private.edit_published_run(uuid,uuid,date,integer,text,date,uuid[]) to authenticated;
