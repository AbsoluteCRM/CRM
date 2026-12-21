-- A saved route defines jobs. The existing routes table represents daily work.
create table public.saved_routes (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  default_crew_id uuid,
  revision integer not null default 1,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, default_crew_id)
    references public.crews(organization_id, id) on delete set null (default_crew_id)
);
create index saved_routes_default_crew_idx on public.saved_routes(organization_id, default_crew_id);
create index saved_routes_name_idx on public.saved_routes(organization_id, name, id) where archived_at is null;
create trigger set_updated_at before update on public.saved_routes
for each row execute function extensions.moddatetime(updated_at);

create table public.saved_route_jobs (
  organization_id uuid not null,
  saved_route_id uuid not null,
  job_id uuid not null,
  position integer not null check (position between 1 and 500),
  primary key (organization_id, saved_route_id, job_id),
  unique (organization_id, saved_route_id, position),
  foreign key (organization_id, saved_route_id)
    references public.saved_routes(organization_id, id) on delete cascade,
  foreign key (organization_id, job_id)
    references public.jobs(organization_id, id) on delete restrict
);
create index saved_route_jobs_job_idx on public.saved_route_jobs(organization_id, job_id);

create table public.saved_route_schedules (
  organization_id uuid not null,
  saved_route_id uuid not null,
  cadence text not null check (cadence in ('weekly', 'biweekly', 'monthly')),
  weekdays smallint[],
  month_day smallint,
  start_date date not null check (isfinite(start_date)),
  end_date date check (isfinite(end_date) and end_date >= start_date),
  primary key (organization_id, saved_route_id),
  foreign key (organization_id, saved_route_id)
    references public.saved_routes(organization_id, id) on delete cascade,
  check (
    (cadence = 'monthly' and weekdays is null and month_day between 1 and 31 and month_day is not null)
    or (cadence in ('weekly', 'biweekly') and month_day is null and weekdays is not null
      and cardinality(weekdays) between 1 and 7 and array_position(weekdays, null) is null
      and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[])
  )
);

create table public.saved_route_occurrence_overrides (
  organization_id uuid not null,
  saved_route_id uuid not null,
  occurrence_date date not null check (isfinite(occurrence_date)),
  deployment_date date check (isfinite(deployment_date) and deployment_date <> occurrence_date),
  primary key (organization_id, saved_route_id, occurrence_date),
  foreign key (organization_id, saved_route_id)
    references public.saved_routes(organization_id, id) on delete cascade
);
create index saved_route_overrides_date_idx on public.saved_route_occurrence_overrides(organization_id, deployment_date);

alter table public.visits add column standing_service_date date check (isfinite(standing_service_date));
alter table public.visits add constraint visits_standing_occur_once
  unique (organization_id, job_id, standing_service_date);

create table public.saved_route_deployments (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null,
  saved_route_id uuid not null,
  request_id uuid not null,
  occurrence_date date,
  deployment_date date not null,
  route_id uuid,
  actor_id uuid references auth.users(id) on delete set null,
  input jsonb not null,
  result jsonb not null,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, request_id),
  foreign key (organization_id, saved_route_id)
    references public.saved_routes(organization_id, id) on delete cascade,
  foreign key (organization_id, route_id, deployment_date)
    references public.routes(organization_id, id, route_date) on delete set null (route_id)
);
create unique index saved_route_current_occurrence_idx
  on public.saved_route_deployments(organization_id, saved_route_id, occurrence_date) where is_current;
create index saved_route_deployments_saved_idx on public.saved_route_deployments(organization_id, saved_route_id);
create index saved_route_deployments_route_idx on public.saved_route_deployments(organization_id, route_id, deployment_date);
create index saved_route_deployments_date_idx on public.saved_route_deployments(organization_id, deployment_date);
create index saved_route_deployments_actor_idx on public.saved_route_deployments(actor_id);

create table public.saved_route_deployment_visits (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null,
  deployment_id uuid not null,
  visit_id uuid,
  unique (organization_id, deployment_id, visit_id),
  foreign key (organization_id, deployment_id)
    references public.saved_route_deployments(organization_id, id) on delete cascade,
  foreign key (organization_id, visit_id)
    references public.visits(organization_id, id) on delete set null (visit_id)
);
create index saved_route_deployment_visits_visit_idx on public.saved_route_deployment_visits(organization_id, visit_id);

do $$
declare
  relation text;
begin
  foreach relation in array array[
    'saved_routes', 'saved_route_jobs', 'saved_route_schedules',
    'saved_route_occurrence_overrides', 'saved_route_deployments', 'saved_route_deployment_visits'
  ] loop
    execute format('alter table public.%I enable row level security', relation);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', relation);
    execute format('grant select on public.%I to authenticated', relation);
    execute format(
      'create policy office_read on public.%I for select to authenticated using
       (private.has_org_role(organization_id, ''{owner,admin,dispatcher}''))',
      relation
    );
  end loop;
