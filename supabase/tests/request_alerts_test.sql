-- pgTAP tests for the request_alerts migration: the opt-in table's RLS and
-- grants, and claim_request_alert's rules. Hermetic: its own orgs ('pgtap-ra-*')
-- and users. Time is simulated by back-dating rows. The claim lock needs two
-- sessions and is checked by hand.

begin;
set local search_path = extensions, public;

create temp table _tap (n serial primary key, line text);
create temp table _ids (key text primary key, id uuid);
create temp table _claim (
  attempt_id uuid, organization_id uuid, member_id uuid, user_id uuid, email text,
  company_name text, time_zone text, request_count integer, request_id uuid,
  submitted_at timestamptz, service_names text[], alerted_through timestamptz
);
grant all on _tap, _tap_n_seq, _ids, _claim to authenticated, anon, service_role;

select no_plan();

create function pg_temp.id(p_key text) returns uuid language sql as
$$ select id from _ids where key = p_key $$;

create function pg_temp.act(p_key text) returns void language sql as $$
  select set_config('request.jwt.claims',
           format('{"sub":"%s","role":"authenticated"}', pg_temp.id(p_key)), true),
         set_config('role', 'authenticated', true)
$$;

-- Claims as service_role and keeps the result. Returns how many rows came back.
create function pg_temp.claim() returns integer language plpgsql as $$
declare n integer;
begin
  delete from _claim;
  perform set_config('role', 'service_role', true);
  insert into _claim select * from public.claim_request_alert();
  get diagnostics n = row_count;
  perform set_config('role', 'postgres', true);
  return n;
end $$;

create function pg_temp.request(p_org text, p_key text, p_ago interval,
  p_status public.request_status default 'submitted',
  p_source public.request_source default 'web_form')
returns void language plpgsql as $$
declare v uuid;
begin
  insert into public.requests (organization_id, service_id, contact_name,
    contact_email, address, status, source, submitted_at)
  values (pg_temp.id(p_org), pg_temp.id(p_org || '-svc'), 'Customer',
    'customer@test.local', '1 Test St', p_status, p_source, clock_timestamp() - p_ago)
  returning id into v;
  insert into _ids values (p_key, v);
end $$;

grant execute on function pg_temp.id(text), pg_temp.act(text) to authenticated, anon;

-- Fixtures --------------------------------------------------------------------
insert into _ids
select key, ('00000000-0000-0000-0000-000000045' || suffix)::uuid
from (values ('owner', '001'), ('admin', '002'), ('dispatcher', '003'),
  ('worker', '004'), ('outsider', '005'), ('newlogin', '006')) v(key, suffix);

insert into auth.users (id, email, aud, role, email_confirmed_at)
select id, 'pgtap-ra-' || key || '@test.local', 'authenticated', 'authenticated', now()
from _ids;

insert into public.organizations (name, slug) values
  ('PgTap RA A', 'pgtap-ra-a'), ('PgTap RA B', 'pgtap-ra-b');
insert into _ids select 'a', id from public.organizations where slug = 'pgtap-ra-a';
insert into _ids select 'b', id from public.organizations where slug = 'pgtap-ra-b';

insert into public.organization_members (organization_id, user_id, role, display_name, email)
select pg_temp.id(org), pg_temp.id(who), role::public.org_role, who, 'member-row@test.local'
from (values ('a', 'owner', 'owner'), ('a', 'admin', 'admin'),
  ('a', 'dispatcher', 'dispatcher'), ('a', 'worker', 'worker'),
  ('b', 'outsider', 'owner'), ('b', 'dispatcher', 'dispatcher')) v(org, who, role);
insert into _ids
select m.who || '-' || m.org, om.id
from (values ('a', 'owner'), ('a', 'admin'), ('a', 'dispatcher'), ('a', 'worker'),
  ('b', 'outsider'), ('b', 'dispatcher')) m(org, who)
join public.organization_members om
  on om.organization_id = pg_temp.id(m.org) and om.user_id = pg_temp.id(m.who);

