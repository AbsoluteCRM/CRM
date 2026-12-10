begin;
set local search_path = extensions, public;
create temp table _tap (n serial primary key, line text);
create temp table _ids (key text primary key, id uuid);
grant all on _tap, _tap_n_seq, _ids to authenticated, anon, service_role;
select no_plan();

insert into auth.users (id, email, aud, role)
select ('00000000-0000-0000-0000-00000000c60' || n)::uuid,
       'completion-photo-' || n || '@test.local', 'authenticated', 'authenticated'
from generate_series(1, 6) n;
insert into public.organizations (name, slug)
values ('Completion Photo A', 'pgtap-completion-photo-a'),
       ('Completion Photo B', 'pgtap-completion-photo-b');
insert into _ids select right(slug, 1), id from public.organizations
where slug in ('pgtap-completion-photo-a', 'pgtap-completion-photo-b');

insert into public.organization_members (organization_id, user_id, role, display_name)
select (select id from _ids where key = 'a'),
       ('00000000-0000-0000-0000-00000000c60' || n)::uuid,
       role::public.org_role, 'Photo test ' || n
from (values (1, 'owner'), (2, 'admin'), (3, 'dispatcher'), (4, 'worker'), (5, 'worker')) as roles(n, role);
insert into public.organization_members (organization_id, user_id, role, display_name)
values ((select id from _ids where key = 'b'), '00000000-0000-0000-0000-00000000c602', 'admin', 'Multi-org admin');

insert into public.clients (organization_id, display_name)
select id, 'Photo test client' from _ids;
insert into public.properties (organization_id, client_id, address_line1, city)
select organization_id, id, '1 Test St', 'Calgary' from public.clients
where organization_id in (select id from _ids);
insert into public.jobs (organization_id, client_id, property_id, title, start_date)
select organization_id, client_id, id, 'Photo appointment', current_date from public.properties
where organization_id in (select id from _ids);
insert into _ids select 'visit_' || i.key, v.id
from public.visits v join _ids i on i.id = v.organization_id;

insert into public.client_portal_users (organization_id, client_id, user_id)
select organization_id, id, '00000000-0000-0000-0000-00000000c606'
from public.clients where organization_id = (select id from _ids where key = 'a');

insert into public.crews (organization_id, name)
values ((select id from _ids where key = 'a'), 'Photo crew');
insert into public.routes (organization_id, crew_id, route_date)
select organization_id, id, current_date from public.crews
where organization_id = (select id from _ids where key = 'a');
insert into _ids select 'route', id from public.routes
where organization_id = (select id from _ids where key = 'a');
insert into public.route_members (organization_id, route_id, member_id)
select organization_id, (select id from _ids where key = 'route'), id
from public.organization_members
where user_id = '00000000-0000-0000-0000-00000000c604';
insert into public.route_stops (organization_id, route_id, visit_id, sequence)
values ((select id from _ids where key = 'a'), (select id from _ids where key = 'route'),
        (select id from _ids where key = 'visit_a'), 1);
update public.routes set status = 'published', published_at = now()
where id = (select id from _ids where key = 'route');

do $test$
declare n integer;
begin
  for n in 1..6 loop
    perform set_config('request.jwt.claims', json_build_object(
      'sub', '00000000-0000-0000-0000-00000000c60' || n, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into _tap(line) select is(public.visit_completion_photo_can_upload(
      (select id from _ids where key = 'a'), (select id from _ids where key = 'visit_a')),
      n <= 4, 'upload capability for fixture user ' || n);
    insert into _tap(line) select ok(not public.visit_completion_photo_can_upload(
      (select id from _ids where key = 'b'), (select id from _ids where key = 'visit_a')),
      'wrong organization denied for fixture user ' || n);
    insert into _tap(line) select ok(not has_function_privilege(
      current_user, 'public.finalize_visit_completion_photo(uuid,uuid,uuid,uuid,text,text,text,text,integer)',
      'EXECUTE'), 'authenticated cannot finalize directly');
    perform set_config('role', 'postgres', true);
  end loop;
end;
$test$;

select set_config('role', 'service_role', true);
insert into _tap(line) select is(
  (public.finalize_visit_completion_photo(
    '00000000-0000-0000-0000-00000000c604', a.id, v.id, '00000000-0000-0000-0000-00000000c610',
    'after', 'visit_completion_photos/' || a.id || '/' || v.id || '/00000000-0000-0000-0000-00000000c611.jpg',
    'https://photos.test/first.jpg', 'image/jpeg', 3
  )).public_url, 'https://photos.test/first.jpg', 'service-role finalizer records the uploaded image')
from _ids a, _ids v where a.key = 'a' and v.key = 'visit_a';
insert into _tap(line) select is(
  (public.finalize_visit_completion_photo(
    '00000000-0000-0000-0000-00000000c604', a.id, v.id, '00000000-0000-0000-0000-00000000c610',
    'after', 'visit_completion_photos/' || a.id || '/' || v.id || '/00000000-0000-0000-0000-00000000c612.jpg',
    'https://photos.test/retry.jpg', 'image/jpeg', 3
  )).public_url, 'https://photos.test/first.jpg', 'retry returns original metadata')
from _ids a, _ids v where a.key = 'a' and v.key = 'visit_a';

select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000c604","role":"authenticated"}', true);
insert into _tap(line) select is((select count(*) from public.visit_completion_photos), 0::bigint,
  'workers have no direct table visibility');
insert into _tap(line) select is(jsonb_array_length(public.worker_visit_completion_photos(
  (select id from _ids where key = 'a'), (select id from _ids where key = 'visit_a')) -> 'photos'), 1,
  'rostered worker gallery sees one attachment');
insert into _tap(line) select throws_ok($q$
  select public.worker_visit_completion_photos((select id from _ids where key = 'b'),
    (select id from _ids where key = 'visit_a'))
$q$, 'P0002', 'Visit not found', 'worker gallery denies mismatched organization');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000c602","role":"authenticated"}', true);
insert into _tap(line) select is((select count(*) from public.visit_completion_photos
  where organization_id = (select id from _ids where key = 'b')), 0::bigint,
  'multi-org office query scoped to B does not return A photos');

select set_config('role', 'postgres', true);
update public.visits set status = 'completed' where id = (select id from _ids where key = 'visit_a');
update public.routes set status = 'completed' where id = (select id from _ids where key = 'route');
select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000c604","role":"authenticated"}', true);
insert into _tap(line) select is(public.worker_visit_completion_photos(
  (select id from _ids where key = 'a'), (select id from _ids where key = 'visit_a')) -> 'canUpload',
  'false'::jsonb, 'worker gallery on completed route is read-only');
select set_config('role', 'anon', true);
insert into _tap(line) select ok(not has_table_privilege(current_user, 'public.visit_completion_photos', 'SELECT'),
  'anonymous user cannot select attachment metadata');

select set_config('role', 'postgres', true);
insert into _tap(line) select * from finish();
select string_agg(line, E'\n' order by n) as results from _tap;
rollback;
