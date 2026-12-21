begin;
set local search_path = extensions, public;

create temp table saved_route_test_ids (key text primary key, id uuid not null);
create temp table saved_route_test_json (key text primary key, document jsonb not null);
grant all on saved_route_test_ids, saved_route_test_json to authenticated;

create function pg_temp.test_id(p_key text) returns uuid language sql as $$
  select id from saved_route_test_ids where key = p_key
$$;
create function pg_temp.test_json(p_key text) returns jsonb language sql as $$
  select document from saved_route_test_json where key = p_key
$$;

grant execute on function pg_temp.test_id(text), pg_temp.test_json(text) to authenticated;

select no_plan();
do $$
declare s public.saved_route_schedules;
begin
  s.cadence:='weekly'; s.weekdays:=array[3,5]; s.start_date:='2032-03-03';
  if private.route_due(s,'2032-03-05','biweekly',false,'2032-03-04')
    or not private.route_due(s,'2032-03-10','biweekly',false,'2032-03-04')
    or not private.route_due(s,'2032-03-17','biweekly',true,'2032-03-04')
    then raise exception 'Midweek membership phase changed'; end if;
end;
$$;


insert into auth.users (id, email, aud, role) values
  ('7a6c629a-14dc-46ca-8069-87c7770c8841', 'saved-route-dispatcher@test.local', 'authenticated', 'authenticated'),
  ('7a6c629a-14dc-46ca-8069-87c7770c8842', 'saved-route-worker@test.local', 'authenticated', 'authenticated');
insert into public.organizations(name, slug)
values ('Saved Route Test', 'pgtap-saved-route'), ('Other Route Test', 'pgtap-saved-route-other');
insert into saved_route_test_ids select slug, id from public.organizations
where slug in ('pgtap-saved-route','pgtap-saved-route-other');
insert into public.organization_members(organization_id, user_id, role, display_name) values
  (pg_temp.test_id('pgtap-saved-route'), '7a6c629a-14dc-46ca-8069-87c7770c8841', 'dispatcher', 'Dispatcher'),
  (pg_temp.test_id('pgtap-saved-route'), '7a6c629a-14dc-46ca-8069-87c7770c8842', 'worker', 'Worker');

insert into public.crews(organization_id, name) values (pg_temp.test_id('pgtap-saved-route'), 'Crew A');
insert into saved_route_test_ids
select 'crew', id from public.crews where organization_id = pg_temp.test_id('pgtap-saved-route');
insert into public.clients(organization_id, display_name)
values (pg_temp.test_id('pgtap-saved-route'), 'Saved Route Customer');
insert into saved_route_test_ids
select 'client', id from public.clients where organization_id = pg_temp.test_id('pgtap-saved-route');
insert into public.properties(organization_id, client_id, address_line1, city)
values (pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('client'), '100 Test Place', 'Calgary');
insert into saved_route_test_ids
select 'property', id from public.properties where organization_id = pg_temp.test_id('pgtap-saved-route');
insert into public.services (organization_id, name, frequency)
values (pg_temp.test_id('pgtap-saved-route'), 'Snow service', 'as_needed'),
       (pg_temp.test_id('pgtap-saved-route'), 'Fortnightly lawn', 'biweekly'),
       (pg_temp.test_id('pgtap-saved-route'), 'Weekly lawn', 'weekly');
insert into saved_route_test_ids select name, id from public.services
where organization_id = pg_temp.test_id('pgtap-saved-route');
insert into public.services(organization_id,name,frequency) values(pg_temp.test_id('pgtap-saved-route'),'Repair','one_time');
insert into saved_route_test_ids select 'repair',id from public.services where organization_id=pg_temp.test_id('pgtap-saved-route') and name='Repair';
select set_config('request.jwt.claims', '{"sub":"7a6c629a-14dc-46ca-8069-87c7770c8841","role":"authenticated"}', true);
set local role authenticated;
select ok(not has_function_privilege('authenticated','private.publish_saved_routes()','execute'),'cron entry is private');
do $$
declare org uuid:=pg_temp.test_id('pgtap-saved-route'); crew uuid:=pg_temp.test_id('crew');
  monday date:=date_trunc('week',now())::date+14; job uuid; route uuid; repair uuid; preview jsonb;
