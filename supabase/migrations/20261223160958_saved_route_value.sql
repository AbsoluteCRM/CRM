-- Route estimates never modify billing or the definition revision.
create table public.saved_route_rates (
 organization_id uuid not null, saved_route_id uuid not null, job_id uuid not null,
 basis text not null check (basis in ('monthly','per_visit')),
 amount_cents bigint not null check (amount_cents >= 0),
 primary key (organization_id,saved_route_id,job_id),
 foreign key (organization_id,saved_route_id,job_id) references public.saved_route_jobs
   (organization_id,saved_route_id,job_id) deferrable initially deferred,
 foreign key (organization_id,job_id) references public.jobs(organization_id,id),
 foreign key (organization_id,saved_route_id) references public.saved_routes(organization_id,id) on delete cascade
);
create index saved_route_rates_job on public.saved_route_rates(organization_id,job_id);
create table public.saved_route_counts (
 organization_id uuid not null, saved_route_id uuid not null, job_id uuid not null,
 month date not null check (private.valid_saved_route_date(month) and extract(day from month)=1),
 visits integer not null check (visits>=0),
 primary key (organization_id,saved_route_id,job_id,month),
 foreign key (organization_id,saved_route_id,job_id) references public.saved_route_jobs
   (organization_id,saved_route_id,job_id) deferrable initially deferred,
 foreign key (organization_id,job_id) references public.jobs(organization_id,id),
 foreign key (organization_id,saved_route_id) references public.saved_routes(organization_id,id) on delete cascade
);
create index saved_route_counts_job on public.saved_route_counts(organization_id,job_id);
create table public.saved_route_offers (
 organization_id uuid not null, saved_route_id uuid not null,
 start_month date not null, end_month date not null,
 mode text not null check (mode in ('flat','percent')),
 amount_cents bigint check (amount_cents>=0),
 percentage numeric(7,4) check (percentage between 0 and 999.9999),
 check (private.valid_saved_route_date(start_month) and private.valid_saved_route_date(end_month)
   and extract(day from start_month)=1 and extract(day from end_month)=1 and start_month<=end_month),
 check ((mode='flat')=(amount_cents is not null) and (mode='percent')=(percentage is not null)),
 primary key (organization_id,saved_route_id,start_month,end_month),
 foreign key (organization_id,saved_route_id) references public.saved_routes(organization_id,id) on delete cascade
);
create table public.saved_route_value_versions (
 organization_id uuid not null, saved_route_id uuid not null, version integer not null default 0,
 primary key (organization_id,saved_route_id),
 foreign key (organization_id,saved_route_id) references public.saved_routes(organization_id,id) on delete cascade
);
do $$
declare tbl text;
begin
 foreach tbl in array array['saved_route_rates','saved_route_counts','saved_route_offers','saved_route_value_versions'] loop
   execute format('alter table public.%I enable row level security',tbl);
   execute format('revoke all on public.%I from public, anon, authenticated',tbl);
   execute format('grant select on public.%I to authenticated',tbl);
   execute format($p$create policy revenue_read on public.%I for select to authenticated
     using (organization_id = any (array(select private.my_org_ids('{owner,admin}'))))$p$,tbl);
 end loop;
end;
$$;

-- Run cleanup inside the existing locked save. Deferred FKs survive membership replacement.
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
  delete from public.saved_route_rates where organization_id=p_org and saved_route_id=saved_id and not (job_id=any(p_jobs));
  delete from public.saved_route_counts where organization_id=p_org and saved_route_id=saved_id and not (job_id=any(p_jobs));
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

create function private.route_value_guard(p_org uuid,p_id uuid,p_start date,p_end date)
returns void language plpgsql stable set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from private.my_org_ids('{owner,admin}') o where o=p_org)
   or not exists(select 1 from public.saved_routes where organization_id=p_org and id=p_id and archived_at is null)
 then raise exception 'Unavailable route' using errcode='42501'; end if;
 if not private.valid_saved_route_date(p_start) or not private.valid_saved_route_date(p_end)
    or extract(day from p_start)<>1 or extract(day from p_end)<>1 or p_end<p_start
 then raise exception 'Invalid period' using errcode='22023'; end if;
end;
$$;
revoke all on function private.route_value_guard from public,anon,authenticated,service_role;

