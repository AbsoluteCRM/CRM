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

insert into public.jobs(organization_id, client_id, property_id, kind, title, rrule, start_date)
select pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('client'), pg_temp.test_id('property'), 'recurring',
       seed.title, seed.rule, seed.start_date::date
from (values
  ('Legacy daily exception','FREQ=DAILY','2026-01-01'),
  ('Legacy monthly','FREQ=MONTHLY;BYMONTHDAY=4','2026-01-01'),
  ('Legacy biweekly prior','FREQ=WEEKLY;INTERVAL=2;BYDAY=MO','2026-07-01'),
  ('Legacy biweekly following','FREQ=WEEKLY;INTERVAL=2;BYDAY=MO','2026-07-01')
) seed(title,rule,start_date);
insert into saved_route_test_ids select title, id from public.jobs
where organization_id = pg_temp.test_id('pgtap-saved-route') and title like 'Legacy%';
select public.generate_visits(pg_temp.test_id('Legacy daily exception'), array[date '2026-01-19'], '2026-01-31');
update public.visits set scheduled_date = '2026-01-20'
  where organization_id = pg_temp.test_id('pgtap-saved-route') and job_id = pg_temp.test_id('Legacy daily exception');
select public.generate_visits(pg_temp.test_id('Legacy monthly'), array[date '2026-01-05'], '2026-01-31');
select public.generate_visits(pg_temp.test_id('Legacy biweekly prior'), array[date '2026-07-06'], '2026-07-31');
select public.generate_visits(pg_temp.test_id('Legacy biweekly following'), array[date '2026-07-20'], '2026-07-31');

select set_config('request.jwt.claims', '{"sub":"7a6c629a-14dc-46ca-8069-87c7770c8841","role":"authenticated"}', true);
set local role authenticated;

insert into saved_route_test_ids
select 'Snow job', public.create_route_service_job(
  pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('client'), pg_temp.test_id('property'),
  pg_temp.test_id('Snow service'), 'as_needed', '2026-01-01', null, 5000, 35, 'Clear the walk', '06:00', 180
);
insert into saved_route_test_ids
select 'Lawn job', public.create_route_service_job(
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

select is((select count(*) from public.visits where organization_id = pg_temp.test_id('pgtap-saved-route')),
  4::bigint, 'standing and recurring job setup creates no visits beyond the pre-existing legacy fixtures');
select is(jsonb_array_length(public.saved_route_month(
  pg_temp.test_id('pgtap-saved-route'), '2026-01-01')->'entries'), 4, 'monthly view projects the four Mondays');
select is((select count(*) from public.routes where organization_id = pg_temp.test_id('pgtap-saved-route')),
  0::bigint, 'projection creates no daily route');

insert into saved_route_test_json
select 'Snow preview', public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Snow route'), '2026-01-05', null, pg_temp.test_id('crew'), '{}');
select is(pg_temp.test_json('Snow preview')->'items'->0->>'action', 'create', 'a standing job creates a visit on deploy');

insert into saved_route_test_json
select 'Snow result', public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Snow route'), '2026-01-05', null, pg_temp.test_id('crew'), '{}',
  pg_temp.test_json('Snow preview'), '5de51d63-6377-4dd2-9a22-f92d3ddaafc1', false);
select is(pg_temp.test_json('Snow result')->>'status', 'deployed', 'deployment creates the daily route and stop');
select is(public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Snow route'), '2026-01-05', null, pg_temp.test_id('crew'), '{}',
  pg_temp.test_json('Snow preview'), '5de51d63-6377-4dd2-9a22-f92d3ddaafc1', false),
  pg_temp.test_json('Snow result'), 'same request returns the original result');
select is((select count(*) from public.visits where job_id = pg_temp.test_id('Snow job')),
  1::bigint, 'deployment retry creates no extra visit');
select is((select duration_minutes from public.visits where job_id = pg_temp.test_id('Snow job')),
  35, 'visit inherits duration');
select is((select status::text from public.routes where id = (pg_temp.test_json('Snow result')->>'routeId')::uuid),
  'draft', 'new daily route waits for publication');

insert into saved_route_test_json
select 'Lawn old preview', public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Lawn route'), '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}');

select public.publish_route(pg_temp.test_id('pgtap-saved-route'), (pg_temp.test_json('Snow result')->>'routeId')::uuid);
select throws_ok(
  $$select public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn route'),
    '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}', pg_temp.test_json('Lawn old preview'),
    '5de51d63-6377-4dd2-9a22-f92d3ddaafc2', false)$$,
  '40001', 'deployment preview changed; review again', 'publishing invalidates a stale deployment preview'
);
insert into saved_route_test_json
select 'Lawn live preview', public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Lawn route'), '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}');
select throws_ok(
  $$select public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn route'),
    '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}', pg_temp.test_json('Lawn live preview'),
    '5de51d63-6377-4dd2-9a22-f92d3ddaafc2', false)$$,
  '55000', 'confirm the additions to this published route', 'published append must be explicitly approved'
);
select is((select count(*) from public.visits where job_id = pg_temp.test_id('Lawn job')),
  0::bigint, 'rejecting published append creates no visit');

