-- A proposed definition needs fresh approvals. A preview of a single saved
-- run uses the current revision's approvals and phase.
create or replace function private.route_deployment_outlook(p_org uuid, p_input jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  s public.saved_route_schedules;
  cfg jsonb := p_input->'schedule';
  rid uuid := (p_input->>'savedRouteId')::uuid;
  crew uuid := (p_input->>'crewId')::uuid;
  first_date date := (p_input->>'month')::date;
  selected_day date := (p_input->>'occurrenceDate')::date;
  selection jsonb := coalesce(p_input->'choices','{}');
  ids uuid[];
  jobs jsonb;
  runs jsonb;
begin
  perform private.require_saved_route_office(p_org);
  if not private.valid_saved_route_date(first_date) or extract(day from first_date)<>1
    or jsonb_array_length(p_input->'jobIds')>500 then
    raise exception 'Invalid outlook page' using errcode='22023';
  end if;
  if rid is not null and not exists (select 1 from public.saved_routes
    where organization_id=p_org and id=rid and archived_at is null and revision=(p_input->>'revision')::int)
    then raise exception 'Saved route changed' using errcode='40001'; end if;
  if crew is not null and not exists (select 1 from public.crews where organization_id=p_org
    and id=crew and archived_at is null and disabled_at is null)
    then raise exception 'Crew not found' using errcode='P0002'; end if;

  s.saved_route_id:=rid;
  s.start_date := (cfg->>'startDate')::date;
  s.end_date := (cfg->>'endDate')::date;
  s.cadence := cfg->>'cadence';
  s.month_day := (cfg->>'monthDay')::smallint;
  s.weekdays := array(select distinct d::smallint from jsonb_array_elements_text(cfg->'weekdays') x(d));
  if not private.valid_saved_route_date(s.start_date)
    or (s.end_date is not null and (not private.valid_saved_route_date(s.end_date) or s.end_date<s.start_date))
    or not coalesce((s.cadence='monthly' and s.month_day between 1 and 31)
      or (s.cadence in ('weekly','biweekly') and cardinality(s.weekdays) between 1 and 7
        and s.weekdays <@ array[1,2,3,4,5,6,7]::smallint[]),false) then
    raise exception 'Invalid route schedule' using errcode='22023';
  end if;

  ids := array(select id::uuid from jsonb_array_elements_text(p_input->'jobIds') x(id));
  select jsonb_agg(jsonb_build_object('jobId',j.id,'title',j.title,'clientName',c.display_name,
    'frequency',private.route_frequency(j),'kind',j.kind,'rrule',j.rrule,'startDate',j.start_date,'endDate',j.end_date,
    'lines',coalesce((select jsonb_agg(jsonb_build_object('name',svc.name,'description',l.description)
      order by l.position) from public.job_line_items l
      left join public.services svc on svc.organization_id=p_org and svc.id=l.service_id
      where l.organization_id=p_org and l.job_id=j.id),'[]')) order by array_position(ids,j.id))
    into jobs from public.jobs j join public.clients c on c.organization_id=p_org and c.id=j.client_id
    where j.organization_id=p_org and j.id=any(ids);
  if coalesce(jsonb_array_length(jobs),0)<>cardinality(ids) then
    raise exception 'Invalid route jobs' using errcode='22023';
  end if;

  with days as (
    select first_date+i as anchor from generate_series(0,30) i
    where first_date+i < first_date+interval '1 month'
  ), runs_in_month as (
    select anchor, case when dep.route_id is not null then dep.deployment_date when o.occurrence_date is null then anchor else o.deployment_date end as day,
      q.state,q.reason,dep.route_id,dep.id as receipt
    from days left join public.saved_route_occurrence_overrides o on o.organization_id=p_org
      and o.saved_route_id=rid and o.occurrence_date=anchor
    left join public.saved_route_runs q on q.organization_id=p_org and q.saved_route_id=rid
      and q.occurrence_date=anchor and (selected_day is not null or q.state='published')
    left join public.saved_route_deployments dep on dep.organization_id=p_org
      and dep.saved_route_id=rid and dep.occurrence_date=anchor and dep.is_current
    where private.saved_route_matches(s,anchor) or dep.route_id is not null
  )
  select jsonb_agg(jsonb_build_object('occurrenceDate',anchor,'date',day,
    'state',case when day is null then 'skipped' when published.status='published' then 'published'
      else coalesce(state,'projected') end,'reason',r.reason,
    'items',case when day is null then '[]'::jsonb else (
      select coalesce(jsonb_agg(jsonb_build_object('jobId',e->'jobId',
        'sourceDate',coalesce(to_jsonb(actual.occurrence_date),e->'sourceDate'),
        'action',case when actual.id is not null then 'attached' when r.receipt is not null then 'excluded' else e->>'action' end,
        'reason',case when actual.id is not null then null when r.receipt is not null then 'not_due' else e->>'reason' end)), '[]')
      from private.route_service_items(p_org,s,day,anchor,coalesce(r.route_id,t.id),ids,
        case when selected_day is null then jsonb_build_object('alternates',coalesce(cfg->'alternates','{}'))
          when selected_day=anchor then selection else '{}'::jsonb end) x(e)
      left join lateral (
        select v.id,v.occurrence_date from public.saved_route_deployment_visits dv
        join public.visits v on v.organization_id=p_org and v.id=dv.visit_id
        join public.route_stops st on st.organization_id=p_org and st.visit_id=v.id and st.route_id=r.route_id
        where dv.organization_id=p_org and dv.deployment_id=r.receipt and v.job_id=(e->>'jobId')::uuid
        order by v.id limit 1
      ) actual on true
    ) end) order by anchor) into runs
  from runs_in_month r left join public.routes t on t.organization_id=p_org and t.crew_id=crew and t.route_date=day
    left join public.routes published on published.organization_id=p_org and published.id=r.route_id;
  return jsonb_build_object('jobs',coalesce(jobs,'[]'),'runs',coalesce(runs,'[]'));
end;
$$;
create or replace function private.route_service_items(p_org uuid, schedule public.saved_route_schedules,
  p_date date, p_occurrence date, p_target uuid, p_jobs uuid[], p_choices jsonb)
returns setof jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  j record;
  v public.visits;
  choices uuid[];
  chosen uuid;
  assigned_route uuid;
  due_date date := coalesce(p_occurrence, p_date);
  consent date;
  due boolean;
  membership public.saved_route_jobs;
  freq public.service_frequency;
  in_service boolean;
  action text;
  reason text;
begin
  for j in
    select job.*, private.route_frequency(job) as frequency, client.display_name, property.address_line1, property.city,
           area.name as area_name, coalesce(rotation_crew.id, default_crew.id) as area_crew
    from unnest(p_jobs) with ordinality saved(job_id,position)
    join public.jobs job on job.organization_id = p_org and job.id = saved.job_id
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
    order by saved.position
  loop
    v := null;
    assigned_route := null;
    reason := null;
    action := 'blocked';
    choices := '{}';
    chosen := (p_choices->>j.id::text)::uuid;
    due_date := coalesce(p_occurrence,p_date);
    select * into membership from public.saved_route_jobs
      where organization_id=p_org and saved_route_id=schedule.saved_route_id and job_id=j.id and active;
    if not found and schedule.saved_route_id is not null and j.kind='recurring'
        and p_choices ? 'alternates' then
      select (now() at time zone timezone)::date into membership.first_run
        from public.organizations where id=p_org and schedule.start_date<(now() at time zone timezone)::date;
    end if;
    freq:=j.frequency;
    due:=private.route_due(schedule,p_occurrence,freq,
      coalesce((p_choices->'alternates'->>j.id::text)::boolean,membership.alternate,false),membership.first_run);
    in_service:=j.kind='one_off' or ((j.start_date is null or p_date>=j.start_date)
      and (j.end_date is null or p_date<=j.end_date));
    consent:=(p_choices->'agreementOverrides'->>j.id::text)::date;
    if consent is not null and consent<>p_date then
      raise exception 'Agreement date changed' using errcode='40001';
    end if;
    if consent=p_date or (not (p_choices ? 'alternates') and membership.approved_by is not null and membership.approved_version=j.updated_at
      and membership.approval_revision=(select revision from public.saved_routes
        where organization_id=p_org and id=schedule.saved_route_id)
      and (membership.approvals->>p_occurrence::text)::date=p_date) then in_service:=true; end if;

    if j.status<>'active' then
      reason:='job_inactive';
    elsif freq is null then
      reason:='unsupported_recurrence';
    elsif not due then
      action:='excluded'; reason:='off_cycle';
    elsif j.kind='recurring' and exists (
      -- Reassigning or editing the route must not create another visit
      -- for a service period that has already been deployed.
      select 1 from public.visits x
      join public.saved_route_deployment_visits dv on dv.organization_id=x.organization_id and dv.visit_id=x.id
      join public.saved_route_deployments dep on dep.organization_id=dv.organization_id and dep.id=dv.deployment_id
      where x.organization_id=p_org and x.job_id=j.id and dep.is_current
        and dep.occurrence_date<>p_occurrence and x.status not in ('skipped','cancelled')
        and case when freq='monthly' then
          date_trunc('month',dep.occurrence_date::timestamp)=date_trunc('month',p_occurrence::timestamp)
        else date_trunc('week',dep.occurrence_date::timestamp)=date_trunc('week',p_occurrence::timestamp) end
    ) then
      reason:='visit_routed';
    elsif not in_service then
      reason:='outside_agreement';
    elsif j.kind='recurring' and exists (
      select 1 from public.visits x where x.organization_id=p_org and x.job_id=j.id
        and x.scheduled_date=p_date and x.retired_occurrence is null and (x.occurrence_date<>due_date or x.status<>'scheduled')
    ) then reason:='visit_moved';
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
        where organization_id = p_org and job_id = j.id and scheduled_date = p_date and retired_occurrence is null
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
        elsif v.scheduled_date = p_date and assigned_route is not null and assigned_route = p_target then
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
          action := 'create';
        else
          action := 'excluded';
          reason := 'not_due';
        end if;
      end if;
    end if;

    return next jsonb_build_object(
      'sourceDate', due_date, 'jobId', j.id, 'title', j.title, 'clientName', j.display_name, 'address', j.address_line1, 'city', j.city,
      'area', j.area_name, 'areaCrewId', j.area_crew, 'action', action, 'reason', reason,
      'visitId', v.id, 'existingDate', v.scheduled_date, 'assignedRouteId', assigned_route,
      'jobUpdatedAt', j.updated_at, 'visitUpdatedAt', v.updated_at,
      'visitChoices', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', candidate.id, 'windowStart', candidate.window_start, 'status', candidate.status
      ) order by candidate.window_start nulls last, candidate.id), '[]')
        from public.visits candidate where candidate.organization_id = p_org and candidate.id = any(choices))
    );
  end loop;

