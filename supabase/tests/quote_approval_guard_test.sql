-- pgTAP tests for the quote_approval_guard migration (security sweep M4):
-- database-made links, the staff refusal on the customer's link, the approval
-- audit trail, staff-recorded phone approval, disabled portal-account
-- approval and the client_portal_users guard.
-- Hermetic: its own orgs ('pgtap-approval-a', 'pgtap-approval-b') and users.
-- See supabase/tests/README.md.
begin;
set local search_path = extensions, public;

create temp table _tap (n serial primary key, line text);
create temp table _ids (key text primary key, id uuid);
-- Links minted here: the raw token (as the email would carry it) and its hash.
create temp table _tok (key text primary key, token_id uuid, token text, hash text);
grant all on _tap, _tap_n_seq, _ids, _tok to authenticated, anon, service_role;

create function pg_temp.id(p_key text) returns uuid language sql stable
as $$ select id from pg_temp._ids where key = p_key $$;
create function pg_temp.h(p_key text) returns text language sql stable
as $$ select hash from pg_temp._tok where key = p_key $$;
grant execute on function pg_temp.id(text), pg_temp.h(text) to authenticated, anon, service_role;

select no_plan();

-- Fixtures ---------------------------------------------------------------------------------------
-- A: owner aa1, admin aa2, dispatcher aa3, worker aa4, disabled aa5, invited aa6.
-- B: owner ab1. ac1 is a portal-only user; ad1 belongs to no company.
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-000000000aa1', 'approval-owner@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000aa2', 'approval-admin@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000aa3', 'approval-dispatcher@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000aa4', 'approval-worker@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000aa5', 'approval-disabled@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000aa6', 'approval-invited@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000ab1', 'approval-other-owner@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000ac1', 'approval-portal@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000ad1', 'approval-outsider@test.local', 'authenticated', 'authenticated');

insert into public.organizations (name, slug) values
  ('Approval Guard A', 'pgtap-approval-a'), ('Approval Guard B', 'pgtap-approval-b');
insert into _ids select 'org-a', id from public.organizations where slug = 'pgtap-approval-a';
insert into _ids select 'org-b', id from public.organizations where slug = 'pgtap-approval-b';

insert into public.organization_members (organization_id, user_id, role, status, display_name) values
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa1', 'owner', 'active', 'Approval Owner'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa2', 'admin', 'active', 'Approval Admin'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa3', 'dispatcher', 'active', 'Approval Dispatcher'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa4', 'worker', 'active', 'Approval Worker'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa5', 'dispatcher', 'disabled', 'Former Dispatcher'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa6', 'dispatcher', 'invited', 'Invited Dispatcher'),
  (pg_temp.id('org-b'), '00000000-0000-0000-0000-000000000ab1', 'owner', 'active', 'Other Owner');

insert into public.services (organization_id, name) values (pg_temp.id('org-a'), 'Approval service');
insert into _ids select 'service', id from public.services where organization_id = pg_temp.id('org-a');
insert into public.requests (organization_id, service_id, contact_name, contact_email, address) values
  (pg_temp.id('org-a'), pg_temp.id('service'), 'Link Prospect', 'approval-link-prospect@test.local', '1 Link St'),
  (pg_temp.id('org-a'), pg_temp.id('service'), 'Phone Prospect', 'approval-phone-prospect@test.local', '2 Phone St');
insert into _ids select 'req-link', id from public.requests
where organization_id = pg_temp.id('org-a') and contact_name = 'Link Prospect';
insert into _ids select 'req-phone', id from public.requests
where organization_id = pg_temp.id('org-a') and contact_name = 'Phone Prospect';

insert into public.clients (organization_id, display_name, email) values
  (pg_temp.id('org-a'), 'Approval Client', 'approval-client@test.local'),
  (pg_temp.id('org-b'), 'Other Client', 'approval-other-client@test.local');
insert into _ids select 'client-a', id from public.clients where organization_id = pg_temp.id('org-a');
insert into _ids select 'client-b', id from public.clients where organization_id = pg_temp.id('org-b');

-- Request-only quotes (no client until approval), then one client quote per scenario.
insert into public.quotes (organization_id, request_id, title, valid_until, revision) values
  (pg_temp.id('org-a'), pg_temp.id('req-link'), 'req-link-quote', current_date + 7, 1),
  (pg_temp.id('org-a'), pg_temp.id('req-phone'), 'req-phone-quote', current_date + 7, 1);
insert into public.quotes (organization_id, client_id, title, valid_until)
select pg_temp.id('org-a'), pg_temp.id('client-a'), t, current_date + 7
from unnest(array[
  'mint', 'rollback', 'rotate', 'staff-accept', 'disabled-accept', 'invited-accept', 'same-net',
  'diff-net', 'no-net', 'decline', 'view', 'message', 'portal', 'phone-owner', 'phone-admin',
  'phone-dispatcher', 'phone-denied', 'phone-draft', 'phone-expired', 'trigger'
]) t;
insert into _ids select title, id from public.quotes where organization_id = pg_temp.id('org-a');
insert into public.quotes (organization_id, client_id, title, valid_until)
values (pg_temp.id('org-b'), pg_temp.id('client-b'), 'b-quote', current_date + 7);
insert into _ids select 'b-quote', id from public.quotes where organization_id = pg_temp.id('org-b');