end;
$$;

create function private.require_saved_route_office(p_org uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null or not private.has_org_role(p_org, '{owner,admin,dispatcher}') then
    raise exception 'access to route planning denied' using errcode = '42501';
  end if;
end;
$$;

create function private.valid_saved_route_date(p_date date)
returns boolean language sql immutable set search_path = '' as $$
  select p_date is not null and p_date between date '0001-01-01' and date '9999-12-31'
$$;

create function private.saved_route_matches(p_schedule public.saved_route_schedules, p_date date)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    p_date >= p_schedule.start_date
    and (p_schedule.end_date is null or p_date <= p_schedule.end_date)
    and case p_schedule.cadence
      when 'monthly' then extract(day from p_date) = p_schedule.month_day
      when 'weekly' then extract(isodow from p_date)::smallint = any(p_schedule.weekdays)
      when 'biweekly' then extract(isodow from p_date)::smallint = any(p_schedule.weekdays)
        and ((p_date - p_schedule.start_date + extract(isodow from p_schedule.start_date)::int - 1) / 7) % 2 = 0
      else false
    end, false)
$$;

create function private.job_due_on(p_rule text, p_start date, p_date date)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  ref text[];
  weekday integer;
begin
  ref := regexp_match(p_rule, '^FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01])$');
  if ref is not null then
    return p_date >= p_start and extract(day from p_date)::int = ref[1]::int;
  end if;
  ref := regexp_match(p_rule, '^FREQ=WEEKLY;(INTERVAL=([12]);)?BYDAY=(MO|TU|WE|TH|FR|SA|SU)$');
  if ref is null then return null; end if;
  weekday := array_position(array['MO','TU','WE','TH','FR','SA','SU'], ref[3]);
  return p_date >= p_start and extract(isodow from p_date)::int = weekday
    and ((p_date - p_start + extract(isodow from p_start)::int - 1) / 7)
      % coalesce(ref[2]::int, 1) = 0;
end;
$$;

