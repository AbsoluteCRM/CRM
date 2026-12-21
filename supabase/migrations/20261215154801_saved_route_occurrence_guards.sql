-- Both the office RPC and direct office updates must consume the one-off
-- transition. The existing check forbids clearing a date with a watermark.
create function private.mark_one_off_scheduled() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.start_date is null and new.start_date is not null and new.kind='one_off' then
    if exists(select 1 from public.visits where organization_id=old.organization_id and job_id=old.id) then
      raise exception 'One-time work already has a visit' using errcode='55000';
    end if;
    new.generated_through := new.start_date;
  end if;
  return new;
end;
$$;
revoke all on function private.mark_one_off_scheduled() from public,anon,authenticated,service_role;
create trigger mark_one_off_scheduled before update of start_date on public.jobs
  for each row execute function private.mark_one_off_scheduled();

-- Search in bounded pages, stopping as soon as a page has an eligible
-- suggestion. A finite agreement ends the search. For an open agreement,
-- the supported weekly and monthly rules have at most 61 days between dates.
create function private.nearest_open_service(p_org uuid,p_job uuid,p_rule text,p_start date,p_end date,p_day date)
returns date language plpgsql stable set search_path='' as $$
declare
  radius integer := 0;
  answer date;
  last_day date := least(p_end,date '9999-12-31');
begin
  if private.job_due_on(p_rule,p_start,p_day) is null then return null; end if;
  while radius<=greatest(p_day-p_start,last_day-p_day) loop
    select p_day+i into answer
    from (select generate_series(radius,radius+61) i
          union all select generate_series(-radius-61,least(-radius,-1))) distances
    where p_day+i between p_start and last_day and private.job_due_on(p_rule,p_start,p_day+i)
      and not exists (
        select 1 from public.visits v where v.organization_id=p_org and v.job_id=p_job
          and v.occurrence_date=p_day+i and (v.status<>'scheduled' or v.is_exception or
            v.scheduled_date is distinct from v.occurrence_date or nullif(btrim(v.instructions),'') is not null
            or exists(select 1 from public.route_stops st where st.organization_id=p_org and st.visit_id=v.id))
      )
    order by abs(i),i limit 1;
    if found then return answer; end if;
    radius:=radius+62;
  end loop;
  return null;
end;
$$;
revoke all on function private.nearest_open_service(uuid,uuid,text,date,date,date) from public,anon,authenticated,service_role;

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
        -- Preserve an earlier manual choice before looking for another
        -- suggestion. The existing choice resolver handles ambiguous days.
        select array[coalesce(x.occurrence_date,p_date)] into sources
        from public.visits x where x.organization_id=p_org and x.job_id=j.id
          and x.scheduled_date=p_date and x.status='scheduled'
        order by (x.id=chosen) desc,x.occurrence_date nulls last,x.id limit 1;
        if not found then
          sources := array[private.nearest_open_service(p_org,j.id,j.rrule,j.start_date,j.end_date,p_date)];
        end if;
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
          if j.kind='recurring' and p_occurrence is null and requested is null then
            due_date := coalesce(v.occurrence_date,p_date);
          end if;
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