insert into public.services (organization_id, name)
select pg_temp.id(o), n from (values ('a', 'Mowing'), ('a', 'Aeration'), ('b', 'Plowing')) v(o, n);
insert into _ids select 'a-svc', id from public.services where organization_id = pg_temp.id('a') and name = 'Mowing';
insert into _ids select 'a-svc2', id from public.services where organization_id = pg_temp.id('a') and name = 'Aeration';
insert into _ids select 'b-svc', id from public.services where organization_id = pg_temp.id('b') and name = 'Plowing';

-- Grants ------------------------------------------------------------------------
insert into _tap (line) select ok(
  not has_function_privilege('anon', 'public.claim_request_alert()', 'execute'),
  'anon can''t claim');
insert into _tap (line) select ok(
  not has_function_privilege('authenticated', 'public.claim_request_alert()', 'execute'),
  'authenticated can''t claim');
insert into _tap (line) select ok(
  has_function_privilege('service_role', 'public.claim_request_alert()', 'execute'),
  'service_role can claim');
insert into _tap (line) select ok(
  not has_table_privilege(r, t, p), r || ' has no ' || p || ' on ' || t)
from (values ('anon'), ('authenticated'), ('service_role')) a(r),
  (values ('public.request_alert_opt_ins'), ('public.request_alert_attempts')) b(t),
  (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) c(p)
where not (r = 'authenticated' and t = 'public.request_alert_opt_ins' and p in ('select', 'delete'))
  and not (r = 'service_role' and p = 'select');
insert into _tap (line) select ok(
  has_column_privilege('service_role', 'public.request_alert_opt_ins', 'alerted_through', 'update')
  and not has_column_privilege('service_role', 'public.request_alert_opt_ins', 'user_id', 'update')
  and has_column_privilege('service_role', 'public.request_alert_attempts', 'failed', 'update')
  and not has_column_privilege('service_role', 'public.request_alert_attempts', 'attempted_at', 'update'),
  'service_role updates only alerted_through and failed');
insert into _tap (line) select ok(
  not has_column_privilege('authenticated', 'public.request_alert_opt_ins', 'alerted_through', 'insert')
  and not has_column_privilege('authenticated', 'public.request_alert_opt_ins', 'alerted_through', 'update'),
  'staff can''t write alerted_through');
insert into _tap (line) select ok(
  not has_column_privilege(r, 'public.request_alert_opt_ins', 'last_attempt_at', p),
  r || ' can''t ' || p || ' last_attempt_at')
from (values ('anon'), ('authenticated'), ('service_role')) a(r),
  (values ('insert'), ('update')) b(p);

-- Opt-in per role -----------------------------------------------------------------
select pg_temp.act('owner');
insert into _tap (line) select lives_ok(
  $$insert into public.request_alert_opt_ins (organization_id, member_id, user_id)
    values (pg_temp.id('a'), pg_temp.id('owner-a'), pg_temp.id('owner'))$$, 'an owner opts in');
select pg_temp.act('admin');
insert into _tap (line) select lives_ok(
  $$insert into public.request_alert_opt_ins (organization_id, member_id, user_id)
    values (pg_temp.id('a'), pg_temp.id('admin-a'), pg_temp.id('admin'))$$, 'an admin opts in');
insert into _tap (line) select is(
  (select count(*) from public.request_alert_opt_ins), 1::bigint,
  'a member reads only their own opt-in');
insert into _tap (line) select is_empty(
  $$delete from public.request_alert_opt_ins where user_id = pg_temp.id('owner') returning 1$$,
  'a member can''t delete another''s opt-in');
insert into _tap (line) select throws_ok(
  $$insert into public.request_alert_opt_ins (organization_id, member_id, user_id)
    values (pg_temp.id('a'), pg_temp.id('owner-a'), pg_temp.id('admin'))$$, '42501', null,
  'a member can''t opt in on another member''s row');
select pg_temp.act('dispatcher');
insert into _tap (line) select lives_ok(
  $$insert into public.request_alert_opt_ins (organization_id, member_id, user_id)
    values (pg_temp.id('a'), pg_temp.id('dispatcher-a'), pg_temp.id('dispatcher'))$$,
  'a dispatcher opts in');
insert into _tap (line) select throws_ok(
  $$update public.request_alert_opt_ins set alerted_through = now() - interval '1 year'$$,
  '42501', null, 'nobody can move alerted_through themselves');
