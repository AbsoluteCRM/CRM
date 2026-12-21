-- Scheduling ownership survives removal from a saved route.
alter table public.jobs
  add column route_frequency public.service_frequency,
  drop constraint jobs_undated_one_off,
  drop constraint jobs_check1,
  add constraint jobs_schedule check (
    (route_frequency is null and (kind='recurring')=(rrule is not null)
      and (start_date is not null or (kind='one_off' and end_date is null and generated_through is null)))
    or (route_frequency is not null and (
      (kind='recurring' and route_frequency in ('weekly','biweekly','monthly'))
      or (kind='as_needed' and route_frequency='as_needed' and rrule is null)
      or (kind='one_off' and route_frequency='one_time' and rrule is null and (start_date is not null or (generated_through is null and end_date is null)))
    ))
  );

alter table public.saved_route_jobs
  add column active boolean not null default true,
  add column alternate boolean not null default false,
  add column first_run date,
  add column approvals jsonb not null default '{}',
  add column approved_by uuid,
  add column approval_revision integer,
  add column approved_version timestamptz;

update public.saved_route_jobs m set active=false from public.saved_routes r
where r.organization_id=m.organization_id and r.id=m.saved_route_id and r.archived_at is not null;
create unique index saved_route_one_assignment on public.saved_route_jobs(organization_id, job_id) where active;

create function private.route_frequency(j public.jobs) returns public.service_frequency
language sql immutable set search_path='' as $$
  select coalesce(j.route_frequency,case
    when j.kind='one_off' then 'one_time'::public.service_frequency
    when j.kind='as_needed' then 'as_needed'
    when j.rrule ~ '^FREQ=WEEKLY;BYDAY=(MO|TU|WE|TH|FR|SA|SU)$' then 'weekly'
    when j.rrule ~ '^FREQ=WEEKLY;INTERVAL=2;BYDAY=(MO|TU|WE|TH|FR|SA|SU)$' then 'biweekly'
    when j.rrule ~ '^FREQ=MONTHLY;BYMONTHDAY=([1-9]|[12][0-9]|3[01])$' then 'monthly'
  end)
$$;
revoke all on function private.route_frequency(public.jobs) from public,anon,authenticated,service_role;

-- Preflight verified no assigned recurring jobs with existing visits.
do $$ begin
  if exists(select 1 from public.saved_route_jobs m join public.jobs j
    on j.organization_id=m.organization_id and j.id=m.job_id where m.active and
    (private.route_frequency(j) is null or (j.kind='recurring' and exists(
      select 1 from public.visits v where v.organization_id=j.organization_id and v.job_id=j.id)))) then
    raise exception 'Reconcile existing saved recurring work before switching scheduling ownership';
  end if;
end $$;
update public.jobs j set route_frequency=private.route_frequency(j)
where exists(select 1 from public.saved_route_jobs m where m.organization_id=j.organization_id and m.job_id=j.id and m.active);

-- Anchor the phase on the first matching day, even for partial opening weeks.
create function private.route_due(s public.saved_route_schedules, day date,
  freq public.service_frequency, alternate boolean, effective date)
returns boolean language plpgsql immutable set search_path='' as $$
declare first_day date; period_start date; start_week date;
begin
  if day<effective then return false; end if;
  if day is null or freq in ('as_needed','one_time') then return true; end if;
  if freq is null or not private.saved_route_matches(s,day) then return false; end if;
  select min(s.start_date+i) into first_day from generate_series(0,62) i
    where private.saved_route_matches(s,s.start_date+i);
  if first_day is null then return false; end if;
  start_week:=first_day-extract(isodow from first_day)::int+1;
  period_start:=case when freq='monthly' then day-extract(day from day)::int+1
    else day-extract(isodow from day)::int+1 end;
  if freq='biweekly' and s.cadence='weekly' and
    ((period_start-start_week)/7)%2 <> alternate::int then return false; end if;
  return not exists(select 1 from generate_series(0,day-period_start-1) i
    where private.saved_route_matches(s,period_start+i));
end;
$$;
revoke all on function private.route_due(public.saved_route_schedules,date,public.service_frequency,boolean,date)
  from public,anon,authenticated,service_role;
