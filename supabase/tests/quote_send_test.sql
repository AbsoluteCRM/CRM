-- send_quote: a quote with no client goes to the request's email, and the sent
-- total counts no optional lines.
-- Dedicated fixtures only; every write rolls back.
begin;
set local search_path = extensions, public;
create temp table _tap (n serial primary key, line text);
create temp table _ids (key text primary key, id uuid);
create temp table _tok (key text primary key, token_id uuid, hash text);
grant all on _tap, _tap_n_seq, _ids, _tok to authenticated, service_role;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000e1', 'quote-merge-owner@test.local', 'authenticated', 'authenticated');
insert into public.organizations (name, slug) values ('Quote Merge Test', 'pgtap-quote-merge');
insert into _ids select 'org', id from public.organizations where slug = 'pgtap-quote-merge';
insert into public.organization_members (organization_id, user_id, role, display_name)
values ((select id from _ids where key = 'org'), '00000000-0000-0000-0000-0000000000e1', 'owner', 'Merge Owner');
insert into public.services (organization_id, name)
values ((select id from _ids where key = 'org'), 'Merge service');
insert into _ids select 'service', id from public.services where organization_id = (select id from _ids where key = 'org');
insert into public.requests (organization_id, service_id, contact_name, contact_email, address)
values ((select id from _ids where key = 'org'), (select id from _ids where key = 'service'),
  'Merge Prospect', 'quote-merge-prospect@test.local', '123 Test Street');
insert into _ids select 'request', id from public.requests where organization_id = (select id from _ids where key = 'org');
insert into public.quotes (organization_id, request_id, title, valid_until, revision)
select (select id from _ids where key = 'org'), (select id from _ids where key = 'request'), title, current_date + 7, revision
from (values ('send', 1), ('rollback', 2)) v(title, revision);
insert into _ids select title, id from public.quotes where organization_id = (select id from _ids where key = 'org');
insert into public.quote_line_items (organization_id, quote_id, position, description, quantity, unit_price_cents, is_optional, is_selected)
select q.organization_id, q.id, position, description, 1, price, optional, selected
from public.quotes q cross join (values
  (1, 'Required', 10000, false, false), (2, 'Optional', 5000, true, true)
) v(position, description, price, optional, selected)
where q.organization_id = (select id from _ids where key = 'org');

insert into _tap (line) select ok(not has_function_privilege('authenticated', 'public.send_quote_as(uuid,uuid,uuid,text)', 'EXECUTE'), 'authenticated cannot mint links');
insert into _tap (line) select ok(not has_function_privilege('anon', 'public.send_quote_as(uuid,uuid,uuid,text)', 'EXECUTE'), 'anon cannot mint links');
insert into _tap (line) select ok(has_function_privilege('service_role', 'public.send_quote_as(uuid,uuid,uuid,text)', 'EXECUTE'), 'the service role mints links for staff');
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok($$select * from public.send_quote_as((select id from _ids where key = 'org'), (select id from _ids where key = 'send'), '00000000-0000-0000-0000-0000000000e9', null)$$, 'P0002', null, 'service role needs an active office actor');
insert into _tap (line) select is((select total_cents from public.quotes where id = (select id from _ids where key = 'send')), 15000::bigint, 'draft initially includes preselected optional item');
insert into _tok select 'send', s.token_id, encode(sha256(convert_to(s.token, 'UTF8')), 'hex')
from public.send_quote_as((select id from _ids where key = 'org'), (select id from _ids where key = 'send'), '00000000-0000-0000-0000-0000000000e1', null) s;
insert into _ids select 'token', token_id from _tok where key = 'send';
insert into _tap (line) select ok((select client_id is null and status = 'sent' from public.quotes where id = (select id from _ids where key = 'send')), 'request-only quote sends without creating client');
insert into _tap (line) select is((select total_cents from public.quotes where id = (select id from _ids where key = 'send')), 10000::bigint, 'send atomically excludes optional item');
insert into _tap (line) select ok(not (select is_selected from public.quote_line_items where quote_id = (select id from _ids where key = 'send') and is_optional), 'send clears optional selection');

-- A malformed network hash fails the token insert after normalization. The
-- whole function call, including changed selections and totals, must roll back.
insert into _tap (line) select throws_ok($$select * from public.send_quote_as((select id from _ids where key = 'org'), (select id from _ids where key = 'rollback'), '00000000-0000-0000-0000-0000000000e1', 'not-a-hash')$$, '23514', null, 'failed token insertion rejects send');
insert into _tap (line) select ok((select status = 'draft' and total_cents = 15000 from public.quotes where id = (select id from _ids where key = 'rollback')), 'failed send restores draft status and total');
insert into _tap (line) select ok((select is_selected from public.quote_line_items where quote_id = (select id from _ids where key = 'rollback') and is_optional), 'failed send restores optional selection');
insert into _tap (line) select ok((select revoked_at is null from public.quote_share_tokens where id = (select id from _ids where key = 'token')), 'failed replacement preserves previous token');

insert into _tap (line) select is(public.portal_token_view_quote((select hash from _tok where key = 'send'), null)->>'client_name', 'Merge Prospect', 'customer view uses request contact');
insert into _tap (line) select is((public.portal_token_view_quote((select hash from _tok where key = 'send'), null)->>'total_cents')::bigint, 10000::bigint, 'customer sees normalized sent total');
select public.portal_token_accept_quote((select hash from _tok where key = 'send'), '{}', null);
select set_config('role', 'postgres', true);
insert into _tap (line) select ok((select status = 'approved' and client_id is not null and total_cents = 10000 from public.quotes where id = (select id from _ids where key = 'send')), 'approval creates client and preserves accepted total');
insert into _tap (line) select is((select count(*) from public.jobs where organization_id = (select id from _ids where key = 'org')), 0::bigint, 'approval creates no job');
insert into _tap (line) select * from finish();
select string_agg(line, E'\n' order by n) as tap from _tap;
rollback;