begin
  repair:=public.create_route_service_job(org,pg_temp.test_id('client'),pg_temp.test_id('property'),pg_temp.test_id('repair'),
    'one_off',null,null,1000,20,null,null,null);
  insert into saved_route_test_ids values('undated',repair);
  if public.job_backlog(org,0,10)->0->>'job_id' is distinct from repair::text then raise exception 'Missing undated job'; end if;
  begin
    perform public.save_route_definition(org,null,null,'Invalid template',crew,array[repair],
      jsonb_build_object('cadence','weekly','weekdays',array[1],'startDate',monday,'endDate',monday+14,'publishMode','full'));
    raise exception 'One-time work accepted in template';
  exception when sqlstate '22023' then
    if sqlerrm<>'Add one-time work to an individual day' then raise; end if;
  end;
  perform public.schedule_backlog_job(org,repair,null,null,monday,crew);
  job:=public.create_awaiting_job(org,pg_temp.test_id('client'),pg_temp.test_id('property'),pg_temp.test_id('Weekly lawn'),
    'recurring',monday-1,monday+14,1000,20,null,null,null);
  insert into saved_route_test_ids values('weekly',job);
  route:=public.save_route_definition(org,null,null,'Automated lawn',crew,array[job],
    jsonb_build_object('cadence','weekly','weekdays',array[1],'startDate',monday-1,'endDate',monday+14,'publishMode','full'));
  insert into saved_route_test_ids values('automatic',route);
  preview:=public.preview_saved_route(org,route,monday+7,monday+7,crew,'{}');
  if preview->'items'->0->>'sourceDate' is distinct from (monday+7)::text then raise exception 'Monday mismatch %',preview; end if;
end;
$$;
select is((select count(*) from public.visits where job_id=pg_temp.test_id('undated')),1::bigint,'one-off scheduled once');
select is(public.job_backlog(pg_temp.test_id('pgtap-saved-route'),0,10),'[]'::jsonb,'scheduled work leaves backlog');
reset role;
select private.publish_saved_routes();
select private.publish_saved_routes();
select is((select count(*) from public.saved_route_runs where saved_route_id=pg_temp.test_id('automatic') and reason='route_draft'),1::bigint,'draft held');
select is((select count(*) from public.routes where crew_id=pg_temp.test_id('crew') and status='published'),2::bigint,'following weeks published');
select is((select count(*) from public.visits where job_id=pg_temp.test_id('weekly') and scheduled_date=occurrence_date),2::bigint,'Monday route determines visit identity');
set local role authenticated;
-- Re-review the same occurrence twice. Only its first receipt added A.
-- The second receipt appends B and the last simply confirms coverage.
do $$
declare org uuid:=pg_temp.test_id('pgtap-saved-route'); route uuid:=pg_temp.test_id('automatic');
  crew uuid:=pg_temp.test_id('crew'); day date:=date_trunc('week',now())::date+21;
  preview jsonb; extra uuid; result jsonb;
begin
  extra:=public.create_route_service_job(org,pg_temp.test_id('client'),pg_temp.test_id('property'),
    pg_temp.test_id('Snow service'),'as_needed',day,null,1200,15,null,null,null);
  perform public.save_route_definition(org,route,1,'Automated lawn',crew,array[pg_temp.test_id('weekly'),extra],
    jsonb_build_object('cadence','weekly','weekdays',array[1],'startDate',day-8,'endDate',day+7,'publishMode','full'));
  for i in 1..2 loop
    preview:=public.preview_saved_route(org,route,day,day,crew,'{}');
    result:=public.deploy_saved_route(org,route,day,day,crew,'{}',preview,gen_random_uuid(),true);
  end loop;
  if result->>'status' is distinct from 'covered' then raise exception 'Expected coverage receipt'; end if;
end;
$$;
select public.edit_published_run(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('automatic'),
  date_trunc('week',now())::date+21,2,'move',date_trunc('week',now())::date+22,'{}');
select public.edit_published_run(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('automatic'),
  date_trunc('week',now())::date+28,3,'skip',null,'{}');
select is((select count(*) from public.route_stops st join public.routes r on r.id=st.route_id
  where r.crew_id=pg_temp.test_id('crew') and r.route_date=date_trunc('week',now())::date+22),2::bigint,
  'a coverage-only receipt preserves edit ownership for both earlier additions');
select is((select count(*) from public.routes where crew_id=pg_temp.test_id('crew') and status='published'),1::bigint,'skip removes empty day');

select is((select entry->>'status' from jsonb_array_elements(public.saved_route_month(
  pg_temp.test_id('pgtap-saved-route'),date_trunc('month',date_trunc('week',now())+interval '28 days')::date)->'entries') entry
  where entry->>'savedRouteId'=pg_temp.test_id('automatic')::text and entry->>'occurrenceDate'=(date_trunc('week',now())::date+28)::text),
  'skipped','a deliberate skip does not look like missing coverage');