insert into public.quote_line_items (organization_id, quote_id, position, description, quantity, unit_price_cents)
select q.organization_id, q.id, 1, 'Required', 1, 10000 from public.quotes q
where q.organization_id in (pg_temp.id('org-a'), pg_temp.id('org-b'));
insert into public.quote_line_items
  (organization_id, quote_id, position, description, quantity, unit_price_cents, is_optional, is_selected)
values (pg_temp.id('org-a'), pg_temp.id('rollback'), 2, 'Optional', 1, 5000, true, true);

-- Grants -----------------------------------------------------------------------------------------
insert into _tap (line)
select ok(
  has_function_privilege('service_role', f, 'EXECUTE')
  and not has_function_privilege('authenticated', f, 'EXECUTE')
  and not has_function_privilege('anon', f, 'EXECUTE'),
  f || ' is executable by the service role only')
from unnest(array[
  'public.send_quote_as(uuid,uuid,uuid,text)',
  'public.rotate_quote_token_as(uuid,uuid,uuid,text)',
  'public.portal_token_view_quote(text,uuid)',
  'public.portal_token_accept_quote(text,uuid[],uuid,text,text)',
  'public.portal_token_decline_quote(text,text,uuid)',
  'public.portal_token_post_customer_message(text,text,uuid,uuid)'
]) f;
insert into _tap (line) select ok(
  has_function_privilege('authenticated', 'public.record_phone_approval(uuid,uuid,text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.record_phone_approval(uuid,uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.record_phone_approval(uuid,uuid,text)', 'EXECUTE'),
  'record_phone_approval is executable by signed-in users only');
insert into _tap (line)
select ok(
  not has_function_privilege('authenticated', f, 'EXECUTE')
  and not has_function_privilege('service_role', f, 'EXECUTE')
  and not has_function_privilege('anon', f, 'EXECUTE'),
  f || ' is disabled for every API role')
from unnest(array['public.approve_quote(uuid,uuid[])', 'public.decline_quote(uuid,text)']) f;

-- Expand guard: the old signatures stay, with their grants, until the
-- contract migration drops them (it flips these assertions).
insert into _tap (line)
select ok(to_regprocedure(f) is not null and has_function_privilege(r, f, 'EXECUTE'),
  f || ' still exists for ' || r)
from (values
  ('public.send_quote(uuid,text)', 'authenticated'),
  ('public.rotate_quote_token(uuid,text)', 'authenticated'),
  ('public.portal_token_get_quote(text)', 'service_role'),
  ('public.portal_token_approve(text,uuid[])', 'service_role'),
  ('public.portal_token_decline(text,text)', 'service_role'),
  ('public.portal_token_post_message(text,text,uuid)', 'service_role')
) v(f, r);

insert into _tap (line)
select ok(not has_table_privilege(r, 'public.quote_approval_networks', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
  r || ' has no privilege on quote_approval_networks')
from unnest(array['anon', 'authenticated', 'service_role']) r;
insert into _tap (line) select ok(
  has_column_privilege('authenticated', 'public.quote_share_tokens', 'issued_by', 'SELECT')
  and has_column_privilege('authenticated', 'public.quote_share_tokens', 'recipient_email', 'SELECT')
  and not has_column_privilege('authenticated', 'public.quote_share_tokens', 'issued_ip_hash', 'SELECT'),
  'staff can read who sent a link and where, but not the sender''s network hash');

-- Minting: the database makes the token ---------------------------------------------------------
select set_config('request.jwt.claims', '', true), set_config('role', 'service_role', true);
insert into _tap (line)
select throws_ok(
  format($$select * from public.send_quote_as(%L, %L, %L, null)$$, o, pg_temp.id('mint'), u),
  'P0002', 'quote not found', d)
from (values
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa4'::uuid, 'a worker can''t mint a link'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa5'::uuid, 'a disabled dispatcher can''t mint a link'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000ab1'::uuid, 'another company''s owner can''t mint a link'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000ad1'::uuid, 'a non-member can''t mint a link'),
  (pg_temp.id('org-a'), null::uuid, 'minting needs an actor'),
  (pg_temp.id('org-b'), '00000000-0000-0000-0000-000000000ab1'::uuid, 'a quote outside the named company isn''t found'),
  (pg_temp.id('org-b'), '00000000-0000-0000-0000-000000000aa3'::uuid, 'an actor can''t name a company they don''t staff')
) v(o, u, d);

insert into _tok (key, token_id, token)
select 'mint', s.token_id, s.token
from public.send_quote_as(pg_temp.id('org-a'), pg_temp.id('mint'), '00000000-0000-0000-0000-000000000aa3', repeat('1', 64)) s;
update _tok set hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') where hash is null;