create or replace function private.create_awaiting_job(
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
  if (p_kind='one_off' and (p_start is not null or p_end is not null)) or (p_start is not null and not private.valid_saved_route_date(p_start))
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
    rule := null;
  else
    raise exception 'select a service that matches the job schedule' using errcode = '22023';
  end if;

  insert into public.jobs (organization_id, client_id, property_id, kind, title, instructions, rrule, route_frequency,
    start_date, end_date, window_start, window_minutes, visit_duration_minutes, created_by)
  values (p_org, p_client, p_property, p_kind, service.name, nullif(btrim(p_instructions), ''), rule, service.frequency,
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
create or replace function public.create_awaiting_job(
  p_org uuid, p_client uuid, p_property uuid, p_service uuid, p_kind public.job_kind, p_start date, p_end date,
  p_price bigint, p_duration integer, p_instructions text, p_window_start time, p_window_minutes integer
) returns uuid language sql security invoker set search_path = '' as $$
  select private.create_awaiting_job(p_org, p_client, p_property, p_service, p_kind, p_start, p_end,
    p_price, p_duration, p_instructions, p_window_start, p_window_minutes)
$$;
revoke all on function public.create_awaiting_job(uuid,uuid,uuid,uuid,public.job_kind,date,date,bigint,integer,text,time,integer),private.create_awaiting_job(uuid,uuid,uuid,uuid,public.job_kind,date,date,bigint,integer,text,time,integer) from public,anon,service_role;
grant execute on function public.create_awaiting_job(uuid,uuid,uuid,uuid,public.job_kind,date,date,bigint,integer,text,time,integer),private.create_awaiting_job(uuid,uuid,uuid,uuid,public.job_kind,date,date,bigint,integer,text,time,integer) to authenticated;
create or replace function public.generate_visits(p_job_id uuid, p_dates date[], p_through date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.jobs;
  tz text;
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
  if j.route_frequency is not null or j.kind <> 'recurring' or j.status <> 'active' then
    return 0;
  end if;

  select timezone into tz from public.organizations where id = j.organization_id;

  insert into public.visits
    (organization_id, job_id, property_id, occurrence_date, scheduled_date, window_start, window_end, duration_minutes)
  select j.organization_id, j.id, j.property_id, d, d, lower(w), upper(w), j.visit_duration_minutes
  from unnest(p_dates) as d
  cross join lateral (select private.visit_window(d, j.window_start, j.window_minutes, tz) as w) win
  where d >= j.start_date
    and (j.end_date is null or d <= j.end_date)
    and (j.generated_through is null or d > j.generated_through)
    and d <= p_through
  on conflict (organization_id, job_id, occurrence_date) do nothing;
  get diagnostics n = row_count;

  update public.jobs
  set generated_through = greatest(coalesce(generated_through, p_through), p_through)
  where organization_id = j.organization_id and id = j.id;

  return n;
end;
$$;
create or replace function private.archive_route_definition(p_org uuid, p_id uuid, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_saved_route_office(p_org);
  update public.saved_routes set archived_at = now(), revision = revision + 1
  where organization_id = p_org and id = p_id and revision = p_revision and archived_at is null;
  if not found then raise exception 'saved route changed; reload it' using errcode = '40001'; end if;
  update public.saved_route_jobs set active=false where organization_id=p_org and saved_route_id=p_id;
  perform private.refresh_route_queue(p_org,p_id);
end;
$$;

-- A conversion retires surplus generated visits without erasing their history.
alter table public.visits add column retired_occurrence date;
create function private.route_conversion(p_org uuid,p_job uuid,p_schedule jsonb,p_alternate boolean)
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
      when private.route_due(s,v.occurrence_date,private.route_frequency(j),p_alternate,null) then 'reuse'
      else 'retire' end) order by v.id),'[]') into result
    from public.visits v where v.organization_id=p_org and v.job_id=p_job
      and (v.scheduled_date>=today or v.scheduled_date is null or v.occurrence_date>=today)
      and v.retired_occurrence is null;
  return result;
end;
$$;
create function public.route_conversion(p_org uuid,p_job uuid,p_schedule jsonb,p_alternate boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.route_conversion(p_org,p_job,p_schedule,p_alternate)
$$;
revoke all on function public.route_conversion(uuid,uuid,jsonb,boolean),private.route_conversion(uuid,uuid,jsonb,boolean) from public,anon,service_role;
grant execute on function public.route_conversion(uuid,uuid,jsonb,boolean),private.route_conversion(uuid,uuid,jsonb,boolean) to authenticated;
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
        conversion:=private.route_conversion(p_org,member.id,p_schedule,flip);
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
    freq:=j.frequency;
    due:=private.route_due(schedule,p_occurrence,freq,
      coalesce((p_choices->'alternates'->>j.id::text)::boolean,membership.alternate,false),membership.first_run);
    in_service:=j.kind='one_off' or ((j.start_date is null or p_date>=j.start_date)
      and (j.end_date is null or p_date<=j.end_date));
    consent:=(p_choices->'agreementOverrides'->>j.id::text)::date;
    if consent is not null and consent<>p_date then
      raise exception 'Agreement date changed' using errcode='40001';
    end if;
    if consent=p_date or (membership.approved_by is not null and membership.approved_version=j.updated_at
      and membership.approval_revision=(select revision from public.saved_routes
        where organization_id=p_org and id=schedule.saved_route_id)
      and (membership.approvals->>p_occurrence::text)::date=p_date) then in_service:=true; end if;

    if j.status<>'active' then
      reason:='job_inactive';
    elsif freq is null then
      reason:='unsupported_recurrence';
    elsif not due then
      action:='excluded'; reason:='off_cycle';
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
create or replace function private.route_preview_core(
  p_org uuid, p_id uuid, p_date date, p_occurrence date, p_crew uuid, p_choices jsonb
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  definition public.saved_routes;
  schedule public.saved_route_schedules;
  target public.routes;
  due_date date := coalesce(p_occurrence,p_date);
  effective date;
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

  if p_choices ? 'alternates' or coalesce(p_choices->'sources','{}')<>'{}' then
    raise exception 'Refresh the route schedule' using errcode='40001';
  end if;
  if p_occurrence is null and exists(select 1 from public.saved_route_schedules
    where organization_id=p_org and saved_route_id=p_id) then
    raise exception 'Select the run to deploy or move' using errcode='22023';
  end if;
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

  select coalesce(jsonb_agg(item),'[]'), count(*) filter (
    where item->>'action' in ('attached','reuse','move','create'))
  into items,count_eligible
  from private.route_service_items(p_org, schedule, p_date, p_occurrence, target.id,
    array(select job_id from public.saved_route_jobs where organization_id=p_org
      and saved_route_id=p_id order by position), p_choices) as x(item);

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
        jsonb_build_object('alternates',coalesce(cfg->'alternates','{}')) || case when selected_day=anchor then selection else '{}'::jsonb end) x(e)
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

  if exists(select 1 from jsonb_array_elements(review->'items') e where e->>'reason'='outside_agreement') then
    raise exception 'Approve agreement exceptions before deploying' using errcode='22023';
  end if;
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
create or replace function private.job_backlog(p_org uuid,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date;
begin
  perform private.require_saved_route_office(p_org);
  select (now() at time zone timezone)::date into today from public.organizations where id=p_org;
  return (with work as (
    select j.id job_id,null::uuid visit_id,null::date due_date,null::date occurrence_date
      from public.jobs j where j.organization_id=p_org and j.status='active' and
      ((j.kind='one_off' and j.start_date is null) or (j.route_frequency is not null and j.kind<>'one_off'))
      and not exists(select 1 from public.saved_route_jobs m where m.organization_id=p_org and m.job_id=j.id and m.active)
      and (j.kind<>'one_off' or not exists(select 1 from public.visits v where v.organization_id=p_org and v.job_id=j.id))
    union all
    select j.id,v.id,v.scheduled_date,v.occurrence_date from public.jobs j
      join public.visits v on v.organization_id=j.organization_id and v.job_id=j.id
      where j.organization_id=p_org and j.status='active' and j.kind<>'as_needed'
        and ((v.status='scheduled' and v.scheduled_date<=today) or v.status='unscheduled')
        and not exists(select 1 from public.route_stops st where st.organization_id=p_org and st.visit_id=v.id)
    union all
    select j.id,null,j.start_date+i,j.start_date+i from public.jobs j
      cross join lateral generate_series(0,least(j.end_date,today)-j.start_date) i
      where j.organization_id=p_org and j.status='active' and j.kind='recurring' and j.route_frequency is null
      and private.job_due_on(j.rrule,j.start_date,j.start_date+i)
      and not exists(select 1 from public.visits v where v.organization_id=p_org and v.job_id=j.id
        and (v.occurrence_date=j.start_date+i or (v.occurrence_date between j.start_date+i-7 and j.start_date+i+7
          and not private.job_due_on(j.rrule,j.start_date,v.occurrence_date))))
  ), page as (
    select w.*,j.route_frequency,j.title,j.kind,c.display_name client_name from work w
      join public.jobs j on j.id=w.job_id and j.organization_id=p_org
      join public.clients c on c.organization_id=p_org and c.id=j.client_id
      order by w.due_date nulls first,w.job_id,w.visit_id
      limit least(101,greatest(1,p_limit)) offset greatest(0,p_offset)
  ) select coalesce(jsonb_agg(page),'[]') from page);
end;
$$;
create or replace function private.schedule_backlog_job(p_org uuid,p_job uuid,p_visit uuid,p_occurrence date,p_date date,p_crew uuid)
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
  if p_visit is null and (j.kind='recurring' and j.route_frequency is not null or exists(
    select 1 from public.saved_route_jobs where organization_id=p_org and job_id=p_job and active
  )) then raise exception 'Schedule this job through its route' using errcode='22023'; end if;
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