insert into saved_route_test_json
select 'Lawn result', public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Lawn route'), '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}',
  pg_temp.test_json('Lawn live preview'), '5de51d63-6377-4dd2-9a22-f92d3ddaafc2', true);
select is(pg_temp.test_json('Lawn result')->>'routeId', pg_temp.test_json('Snow result')->>'routeId',
  'append shares the existing crew route');
select is((select array_agg(v.job_id order by s.sequence) from public.route_stops s
  join public.visits v on v.organization_id = s.organization_id and v.id = s.visit_id
  where s.route_id = (pg_temp.test_json('Lawn result')->>'routeId')::uuid),
  array[pg_temp.test_id('Snow job'), pg_temp.test_id('Lawn job')], 'append preserves the existing stop order');
select is((select generated_through from public.jobs where id = pg_temp.test_id('Lawn job')), null::date,
  'exact-day deployment leaves the recurrence watermark untouched');

with manual as (
  insert into public.visits(organization_id, job_id, scheduled_date)
  values (pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn job'), '2026-01-05') returning id
)
insert into saved_route_test_ids select 'Manual lawn visit', id from manual;
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn route'),
  '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}')->'items'->0->>'reason',
  'choose_visit', 'a recurring occurrence and a same-day manual visit require an explicit choice');
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn route'),
  '2026-01-05', '2026-01-05', pg_temp.test_id('crew'),
  jsonb_build_object(pg_temp.test_id('Lawn job')::text, pg_temp.test_id('Manual lawn visit')))->'items'->0->>'action',
  'reuse', 'the explicit choice can select the manual visit');

select public.set_saved_route_override(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn route'),
  '2026-01-12', 1, 'move', '2026-01-13');
insert into saved_route_test_json
select 'Moved preview', public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Lawn route'), '2026-01-13', '2026-01-12', pg_temp.test_id('crew'), '{}');
select is(pg_temp.test_json('Moved preview')->'items'->0->>'action', 'create',
  'a moved occurrence checks the original Monday for eligibility');
select public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn route'),
  '2026-01-13', '2026-01-12', pg_temp.test_id('crew'), '{}', pg_temp.test_json('Moved preview'),
  '5de51d63-6377-4dd2-9a22-f92d3ddaafc3', false);
select ok((select is_exception and scheduled_date = '2026-01-13' from public.visits
  where job_id = pg_temp.test_id('Lawn job') and occurrence_date = '2026-01-12'),
  'a moved newly generated visit keeps its original occurrence key');

select public.generate_visits(pg_temp.test_id('Lawn job'), array[date '2026-01-26'], '2026-01-26');
update public.visits set instructions = 'Use the side gate'
  where organization_id = pg_temp.test_id('pgtap-saved-route')
    and job_id = pg_temp.test_id('Lawn job') and occurrence_date = '2026-01-26';
select public.set_saved_route_override(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn route'),
  '2026-01-26', 2, 'move', '2026-01-27');
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Lawn route'),
  '2026-01-27', '2026-01-26', pg_temp.test_id('crew'), '{}')->'items'->0->>'reason',
  'visit_edited', 'a visit with individual instructions needs manual review before moving');

insert into saved_route_test_ids
select 'Legacy monthly route', public.save_route_definition(
  pg_temp.test_id('pgtap-saved-route'), null, null, 'Monthly route', null, array[pg_temp.test_id('Legacy monthly')],
  '{"cadence":"monthly","monthDay":31,"startDate":"2026-01-01"}'
);
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Legacy monthly route'),
  '2026-01-04', null, pg_temp.test_id('crew'), '{}')->'items'->0->>'reason',
  'legacy_occurrence', 'a scheduled legacy Monday suppresses an extra monthly Sunday visit');
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Legacy monthly route'),
  '2026-01-05', null, pg_temp.test_id('crew'), '{}')->'items'->0->>'action',
  'reuse', 'legacy monthly appointment is deployable on its actual day');
select is(jsonb_array_length(public.saved_route_month(pg_temp.test_id('pgtap-saved-route'),
  '2026-02-01')->'entries'), 0, 'monthly projection skips February when due on the 31st');
select is(jsonb_array_length(public.saved_route_month(pg_temp.test_id('pgtap-saved-route'),
  '2026-03-01')->'entries'), 1, 'monthly projection has one run when the selected day exists');
insert into saved_route_test_ids
select 'Legacy biweekly route', public.save_route_definition(
  pg_temp.test_id('pgtap-saved-route'), null, null, 'Biweekly route', null,
  array[pg_temp.test_id('Legacy biweekly prior'),pg_temp.test_id('Legacy biweekly following')], null
);
select is(
  (select array_agg(item->>'reason')
   from jsonb_array_elements(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),
     pg_temp.test_id('Legacy biweekly route'), '2026-07-13', null, pg_temp.test_id('crew'), '{}')->'items') i(item)),
  array['legacy_occurrence','legacy_occurrence'], 'biweekly legacy parity is guarded in either direction');

