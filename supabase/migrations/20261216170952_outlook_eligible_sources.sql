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
  selected_date date;
  reserved_sources jsonb := '{}';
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
    'kind',j.kind,'rrule',j.rrule,'startDate',j.start_date,'endDate',j.end_date,
    'lines',coalesce((select jsonb_agg(jsonb_build_object('name',svc.name,'description',l.description)
      order by l.position) from public.job_line_items l
      left join public.services svc on svc.organization_id=p_org and svc.id=l.service_id
      where l.organization_id=p_org and l.job_id=j.id),'[]')) order by array_position(ids,j.id))
    into jobs from public.jobs j join public.clients c on c.organization_id=p_org and c.id=j.client_id
    where j.organization_id=p_org and j.id=any(ids);
  if coalesce(jsonb_array_length(jobs),0)<>cardinality(ids) then
    raise exception 'Invalid route jobs' using errcode='22023';
  end if;

  -- A typed date is a proposal. Reserve it only when the selected run
  -- can actually take the visit, including consent and existing visit checks.
  if rid is not null and selected_day is not null and selection ? 'sources' then
    select deployment_date into selected_date from public.saved_route_occurrence_overrides
      where organization_id=p_org and saved_route_id=rid and occurrence_date=selected_day;
    if not found then selected_date := selected_day; end if;
    if selected_date is not null then
      select jsonb_object_agg(item->>'jobId', item->'sourceDate') into reserved_sources
      from jsonb_array_elements(private.route_preview_core(
        p_org,rid,selected_date,selected_day,crew,selection)->'items') x(item)
      where item->>'action' in ('create','move','reuse')
        and selection->'sources'->>(item->>'jobId') = item->>'sourceDate';
    end if;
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
        'action',case when actual.id is not null then 'attached' when reserved then 'excluded' else e->>'action' end,
        'reason',case when actual.id is not null then null when reserved then 'selected_elsewhere' else e->>'reason' end)), '[]')
      from private.route_service_items(p_org,s,day,anchor,coalesce(r.route_id,t.id),ids,
        case when selected_day=anchor then selection else '{}'::jsonb end) x(e)
      left join lateral (
        select v.id,v.occurrence_date from public.saved_route_deployment_visits dv
        join public.visits v on v.organization_id=p_org and v.id=dv.visit_id
        join public.route_stops st on st.organization_id=p_org and st.visit_id=v.id and st.route_id=r.route_id
        where dv.organization_id=p_org and dv.deployment_id=r.receipt and v.job_id=(e->>'jobId')::uuid
        order by v.id limit 1
      ) actual on true
      cross join lateral (select selected_day<>anchor and e->>'action' in ('create','move','reuse')
        and reserved_sources->>(e->>'jobId')=e->>'sourceDate' as reserved) flags
    ) end) order by anchor) into runs
  from runs_in_month r left join public.routes t on t.organization_id=p_org and t.crew_id=crew and t.route_date=day
    left join public.routes published on published.organization_id=p_org and published.id=r.route_id;
  return jsonb_build_object('jobs',coalesce(jobs,'[]'),'runs',coalesce(runs,'[]'));
end;
$$;