insert into _tap (line) select throws_ok(
  format($$select * from public.send_quote_as(%L, %L, %L, 'not-a-hash')$$,
    pg_temp.id('org-a'), pg_temp.id('rollback'), '00000000-0000-0000-0000-000000000aa3'),
  '23514', null, 'a malformed network hash rejects the send');

select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select token ~ '^[0-9a-f]{64}$' from _tok where key = 'mint'), 'the link token is 64 hex characters');
insert into _tap (line) select is(
  (select token_hash from public.quote_share_tokens where id = (select token_id from _tok where key = 'mint')),
  pg_temp.h('mint'), 'only the token''s SHA-256 is stored');
insert into _tap (line) select ok(
  (select issued_by = '00000000-0000-0000-0000-000000000aa3' and recipient_email = 'approval-client@test.local'
     and issued_ip_hash = repeat('1', 64)
   from public.quote_share_tokens where id = (select token_id from _tok where key = 'mint')),
  'the link records who sent it, to whom, and from which network');
insert into _tap (line) select is(
  (select status::text from public.quotes where id = pg_temp.id('mint')), 'sent', 'minting sends the quote');
insert into _tap (line) select ok(
  (select status = 'draft' and total_cents = 15000 from public.quotes where id = pg_temp.id('rollback')),
  'a failed send leaves the draft and its total');
insert into _tap (line) select ok(
  (select is_selected from public.quote_line_items where quote_id = pg_temp.id('rollback') and is_optional),
  'a failed send restores the optional selection');

-- One read picks the address: the functions return what they recorded --------------------------
-- Whitespace of any kind (here a tab and a no-break space) is no address, so
-- the request's contact email is used.
select set_config('role', 'postgres', true);
insert into public.requests (organization_id, service_id, contact_name, contact_email, address)
values (pg_temp.id('org-a'), pg_temp.id('service'), 'Blank Prospect', 'approval-blank@test.local', '3 Blank St');
insert into public.clients (organization_id, display_name, email)
values (pg_temp.id('org-a'), 'Blank Client', E'\t\u00a0\u2003\n');
insert into _ids select 'client-blank', id from public.clients
where organization_id = pg_temp.id('org-a') and display_name = 'Blank Client';
insert into public.quotes (organization_id, client_id, request_id, title, valid_until, revision)
select pg_temp.id('org-a'), pg_temp.id('client-blank'), id, 'blank-email', current_date + 7, 1
from public.requests where organization_id = pg_temp.id('org-a') and contact_name = 'Blank Prospect';
insert into public.quotes (organization_id, client_id, title, valid_until)
values (pg_temp.id('org-a'), pg_temp.id('client-blank'), 'no-email', current_date + 7);
insert into _ids select title, id from public.quotes
where organization_id = pg_temp.id('org-a') and title in ('blank-email', 'no-email');
insert into public.quote_line_items (organization_id, quote_id, position, description, quantity, unit_price_cents)
values (pg_temp.id('org-a'), pg_temp.id('blank-email'), 1, 'Required', 1, 10000),
  (pg_temp.id('org-a'), pg_temp.id('no-email'), 1, 'Required', 1, 10000);
create temp table _sent (key text primary key, token_id uuid, recipient text);
grant all on _sent to service_role;

select set_config('role', 'service_role', true);
insert into _sent
select 'send', s.token_id, s.recipient_email
from public.send_quote_as(pg_temp.id('org-a'), pg_temp.id('blank-email'), '00000000-0000-0000-0000-000000000aa3', null) s;
insert into _sent
select 'rotate', s.token_id, s.recipient_email
from public.rotate_quote_token_as(pg_temp.id('org-a'), pg_temp.id('blank-email'), '00000000-0000-0000-0000-000000000aa3', null) s;
insert into _tap (line) select throws_ok(
  format($$select * from public.send_quote_as(%L, %L, %L, null)$$,
    pg_temp.id('org-a'), pg_temp.id('no-email'), '00000000-0000-0000-0000-000000000aa3'),
  '55000', 'the client has no email address', 'a whitespace-only email with no fallback can''t be sent to');

select set_config('role', 'postgres', true);
insert into _tap (line)
select ok(
  s.recipient = 'approval-blank@test.local' and t.recipient_email = s.recipient,
  s.key || ' returns the address it recorded, the request''s for a whitespace-only client email')
from _sent s join public.quote_share_tokens t on t.id = s.token_id;
insert into _tap (line) select is((select count(*) from _sent), 2::bigint, 'both links returned a recipient');

-- A resend with no address left refuses before revoking the live link.
update public.requests set contact_email = E'\u00a0\u00a0\u00a0'
where organization_id = pg_temp.id('org-a') and contact_name = 'Blank Prospect';
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  format($$select * from public.rotate_quote_token_as(%L, %L, %L, null)$$,
    pg_temp.id('org-a'), pg_temp.id('blank-email'), '00000000-0000-0000-0000-000000000aa3'),
  '55000', 'the client has no email address', 'a resend with no address is refused');
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select count(*) from public.quote_share_tokens where quote_id = pg_temp.id('blank-email') and revoked_at is null),
  1::bigint, 'a refused resend keeps the live link');