end;
$$;
create or replace function private.route_due(s public.saved_route_schedules, day date,
  freq public.service_frequency, alternate boolean, effective date)
returns boolean language plpgsql immutable set search_path='' as $$
declare first_day date; period_start date; start_week date;
begin
  if day<effective then return false; end if;
  if day is null or freq in ('as_needed','one_time') then return true; end if;
  if freq is null or not private.saved_route_matches(s,day) then return false; end if;
  period_start:=case when freq='monthly' then day-extract(day from day)::int+1
    else day-extract(isodow from day)::int+1 end;
  if freq='biweekly' and s.cadence='weekly' then
    -- A job added after the first route day of a week starts next week.
    first_day:=greatest(s.start_date,effective);
    if exists(select 1 from generate_series(1,extract(isodow from first_day)::int-1) i
      where private.saved_route_matches(s,first_day-i)) then
      first_day:=first_day+8-extract(isodow from first_day)::int;
    end if;
    select min(first_day+i) into first_day from generate_series(0,6) i
      where private.saved_route_matches(s,first_day+i);
    if first_day is null then return false; end if;
    start_week:=first_day-extract(isodow from first_day)::int+1;
    if ((period_start-start_week)/7)%2 <> alternate::int then return false; end if;
  end if;
  return not exists(select 1 from generate_series(0,day-period_start-1) i
    where private.saved_route_matches(s,period_start+i));
