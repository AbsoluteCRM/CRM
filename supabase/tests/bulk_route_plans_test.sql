-- pgTAP tests for the bulk_route_plans migration: grants, RLS per role and
-- organization, limits, retries, and the two views. Hermetic: its own orgs
-- ('pgtap-br-*') and users.

begin;
set local search_path = extensions, public;

create temp table _tap (n serial primary key, line text);
create temp table _ids (key text primary key, id uuid);
grant all on _tap, _tap_n_seq, _ids to authenticated, anon;

select no_plan();

create function pg_temp.id(p_key text) returns uuid language sql as
$$ select id from _ids where key = p_key $$;
create function pg_temp.act(p_key text) returns void language sql as $$
  select set_config('request.jwt.claims',
           format('{"sub":"%s","role":"authenticated"}', pg_temp.id(p_key)), true),
         set_config('role', 'authenticated', true)
$$;
-- A usable row, as the app sends it.
create function pg_temp.stop(p_org text, p_plan text, p_row integer, p_key text default null)
returns void language sql as $$
  insert into public.bulk_route_stops (organization_id, plan_id, row_number, source_row,
    raw_values, address_line1, address_key)
  values (pg_temp.id(p_org), pg_temp.id(p_plan), p_row, p_row + 1, array['x'], '1 Test St',
    coalesce(p_key, 'key ' || p_row))
$$;
create function pg_temp.plan(p_org text, p_name text, p_total integer default 1000)
returns void language sql as $$
  insert into public.bulk_route_plans (organization_id, name, plan_date, country,
    source_headers, mapping, row_total)
  values (pg_temp.id(p_org), p_name, '2027-01-15', 'CA', array['Address'], '{}', p_total)
$$;
grant execute on function pg_temp.id(text), pg_temp.act(text),
  pg_temp.stop(text, text, integer, text), pg_temp.plan(text, text, integer)
  to authenticated, anon;

-- Fixtures --------------------------------------------------------------------
insert into _ids
select key, ('00000000-0000-0000-0000-000000117' || suffix)::uuid
from (values ('owner', '001'), ('admin', '002'), ('dispatcher', '003'), ('worker', '004'),
  ('outsider', '005'), ('both', '006'), ('nobody', '007')) v(key, suffix);
insert into auth.users (id, email, aud, role, email_confirmed_at)
select id, 'pgtap-br-' || key || '@test.local', 'authenticated', 'authenticated', now() from _ids;
insert into public.organizations (name, slug) values
  ('PgTap BR A', 'pgtap-br-a'), ('PgTap BR B', 'pgtap-br-b');
insert into _ids select right(slug, 1), id from public.organizations where slug like 'pgtap-br-_';
insert into public.organization_members (organization_id, user_id, role, display_name, email)
select pg_temp.id(org), pg_temp.id(who), role::public.org_role, who, 'member-row@test.local'
from (values ('a', 'owner', 'owner'), ('a', 'admin', 'admin'), ('a', 'dispatcher', 'dispatcher'),
  ('a', 'worker', 'worker'), ('b', 'outsider', 'owner'),
  ('a', 'both', 'worker'), ('b', 'both', 'dispatcher')) v(org, who, role);

-- Grants ----------------------------------------------------------------------
insert into _tap (line) select ok(not has_table_privilege(r, t, p), r || ' has no ' || p || ' on ' || t)
from (values ('anon'), ('authenticated')) a(r),
  (values ('public.bulk_route_plans'), ('public.bulk_route_stops'),
    ('public.bulk_route_stop_rows'), ('public.bulk_route_plan_overview')) b(t),
  (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) c(p)
where not (r = 'authenticated' and p = 'select')
  and not (r = 'authenticated' and t = 'public.bulk_route_plans' and p = 'delete');
insert into _tap (line) select ok(not has_any_column_privilege('anon', t, p), 'anon has no column ' || p || ' on ' || t)
from (values ('public.bulk_route_plans'), ('public.bulk_route_stops'),
    ('public.bulk_route_stop_rows'), ('public.bulk_route_plan_overview')) b(t),
  (values ('select'), ('insert'), ('update')) c(p);
insert into _tap (line) select ok(not has_any_column_privilege('authenticated', t, 'update'), 'no column of ' || t || ' is updatable')
from (values ('public.bulk_route_plans'), ('public.bulk_route_stops')) b(t);
insert into _tap (line) select ok(not has_column_privilege('authenticated', t, c, 'insert'), t || '.' || c || ' can''t be set')
from (values ('public.bulk_route_plans', 'id'), ('public.bulk_route_plans', 'created_by'),
  ('public.bulk_route_plans', 'created_at'), ('public.bulk_route_stops', 'id'),
  ('public.bulk_route_stops', 'created_at')) v(t, c);

