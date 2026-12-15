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
  perform public.schedule_backlog_job(org,repair,null,null,monday,crew);
  job:=public.create_route_service_job(org,pg_temp.test_id('client'),pg_temp.test_id('property'),pg_temp.test_id('Weekly lawn'),
    'recurring',monday-1,monday+14,1000,20,null,null,null);
  insert into saved_route_test_ids values('weekly',job);
  route:=public.save_route_definition(org,null,null,'Automated lawn',crew,array[job],
    jsonb_build_object('cadence','weekly','weekdays',array[1],'startDate',monday-1,'endDate',monday+14,'publishMode','full'));
  insert into saved_route_test_ids values('automatic',route);
  preview:=public.preview_saved_route(org,route,monday+7,monday+7,crew,'{}');
  if preview->'items'->0->>'sourceDate' is distinct from (monday+6)::text then raise exception 'Sunday mismatch %',preview; end if;
end;
$$;
select is((select count(*) from public.visits where job_id=pg_temp.test_id('undated')),1::bigint,'one-off scheduled once');
select is(public.job_backlog(pg_temp.test_id('pgtap-saved-route'),0,10),'[]'::jsonb,'scheduled work leaves backlog');
reset role;
select private.publish_saved_routes();
select private.publish_saved_routes();
select is((select count(*) from public.saved_route_runs where saved_route_id=pg_temp.test_id('automatic') and reason='route_draft'),1::bigint,'draft held');
select is((select count(*) from public.routes where crew_id=pg_temp.test_id('crew') and status='published'),2::bigint,'following weeks published');
select is((select count(*) from public.visits where job_id=pg_temp.test_id('weekly') and scheduled_date=occurrence_date+1),2::bigint,'nearest Sunday moved only once');
set local role authenticated;
select public.edit_published_run(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('automatic'),
  date_trunc('week',now())::date+21,1,'move',date_trunc('week',now())::date+22,'{}');
select public.edit_published_run(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('automatic'),
  date_trunc('week',now())::date+28,2,'skip',null,'{}');
select is((select count(*) from public.routes where crew_id=pg_temp.test_id('crew') and status='published'),1::bigint,'skip removes empty day');

select is((select entry->>'status' from jsonb_array_elements(public.saved_route_month(
  pg_temp.test_id('pgtap-saved-route'),date_trunc('month',date_trunc('week',now())+interval '28 days')::date)->'entries') entry
  where entry->>'savedRouteId'=pg_temp.test_id('automatic')::text and entry->>'occurrenceDate'=(date_trunc('week',now())::date+28)::text),
  'skipped','a deliberate skip does not look like missing coverage');

-- A Tuesday rollout must use the service's Thursday identity, including when
-- the visit was generated before dispatch. Use a separate crew and dates.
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
  'publishMode','rolling','leadDays',37));
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('rolling'),
  date_trunc('week',now())::date+36,date_trunc('week',now())::date+36,pg_temp.test_id('crew-b'),'{}')
  ->'items'->0->>'reason','off_cycle','biweekly visit is excluded on the intervening week');
reset role;
select private.publish_saved_routes();
select is((select scheduled_date from public.visits where id=pg_temp.test_id('generated')),
  date_trunc('week',now())::date+29,'Tuesday deployment moves the generated Thursday appointment');
select is((select count(*) from public.routes where crew_id=pg_temp.test_id('crew-b')),1::bigint,
  'rolling horizon neither publishes beyond lead time nor creates empty routes');
select is(public.generate_visits(pg_temp.test_id('fortnight'),array[date_trunc('week',now())::date+31],
  date_trunc('week',now())::date+31),0,'generation cannot duplicate a moved appointment');
set local role authenticated;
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

select * from finish();
rollback;