-- Confirm retirement of the unused Thursday before publishing on Tuesdays.
reset role;
insert into public.crews(organization_id,name) values (pg_temp.test_id('pgtap-saved-route'),'Crew B');
insert into saved_route_test_ids select 'crew-b',id from public.crews
  where organization_id=pg_temp.test_id('pgtap-saved-route') and name='Crew B';
insert into public.jobs(organization_id,client_id,property_id,kind,title,start_date,end_date,rrule)
select pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('client'),pg_temp.test_id('property'),'recurring',
  'Alternate Thursdays',date_trunc('week',now())::date+29,date_trunc('week',now())::date+46,
  'FREQ=WEEKLY;INTERVAL=2;BYDAY=TH';
insert into saved_route_test_ids select 'fortnight',id from public.jobs
  where organization_id=pg_temp.test_id('pgtap-saved-route') and title='Alternate Thursdays';
select public.generate_visits(pg_temp.test_id('fortnight'),array[date_trunc('week',now())::date+31],
  date_trunc('week',now())::date+31);
insert into saved_route_test_ids select 'generated',id from public.visits
  where organization_id=pg_temp.test_id('pgtap-saved-route') and job_id=pg_temp.test_id('fortnight');
set local role authenticated;
insert into saved_route_test_ids select 'rolling',public.save_route_definition(
  pg_temp.test_id('pgtap-saved-route'),null,null,'Rolling Tuesdays',pg_temp.test_id('crew-b'),
  array[pg_temp.test_id('fortnight')],jsonb_build_object('cadence','weekly','weekdays',array[2],
  'startDate',date_trunc('week',now())::date+29,'endDate',date_trunc('week',now())::date+46,
  'publishMode','rolling','leadDays',37,'conversions',jsonb_build_object(pg_temp.test_id('fortnight'),
    public.route_conversion(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('fortnight'),
      jsonb_build_object('cadence','weekly','weekdays',array[2],'startDate',date_trunc('week',now())::date+29),false))));
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('rolling'),
  date_trunc('week',now())::date+36,date_trunc('week',now())::date+36,pg_temp.test_id('crew-b'),'{}')
  ->'items'->0->>'reason','off_cycle','biweekly visit is excluded on the intervening week');
reset role;
select private.publish_saved_routes();
select is((select status::text from public.visits where id=pg_temp.test_id('generated')),'cancelled','surplus visit retired');
select is((select scheduled_date from public.visits where job_id=pg_temp.test_id('fortnight') and status='scheduled'),
  date_trunc('week',now())::date+29,'Tuesday deployment creates the route occurrence');
select is((select count(*) from public.routes where crew_id=pg_temp.test_id('crew-b')),1::bigint,
  'rolling horizon neither publishes beyond lead time nor creates empty routes');
select is(public.generate_visits(pg_temp.test_id('fortnight'),array[date_trunc('week',now())::date+31],
  date_trunc('week',now())::date+31),0,'generation cannot duplicate a moved appointment');
set local role authenticated;
-- A retired Thursday is a valid destination for the published Tuesday.
savepoint move_to_retired;
select public.edit_published_run(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('rolling'),
  date_trunc('week',now())::date+29,1,'move',date_trunc('week',now())::date+31,'{}');
do $$ begin
  if (select count(*) from public.visits where job_id=pg_temp.test_id('fortnight')
    and scheduled_date=date_trunc('week',now())::date+31 and status='scheduled')<>1 then
    raise exception 'Expected one scheduled visit on the retired date'; end if;
end $$;
rollback to move_to_retired;
savepoint confirm_move;
select public.edit_published_run(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('rolling'),
  date_trunc('week',now())::date+29,1,'move_confirmed',date_trunc('week',now())::date+50,'{}');