create function private.read_saved_route_value(p_org uuid,p_id uuid,p_start date,p_end date,p_chunk date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 stop_day date;
 result jsonb;
begin
 perform private.route_value_guard(p_org,p_id,p_start,p_end);
 if p_chunk is null or p_chunk not between p_start and p_end or extract(day from p_chunk)<>1
 then raise exception 'Invalid chunk' using errcode='22023'; end if;
 stop_day:=least((p_chunk+interval '12 months')::date,(p_end+interval '1 month')::date);
 with months as (
   select m::date as month from generate_series(p_chunk::timestamp,stop_day::timestamp-interval '1 day',interval '1 month') m
 ), schedule as (
   select s as sched from public.saved_route_schedules s where organization_id=p_org and saved_route_id=p_id
 ), members as materialized (
   select m.*,j.title,j.start_date,j.end_date,j.updated_at,private.route_frequency(j) as freq,
     (select sum(l.amount_cents)::text from public.job_line_items l where l.organization_id=p_org and l.job_id=j.id) as price,
     r.basis,r.amount_cents
   from public.saved_route_jobs m join public.jobs j on j.organization_id=p_org and j.id=m.job_id
   left join public.saved_route_rates r on r.organization_id=p_org and r.saved_route_id=p_id and r.job_id=m.job_id
   where m.organization_id=p_org and m.saved_route_id=p_id and m.active
 ), overrides as (
   select * from public.saved_route_occurrence_overrides where organization_id=p_org and saved_route_id=p_id
 ), candidates as (
   select p_chunk+i as nominal from generate_series(0,stop_day-p_chunk-1) i
   union select occurrence_date from overrides where deployment_date>=p_chunk and deployment_date<stop_day
 ), receipts as (
   select * from public.saved_route_deployments where organization_id=p_org and saved_route_id=p_id and is_current
 ), runs as (
   select nominal,case when o.occurrence_date is null then nominal else o.deployment_date end as day,sched
   from candidates cross join schedule left join overrides o on o.occurrence_date=nominal
   where private.saved_route_matches(sched,nominal)
     and not exists(select 1 from receipts where occurrence_date=nominal)
 ), planned as (
   select m.job_id,r.day from members m cross join runs r
   where r.day>=p_chunk and r.day<stop_day and private.route_due(r.sched,r.nominal,m.freq,m.alternate,m.first_run)
    and ((r.day>=m.start_date or m.start_date is null) and (r.day<=m.end_date or m.end_date is null)
      or (m.approved_by is not null and m.approved_version=m.updated_at and m.approval_revision=(select revision from public.saved_routes where organization_id=p_org and id=p_id)
        and m.approvals->>r.nominal::text=r.day::text))
 ), published as (
   select distinct v.job_id,v.id,d.deployment_date as day,rs.visit_id is null as missing
   from receipts d join public.saved_route_deployment_visits dv on dv.organization_id=p_org and dv.deployment_id=d.id
   left join public.visits v on v.organization_id=p_org and v.id=dv.visit_id
   left join public.route_stops rs on rs.organization_id=p_org and rs.route_id=d.route_id and rs.visit_id=v.id
   where d.deployment_date>=p_chunk and d.deployment_date<stop_day
     and not exists(select 1 from overrides o where o.occurrence_date=d.occurrence_date and o.deployment_date is null)
 ), totals as (
   select job_id,date_trunc('month',day::timestamp)::date as month,count(*) as visits
   from (select * from planned union all select job_id,day from published where not missing) t group by 1,2
 ), details as (
   select m.position,m.job_id,m.title,m.price,m.basis,m.amount_cents,m.freq,
    jsonb_agg(jsonb_build_object('month',a.month,'scheduled',coalesce(t.visits,0),'override',c.visits,
      'active',greatest(a.month,m.start_date,(s.sched).start_date)<=
      least((a.month+interval '1 month')::date-1,m.end_date,(s.sched).end_date)) order by a.month) as months
   from members m cross join months a left join schedule s on true
   left join totals t on t.job_id=m.job_id and t.month=a.month
   left join public.saved_route_counts c on c.organization_id=p_org and c.saved_route_id=p_id and c.job_id=m.job_id and c.month=a.month
   group by 1,2,3,4,5,6,7
 )
 select jsonb_build_object('revision',sr.revision,'version',coalesce(ver.version,0),
   'fingerprint',md5(jsonb_build_array(sr.revision,(select jsonb_agg(m order by position) from members m),
      (select jsonb_agg(o order by occurrence_date) from overrides o),
      (select jsonb_agg(d.id order by d.id) from receipts d))::text),
   'missing',exists(select 1 from published where missing),
   'offer',case when f.mode is not null then jsonb_build_object('mode',f.mode,'value',coalesce(f.amount_cents::text,f.percentage::text)) end,
   'jobs',coalesce((select jsonb_agg(jsonb_build_object('id',job_id,'title',title,'price',price,'frequency',freq,
     'rate',case when basis is not null then jsonb_build_object('basis',basis,'cents',amount_cents::text) end,
     'months',months) order by position) from details),'[]'::jsonb))
 into result from public.saved_routes sr
 left join public.saved_route_value_versions ver on ver.organization_id=p_org and ver.saved_route_id=p_id
 left join public.saved_route_offers f on f.organization_id=p_org and f.saved_route_id=p_id and f.start_month=p_start and f.end_month=p_end
 where sr.organization_id=p_org and sr.id=p_id;
 return result;
end;
$$;

create function private.save_saved_route_value(p_org uuid,p_id uuid,p_start date,p_end date,p_revision int,p_version int,p_patch jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare
 current_revision int;
 current_version int;
 item jsonb;
 job uuid;
 mon date;
 val jsonb;
 seen text[]:='{}';
 k text;
begin
 perform private.route_value_guard(p_org,p_id,p_start,p_end);
 select revision into current_revision from public.saved_routes where organization_id=p_org and id=p_id and archived_at is null for update;
 select version into current_version from public.saved_route_value_versions where organization_id=p_org and saved_route_id=p_id;
 if current_revision is null or current_revision is distinct from p_revision or coalesce(current_version,0) is distinct from p_version
 then raise exception 'Route estimate changed' using errcode='40001'; end if;
 if jsonb_typeof(p_patch) is distinct from 'object' or p_patch-'rates'-'counts'-'offer'<>'{}' or p_patch='{}'
 then raise exception 'Invalid patch' using errcode='22023'; end if;
 for item in select * from jsonb_array_elements(p_patch->'rates') loop
   job:=(item->>'jobId')::uuid;
   k:=job::text;
   val:=item->'rate';
   if k=any(seen) or val is null or not exists(select 1 from public.saved_route_jobs where organization_id=p_org and saved_route_id=p_id and job_id=job and active)
   then raise exception 'Invalid rate' using errcode='22023'; end if;
   seen:=array_append(seen,k);
   delete from public.saved_route_rates where organization_id=p_org and saved_route_id=p_id and job_id=job;
   if val<>'null' then
     insert into public.saved_route_rates values(p_org,p_id,job,val->>'basis',(val->>'cents')::bigint);
   end if;
 end loop;
 for item in select * from jsonb_array_elements(p_patch->'counts') loop
   job:=(item->>'jobId')::uuid;
   mon:=(item->>'month')::date;
   k:=job::text||mon::text;
   if k=any(seen) or mon is null or mon not between p_start and p_end or extract(day from mon)<>1 or item->'visits' is null
      or not exists(select 1 from public.saved_route_jobs where organization_id=p_org and saved_route_id=p_id and job_id=job and active)
   then raise exception 'Invalid count' using errcode='22023'; end if;
   seen:=array_append(seen,k);
   delete from public.saved_route_counts where organization_id=p_org and saved_route_id=p_id and job_id=job and month=mon;
   if item->'visits'<>'null' then
     insert into public.saved_route_counts values(p_org,p_id,job,mon,(item->>'visits')::integer);
   end if;
 end loop;
 if p_patch ? 'offer' then
   delete from public.saved_route_offers where organization_id=p_org and saved_route_id=p_id and start_month=p_start and end_month=p_end;
   val:=p_patch->'offer';
   if val<>'null' then
     if val->>'mode'='percent' and (val->>'value') !~ '^[0-9]{1,3}([.][0-9]{1,4})?$'
     then raise exception 'Invalid percentage' using errcode='22023'; end if;
     insert into public.saved_route_offers values(p_org,p_id,p_start,p_end,val->>'mode',
       case when val->>'mode'='flat' then (val->>'value')::bigint end,
       case when val->>'mode'='percent' then (val->>'value')::numeric end);
   end if;
 end if;
 insert into public.saved_route_value_versions values(p_org,p_id,p_version+1)
 on conflict (organization_id,saved_route_id) do update set version=excluded.version;
 return p_version+1;
end;
$$;

create function public.read_saved_route_value(p_org uuid,p_id uuid,p_start date,p_end date,p_chunk date)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.read_saved_route_value(p_org,p_id,p_start,p_end,p_chunk)
$$;
create function public.save_saved_route_value(p_org uuid,p_id uuid,p_start date,p_end date,p_revision int,p_version int,p_patch jsonb)
returns integer language sql security invoker set search_path='' as $$
 select private.save_saved_route_value(p_org,p_id,p_start,p_end,p_revision,p_version,p_patch)
$$;
revoke all on function private.read_saved_route_value,private.save_saved_route_value,
 public.read_saved_route_value,public.save_saved_route_value from public,anon,service_role;
grant execute on function private.read_saved_route_value,private.save_saved_route_value,
 public.read_saved_route_value,public.save_saved_route_value to authenticated;
