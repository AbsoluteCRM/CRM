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

select set_config('request.jwt.claims', '{"sub":"7a6c629a-14dc-46ca-8069-87c7770c8841","role":"authenticated"}', true);
set local role authenticated;

insert into saved_route_test_ids
select 'Snow job', public.create_route_service_job(
  pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('client'), pg_temp.test_id('property'),
  pg_temp.test_id('Snow service'), 'as_needed', '2026-01-01', null, 5000, 35, 'Clear the walk', '06:00', 180
);
insert into saved_route_test_ids
select 'Lawn job', public.create_awaiting_job(
  pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('client'), pg_temp.test_id('property'),
  pg_temp.test_id('Weekly lawn'), 'recurring', '2026-01-05', null, 3500, 25, null, null, null
);
insert into saved_route_test_ids
select 'Snow route', public.save_route_definition(
  pg_temp.test_id('pgtap-saved-route'), null, null, 'Snow route', null,
  array[pg_temp.test_id('Snow job')], null
);
insert into saved_route_test_ids
select 'Lawn route', public.save_route_definition(
  pg_temp.test_id('pgtap-saved-route'), null, null, 'Lawn route', null, array[pg_temp.test_id('Lawn job')],
  '{"cadence":"weekly","weekdays":[1],"startDate":"2026-01-05","endDate":"2026-01-26"}'
);
create function pg_temp.estimate() returns jsonb language sql as $$
 select public.read_saved_route_value(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),'2026-01-01','2026-01-01','2026-01-01')
$$;
create function pg_temp.save_estimate() returns int language sql as $$
 select public.save_saved_route_value(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),'2026-01-01','2026-01-01',1,0,
 jsonb_build_object('rates',jsonb_build_array(jsonb_build_object('jobId',pg_temp.test_id('Lawn job'),'rate','{"basis":"monthly","cents":"30000"}'::jsonb)),
 'counts',jsonb_build_array(jsonb_build_object('jobId',pg_temp.test_id('Lawn job'),'month','2026-01-01','visits',0)),
 'offer','{"mode":"percent","value":"33.3333"}'::jsonb))
$$;
select throws_ok('select pg_temp.estimate()','42501',null,'dispatcher cannot read');
select throws_ok('select pg_temp.save_estimate()','42501',null,'dispatcher cannot write');
reset role;
update public.organization_members set role='admin' where organization_id=pg_temp.test_id('pgtap-saved-route') and role='dispatcher';
set local role authenticated;
select is(pg_temp.estimate()#>>'{jobs,0,months,0,scheduled}','4','four Mondays');
select is(pg_temp.estimate()#>>'{jobs,0,price}','3500','live price');
select is(pg_temp.save_estimate(),1,'saved');
select is(pg_temp.estimate()#>>'{jobs,0,months,0,override}','0','explicit zero');
select is(pg_temp.estimate()#>>'{offer,value}','33.3333','percentage precision');
select throws_ok('select pg_temp.save_estimate()','40001',null,'stale write rejected');
select throws_ok('delete from public.saved_route_rates','42501',null,'direct changes denied');
select public.save_route_definition(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),1,'Lawn route',null,array[pg_temp.test_id('Lawn job')],
 '{"cadence":"weekly","weekdays":[1],"startDate":"2026-01-05","endDate":"2026-01-26"}');
set constraints all immediate;
select is(pg_temp.estimate()#>>'{jobs,0,rate,cents}','30000','definition save preserves rates');
set constraints all deferred;
select is(public.read_saved_route_value(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),
 '2026-01-01','2026-02-01','2026-01-01')->'offer','null'::jsonb,'no seasonal offer inferred');
select is(public.read_saved_route_value(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),
 '2026-01-01','2026-02-01','2026-01-01')#>>'{jobs,0,months,1,active}','false','month after schedule is inactive');
select throws_ok($test$select public.read_saved_route_value(pg_temp.test_id('pgtap-saved-route-other'),
 pg_temp.test_id('Lawn route'),'2026-01-01','2026-01-01','2026-01-01')$test$,'42501',null,'foreign scope denied');
select public.set_saved_route_override(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),
 '2026-01-12',2,'skip',null);
select is(pg_temp.estimate()#>>'{jobs,0,months,0,scheduled}','3','skip removes a run');
select public.set_saved_route_override(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),
 '2026-01-26',3,'move','2026-02-02');
select is(pg_temp.estimate()#>>'{jobs,0,months,0,scheduled}','2','move out removes nominal date');
select is(public.read_saved_route_value(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),
 '2026-02-01','2026-02-01','2026-02-01')#>>'{jobs,0,months,0,scheduled}','1','moved visit lands in February');
select public.archive_route_definition(pg_temp.test_id('pgtap-saved-route'),pg_temp.test_id('Lawn route'),4);
select throws_ok('select pg_temp.estimate()','42501',null,'no archived estimate');

insert into saved_route_test_json
select 'Snow preview', public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Snow route'), '2026-01-05', null, pg_temp.test_id('crew'), '{}');
select is(pg_temp.test_json('Snow preview')->'items'->0->>'action', 'create', 'a standing job creates a visit on deploy');

insert into saved_route_test_json
select 'Snow result', public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Snow route'), '2026-01-05', null, pg_temp.test_id('crew'), '{}',
  pg_temp.test_json('Snow preview'), '5de51d63-6377-4dd2-9a22-f92d3ddaafc1', false);
select is(pg_temp.test_json('Snow result')->>'status', 'deployed', 'deployment creates the daily route and stop');
create function pg_temp.snow_chunk(p_chunk date) returns jsonb language sql as $$
  select public.read_saved_route_value(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Snow route'),
    '2026-01-01', '2027-12-01', p_chunk)
$$;
insert into saved_route_test_json select 'First year', pg_temp.snow_chunk('2026-01-01');
select is(pg_temp.test_json('First year')#>>'{jobs,0,months,0,scheduled}', '1', 'deployed stop counts once');
select is(pg_temp.test_json('First year')->>'fingerprint', pg_temp.snow_chunk('2027-01-01')->>'fingerprint',
  'unchanged coverage yields the same fingerprint across years');

-- Removing a stop leaves its deployment receipt intact.
reset role;
delete from public.route_stops
where organization_id = pg_temp.test_id('pgtap-saved-route')
  and route_id = (pg_temp.test_json('Snow result')->>'routeId')::uuid;
set local role authenticated;
select isnt(pg_temp.test_json('First year')->>'fingerprint', pg_temp.snow_chunk('2027-01-01')->>'fingerprint',
  'second year detects a stop removed from the first year between reads');
select is(pg_temp.snow_chunk('2026-01-01')#>>'{jobs,0,months,0,scheduled}', '0', 'removed stop no longer counts');
select is(pg_temp.snow_chunk('2026-01-01')->>'missing', 'true', 'removed stop flags missing coverage');
select * from finish();
rollback;