create function private.save_route_definition(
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
      start_date = excluded.start_date, end_date = excluded.end_date;
  end if;
  return saved_id;
end;
$$;

create function private.archive_route_definition(p_org uuid, p_id uuid, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_saved_route_office(p_org);
  update public.saved_routes set archived_at = now(), revision = revision + 1
  where organization_id = p_org and id = p_id and revision = p_revision and archived_at is null;
  if not found then raise exception 'saved route changed; reload it' using errcode = '40001'; end if;
end;
$$;

create function private.set_saved_route_override(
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
end;
$$;

create function private.preview_saved_route(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
  perform private.require_saved_route_office(p_org);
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
    due := j.kind = 'recurring' and private.job_due_on(j.rrule, j.start_date, due_date);
    in_service := (case when j.kind = 'as_needed' then p_date else due_date end) >= j.start_date
      and (j.end_date is null or (case when j.kind = 'as_needed' then p_date else due_date end) <= j.end_date);

    if j.status <> 'active' then
      reason := 'job_inactive';
    elsif j.kind = 'as_needed' and not in_service then
      action := 'excluded';
      reason := 'outside_agreement';
    else
      -- An existing recurring occurrence is authoritative even when moved or closed.
      if j.kind = 'recurring' then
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
        elsif j.kind = 'recurring' and p_occurrence is not null and due_date <> p_date
          and v.scheduled_date = due_date then
          if v.is_exception or nullif(btrim(v.instructions), '') is not null then
            reason := 'visit_edited';
          else
            action := 'move';
          end if;
        else
          reason := 'visit_moved';
        end if;
      elsif reason is null then
        if j.kind = 'as_needed' then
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
      'jobId', j.id, 'title', j.title, 'clientName', j.display_name, 'address', j.address_line1, 'city', j.city,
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

create function private.deploy_saved_route(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb,
  p_review jsonb, p_request uuid, p_allow_published boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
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
  perform private.require_saved_route_office(p_org);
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
      and (v.scheduled_date = any(array[p_date, source_date]) or
        v.occurrence_date = any(array[source_date, source_date - 7, source_date + 7, source_date + 1])
        or v.standing_service_date = p_date)
    order by v.id for no key update of v;

  review := private.preview_saved_route(p_org, p_id, p_date, p_occurrence, p_crew, p_choices);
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
    visit := (item->>'visitId')::uuid;
    if item->>'action' = 'attached' then
      coverage := array_append(coverage, visit);
      continue;
    end if;
    if item->>'action' not in ('reuse', 'move', 'create') then continue; end if;

    if item->>'action' <> 'reuse' then
      select * into job from public.jobs where organization_id = p_org and id = (item->>'jobId')::uuid;
      if item->>'action' = 'move' then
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

create function private.relink_saved_route_deployments(p_org uuid, p_old uuid, p_new uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_saved_route_office(p_org);
  if exists (
    select 1 from public.saved_route_deployments d
    join public.saved_route_deployment_visits dv on dv.organization_id = d.organization_id and dv.deployment_id = d.id
    join public.route_stops rs on rs.organization_id = dv.organization_id and rs.visit_id = dv.visit_id
    where d.organization_id = p_org and d.route_id = p_old and rs.route_id = p_old
  ) then
    raise exception 'move the daily route stops before relinking deployments' using errcode = '55000';
  end if;
  update public.saved_route_deployments set route_id = p_new where organization_id = p_org and route_id = p_old;
end;
$$;

create or replace function public.change_route_crew(p_organization_id uuid, p_route_id uuid, p_crew_id uuid)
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

  perform private.relink_saved_route_deployments(p_organization_id, r.id, v_new);

  delete from public.routes where organization_id = p_organization_id and id = r.id;
  return v_new;
end;
$$;

create function private.saved_route_month(p_org uuid, p_month date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  month_end date;
  entries jsonb;
  days jsonb;
begin
  perform private.require_saved_route_office(p_org);
  if not private.valid_saved_route_date(p_month) or extract(day from p_month) <> 1 then
    raise exception 'choose the first day of a month' using errcode = '22023';
  end if;
  month_end := (p_month + interval '1 month')::date;
  with candidates as (
    select s.saved_route_id, p_month + span.n as occurrence_date
    from public.saved_route_schedules s cross join generate_series(0, month_end - p_month - 1) as span(n)
    where s.organization_id = p_org and private.saved_route_matches(s, p_month + span.n)
    union
    select o.saved_route_id, o.occurrence_date from public.saved_route_occurrence_overrides o
    join public.saved_route_schedules s on s.organization_id = o.organization_id and s.saved_route_id = o.saved_route_id
    where o.organization_id = p_org and o.deployment_date >= p_month and o.deployment_date < month_end
      and private.saved_route_matches(s, o.occurrence_date)
  ), projections as (
    select c.saved_route_id, sr.name, sr.revision, c.occurrence_date,
      coalesce(o.deployment_date, c.occurrence_date) as day,
      case when o.occurrence_date is not null and o.deployment_date is null then 'skipped' else 'projected' end as status,
      null::uuid as route_id, null::uuid as crew_id, null::uuid as deployment_id, true as can_review
    from candidates c
    join public.saved_routes sr on sr.organization_id = p_org and sr.id = c.saved_route_id and sr.archived_at is null
    left join public.saved_route_occurrence_overrides o on o.organization_id = p_org
      and o.saved_route_id = c.saved_route_id and o.occurrence_date = c.occurrence_date
    where not exists (
      select 1 from public.saved_route_deployments d where d.organization_id = p_org and d.saved_route_id = c.saved_route_id
        and d.is_current and d.occurrence_date = c.occurrence_date
    )
  ), deployments as (
    select d.saved_route_id, sr.name, sr.revision, d.occurrence_date, d.deployment_date as day,
      case when r.id is null or exists (
        select 1 from public.saved_route_deployment_visits dv
        left join public.route_stops rs on rs.organization_id = dv.organization_id and rs.visit_id = dv.visit_id and rs.route_id = r.id
        where dv.organization_id = p_org and dv.deployment_id = d.id and rs.visit_id is null
      ) then 'changed'
      when d.result->>'status' = 'covered' then 'covered'
      when r.status = 'optimized' then 'draft'
      else r.status::text end as status,
      r.id as route_id, r.crew_id, d.id as deployment_id,
      sr.archived_at is null and (d.occurrence_date is null or (
        private.saved_route_matches(s, d.occurrence_date)
        and case when o.occurrence_date is null then d.occurrence_date else o.deployment_date end = d.deployment_date
      )) is true as can_review
    from public.saved_route_deployments d
    join public.saved_routes sr on sr.organization_id = d.organization_id and sr.id = d.saved_route_id
    left join public.saved_route_schedules s on s.organization_id = d.organization_id and s.saved_route_id = d.saved_route_id
    left join public.saved_route_occurrence_overrides o on o.organization_id = d.organization_id
      and o.saved_route_id = d.saved_route_id and o.occurrence_date = d.occurrence_date
    left join public.routes r on r.organization_id = d.organization_id and r.id = d.route_id
    where d.organization_id = p_org and d.is_current and d.deployment_date >= p_month and d.deployment_date < month_end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'savedRouteId', saved_route_id, 'name', name, 'revision', revision, 'occurrenceDate', occurrence_date,
    'date', day, 'status', status, 'routeId', route_id, 'crewId', crew_id, 'deploymentId', deployment_id, 'canReview', can_review
  ) order by day, name, saved_route_id, occurrence_date, deployment_id), '[]') into entries
  from (select * from projections where day >= p_month and day < month_end union all select * from deployments) collected;

  select coalesce(jsonb_agg(jsonb_build_object(
    'routeId', r.id, 'date', r.route_date, 'crewId', r.crew_id, 'crewName', c.name, 'status', r.status
  ) order by r.route_date, c.name, r.id), '[]') into days
  from public.routes r
  join public.crews c on c.organization_id = r.organization_id and c.id = r.crew_id
  where r.organization_id = p_org and r.route_date >= p_month and r.route_date < month_end;
  return jsonb_build_object('entries', entries, 'routes', days);
end;
$$;

create function private.create_route_service_job(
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
  if not private.valid_saved_route_date(p_start)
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

  if p_kind = 'as_needed' and service.frequency = 'as_needed' then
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

create function public.save_route_definition(
  p_org uuid, p_id uuid, p_revision integer, p_name text, p_crew uuid, p_jobs uuid[], p_schedule jsonb
) returns uuid language sql security invoker set search_path = '' as $$
  select private.save_route_definition(p_org, p_id, p_revision, p_name, p_crew, p_jobs, p_schedule)
$$;

create function public.archive_route_definition(p_org uuid, p_id uuid, p_revision integer)
returns void language sql security invoker set search_path = '' as $$
  select private.archive_route_definition(p_org, p_id, p_revision)
$$;

create function public.set_saved_route_override(
  p_org uuid, p_id uuid, p_occurrence date, p_revision integer, p_action text, p_date date
) returns void language sql security invoker set search_path = '' as $$
  select private.set_saved_route_override(p_org, p_id, p_occurrence, p_revision, p_action, p_date)
$$;

create function public.preview_saved_route(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.preview_saved_route(p_org, p_id, p_date, p_occurrence, p_crew, p_choices)
$$;

create function public.deploy_saved_route(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb,
  p_review jsonb, p_request uuid, p_allow_published boolean
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.deploy_saved_route(p_org, p_id, p_date, p_occurrence, p_crew, p_choices, p_review, p_request, p_allow_published)
$$;

create function public.saved_route_month(p_org uuid, p_month date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.saved_route_month(p_org, p_month)
$$;

create function public.create_route_service_job(
  p_org uuid, p_client uuid, p_property uuid, p_service uuid, p_kind public.job_kind, p_start date, p_end date,
  p_price bigint, p_duration integer, p_instructions text, p_window_start time, p_window_minutes integer
) returns uuid language sql security invoker set search_path = '' as $$
  select private.create_route_service_job(p_org, p_client, p_property, p_service, p_kind, p_start, p_end,
    p_price, p_duration, p_instructions, p_window_start, p_window_minutes)
$$;

do $$
declare
  signature text;
  ns text;
begin
  foreach signature in array array[
    'save_route_definition(uuid,uuid,integer,text,uuid,uuid[],jsonb)',
    'archive_route_definition(uuid,uuid,integer)',
    'set_saved_route_override(uuid,uuid,date,integer,text,date)',
    'preview_saved_route(uuid,uuid,date,date,uuid,jsonb)',
    'deploy_saved_route(uuid,uuid,date,date,uuid,jsonb,jsonb,uuid,boolean)',
    'saved_route_month(uuid,date)',
    'create_route_service_job(uuid,uuid,uuid,uuid,public.job_kind,date,date,bigint,integer,text,time,integer)'
  ] loop
    foreach ns in array array['public','private'] loop
      execute format('revoke all on function %I.%s from public, anon, authenticated, service_role', ns, signature);
      execute format('grant execute on function %I.%s to authenticated', ns, signature);
    end loop;
  end loop;
end;
$$;

revoke all on function private.relink_saved_route_deployments(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.relink_saved_route_deployments(uuid,uuid,uuid) to authenticated;

revoke all on function private.require_saved_route_office(uuid), private.valid_saved_route_date(date),
  private.saved_route_matches(public.saved_route_schedules,date), private.job_due_on(text,date,date)
  from public, anon, authenticated, service_role;
grant execute on function private.require_saved_route_office(uuid), private.valid_saved_route_date(date),
  private.saved_route_matches(public.saved_route_schedules,date) to authenticated;