-- Roles -----------------------------------------------------------------------
do $$
declare v text;
begin
  foreach v in array array['owner', 'admin', 'dispatcher'] loop
    perform pg_temp.act(v);
    insert into _tap (line) select lives_ok(format('select pg_temp.plan(''a'', %L)', v), v || ' adds a list');
    insert into _tap (line) select is(
      (select created_by from public.bulk_route_plans where name = v), pg_temp.id(v), v || ' is recorded as its author');
    insert into _tap (line) select lives_ok(
      format('with d as (delete from public.bulk_route_plans where name = %L returning 1) select 1 / count(*) from d', v),
      v || ' deletes a list');
    perform set_config('role', 'postgres', true);
  end loop;
end $$;

select pg_temp.act('dispatcher');
select pg_temp.plan('a', 'Main');
reset role;
insert into _ids select 'main', id from public.bulk_route_plans where name = 'Main';
select pg_temp.act('outsider');
select pg_temp.plan('b', 'Other');
reset role;
insert into _ids select 'other', id from public.bulk_route_plans where name = 'Other';

select pg_temp.act('dispatcher');
insert into _tap (line) select lives_ok($$select pg_temp.stop('a', 'main', 1)$$, 'a dispatcher adds a row');
insert into _tap (line) select throws_ok($$select pg_temp.stop('b', 'other', 1)$$, '42501', null,
  'no row for another company');
insert into _tap (line) select throws_ok($$select pg_temp.plan('b', 'Sneaky')$$, '42501', null,
  'no list for another company');
insert into _tap (line) select throws_ok($$select pg_temp.stop('a', 'other', 1)$$, '23503', null,
  'a row can''t point at another company''s list');
insert into _tap (line) select throws_ok($$delete from public.bulk_route_stops$$, '42501', null, 'rows can''t be deleted alone');
insert into _tap (line) select throws_ok($$update public.bulk_route_stops set notes = 'x'$$, '42501', null, 'rows can''t be updated');
insert into _tap (line) select throws_ok($$update public.bulk_route_plans set name = 'x'$$, '42501', null, 'lists can''t be updated');
insert into _tap (line) select throws_ok(
  $$insert into public.bulk_route_plans (organization_id, name, plan_date, country, source_headers, mapping, row_total, created_by)
    values (pg_temp.id('a'), 'Forged', '2027-01-15', 'CA', '{A}', '{}', 1, pg_temp.id('owner'))$$,
  '42501', null, 'the author can''t be forged');
reset role;

do $$
declare v text; t text;
begin
  foreach v in array array['worker', 'nobody', 'outsider'] loop
    perform pg_temp.act(v);
    foreach t in array array['bulk_route_plans', 'bulk_route_plan_overview'] loop
      insert into _tap (line) select is_empty(
        format('select 1 from public.%I where organization_id = pg_temp.id(''a'')', t), v || ' sees no list in ' || t);
    end loop;
    foreach t in array array['bulk_route_stops', 'bulk_route_stop_rows'] loop
      insert into _tap (line) select is_empty(
        format('select 1 from public.%I where organization_id = pg_temp.id(''a'')', t), v || ' sees no row in ' || t);
    end loop;
    insert into _tap (line) select throws_ok($q$select pg_temp.plan('a', 'No')$q$, '42501', null, v || ' can''t add a list');
    insert into _tap (line) select throws_ok($q$select pg_temp.stop('a', 'main', 2)$q$, '42501', null, v || ' can''t add a row');
    delete from public.bulk_route_plans where id = pg_temp.id('main');
    perform set_config('role', 'postgres', true);
    insert into _tap (line) select isnt_empty(
      $q$select 1 from public.bulk_route_plans where id = pg_temp.id('main')$q$, v || ' can''t delete the list');
  end loop;
end $$;

select pg_temp.act('both');
insert into _tap (line) select results_eq($$select name from public.bulk_route_plan_overview$$, $$values ('Other')$$,
  'a worker here and dispatcher there sees only the other company''s lists');
reset role;

set local role anon;
insert into _tap (line) select throws_ok($$select 1 from public.bulk_route_plan_overview$$, '42501', null, 'anon can''t read lists');
insert into _tap (line) select throws_ok($$select 1 from public.bulk_route_stop_rows$$, '42501', null, 'anon can''t read rows');
reset role;

