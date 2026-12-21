-- Distinguish an intentional published exception from lost coverage.
create or replace function private.saved_route_month(p_org uuid, p_month date)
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
      case when o.occurrence_date is not null and o.deployment_date is null then 'skipped'
      when r.id is null or exists (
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

create or replace function private.edit_published_run(p_org uuid,p_id uuid,p_occurrence date,p_revision integer,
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
    if rec.is_locked or rec.status<>'scheduled' or rec.updated_at>coalesce((dep.result->>'movedAt')::timestamptz,dep.created_at)
      or rec.edited>coalesce((dep.result->>'movedAt')::timestamptz,dep.created_at)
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