select set_config('role', 'service_role', true);

-- Rotation -------------------------------------------------------------------------------------
select set_config('role', 'service_role', true);
insert into _tok (key, token_id, token)
select 'rotate', s.token_id, s.token
from public.send_quote_as(pg_temp.id('org-a'), pg_temp.id('rotate'), '00000000-0000-0000-0000-000000000aa1', null) s;
insert into _tap (line)
select throws_ok(
  format($$select * from public.rotate_quote_token_as(%L, %L, %L, null)$$, o, pg_temp.id('rotate'), u),
  'P0002', 'quote not found', d)
from (values
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000aa4'::uuid, 'a worker can''t rotate a link'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000ab1'::uuid, 'another company''s owner can''t rotate a link'),
  (pg_temp.id('org-a'), '00000000-0000-0000-0000-000000000ad1'::uuid, 'a non-member can''t rotate a link'),
  (pg_temp.id('org-b'), '00000000-0000-0000-0000-000000000ab1'::uuid, 'rotation outside the named company isn''t found')
) v(o, u, d);
insert into _tok (key, token_id, token)
select 'rotate2', s.token_id, s.token
from public.rotate_quote_token_as(pg_temp.id('org-a'), pg_temp.id('rotate'), '00000000-0000-0000-0000-000000000aa2', repeat('2', 64)) s;
update _tok set hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') where hash is null;

select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select revoked_at is not null from public.quote_share_tokens where id = (select token_id from _tok where key = 'rotate')),
  'rotation revokes the old link');
insert into _tap (line) select isnt(
  (select token from _tok where key = 'rotate2'), (select token from _tok where key = 'rotate'),
  'rotation makes a new token');
insert into _tap (line) select ok(
  (select token_hash = pg_temp.h('rotate2') and delivery_attempts = 2
     and issued_by = '00000000-0000-0000-0000-000000000aa2' and recipient_email = 'approval-client@test.local'
     and issued_ip_hash = repeat('2', 64)
   from public.quote_share_tokens where id = (select token_id from _tok where key = 'rotate2')),
  'the new link records its sender, recipient and network, and counts the attempt');

-- Mint the links the remaining scenarios use (dispatcher, sender network '1'x64 where it matters).
select set_config('role', 'service_role', true);
insert into _tok (key, token_id, token)
select k, s.token_id, s.token
from unnest(array[
  'staff-accept', 'disabled-accept', 'invited-accept', 'decline', 'view', 'message', 'portal',
  'phone-owner', 'phone-admin', 'phone-dispatcher', 'phone-denied', 'phone-expired', 'trigger',
  'req-link-quote', 'req-phone-quote'
]) k
cross join lateral public.send_quote_as(pg_temp.id('org-a'), pg_temp.id(k), '00000000-0000-0000-0000-000000000aa3', null) s;
insert into _tok (key, token_id, token)
select k, s.token_id, s.token
from unnest(array['same-net', 'diff-net', 'no-net']) k
cross join lateral public.send_quote_as(pg_temp.id('org-a'), pg_temp.id(k), '00000000-0000-0000-0000-000000000aa3', repeat('1', 64)) s;
update _tok set hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') where hash is null;

-- Accepting on the link: active members of the company are refused ---------------------------------
insert into _tap (line)
select throws_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', %L)$$, pg_temp.h('staff-accept'), u),
  '42501', 'team accounts can''t accept or decline their own company''s quotes',
  'an active ' || r || ' of the company can''t accept on the link')
from (values
  ('00000000-0000-0000-0000-000000000aa1'::uuid, 'owner'),
  ('00000000-0000-0000-0000-000000000aa2'::uuid, 'admin'),
  ('00000000-0000-0000-0000-000000000aa3'::uuid, 'dispatcher'),
  ('00000000-0000-0000-0000-000000000aa4'::uuid, 'worker')
) v(u, r);
insert into _tap (line) select throws_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', %L)$$,
    pg_temp.h('req-link-quote'), '00000000-0000-0000-0000-000000000aa4'),
  '42501', null, 'a worker can''t accept a request quote on the link');

select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select status = 'sent' and approved_via is null from public.quotes where id = pg_temp.id('staff-accept')),
  'a refused acceptance leaves the quote sent');
insert into _tap (line) select ok(
  (select status = 'estimated' from public.requests where id = pg_temp.id('req-link'))
  and (select client_id is null from public.quotes where id = pg_temp.id('req-link-quote')),
  'a refused acceptance leaves the request and its missing client unchanged');

select set_config('role', 'service_role', true);
insert into _tap (line) select lives_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', %L)$$,
    pg_temp.h('staff-accept'), '00000000-0000-0000-0000-000000000ab1'),
  'another company''s owner accepts like any customer');
insert into _tap (line) select lives_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', %L, %L)$$,
    pg_temp.h('disabled-accept'), '00000000-0000-0000-0000-000000000aa5', repeat('3', 64)),
  'a disabled member accepts');