do $$ begin
  if not exists(select 1 from public.saved_route_deployments where organization_id=pg_temp.test_id('pgtap-saved-route')
    and saved_route_id=pg_temp.test_id('rolling') and is_current
    and result#>>'{moveApprovals,0,actorId}'=auth.uid()::text
    and result#>>'{moveApprovals,0,jobs,0,jobId}'=pg_temp.test_id('fortnight')::text
    and result#>>'{moveApprovals,0,revision}'='1'
    and result#>>'{moveApprovals,0,date}'=(date_trunc('week',now())::date+50)::text) then
    raise exception 'Published move approval was lost'; end if;
end $$;
rollback to confirm_move;
insert into saved_route_test_ids select 'snow',public.create_route_service_job(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('client'),pg_temp.test_id('property'),pg_temp.test_id('Snow service'),'as_needed',
  date_trunc('week',now())::date,null,1200,15,null,null,null);
select is((select count(*) from public.visits where job_id=pg_temp.test_id('snow')),0::bigint,
  'a snow agreement waits without a due visit');
insert into saved_route_test_ids select 'append',public.save_route_definition(
  pg_temp.test_id('pgtap-saved-route'),null,null,'Append',pg_temp.test_id('crew-b'),
  array[pg_temp.test_id('snow')],jsonb_build_object('cadence','weekly','weekdays',array[2],
  'startDate',date_trunc('week',now())::date+29,'endDate',date_trunc('week',now())::date+29,'publishMode','full'));
reset role;
select private.publish_saved_routes();
select private.publish_saved_routes();
select is((select count(*) from public.route_stops s join public.routes r on r.id=s.route_id
  where r.crew_id=pg_temp.test_id('crew-b') and r.status='published'),2::bigint,
  'automatic append adds a standing visit to a published day once');
select is((select count(*) from public.visits where job_id=pg_temp.test_id('snow')),1::bigint,
  'scheduler retries do not duplicate a standing visit');
set local role authenticated;
select throws_ok($$select public.job_backlog(pg_temp.test_id('pgtap-saved-route-other'),0,10)$$,
  '42501','access to route planning denied','backlog rejects cross-tenant access');
select set_config('request.jwt.claims', '{"sub":"7a6c629a-14dc-46ca-8069-87c7770c8842","role":"authenticated"}', true);
select throws_ok($$select public.job_backlog(pg_temp.test_id('pgtap-saved-route'),0,10)$$,
  '42501','access to route planning denied','workers cannot see office backlog');

select set_config('request.jwt.claims', '{"sub":"7a6c629a-14dc-46ca-8069-87c7770c8841","role":"authenticated"}', true);
set local role authenticated;
do $$
declare org uuid:=pg_temp.test_id('pgtap-saved-route'); j uuid; r uuid; c uuid:=pg_temp.test_id('crew'); p jsonb;
begin
  j:=public.create_awaiting_job(org,pg_temp.test_id('client'),pg_temp.test_id('property'),
    pg_temp.test_id('Snow service'),'as_needed',null,null,1000,15,null,null,null);
  r:=public.save_route_definition(org,null,null,'Storm',c,array[j],null);
  begin
    perform public.save_route_definition(org,null,null,'Duplicate',c,array[j],null);
    raise exception 'Duplicate assignment';
  exception when serialization_failure then null; end;
  for i in 0..1 loop
    p:=public.preview_saved_route(org,r,date '2030-01-01'+i,null,c,'{}');
    perform public.deploy_saved_route(org,r,date '2030-01-01'+i,null,c,'{}',p,gen_random_uuid(),false);
  end loop;
  if (select count(*) from public.visits where job_id=j)<>2 then raise exception 'Two events expected'; end if;
  perform public.archive_route_definition(org,r,1);
  perform public.save_route_definition(org,null,null,'Reassigned',c,array[j],null);
end;
$$;
insert into saved_route_test_ids select 'direct',public.create_route_service_job(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('client'),pg_temp.test_id('property'),pg_temp.test_id('repair'),'one_off',null,null,500,30,null,null,null);
update public.jobs set start_date='2030-01-01' where id=pg_temp.test_id('direct');
select throws_ok($$update public.jobs set start_date=null where id=pg_temp.test_id('direct')$$,
  '23514',null,'office updates cannot reset the one-off creation trigger');
select is((select count(*) from public.visits where job_id=pg_temp.test_id('direct')),1::bigint,'one-off assignment is once only');

-- Out of agreement consent applies to one run only.
do $$
declare
  org uuid:=pg_temp.test_id('pgtap-saved-route');
  crew uuid:=pg_temp.test_id('crew');
  job uuid; route uuid; review jsonb; outlook jsonb; opts jsonb;
  cfg jsonb:='{"cadence":"weekly","weekdays":[2],"startDate":"2032-01-06","endDate":"2032-02-03"}';
  req uuid:=gen_random_uuid();
begin
  job:=public.create_awaiting_job(org,pg_temp.test_id('client'),pg_temp.test_id('property'),
    pg_temp.test_id('Weekly lawn'),'recurring','2032-01-08','2032-02-05',1000,20,null,'09:00',60);
  route:=public.save_route_definition(org,null,null,'Tuesday outlook',crew,array[job],cfg);
  outlook:=public.route_deployment_outlook(org,jsonb_build_object('month','2032-02-01','schedule',cfg,'jobIds',array[job]));
  if outlook#>>'{runs,0,items,0,sourceDate}' is distinct from '2032-02-03' then raise exception 'Expected Tuesday'; end if;
  if exists(select from public.visits where job_id=job) then raise exception 'Outlook created a visit'; end if;
  review:=public.preview_saved_route(org,route,'2032-01-06','2032-01-06',crew,'{}');
  if review#>>'{items,0,reason}' is distinct from 'outside_agreement' then raise exception 'Consent required'; end if;
  opts:=jsonb_build_object('agreementOverrides',jsonb_build_object(job,'2032-01-06'));
  review:=public.preview_saved_route(org,route,'2032-01-06','2032-01-06',crew,opts);
  for i in 1..2 loop
    perform public.deploy_saved_route(org,route,'2032-01-06','2032-01-06',crew,opts,review,req,false);
  end loop;
  if (select count(*) from public.visits where job_id=job and scheduled_date='2032-01-06'
      and occurrence_date='2032-01-06' and window_start is not null)<>1 then raise exception 'Timed override failed'; end if;
  begin
    perform public.preview_saved_route(org,route,'2032-01-13','2032-01-13',crew,opts);
    raise exception 'Replayed consent';
  exception when sqlstate '40001' then null; end;
  perform public.set_saved_route_override(org,route,'2032-01-27',1,'move','2032-02-01');
  opts:='{}';
  outlook:=jsonb_build_object('savedRouteId',route,'revision',2,'schedule',cfg,'jobIds',array[job],
    'occurrenceDate','2032-01-27','choices',opts);
  if public.route_deployment_outlook(org,outlook||'{"month":"2032-01-01"}')#>>'{runs,3,date}'
       is distinct from '2032-02-01' or
     public.route_deployment_outlook(org,outlook||'{"month":"2032-02-01"}')#>>'{runs,0,items,0,action}'
       is distinct from 'create' then raise exception 'Cross-month projection'; end if;
  begin
    perform public.route_deployment_outlook(pg_temp.test_id('pgtap-saved-route-other'),outlook);
    raise exception 'Cross-tenant projection';
  exception when insufficient_privilege then null; end;
end;
$$;
select pass('Outlook and timed agreement override preserve the original occurrence on retry');

-- Weekly and alternating service are anchored to the schedule, independent of agreement dates.
do $$
declare org uuid:=pg_temp.test_id('pgtap-saved-route'); c uuid:=pg_temp.test_id('crew');
  a uuid; b uuid; r uuid; cfg jsonb; preview jsonb; svc uuid;
begin
  svc:=pg_temp.test_id('Fortnightly lawn');
  a:=public.create_awaiting_job(org,pg_temp.test_id('client'),pg_temp.test_id('property'),svc,'recurring',
    null,null,1000,15,null,null,null);
  b:=public.create_awaiting_job(org,pg_temp.test_id('client'),pg_temp.test_id('property'),svc,'recurring',
    '2032-04-01',null,1000,15,null,null,null);
  cfg:=jsonb_build_object('cadence','weekly','weekdays',array[3,5],'startDate','2032-03-03','endDate','2032-03-31',
    'alternates',jsonb_build_object(b,true),'approvals',jsonb_build_object(b,jsonb_build_object('2032-03-10','2032-03-10')));
  r:=public.save_route_definition(org,null,null,'Spring lawn',c,array[a,b],cfg);
  if public.generate_visits(a,array[date '2032-03-06'],'2032-03-06')<>0 then raise exception 'Independent generation'; end if;
  for i in 0..3 loop
    preview:=public.preview_saved_route(org,r,date '2032-03-03'+7*i,date '2032-03-03'+7*i,c,'{}');
    if preview->'items'->(i%2)->>'action' is distinct from (case when i=3 then 'blocked' else 'create' end)
      or preview->'items'->(1-i%2)->>'reason' is distinct from 'off_cycle' then raise exception 'Phase mismatch %',preview; end if;
  end loop;
  preview:=public.preview_saved_route(org,r,'2032-03-05','2032-03-05',c,'{}');
  if preview#>>'{items,0,reason}' is distinct from 'off_cycle' then raise exception 'Duplicate weekday'; end if;
  preview:=public.route_deployment_outlook(org,jsonb_build_object('savedRouteId',r,'revision',1,
    'month','2032-03-01','schedule',cfg,'jobIds',array[a,b]));
  if preview#>>'{runs,2,items,1,reason}' is distinct from 'outside_agreement' then
    raise exception 'Editing the approved window must show stale consent %',preview; end if;
end;
$$;
select pass('Alternating phases, bounded consent, multiple route days and generation isolation');

select * from finish();
rollback;