end;
$$;
create or replace function private.route_conversion(p_org uuid,p_job uuid,p_schedule jsonb,p_alternate boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare j public.jobs; s public.saved_route_schedules; today date; result jsonb;
begin
  perform private.require_saved_route_office(p_org);
  select * into j from public.jobs where organization_id=p_org and id=p_job;
  if not found or j.kind<>'recurring' or j.route_frequency is not null then
    raise exception 'Standalone recurring job required' using errcode='22023';
  end if;
  if private.route_frequency(j) is null then
    raise exception 'This frequency requires standalone scheduling' using errcode='22023';
  end if;
  select (now() at time zone timezone)::date into today from public.organizations where id=p_org;
  s.start_date:=(p_schedule->>'startDate')::date;
  s.end_date:=(p_schedule->>'endDate')::date;
  s.cadence:=p_schedule->>'cadence';
  s.month_day:=(p_schedule->>'monthDay')::smallint;
  s.weekdays:=array(select value::smallint from jsonb_array_elements_text(p_schedule->'weekdays'));
  select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'date',v.scheduled_date,'updatedAt',v.updated_at,
    'action',case when v.status<>'scheduled' or v.occurrence_date is null or v.is_exception
      or v.updated_at<>v.created_at or v.scheduled_date is distinct from v.occurrence_date
      or v.instructions is not null or v.actual_start is not null
      or exists(select 1 from public.route_stops t where t.organization_id=p_org and t.visit_id=v.id)
      or exists(select 1 from public.invoice_visits i where i.organization_id=p_org and i.visit_id=v.id)
      or exists(select 1 from public.saved_route_deployment_visits dv where dv.organization_id=p_org and dv.visit_id=v.id)
      then 'protected'
      when private.route_due(s,v.occurrence_date,private.route_frequency(j),p_alternate,case when p_schedule->>'savedRouteId' is not null then today end) then 'reuse'
      else 'retire' end) order by v.id),'[]') into result
    from public.visits v where v.organization_id=p_org and v.job_id=p_job
      and (v.scheduled_date>=today or v.scheduled_date is null or v.occurrence_date>=today)
      and v.retired_occurrence is null;
  return result;