select pg_temp.act('worker');
insert into _tap (line) select throws_ok(
  $$insert into public.request_alert_opt_ins (organization_id, member_id, user_id)
    values (pg_temp.id('a'), pg_temp.id('worker-a'), pg_temp.id('worker'))$$, '42501', null,
  'a worker can''t opt in');
select pg_temp.act('outsider');
insert into _tap (line) select throws_ok(
  $$insert into public.request_alert_opt_ins (organization_id, member_id, user_id)
    values (pg_temp.id('a'), pg_temp.id('outsider-b'), pg_temp.id('outsider'))$$, null, null,
  'another company''s owner can''t opt in here');
insert into _tap (line) select is_empty(
  $$select 1 from public.request_alert_opt_ins$$, 'another company sees no opt-ins');
insert into _tap (line) select throws_ok(
  $$select 1 from public.request_alert_attempts$$, '42501', null, 'staff can''t read attempts');
insert into _tap (line) select throws_ok(
  $$select * from public.claim_request_alert()$$, '42501', null, 'staff can''t call claim');
select set_config('role', 'postgres', true);

-- Both switches ---------------------------------------------------------------
delete from public.request_alert_opt_ins;
select pg_temp.request('a', 'first', interval '1 hour');
insert into public.request_items (organization_id, request_id, service_id, position)
values (pg_temp.id('a'), pg_temp.id('first'), pg_temp.id('a-svc'), 2),
       (pg_temp.id('a'), pg_temp.id('first'), pg_temp.id('a-svc2'), 1);

update public.organizations set settings = '{"request_alerts": {"enabled": true}}'
where id = pg_temp.id('a');
insert into _tap (line) select is(pg_temp.claim(), 0, 'nobody opted in: nothing is claimed');

insert into public.request_alert_opt_ins (organization_id, member_id, user_id, alerted_through)
values (pg_temp.id('a'), pg_temp.id('owner-a'), pg_temp.id('owner'), now() - interval '2 hours');
update public.organizations set settings = '{}' where id = pg_temp.id('a');
insert into _tap (line) select is(pg_temp.claim(), 0, 'company switch off by default: nothing');
update public.organizations set settings = '{"request_alerts": {"enabled": "true"}}'
where id = pg_temp.id('a');
insert into _tap (line) select is(pg_temp.claim(), 0, 'a malformed switch reads as off');
update public.organizations set settings = '{"request_alerts": {"enabled": true}}'
where id = pg_temp.id('a');

-- Who is emailed --------------------------------------------------------------
update public.organization_members set status = 'disabled' where id = pg_temp.id('dispatcher-a');
insert into public.request_alert_opt_ins (organization_id, member_id, user_id, alerted_through)
values (pg_temp.id('a'), pg_temp.id('dispatcher-a'), pg_temp.id('dispatcher'), now() - interval '2 hours'),
       (pg_temp.id('a'), pg_temp.id('worker-a'), pg_temp.id('worker'), now() - interval '2 hours');
update auth.users set email_confirmed_at = null where id = pg_temp.id('owner');
insert into _tap (line) select is(pg_temp.claim(), 0,
  'unconfirmed email, disabled member and worker are not emailed');
update auth.users set email_confirmed_at = now() where id = pg_temp.id('owner');

insert into _tap (line) select is(pg_temp.claim(), 1, 'a due owner is claimed');
insert into _tap (line) select results_eq(
  $$select email, company_name, request_count, request_id, service_names from _claim$$,
  $$values ('pgtap-ra-owner@test.local', 'PgTap RA A', 1, pg_temp.id('first'),
    array['Aeration', 'Mowing'])$$,
  'the claim has the login email, never the member row''s, and services in cart order');
insert into _tap (line) select ok(
  (select c.alerted_through between clock_timestamp() - interval '31 seconds'
     and clock_timestamp() - interval '30 seconds' from _claim c),
  'alerted_through is 30 seconds ago');
insert into _tap (line) select is(
  (select count(*) from public.request_alert_attempts
   where user_id = pg_temp.id('owner') and not failed), 1::bigint, 'the attempt is recorded');