-- Retries and the row limit ---------------------------------------------------
select pg_temp.act('dispatcher');
insert into _tap (line) select throws_ok($$select pg_temp.stop('a', 'main', 1)$$, '23505', null, 'a row number is used once');
insert into public.bulk_route_stops (organization_id, plan_id, row_number, source_row, raw_values, address_line1, address_key)
select pg_temp.id('a'), pg_temp.id('main'), n, n + 1, array['again'], '2 Test St', 'again ' || n from generate_series(1, 3) n
on conflict do nothing;
insert into _tap (line) select results_eq(
  $$select row_number, address_line1 from public.bulk_route_stops where plan_id = pg_temp.id('main') order by 1$$,
  $$values (1, '1 Test St'), (2, '2 Test St'), (3, '2 Test St')$$,
  'sending a chunk again adds only what is missing and changes nothing');
insert into _tap (line) select throws_ok($$select pg_temp.stop('a', 'main', 0)$$, '23514', null, 'row 0 is refused');
insert into _tap (line) select lives_ok($$select pg_temp.stop('a', 'main', 1000)$$, 'row 1,000 fits');
insert into _tap (line) select throws_ok($$select pg_temp.stop('a', 'main', 1001)$$, '23514', null, 'row 1,001 is refused');
reset role;

-- Checks ----------------------------------------------------------------------
-- One valid row or list with a single value replaced.
create function pg_temp.try_stop(p jsonb) returns void language sql as $$
  insert into public.bulk_route_stops (organization_id, plan_id, row_number, source_row, raw_values,
    invalid_reason, address_line1, address_line2, city, region, postal_code, address_key, quantity,
    service_minutes, notes)
  select organization_id, plan_id, row_number, source_row, raw_values, invalid_reason, address_line1,
    address_line2, city, region, postal_code, address_key, quantity, service_minutes, notes
  from jsonb_populate_record(null::public.bulk_route_stops, jsonb_build_object(
    'organization_id', pg_temp.id('a'), 'plan_id', pg_temp.id('main'), 'row_number', 500,
    'source_row', 501, 'raw_values', '["x"]'::jsonb, 'address_line1', '1 Test St',
    'address_key', 'k', 'quantity', 1) || p)
$$;
create function pg_temp.try_plan(p jsonb) returns void language sql as $$
  insert into public.bulk_route_plans (organization_id, name, plan_date, country, source_headers, mapping, row_total)
  select organization_id, name, plan_date, country, source_headers, mapping, row_total
  from jsonb_populate_record(null::public.bulk_route_plans, jsonb_build_object(
    'organization_id', pg_temp.id('a'), 'name', 'Try', 'plan_date', '2027-01-15', 'country', 'CA',
    'source_headers', '["A"]'::jsonb, 'mapping', '{}'::jsonb, 'row_total', 1) || p)
$$;
insert into _tap (line) select throws_ok(format('select pg_temp.try_stop(%L)', p), '23514', null, 'refused: ' || label)
from (values
  ('source row 0', '{"source_row":0}'::jsonb),
  ('101 cells', jsonb_build_object('raw_values', array_fill('a'::text, array[101]))),
  ('16,001 characters of cells', jsonb_build_object('raw_values', array[repeat('a', 16001)])),
  ('an empty value among the cells', '{"raw_values":["x",null]}'),
  ('a reason and an address', '{"invalid_reason":"Bad"}'),
  ('neither a reason nor an address', '{"address_line1":null,"address_key":null}'),
  ('an address without a key', '{"address_key":null}'),
  ('a key without an address', '{"address_line1":null,"invalid_reason":"Bad"}'),
  ('an empty reason', '{"address_line1":null,"address_key":null,"invalid_reason":""}'),
  ('a long reason', jsonb_build_object('address_line1', null, 'address_key', null, 'invalid_reason', repeat('a', 201))),
  ('an empty street', '{"address_line1":""}'),
  ('a long street', jsonb_build_object('address_line1', repeat('a', 201))),
  ('a long unit', jsonb_build_object('address_line2', repeat('a', 101))),
  ('a long city', jsonb_build_object('city', repeat('a', 101))),
  ('a long province', jsonb_build_object('region', repeat('a', 61))),
  ('a long postal code', jsonb_build_object('postal_code', repeat('a', 21))),
  ('a long key', jsonb_build_object('address_key', repeat('a', 1001))),
  ('-1 packages', '{"quantity":-1}'), ('10,001 packages', '{"quantity":10001}'),
  ('-1 minutes', '{"service_minutes":-1}'), ('481 minutes', '{"service_minutes":481}'),
  ('long notes', jsonb_build_object('notes', repeat('a', 1001)))) v(label, p);