insert into _tap (line) select lives_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', %L)$$,
    pg_temp.h('invited-accept'), '00000000-0000-0000-0000-000000000aa6'),
  'an invited member accepts');
insert into _tap (line) select throws_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', null, 'not-a-hash')$$, pg_temp.h('no-net')),
  '22023', null, 'a malformed network hash is rejected');
insert into _tap (line) select lives_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', null, %L, %L)$$,
    pg_temp.h('same-net'), repeat('1', 64), repeat('x', 400)),
  'a customer accepts from the sender''s network');
insert into _tap (line) select lives_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', null, %L, 'Mozilla/5.0')$$,
    pg_temp.h('diff-net'), repeat('2', 64)),
  'a customer accepts from another network');
insert into _tap (line) select lives_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', null, null, '  ')$$, pg_temp.h('no-net')),
  'a customer accepts with no network hash');
insert into _tap (line) select lives_ok(
  format($$select public.portal_token_accept_quote(%L, '{}', null)$$, pg_temp.h('req-link-quote')),
  'a prospect accepts a request quote');

select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select status = 'approved' and approved_via = 'customer_link' and approved_by_user_id is null
     and approval_staff_session = false and approval_note is null and approved_at is not null
   from public.quotes where id = pg_temp.id('staff-accept')),
  'a link approval is recorded as customer_link with no staff session');
insert into _tap (line) select ok(
  (select approval_staff_session from public.quotes where id = pg_temp.id('disabled-accept'))
  and (select approval_staff_session from public.quotes where id = pg_temp.id('invited-accept')),
  'a browser signed in to a disabled or invited member is flagged');
insert into _tap (line) select ok(
  (select approval_same_network is null from public.quotes where id = pg_temp.id('disabled-accept')),
  'the network flag is unknown when no link recorded a sender network');
insert into _tap (line) select ok(
  (select approval_same_network and char_length(approval_user_agent) = 256
   from public.quotes where id = pg_temp.id('same-net')),
  'the same network is flagged, and the user agent is cut to 256 characters');
insert into _tap (line) select ok(
  (select approval_same_network = false and approval_user_agent = 'Mozilla/5.0'
   from public.quotes where id = pg_temp.id('diff-net')),
  'another network is not flagged');
insert into _tap (line) select ok(
  (select approval_same_network is null and approval_user_agent is null
   from public.quotes where id = pg_temp.id('no-net')),
  'with no approver network the flag is unknown, and a blank user agent is dropped');
insert into _tap (line) select is(
  (select ip_hash from public.quote_approval_networks where quote_id = pg_temp.id('same-net')), repeat('1', 64),
  'the approver''s network hash is kept in the service-only table');
insert into _tap (line) select is(
  (select ip_hash from public.quote_approval_networks where quote_id = pg_temp.id('disabled-accept')), repeat('3', 64),
  'a network hash is kept even when the sender''s is unknown');
insert into _tap (line) select is(
  (select count(*) from public.quote_approval_networks where quote_id = pg_temp.id('no-net')), 0::bigint,
  'no network hash, no row');
insert into _tap (line) select ok(
  (select q.status = 'approved' and q.approved_via = 'customer_link' and c.email = 'approval-link-prospect@test.local'
   from public.quotes q join public.clients c on c.organization_id = q.organization_id and c.id = q.client_id
   where q.id = pg_temp.id('req-link-quote'))
  and (select status = 'approved' from public.requests where id = pg_temp.id('req-link')),
  'a request quote accepted on the link gets a client, and its request is approved');

-- Declining on the link ----------------------------------------------------------------------------
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  format($$select public.portal_token_decline_quote(%L, 'nope', %L)$$,
    pg_temp.h('decline'), '00000000-0000-0000-0000-000000000aa2'),
  '42501', 'team accounts can''t accept or decline their own company''s quotes',
  'an active member can''t decline on the link');
insert into _tap (line) select lives_ok(
  format($$select public.portal_token_decline_quote(%L, ' Too much ', null)$$, pg_temp.h('decline')),
  'a customer declines');
select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select status = 'declined' and declined_reason = 'Too much' from public.quotes where id = pg_temp.id('decline')),
  'the decline and its reason are recorded');

-- Viewing the link ------------------------------------------------------------------------------
select set_config('role', 'service_role', true);
insert into _tap (line) select ok(
  (public.portal_token_view_quote(pg_temp.h('view'), '00000000-0000-0000-0000-000000000aa4') ->> 'viewer_is_staff')::boolean,
  'an active member viewing the link is flagged as staff');
select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select viewed_at is null from public.quote_share_tokens where id = (select token_id from _tok where key = 'view')),
  'a staff view doesn''t stamp viewed_at');
select set_config('role', 'service_role', true);
insert into _tap (line) select ok(
  not (public.portal_token_view_quote(pg_temp.h('view'), '00000000-0000-0000-0000-000000000ab1') ->> 'viewer_is_staff')::boolean,
  'another company''s member is a customer here');
