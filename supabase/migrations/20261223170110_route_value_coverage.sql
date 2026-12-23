create or replace function private.read_saved_route_value(p_org uuid,p_id uuid,p_start date,p_end date,p_chunk date)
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
 ), period_coverage as materialized (
   -- Every chunk must notice a removed or restored stop anywhere in the selected period.
   select distinct v.job_id,v.id,d.deployment_date as day,rs.visit_id is null as missing
   from receipts d join public.saved_route_deployment_visits dv on dv.organization_id=p_org and dv.deployment_id=d.id
   left join public.visits v on v.organization_id=p_org and v.id=dv.visit_id
   left join public.route_stops rs on rs.organization_id=p_org and rs.route_id=d.route_id and rs.visit_id=v.id
   where d.deployment_date>=p_start and d.deployment_date<(p_end + interval '1 month')::date
     and not exists(select 1 from overrides o where o.occurrence_date=d.occurrence_date and o.deployment_date is null)
 ), published as (
   select * from period_coverage where day>=p_chunk and day<stop_day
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
      (select jsonb_agg(jsonb_build_array(d.id,d.occurrence_date,d.deployment_date,d.route_id) order by d.id)
         from receipts d),
      (select jsonb_agg(c order by c.day,c.job_id,c.id,c.missing) from period_coverage c))::text),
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