-- The 10-minute gap -------------------------------------------------------------
insert into _tap (line) select is(pg_temp.claim(), 0, 'no second email straight away');
update public.request_alert_attempts set attempted_at = clock_timestamp() - interval '10 minutes 29 seconds';
insert into _tap (line) select is(pg_temp.claim(), 0, 'no email after 10 minutes 29 seconds');
update public.request_alert_attempts set attempted_at = clock_timestamp() - interval '10 minutes 31 seconds';
insert into _tap (line) select is(pg_temp.claim(), 1, 'a later claim after the gap covers the same request');

-- Sent: alerted_through moves, and only newer requests count ---------------------
update public.request_alert_opt_ins set alerted_through = (select alerted_through from _claim)
where user_id = pg_temp.id('owner');
delete from public.request_alert_attempts;
insert into _tap (line) select is(pg_temp.claim(), 0, 'a sent request isn''t sent again');

-- The 30-second edge
select pg_temp.request('a', 'fresh', interval '0');
update public.request_alert_opt_ins set alerted_through = now() - interval '1 minute'
where user_id = pg_temp.id('owner');
update public.requests set submitted_at = clock_timestamp() - interval '29 seconds'
where id = pg_temp.id('fresh');
insert into _tap (line) select is(pg_temp.claim(), 0, 'a 29-second-old request waits');
update public.requests set submitted_at = clock_timestamp() - interval '31 seconds'
where id = pg_temp.id('fresh');
insert into _tap (line) select is(pg_temp.claim(), 1, 'a 31-second-old request is sent');

-- Status and source
delete from public.request_alert_attempts;
update public.requests set status = 'reviewing' where organization_id = pg_temp.id('a');
select pg_temp.request('a', 'phone', interval '40 seconds', 'submitted', 'phone');
insert into _tap (line) select is(pg_temp.claim(), 0, 'reviewed and phone requests aren''t sent');

-- The daily limit ---------------------------------------------------------------
delete from public.request_alert_attempts;
update public.requests set status = 'submitted' where id = pg_temp.id('first');
update public.request_alert_opt_ins set alerted_through = now() - interval '2 hours'
where user_id = pg_temp.id('owner');
insert into public.request_alert_attempts (user_id, attempted_at)
select pg_temp.id('owner'), clock_timestamp() - interval '24 hours 29 seconds' from generate_series(1, 24);
insert into _tap (line) select is(pg_temp.claim(), 0,
  'no 25th email until 24 hours 30 seconds after the first');

-- Another person's claim doesn't free a place early
insert into public.request_alert_opt_ins (organization_id, member_id, user_id, alerted_through)
values (pg_temp.id('a'), pg_temp.id('admin-a'), pg_temp.id('admin'), now() - interval '2 hours');
insert into _tap (line) select is(pg_temp.claim(), 1, 'the admin is claimed meanwhile');
insert into _tap (line) select is((select email from _claim), 'pgtap-ra-admin@test.local', 'it was the admin');
insert into _tap (line) select is(
  (select count(*) from public.request_alert_attempts where user_id = pg_temp.id('owner')),
  24::bigint, 'attempts still inside the window are kept');
insert into _tap (line) select is(pg_temp.claim(), 0, 'and the owner still waits');
update public.request_alert_attempts set attempted_at = clock_timestamp() - interval '24 hours 31 seconds'
where user_id = pg_temp.id('owner');
insert into _tap (line) select is(pg_temp.claim(), 1, 'after 24 hours 30 seconds the owner is claimed');
insert into _tap (line) select is(
  (select count(*) from public.request_alert_attempts where user_id = pg_temp.id('owner')),
  1::bigint, 'old attempts are deleted');

-- Failed sends don't use up the 24, and the first request is still covered
delete from public.request_alert_opt_ins where user_id = pg_temp.id('admin');
delete from public.request_alert_attempts;
insert into public.request_alert_attempts (user_id, attempted_at, failed)
select pg_temp.id('owner'), clock_timestamp() - make_interval(mins => 11 * g), true
from generate_series(1, 24) g;
update public.requests set submitted_at = now() - interval '30 days' where id = pg_temp.id('first');
update public.request_alert_opt_ins set alerted_through = now() - interval '31 days'
where user_id = pg_temp.id('owner');
insert into _tap (line) select is(pg_temp.claim(), 1, '24 failed attempts don''t block a claim');
insert into _tap (line) select is((select request_id from _claim), pg_temp.id('first'),
  'a month-old waiting request is still covered');