end;
$$;
create or replace function private.save_route_definition(
  p_org uuid, p_id uuid, p_revision integer, p_name text, p_crew uuid, p_jobs uuid[], p_schedule jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved_id uuid := p_id;
  start_day date;
  end_day date;
  days smallint[];
  member public.jobs;
  freq public.service_frequency;
  flip boolean;
  conversion jsonb;
  prior jsonb;
  sched public.saved_route_schedules;
  consent jsonb;
  today date;
  first_day date;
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
  select (now() at time zone timezone)::date into today from public.organizations where id=p_org;
  select * into sched from public.saved_route_schedules where organization_id=p_org and saved_route_id=saved_id;
  select jsonb_object_agg(job_id,first_run) into prior from public.saved_route_jobs
    where organization_id=p_org and saved_route_id=saved_id;
  perform id from public.jobs where organization_id=p_org and (id=any(p_jobs) or prior ? id::text) order by id for update;
  delete from public.saved_route_jobs where organization_id=p_org and saved_route_id=saved_id;
  for member in select * from public.jobs where organization_id=p_org and id=any(p_jobs) order by id loop
    freq:=private.route_frequency(member);
    flip:=coalesce((p_schedule->'alternates'->>member.id::text)::boolean,false);
    if member.status<>'active' or freq is null or
      (member.kind='recurring' and (sched.cadence is null
        or (freq='weekly' and sched.cadence<>'weekly') or (freq='biweekly' and sched.cadence='monthly')))
      or (flip and (freq<>'biweekly' or sched.cadence is distinct from 'weekly')) then
      raise exception 'Choose a route that supports this service frequency' using errcode='22023';
    end if;
    if exists(select 1 from public.saved_route_jobs where organization_id=p_org and job_id=member.id and active) then
      raise exception 'Job already assigned to another route' using errcode='40001';
    end if;
    if member.route_frequency is null then
      if member.kind='recurring' then
        perform id from public.visits where organization_id=p_org and job_id=member.id order by id for update;
        conversion:=private.route_conversion(p_org,member.id,p_schedule || jsonb_build_object('savedRouteId',p_id),flip);
        if conversion is distinct from p_schedule->'conversions'->member.id::text
          or conversion @> '[{"action":"protected"}]' then
          raise exception 'Review standalone visits before conversion' using errcode='40001';
        end if;
        update public.visits set status='cancelled',retired_occurrence=occurrence_date,occurrence_date=null
          where organization_id=p_org and job_id=member.id and id in
          (select (e->>'id')::uuid from jsonb_array_elements(conversion) e where e->>'action'='retire');
      end if;
      update public.jobs set route_frequency=freq where organization_id=p_org and id=member.id returning * into member;
    end if;
    first_day:=case when prior ? member.id::text then (prior->>member.id::text)::date
      when member.kind='recurring' and p_id is not null and sched.start_date<today then today end;
    consent:=coalesce(p_schedule->'approvals'->member.id::text,'{}');
    if jsonb_typeof(consent)<>'object' or exists(
      select 1 from jsonb_each_text(consent) a where not private.saved_route_matches(sched,a.key::date)
      or a.value::date is distinct from coalesce((select deployment_date from public.saved_route_occurrence_overrides
        where organization_id=p_org and saved_route_id=saved_id and occurrence_date=a.key::date),a.key::date)
      or not coalesce(a.value::date<member.start_date or a.value::date>member.end_date,false)
    ) then raise exception 'Agreement dates changed' using errcode='40001'; end if;
    insert into public.saved_route_jobs(organization_id,saved_route_id,job_id,position,alternate,first_run,
      approvals,approved_by,approval_revision,approved_version)
    values(p_org,saved_id,member.id,array_position(p_jobs,member.id),flip,first_day,
      consent,case when consent<>'{}' then auth.uid() end,
      (select revision from public.saved_routes where organization_id=p_org and id=saved_id),member.updated_at);
  end loop;
  perform private.refresh_route_queue(p_org,saved_id);
  return saved_id;
end;
$$;