insert into _tap (line) select is(
  public.portal_token_view_quote(pg_temp.h('view'), null) ->> 'approved_via', null::text,
  'a sent quote shows no approval source');
select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select viewed_at is not null from public.quote_share_tokens where id = (select token_id from _tok where key = 'view')),
  'a customer view stamps viewed_at');
select set_config('role', 'service_role', true);
select public.portal_token_accept_quote(pg_temp.h('view'), '{}', null);
insert into _tap (line) select ok(
  (select v ->> 'approved_via' = 'customer_link' and v ->> 'approved_at' is not null and v ->> 'status' = 'approved'
   from (select public.portal_token_view_quote(pg_temp.h('view'), null) as v) x),
  'the link shows how and when the quote was approved');

-- Posting as the customer (Q-E) ------------------------------------------------------------------
insert into _tap (line) select throws_ok(
  format($$select * from public.portal_token_post_customer_message(%L, 'Looks good', gen_random_uuid(), %L)$$,
    pg_temp.h('message'), '00000000-0000-0000-0000-000000000aa3'),
  '42501', 'team accounts can''t post as the customer on their own company''s quotes',
  'an active member can''t post as the customer');
insert into _tap (line) select lives_ok(
  format($$select * from public.portal_token_post_customer_message(%L, 'From another company', gen_random_uuid(), %L)$$,
    pg_temp.h('message'), '00000000-0000-0000-0000-000000000ab1'),
  'another company''s member posts like any customer');
insert into _tap (line) select lives_ok(
  format($$select * from public.portal_token_post_customer_message(%L, 'Signed out', gen_random_uuid(), null)$$,
    pg_temp.h('message')),
  'a customer with no session posts');
select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select count(*) = 2 and bool_and(sender_kind = 'customer') from public.quote_messages
   where quote_id = pg_temp.id('message')),
  'only the two customer posts were saved');

-- Portal accounts can't approve or decline ---------------------------------------------------------
insert into public.client_portal_users (organization_id, client_id, user_id)
values (pg_temp.id('org-a'), pg_temp.id('client-a'), '00000000-0000-0000-0000-000000000ac1');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000ac1","role":"authenticated"}', true),
       set_config('role', 'authenticated', true);
insert into _tap (line) select throws_ok(
  format($$select public.approve_quote(%L, '{}')$$, pg_temp.id('portal')), '42501', null,
  'a portal account can''t approve');
insert into _tap (line) select throws_ok(
  format($$select public.decline_quote(%L, 'no')$$, pg_temp.id('portal')), '42501', null,
  'a portal account can''t decline');
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select status::text from public.quotes where id = pg_temp.id('portal')), 'sent',
  'the portal account changed nothing');

-- A company's members can't be its portal customers ---------------------------------------------
select set_config('role', 'authenticated', true);
insert into _tap (line)
select throws_ok(
  format($$insert into public.client_portal_users (organization_id, client_id, user_id) values (%L, %L, %L)$$,
    pg_temp.id('org-a'), pg_temp.id('client-a'), target),
  '42501', 'a team member can''t be a portal customer of their own company', d)
from (values
  ('00000000-0000-0000-0000-000000000aa1'::uuid, '00000000-0000-0000-0000-000000000aa1'::uuid, 'an owner can''t add themselves'),
  ('00000000-0000-0000-0000-000000000aa2'::uuid, '00000000-0000-0000-0000-000000000aa2'::uuid, 'an admin can''t add themselves'),
  ('00000000-0000-0000-0000-000000000aa3'::uuid, '00000000-0000-0000-0000-000000000aa3'::uuid, 'a dispatcher can''t add themselves'),
  ('00000000-0000-0000-0000-000000000aa2'::uuid, '00000000-0000-0000-0000-000000000aa4'::uuid, 'an admin can''t add an active worker'),
  ('00000000-0000-0000-0000-000000000aa3'::uuid, '00000000-0000-0000-0000-000000000aa5'::uuid, 'a dispatcher can''t add a disabled member'),
  ('00000000-0000-0000-0000-000000000aa1'::uuid, '00000000-0000-0000-0000-000000000aa6'::uuid, 'an owner can''t add an invited member')
) v(actor, target, d)
-- Each row runs as its actor: set the claims before the statement runs.
where set_config('request.jwt.claims', json_build_object('sub', actor, 'role', 'authenticated')::text, true) is not null;
-- An outsider learns nothing about who is a member: row-level security refuses
-- before the membership check runs, with the same error either way.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000ab1","role":"authenticated"}', true);
insert into _tap (line)
select throws_ok(
  format($$insert into public.client_portal_users (organization_id, client_id, user_id) values (%L, %L, %L)$$,
    pg_temp.id('org-a'), pg_temp.id('client-a'), target),
  '42501', 'new row violates row-level security policy for table "client_portal_users"', d)