insert into _tap (line) select throws_ok(format('select pg_temp.try_plan(%L)', p), '23514', null, 'refused: ' || label)
from (values
  ('a blank name', '{"name":"  "}'::jsonb), ('a long name', jsonb_build_object('name', repeat('a', 121))),
  ('a name padded past the limit', jsonb_build_object('name', 'a' || repeat(' ', 120))),
  ('a lowercase country', '{"country":"ca"}'), ('a country name', '{"country":"CAN"}'),
  ('no headers', '{"source_headers":[]}'),
  ('an empty value among the headers', '{"source_headers":["A",null]}'),
  ('101 headers', jsonb_build_object('source_headers', array_fill('a'::text, array[101]))),
  ('20,001 characters of headers', jsonb_build_object('source_headers', array[repeat('a', 20001)])),
  ('a mapping that isn''t an object', '{"mapping":[]}'),
  ('a huge mapping', jsonb_build_object('mapping', jsonb_build_object('a', repeat('a', 8000)))),
  ('0 rows', '{"row_total":0}'), ('1,001 rows', '{"row_total":1001}')) v(label, p);
insert into _tap (line) select lives_ok(format('select pg_temp.try_stop(%L)', jsonb_build_object(
    'raw_values', array_fill(repeat('🌲', 160), array[100]), 'address_line1', repeat('🌲', 200),
    'address_line2', repeat('a', 100), 'city', repeat('a', 100), 'region', repeat('a', 60),
    'postal_code', repeat('a', 20), 'address_key', repeat('a', 1000), 'quantity', 10000,
    'service_minutes', 480, 'notes', repeat('🌲', 1000))),
  'every limit is inclusive and counts characters, not bytes');

-- Views -----------------------------------------------------------------------
select pg_temp.act('dispatcher');
select pg_temp.plan('a', 'Views', 7);
reset role;
insert into _ids select 'views', id from public.bulk_route_plans where name = 'Views';
select pg_temp.act('dispatcher');
-- Sent out of order: the first row is the lowest row number, not the first saved.
select pg_temp.stop('a', 'views', 5, 'elm');
select pg_temp.stop('a', 'views', 1, 'oak');
select pg_temp.stop('a', 'views', 2, 'elm');
select pg_temp.stop('a', 'views', 3, 'elm');
select pg_temp.stop('a', 'views', 4, 'elm|unit 2');
insert into public.bulk_route_stops (organization_id, plan_id, row_number, source_row, raw_values, invalid_reason)
values (pg_temp.id('a'), pg_temp.id('views'), 6, 7, '{}', 'Address is missing'),
       (pg_temp.id('a'), pg_temp.id('views'), 7, 8, '{}', 'Address is missing');
insert into _tap (line) select results_eq(
  $$select row_number, duplicate_of_row from public.bulk_route_stop_rows where plan_id = pg_temp.id('views') order by 1$$,
  $$values (1, null), (2, null), (3, 3), (4, null), (5, 3), (6, null), (7, null)$$,
  'later rows point at the file row of the first; another unit and problem rows don''t');
insert into _tap (line) select results_eq(
  $$select stored, problems, duplicates, row_total from public.bulk_route_plan_overview where id = pg_temp.id('views')$$,
  $$values (7, 2, 2, 7)$$, 'the overview counts rows, problems and duplicates');
select pg_temp.plan('a', 'Empty');
insert into _tap (line) select results_eq(
  $$select stored, problems, duplicates from public.bulk_route_plan_overview where name = 'Empty'$$,
  $$values (0, 0, 0)$$, 'a list with no rows yet is still listed');
delete from public.bulk_route_plans where id = pg_temp.id('views');
reset role;
insert into _tap (line) select is_empty(
  $$select 1 from public.bulk_route_stops where plan_id = pg_temp.id('views')$$, 'deleting a list deletes its rows');
delete from auth.users where id = pg_temp.id('dispatcher');
insert into _tap (line) select results_eq(
  $$select created_by from public.bulk_route_plans where id = pg_temp.id('main')$$, $$values (null::uuid)$$,
  'a list outlives its author''s login');

insert into _tap (line) select * from finish();
select string_agg(line, e'\n' order by n) as tap from _tap;

rollback;
