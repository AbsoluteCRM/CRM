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
    -- Keep legacy definitions editable, but add new one-time work only to a day.
    if member.kind='one_off' and not coalesce(prior ? member.id::text,false) then
      raise exception 'Add one-time work to an individual day' using errcode='22023';
    end if;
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
create or replace function private.edit_published_run(p_org uuid,p_id uuid,p_occurrence date,p_revision integer,
  p_action text,p_date date,p_remove uuid[]) returns void language plpgsql security definer set search_path='' as $$
declare confirmed boolean:=false; added_at timestamptz; moved_at timestamptz;
  dep public.saved_route_deployments; old_day public.routes; target public.routes;
  tz text; today date; rec record; n int:=0; pos int; w tstzrange;
begin
  perform private.require_saved_route_office(p_org);
  if p_action='move_confirmed' then
    p_action:='move';
    confirmed:=true;
  end if;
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
    -- A replacement receipt lists only newly appended visits. Find the
    -- original addition in this run's history, never an unrelated attachment.
    -- A coverage-only review is not permission to overwrite newer edits.
    select max(h.created_at) filter (where h.result->'visitIds' ? rec.id::text),
           max((h.result->>'movedAt')::timestamptz)
      into added_at, moved_at
    from public.saved_route_deployment_visits link
    join public.saved_route_deployments h
      on h.organization_id=link.organization_id and h.id=link.deployment_id
    where link.organization_id=p_org and link.visit_id=rec.id
      and h.saved_route_id=p_id and h.occurrence_date=p_occurrence;
    if rec.is_locked or rec.status<>'scheduled' or added_at is null
      or rec.updated_at>greatest(added_at,moved_at)
      or rec.edited>greatest(added_at,moved_at)
      or exists(
        select 1 from public.saved_route_deployment_visits link join public.saved_route_deployments other
        on other.organization_id=link.organization_id and other.id=link.deployment_id
        where link.organization_id=p_org and link.visit_id=rec.id and other.id<>dep.id and other.is_current)
      then raise exception 'Shared or changed stops require review' using errcode='55000';
    end if;
    delete from public.route_stops where organization_id=p_org and id=rec.stop_id;
    if p_action='move' then
      if rec.job_status<>'active' or (not confirmed and rec.kind<>'one_off' and (p_date<rec.start_date or p_date>rec.end_date))
        or exists(select 1 from public.visits where organization_id=p_org and job_id=rec.job_id
          and scheduled_date=p_date and retired_occurrence is null)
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
  if p_action='remove' and n=(select count(*) from public.saved_route_deployment_visits
    where organization_id=p_org and deployment_id=dep.id) then
    p_action:='skip';
  end if;
  if p_action='skip' then
    delete from public.saved_route_runs where organization_id=p_org and saved_route_id=p_id and occurrence_date=p_occurrence;
  end if;
  if p_action='move' then
    perform public.publish_route(p_org,target.id);
    update public.saved_route_deployments set route_id=target.id,deployment_date=p_date,
      result=result || jsonb_build_object('movedAt',now()) where organization_id=p_org and id=dep.id;
    update public.saved_route_runs set deployment_date=p_date,updated_at=now()
      where organization_id=p_org and saved_route_id=p_id and occurrence_date=p_occurrence;
  end if;
  if p_action='remove' then
    -- Retain the original input and result for request replay. An intentional
    -- removal no longer counts as missing coverage for the remaining stops.
    delete from public.saved_route_deployment_visits where organization_id=p_org and deployment_id=dep.id
      and visit_id=any(p_remove);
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