from (values
  ('00000000-0000-0000-0000-000000000aa4'::uuid, 'another company''s owner naming a member gets the policy error'),
  ('00000000-0000-0000-0000-000000000ad1'::uuid, 'and the same error naming a non-member')
) v(target, d);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000aa3","role":"authenticated"}', true);
insert into _tap (line) select lives_ok(
  format($$insert into public.client_portal_users (organization_id, client_id, user_id) values (%L, %L, %L)$$,
    pg_temp.id('org-a'), pg_temp.id('client-a'), '00000000-0000-0000-0000-000000000ad1'),
  'staff can still add someone outside the company');
insert into _tap (line) select lives_ok(
  format($$insert into public.client_portal_users (organization_id, client_id, user_id) values (%L, %L, %L)$$,
    pg_temp.id('org-a'), pg_temp.id('client-a'), '00000000-0000-0000-0000-000000000ab1'),
  'a member of another company can be a portal customer here');
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  format($$insert into public.client_portal_users (organization_id, client_id, user_id) values (%L, %L, %L)$$,
    pg_temp.id('org-a'), pg_temp.id('client-a'), '00000000-0000-0000-0000-000000000aa4'),
  '42501', 'a team member can''t be a portal customer of their own company', 'the service role can''t add a member either');
select set_config('role', 'postgres', true);
insert into _tap (line) select throws_ok(
  format($$update public.client_portal_users set user_id = %L where user_id = %L and organization_id = %L$$,
    '00000000-0000-0000-0000-000000000aa4', '00000000-0000-0000-0000-000000000ad1', pg_temp.id('org-a')),
  '42501', 'a team member can''t be a portal customer of their own company', 'an update can''t swap a member in');

-- Phone approval -------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000aa1","role":"authenticated"}', true),
       set_config('role', 'authenticated', true);
insert into _tap (line) select is(
  public.record_phone_approval(pg_temp.id('org-a'), pg_temp.id('phone-owner'), '  Jane, call on Dec 11 at 2 pm  '),
  pg_temp.id('phone-owner'), 'an owner records a phone approval');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000aa2","role":"authenticated"}', true);
insert into _tap (line) select is(
  public.record_phone_approval(pg_temp.id('org-a'), pg_temp.id('phone-admin'), 'Approved in person'),
  pg_temp.id('phone-admin'), 'an admin records a phone approval');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000aa3","role":"authenticated"}', true);
insert into _tap (line) select is(
  public.record_phone_approval(pg_temp.id('org-a'), pg_temp.id('phone-dispatcher'), 'Approved by phone'),
  pg_temp.id('phone-dispatcher'), 'a dispatcher records a phone approval');

insert into _tap (line)
select throws_ok(
  format($$select public.record_phone_approval(%L, %L, 'by phone')$$, o, pg_temp.id('phone-denied')),
  'P0002', 'quote not found', d)
from (values
  ('00000000-0000-0000-0000-000000000aa4'::uuid, pg_temp.id('org-a'), 'a worker can''t record a phone approval'),
  ('00000000-0000-0000-0000-000000000aa5'::uuid, pg_temp.id('org-a'), 'a disabled member can''t record a phone approval'),
  ('00000000-0000-0000-0000-000000000ab1'::uuid, pg_temp.id('org-a'), 'another company''s owner can''t record a phone approval'),
  ('00000000-0000-0000-0000-000000000ab1'::uuid, pg_temp.id('org-b'), 'a quote outside the named company isn''t found'),
  ('00000000-0000-0000-0000-000000000ad1'::uuid, pg_temp.id('org-a'), 'a non-member can''t record a phone approval'),
  ('00000000-0000-0000-0000-000000000ac1'::uuid, pg_temp.id('org-a'), 'a portal user can''t record a phone approval')
) v(actor, o, d)
where set_config('request.jwt.claims', json_build_object('sub', actor, 'role', 'authenticated')::text, true) is not null;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000aa3","role":"authenticated"}', true);
insert into _tap (line) select throws_ok(
  format($$select public.record_phone_approval(%L, %L, '   ')$$, pg_temp.id('org-a'), pg_temp.id('phone-denied')),
  '23514', 'add a note of 1 to 500 characters', 'a blank note is rejected');
insert into _tap (line) select throws_ok(
  format($$select public.record_phone_approval(%L, %L, %L)$$, pg_temp.id('org-a'), pg_temp.id('phone-denied'), repeat('x', 501)),
  '23514', 'add a note of 1 to 500 characters', 'a note over 500 characters is rejected');
insert into _tap (line)
select throws_ok(
  format($$select public.record_phone_approval(%L, %L, 'by phone')$$, pg_temp.id('org-a'), pg_temp.id(k)),
  '55000', 'this quote is no longer waiting for approval', 'a ' || s || ' quote can''t be phone-approved')
from (values ('phone-draft', 'draft'), ('phone-owner', 'approved'), ('decline', 'declined')) v(k, s);

select set_config('role', 'postgres', true);
-- Back-date past the send-time guard (triggers off for this setup step only).
set local session_replication_role = replica;
update public.quotes set valid_until = current_date - 2 where id = pg_temp.id('phone-expired');
set local session_replication_role = origin;
select set_config('role', 'authenticated', true);
insert into _tap (line) select throws_ok(
  format($$select public.record_phone_approval(%L, %L, 'by phone')$$, pg_temp.id('org-a'), pg_temp.id('phone-expired')),
  '55000', 'this quote has expired', 'an expired quote can''t be phone-approved');