insert into saved_route_test_ids
select 'Coverage route', public.save_route_definition(
  pg_temp.test_id('pgtap-saved-route'), null, null, 'Coverage route', null, array[pg_temp.test_id('Snow job')],
  '{"cadence":"weekly","weekdays":[1],"startDate":"2026-01-05"}'
);
insert into saved_route_test_json
select 'Coverage preview', public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Coverage route'), '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}');
select is(public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Coverage route'),
  '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}', pg_temp.test_json('Coverage preview'),
  '5de51d63-6377-4dd2-9a22-f92d3ddaafc4', false)->>'status', 'covered',
  'dispatcher can link an occurrence whose visits are already attached');

reset role;
delete from public.visits where organization_id = pg_temp.test_id('pgtap-saved-route')
  and job_id = pg_temp.test_id('Snow job') and scheduled_date = '2026-01-05';
set local role authenticated;

insert into saved_route_test_ids
select 'Supplement job', public.create_route_service_job(
  pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('client'), pg_temp.test_id('property'),
  pg_temp.test_id('Snow service'), 'as_needed', '2026-01-01', null, 5000, 35, null, null, null
);
select public.save_route_definition(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Coverage route'),
  1, 'Coverage route', null, array[pg_temp.test_id('Supplement job')],
  '{"cadence":"weekly","weekdays":[1],"startDate":"2026-01-05"}');
insert into saved_route_test_json
select 'Supplement preview', public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'),
  pg_temp.test_id('Coverage route'), '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}');
select public.deploy_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Coverage route'),
  '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}', pg_temp.test_json('Supplement preview'),
  '5de51d63-6377-4dd2-9a22-f92d3ddaafc5', true);
select is(
  (select item->>'status'
   from jsonb_array_elements(public.saved_route_month(
     pg_temp.test_id('pgtap-saved-route'), '2026-01-01')->'entries') as e(item)
   where item->>'savedRouteId' = pg_temp.test_id('Coverage route')::text and item->>'date' = '2026-01-05'),
  'changed', 'a supplemental deployment retains missing coverage from a previously deleted visit'
);

update public.visits set status = 'cancelled'
  where organization_id = pg_temp.test_id('pgtap-saved-route') and job_id = pg_temp.test_id('Supplement job');
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Coverage route'),
  '2026-01-05', '2026-01-05', pg_temp.test_id('crew'), '{}')->'items'->0->>'reason',
  'visit_closed', 'a cancelled standing visit cannot count as covered even if it is attached to the crew route');

select public.save_route_definition(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Coverage route'),
  2, 'Coverage route', null, array[pg_temp.test_id('Supplement job')], null);
select is(
  (select item->>'canReview'
   from jsonb_array_elements(public.saved_route_month(
     pg_temp.test_id('pgtap-saved-route'), '2026-01-01')->'entries') as e(item)
   where item->>'savedRouteId' = pg_temp.test_id('Coverage route')::text and item->>'date' = '2026-01-05'),
  'false', 'changing to as needed keeps the prior receipt without offering to redeploy its old occurrence'
);

insert into saved_route_test_ids
select 'Legacy daily route', public.save_route_definition(
  pg_temp.test_id('pgtap-saved-route'), null, null, 'Legacy daily route', null, array[pg_temp.test_id('Legacy daily exception')],
  '{"cadence":"weekly","weekdays":[1],"startDate":"2026-01-19"}'
);
select public.set_saved_route_override(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Legacy daily route'),
  '2026-01-19', 1, 'move', '2026-01-20');
select is(public.preview_saved_route(pg_temp.test_id('pgtap-saved-route'), pg_temp.test_id('Legacy daily route'),
  '2026-01-20', '2026-01-19', pg_temp.test_id('crew'), '{}')->'items'->0->>'action',
  'reuse', 'a moved run reuses the scheduled exception from an unsupported recurring rule');

select throws_ok(
  $$select public.saved_route_month(pg_temp.test_id('pgtap-saved-route-other'), '2026-01-01')$$,
  '42501', 'access to route planning denied', 'other organization projection is denied'
);
select throws_ok(
  $$update public.saved_routes set name = 'Invalid' where id = pg_temp.test_id('Snow route')$$,
  '42501', 'permission denied for table saved_routes', 'no direct write bypasses the RPC'
);

select set_config('request.jwt.claims', '{"sub":"7a6c629a-14dc-46ca-8069-87c7770c8842","role":"authenticated"}', true);
select is((select count(*) from public.saved_routes), 0::bigint, 'worker cannot read saved routes directly');
select throws_ok(
  $$select public.saved_route_month(pg_temp.test_id('pgtap-saved-route'), '2026-01-01')$$,
  '42501', 'access to route planning denied', 'worker cannot read planning projections'
);

select * from finish();
rollback;