-- Turning off and on doesn't reset the limit
select pg_temp.act('owner');
delete from public.request_alert_opt_ins where user_id = pg_temp.id('owner');
insert into public.request_alert_opt_ins (organization_id, member_id, user_id)
values (pg_temp.id('a'), pg_temp.id('owner-a'), pg_temp.id('owner'));
select set_config('role', 'postgres', true);
update public.request_alert_opt_ins set alerted_through = now() - interval '31 days'
where user_id = pg_temp.id('owner');
insert into _tap (line) select is(pg_temp.claim(), 0, 'switching off and on keeps the gap');

-- One person in two companies: one limit, in turns ------------------
update public.organization_members set status = 'active' where id = pg_temp.id('dispatcher-a');
update public.organizations set settings = '{"request_alerts": {"enabled": true}}'
where id = pg_temp.id('b');
delete from public.request_alert_opt_ins;
delete from public.request_alert_attempts;
update public.requests set status = 'reviewing' where organization_id = pg_temp.id('a');
select pg_temp.request('a', 'a-new', interval '1 minute');
select pg_temp.request('b', 'b-new', interval '2 minutes');
insert into public.request_alert_opt_ins (organization_id, member_id, user_id, alerted_through)
values (pg_temp.id('a'), pg_temp.id('dispatcher-a'), pg_temp.id('dispatcher'), now() - interval '1 hour'),
       (pg_temp.id('b'), pg_temp.id('dispatcher-b'), pg_temp.id('dispatcher'), now() - interval '1 hour');
insert into _tap (line) select is(pg_temp.claim(), 1, 'a person in two companies is claimed');
insert into _tap (line) select results_eq(
  $$select company_name, request_count, request_id, service_names from _claim$$,
  $$values ('PgTap RA B', 1, pg_temp.id('b-new'), array['Plowing'])$$,
  'the company that has waited longest goes first, with only its requests');
insert into _tap (line) select is(pg_temp.claim(), 0, 'the other company waits out the same gap');

-- B's email never goes out, so its request stays the oldest
update public.request_alert_attempts set attempted_at = clock_timestamp() - interval '11 minutes';
insert into _tap (line) select is(pg_temp.claim(), 1, 'the person is claimed again after the gap');
insert into _tap (line) select is((select company_name from _claim), 'PgTap RA A',
  'a company whose emails keep failing doesn''t hold back the other');
update public.request_alert_attempts set attempted_at = clock_timestamp() - interval '11 minutes';
insert into _tap (line) select is(pg_temp.claim(), 1, 'and they are claimed once more');
insert into _tap (line) select is((select company_name from _claim), 'PgTap RA B',
  'then the first company gets another turn');

-- Demotion, removal, deleted login ----------------------------------------------
delete from public.request_alert_attempts;
update public.organization_members set role = 'worker' where id = pg_temp.id('dispatcher-a');
update public.organization_members set status = 'disabled' where id = pg_temp.id('dispatcher-b');
insert into _tap (line) select is(pg_temp.claim(), 0, 'demotion and removal stop emails');

update public.organization_members set role = 'dispatcher', status = 'active'
where id in (pg_temp.id('dispatcher-a'), pg_temp.id('dispatcher-b'));
delete from public.request_alert_opt_ins where organization_id = pg_temp.id('b');
update public.organization_members set user_id = pg_temp.id('newlogin')
where id = pg_temp.id('dispatcher-a');
insert into _tap (line) select is(pg_temp.claim(), 0,
  'the opt-in doesn''t pass to a new login on the same member');
delete from auth.users where id = pg_temp.id('dispatcher');
insert into _tap (line) select is_empty(
  $$select 1 from public.request_alert_opt_ins where member_id = pg_temp.id('dispatcher-a')$$,
  'deleting a login deletes its opt-ins');

insert into _tap (line) select * from finish();
select string_agg(line, e'\n' order by n) as tap from _tap;

rollback;