select public.record_phone_approval(pg_temp.id('org-a'), pg_temp.id('req-phone-quote'), 'Pat approved by phone');

select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  (select status = 'approved' and approved_via = 'staff_phone' and approval_note = 'Jane, call on Dec 11 at 2 pm'
     and approved_by_user_id = '00000000-0000-0000-0000-000000000aa1' and approved_at is not null
     and approval_user_agent is null and approval_staff_session is null and approval_same_network is null
   from public.quotes where id = pg_temp.id('phone-owner')),
  'a phone approval is recorded as staff_phone with its trimmed note and the staff member');
insert into _tap (line) select ok(
  (select status = 'sent' and approved_via is null from public.quotes where id = pg_temp.id('phone-denied')),
  'refused phone approvals change nothing');
insert into _tap (line) select ok(
  (select q.status = 'approved' and q.approved_via = 'staff_phone'
     and q.approved_by_user_id = '00000000-0000-0000-0000-000000000aa3'
     and c.email = 'approval-phone-prospect@test.local'
   from public.quotes q join public.clients c on c.organization_id = q.organization_id and c.id = q.client_id
   where q.id = pg_temp.id('req-phone-quote'))
  and (select status = 'approved' from public.requests where id = pg_temp.id('req-phone')),
  'a phone approval of a request quote creates the client and approves the request');
insert into _tap (line) select ok(
  (select revoked_at is null from public.quote_share_tokens where id = (select token_id from _tok where key = 'phone-owner')),
  'the customer''s link stays live after a phone approval');

select set_config('role', 'authenticated', true);
insert into _ids
select 'phone-visit', s.visit_id from public.schedule_approved_request(
  pg_temp.id('org-a'), pg_temp.id('req-phone'), pg_temp.id('req-phone-quote'), current_date, 60, null,
  '{"address_line1":"2 Phone St","city":"Edmonton","country":"CA"}'::jsonb
) s;
select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  pg_temp.id('phone-visit') is not null
  and (select status = 'converted' from public.requests where id = pg_temp.id('req-phone')),
  'Schedule visit works after a phone approval');

select set_config('role', 'service_role', true);
insert into _tap (line) select is(
  public.portal_token_view_quote(pg_temp.h('phone-owner'), null) ->> 'approved_via', 'staff_phone',
  'the customer''s link shows a phone approval');

-- The approval record can't change ---------------------------------------------------------------
select set_config('request.jwt.claims', '', true), set_config('role', 'postgres', true);
insert into _tap (line) select throws_ok(
  format($$update public.quotes set status = 'approved', approved_via = 'staff_phone', approval_note = 'x' where id = %L$$,
    pg_temp.id('trigger')),
  '23514', 'this approval needs a signed-in user', 'a phone approval needs a signed-in user');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000aa1","role":"authenticated"}', true);
insert into _tap (line) select throws_like(
  format($$update public.quotes set status = 'approved', approved_via = 'staff_phone' where id = %L$$, pg_temp.id('trigger')),
  '%quotes_approval_fields%', 'a phone approval needs a note');
select set_config('request.jwt.claims', '', true);
insert into _tap (line) select lives_ok(
  format($$update public.quotes set status = 'approved' where id = %L$$, pg_temp.id('trigger')),
  'an approval without a source is still allowed until the contract migration');
insert into _tap (line) select throws_ok(
  format($$update public.quotes set approved_via = 'customer_link' where id = %L$$, pg_temp.id('trigger')),
  '55000', 'a quote''s approval record can''t change', 'a source can''t be added after the approval');
insert into _tap (line) select throws_ok(
  format($$update public.quotes set approval_note = 'edited' where id = %L$$, pg_temp.id('phone-owner')),
  '55000', 'a quote''s approval record can''t change', 'a phone approval''s note can''t be edited');
insert into _tap (line) select throws_ok(
  format($$update public.quotes set approval_same_network = false where id = %L$$, pg_temp.id('same-net')),
  '55000', 'a quote''s approval record can''t change', 'a link approval''s flags can''t be edited');
insert into _tap (line) select lives_ok(
  format($$update public.quotes set approved_at = now() - interval '3 days' where id = %L$$, pg_temp.id('phone-owner')),
  'approved_at can still be re-dated by the owner role (the seed does)');
insert into _tap (line) select lives_ok(
  $$delete from auth.users where id = '00000000-0000-0000-0000-000000000aa2'$$,
  'the phone approver''s account can be deleted');
insert into _tap (line) select ok(
  (select approved_by_user_id is null and approved_via = 'staff_phone' from public.quotes where id = pg_temp.id('phone-admin')),
  'the approval keeps its source after the approver is deleted');

insert into _tap (line) select * from finish();
select string_agg(line, E'\n' order by n) as tap from _tap;
rollback;
