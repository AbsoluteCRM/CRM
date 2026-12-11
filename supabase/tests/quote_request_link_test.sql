-- pgTAP tests for the quote_request_link_and_share_tokens migration.
-- Hermetic: its own orgs ('pgtap-q', 'pgtap-q2') and users.
-- See supabase/tests/README.md. Concurrent create_quote_draft / rotate calls
-- can't be exercised from one session; they rely on the row locks in the
-- functions and the live-token unique index (tested below).

begin;
set local search_path = extensions, public;

create temp table _tap (n serial primary key, line text);
create temp table _ids (key text primary key, id uuid);
create temp table _tok (key text primary key, token_id uuid, hash text);
grant all on _tap, _tap_n_seq, _ids, _tok to authenticated, anon, service_role;
create function pg_temp.h(p_key text) returns text language sql stable
as $$ select hash from pg_temp._tok where key = p_key $$;
grant execute on function pg_temp.h(text) to authenticated, anon, service_role;

select no_plan();

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000c1', 'pgtap-q-owner@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000c2', 'pgtap-q-dispatcher@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000c3', 'pgtap-q-worker@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000c4', 'pgtap-q2-owner@test.local', 'authenticated', 'authenticated');

insert into public.organizations (name, slug) values ('PgTap Q', 'pgtap-q'), ('PgTap Q2', 'pgtap-q2');
insert into _ids select 'org', id from public.organizations where slug = 'pgtap-q';
insert into _ids select 'org2', id from public.organizations where slug = 'pgtap-q2';

insert into public.organization_members (organization_id, user_id, role, display_name) values
  ((select id from _ids where key = 'org'), '00000000-0000-0000-0000-0000000000c1', 'owner', 'Owner'),
  ((select id from _ids where key = 'org'), '00000000-0000-0000-0000-0000000000c2', 'dispatcher', 'Dispatcher'),
  ((select id from _ids where key = 'org'), '00000000-0000-0000-0000-0000000000c3', 'worker', 'Worker'),
  ((select id from _ids where key = 'org2'), '00000000-0000-0000-0000-0000000000c4', 'owner', 'Other owner');

insert into public.services (organization_id, name) values ((select id from _ids where key = 'org'), 'Mowing');
insert into _ids select 'service', id from public.services where organization_id = (select id from _ids where key = 'org');

-- Request 1 has no client (a prospect); request 2 does.
insert into public.requests (organization_id, service_id, contact_name, contact_email, address)
values ((select id from _ids where key = 'org'), (select id from _ids where key = 'service'),
        'Pat Prospect', 'pat@example.com', '5 Elm St, Edmonton');
insert into _ids select 'req1', id from public.requests where contact_name = 'Pat Prospect';
insert into public.requests (organization_id, service_id, contact_name, contact_email, address)
values ((select id from _ids where key = 'org'), (select id from _ids where key = 'service'),
        'Dana Decliner', 'dana@example.com', '9 Oak St, Edmonton');
insert into _ids select 'req2', id from public.requests where contact_name = 'Dana Decliner';

-- Links are minted by the service role for the dispatcher (c2), the way the
-- staff procedure does it. _tok keeps each link's hash; _ids its token id.
create function pg_temp.mint(p_key text, p_quote text) returns void language sql
as $$
  insert into pg_temp._tok
  select p_key, s.token_id, encode(sha256(convert_to(s.token, 'UTF8')), 'hex')
  from public.send_quote_as((select id from pg_temp._ids where key = 'org'),
    (select id from pg_temp._ids where key = p_quote), '00000000-0000-0000-0000-0000000000c2', null) s;
  insert into pg_temp._ids select p_key, token_id from pg_temp._tok where key = p_key;
$$;
create function pg_temp.rotate(p_key text, p_quote text) returns void language sql
as $$
  insert into pg_temp._tok
  select p_key, s.token_id, encode(sha256(convert_to(s.token, 'UTF8')), 'hex')
  from public.rotate_quote_token_as((select id from pg_temp._ids where key = 'org'),
    (select id from pg_temp._ids where key = p_quote), '00000000-0000-0000-0000-0000000000c2', null) s;
  insert into pg_temp._ids select p_key, token_id from pg_temp._tok where key = p_key;
$$;
grant execute on function pg_temp.mint(text, text), pg_temp.rotate(text, text) to service_role;

-- Access: who can create drafts ----------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true),
       set_config('role', 'authenticated', true);
insert into _tap (line) select throws_ok(
  $$select public.create_quote_draft((select id from _ids where key = 'req1'))$$,
  'P0002', null, 'a worker can''t create a quote draft');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c4","role":"authenticated"}', true);
insert into _tap (line) select throws_ok(
  $$select public.create_quote_draft((select id from _ids where key = 'req1'))$$,
  'P0002', null, 'another org''s owner can''t create a draft for this request');

-- Draft creation ---------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}', true);
insert into _ids select 'q1', public.create_quote_draft((select id from _ids where key = 'req1'));
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select revision from public.quotes where id = (select id from _ids where key = 'q1')), 1,
  'the first draft is revision 1');
insert into _tap (line) select is(
  (select client_id from public.quotes where id = (select id from _ids where key = 'q1')),
  null::uuid, 'a prospect quote defers client creation until approval');
insert into _tap (line) select is(
  (select contact_email from public.requests where id = (select id from _ids where key = 'req1')),
  'pat@example.com', 'the prospect contact email is retained until approval');
insert into _tap (line) select is(
  (select status::text from public.requests where id = (select id from _ids where key = 'req1')),
  'reviewing', 'a draft moves the request to reviewing');

select set_config('role', 'authenticated', true);
insert into _ids select 'q2', public.create_quote_draft((select id from _ids where key = 'req1'));
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select revision from public.quotes where id = (select id from _ids where key = 'q2')), 2,
  'the next draft is revision 2');

-- Sending requires a valid_until, a line and a client email ------------------------------------
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select pg_temp.mint('never', 'q1')$$,
  '55000', null, 'a quote with no valid_until can''t be sent');
select set_config('role', 'authenticated', true);
update public.quotes set valid_until = current_date + 14, conditions = 'Subject to a site visit'
where id = (select id from _ids where key = 'q1');
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select pg_temp.mint('never', 'q1')$$,
  '55000', null, 'a quote with no lines can''t be sent');

select set_config('role', 'postgres', true);
insert into public.quote_line_items (organization_id, quote_id, description, quantity, unit_price_cents, position)
select organization_id, id, 'Mow lawn', 1, 5000, 1 from public.quotes where id in
  ((select id from _ids where key = 'q1'), (select id from _ids where key = 'q2'));
insert into public.quote_line_items (organization_id, quote_id, description, quantity, unit_price_cents, position, is_optional)
select organization_id, id, 'Edging', 1, 1000, 2, true from public.quotes where id = (select id from _ids where key = 'q1');
update public.quotes set valid_until = current_date + 14 where id = (select id from _ids where key = 'q2');

-- The issuing network hash is 64 hex chars --------------------------------------------------
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select public.send_quote_as((select id from _ids where key = 'org'), (select id from _ids where key = 'q1'),
    '00000000-0000-0000-0000-0000000000c2', 'not-a-hash')$$,
  '23514', null, 'a malformed network hash is rejected');

select pg_temp.mint('tok1', 'q1');
select set_config('role', 'authenticated', true);
insert into _tap (line) select is(
  (select status::text from public.quotes where id = (select id from _ids where key = 'q1')), 'sent', 'send marks the quote sent');
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select status::text from public.requests where id = (select id from _ids where key = 'req1')),
  'estimated', 'sending moves the request to estimated');
insert into _tap (line) select is(
  (select delivery_status::text from public.quote_share_tokens where id = (select id from _ids where key = 'tok1')),
  'pending', 'a new token starts as pending delivery');

-- A sent quote is locked, and staff can't write status directly --------------------------------
select set_config('role', 'authenticated', true);
insert into _tap (line) select throws_ok(
  $$update public.quotes set status = 'approved' where id = (select id from _ids where key = 'q1')$$,
  '42501', null, 'staff can''t update a quote''s status directly');
insert into _tap (line) select throws_ok(
  $$update public.quotes set conditions = 'changed' where id = (select id from _ids where key = 'q1')$$,
  '55000', null, 'conditions are frozen once sent');
insert into _tap (line) select throws_ok(
  $$update public.quotes set valid_until = current_date + 90 where id = (select id from _ids where key = 'q1')$$,
  '55000', null, 'valid_until is frozen once sent');
insert into _tap (line) select throws_ok(
  $$update public.quotes set revision = 9 where id = (select id from _ids where key = 'q1')$$,
  '42501', null, 'revision isn''t writable through the API');

-- Staff see delivery state but never the token hash -----------------------------------------
insert into _tap (line) select is(
  (select count(*) from public.quote_share_tokens where quote_id = (select id from _ids where key = 'q1')), 1::bigint,
  'staff can read token delivery state');
insert into _tap (line) select throws_ok(
  $$select token_hash from public.quote_share_tokens$$, '42501', null, 'staff can''t read the token hash');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
insert into _tap (line) select is(
  (select count(*) from public.quote_share_tokens), 0::bigint, 'a worker sees no tokens');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}', true);

-- Privileges: the token functions are service-role only ----------------------------------------
insert into _tap (line) select throws_ok(
  $$select public.portal_token_view_quote(pg_temp.h('tok1'), null)$$, '42501', null,
  'authenticated users can''t call the token functions');
insert into _tap (line) select throws_ok(
  $$select public.send_quote_as(gen_random_uuid(), gen_random_uuid(), '00000000-0000-0000-0000-0000000000c2', null)$$,
  '42501', null, 'authenticated users can''t mint links directly');
select set_config('role', 'anon', true);
insert into _tap (line) select throws_ok(
  $$select public.portal_token_view_quote(pg_temp.h('tok1'), null)$$, '42501', null, 'anon can''t call the token functions');
insert into _tap (line) select throws_ok(
  $$select public.send_quote_as(gen_random_uuid(), gen_random_uuid(), '00000000-0000-0000-0000-0000000000c2', null)$$,
  '42501', null, 'anon can''t send quotes');

-- Token page reads (service role) ----------------------------------------------------------------
select set_config('role', 'service_role', true);
insert into _tap (line) select is(
  (public.portal_token_view_quote(pg_temp.h('tok1'), null) ->> 'title'), 'Mowing', 'a live token returns its quote');
insert into _tap (line) select ok(
  not (public.portal_token_view_quote(pg_temp.h('tok1'), null) ? 'internal_notes'), 'internal notes are never returned');
select set_config('role', 'postgres', true);
insert into _tap (line) select isnt(
  (select viewed_at from public.quote_share_tokens where id = (select id from _ids where key = 'tok1')), null,
  'the first view is stamped');
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select public.portal_token_view_quote(repeat('9', 64), null)$$, 'P0002', null, 'an unknown token is not found');
insert into _tap (line) select lives_ok(
  $$select public.record_quote_delivery((select id from _ids where key = 'tok1'), 'sent', 'msg_1', null)$$,
  'the server records a delivery');
select set_config('role', 'postgres', true);

-- A new revision supersedes the sent one ---------------------------------------------------------
select set_config('role', 'service_role', true);
select pg_temp.mint('tok2', 'q2');
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select status::text from public.quotes where id = (select id from _ids where key = 'q1')), 'expired',
  'sending revision 2 expires revision 1');
insert into _tap (line) select isnt(
  (select revoked_at from public.quote_share_tokens where id = (select id from _ids where key = 'tok1')), null,
  'the superseded revision''s token is revoked');
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select public.portal_token_view_quote(pg_temp.h('tok1'), null)$$, 'P0002', null, 'a superseded link shows nothing');
insert into _tap (line) select throws_ok(
  $$select public.portal_token_accept_quote(pg_temp.h('tok1'), '{}', null)$$, 'P0002', null,
  'a superseded revision can''t be approved');

-- Resend rotates the token -----------------------------------------------------------------------
select set_config('role', 'service_role', true);
select pg_temp.rotate('tok2b', 'q2');
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select count(*) from public.quote_share_tokens
   where quote_id = (select id from _ids where key = 'q2') and revoked_at is null), 1::bigint,
  'a quote has one live token after a resend');
insert into _tap (line) select is(
  (select delivery_attempts from public.quote_share_tokens where id = (select id from _ids where key = 'tok2b')), 2,
  'a resend counts as the next delivery attempt');
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select public.portal_token_view_quote(pg_temp.h('tok2'), null)$$, 'P0002', null, 'the replaced link stops working');

-- Approving via the link -------------------------------------------------------------------------
insert into _tap (line) select lives_ok(
  $$select public.portal_token_accept_quote(pg_temp.h('tok2b'), '{}', null)$$, 'the client approves through the link');
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select status::text from public.requests where id = (select id from _ids where key = 'req1')), 'approved',
  'approval moves the request to approved');
insert into _tap (line) select is(
  (select c.email from public.quotes q join public.clients c on c.id = q.client_id and c.organization_id = q.organization_id
   where q.id = (select id from _ids where key = 'q2')),
  'pat@example.com', 'approval creates or links the client from the original prospect email');
select set_config('role', 'service_role', true);
insert into _tap (line) select is(
  (public.portal_token_view_quote(pg_temp.h('tok2b'), null) ->> 'status'), 'approved', 'the link still shows the outcome');
insert into _tap (line) select throws_ok(
  $$select public.portal_token_accept_quote(pg_temp.h('tok2b'), '{}', null)$$, 'P0002', null, 'a quote can''t be approved twice');
insert into _tap (line) select throws_ok(
  $$select public.portal_token_decline_quote(pg_temp.h('tok2b'), 'changed my mind', null)$$, 'P0002', null,
  'an approved quote can''t be declined');

-- Dispatch converts the approved quote and preserves its private link.
select set_config('role', 'authenticated', true);
insert into _ids select 'competing-quote', public.create_quote_draft(
  (select id from _ids where key = 'req1'), (select id from _ids where key = 'q2')
);
update public.quotes set valid_until = current_date + 7
where id = (select id from _ids where key = 'competing-quote');
select set_config('role', 'service_role', true);
select pg_temp.mint('competing-tok', 'competing-quote');
select public.portal_token_accept_quote(pg_temp.h('competing-tok'), '{}', null);

select set_config('role', 'authenticated', true);
insert into _tap (line) select throws_ok(
  $$select public.schedule_approved_request(
    (select id from _ids where key = 'org2'), (select id from _ids where key = 'req1'),
    (select id from _ids where key = 'q2'), current_date, 60, null, '{}'::jsonb
  )$$, 'P0002', null, 'another organization cannot schedule the request');
insert into _tap (line) select throws_ok(
  $$select public.schedule_approved_request(
    (select id from _ids where key = 'org'), (select id from _ids where key = 'req1'),
    (select id from _ids where key = 'q2'), current_date, 60, null, '{}'::jsonb
  )$$, '23514', null, 'invalid service details reject conversion');

insert into _ids
select 'scheduled-visit', visit_id from public.schedule_approved_request(
  (select id from _ids where key = 'org'), (select id from _ids where key = 'req1'),
  (select id from _ids where key = 'q2'), current_date, 75, null,
  '{"address_line1":"5 Elm St","city":"Edmonton","country":"CA"}'::jsonb, '09:00', 120
);
insert into _tap (line) select is(
  (select status::text from public.requests where id = (select id from _ids where key = 'req1')),
  'converted', 'scheduling converts the request');
insert into _tap (line) select is(
  (select duration_minutes from public.visits where id = (select id from _ids where key = 'scheduled-visit')),
  75, 'the scheduled visit carries the entered duration');
insert into _tap (line) select is(
  (select visit_id from public.schedule_approved_request(
    (select id from _ids where key = 'org'), (select id from _ids where key = 'req1'),
    (select id from _ids where key = 'q2'), current_date, 75, null,
    '{"address_line1":"5 Elm St","city":"Edmonton","country":"CA"}'::jsonb
  )), (select id from _ids where key = 'scheduled-visit'), 'a retry returns the same visit');
insert into _tap (line) select is(
  (select count(*) from public.properties where organization_id = (select id from _ids where key = 'org')),
  1::bigint, 'a retry does not create another service property');
insert into _tap (line) select throws_ok(
  $$select public.schedule_approved_request(
    (select id from _ids where key = 'org'), (select id from _ids where key = 'req1'),
    (select id from _ids where key = 'competing-quote'), current_date, 75, null,
    '{"address_line1":"5 Elm St","city":"Edmonton","country":"CA"}'::jsonb
  )$$, '55000', null, 'another approved revision cannot create a second job for the request');
select set_config('role', 'service_role', true);
insert into _tap (line) select is(
  public.portal_token_view_quote(pg_temp.h('tok2b'), null) ->> 'status', 'approved',
  'the converted quote remains accepted on its private link');
select public.portal_token_post_customer_message(
  pg_temp.h('tok2b'), 'Is the arrival window confirmed?', '00000000-0000-0000-0000-00000000c101', null
);
select set_config('role', 'authenticated', true);
select public.post_quote_message(
  (select id from _ids where key = 'org'), (select id from _ids where key = 'q2'),
  'Yes, the window is confirmed.', '00000000-0000-0000-0000-00000000c102'
);
select set_config('role', 'service_role', true);
insert into _tap (line) select is(
  (select count(*) from public.portal_token_list_messages(pg_temp.h('tok2b'))), 2::bigint,
  'the existing thread accepts customer and staff messages after conversion');


-- Pull back and decline on the second request --------------------------------------------------
select set_config('role', 'authenticated', true);
insert into _ids select 'q3', public.create_quote_draft((select id from _ids where key = 'req2'));
select set_config('role', 'postgres', true);
update public.quotes set valid_until = current_date + 7 where id = (select id from _ids where key = 'q3');
insert into public.quote_line_items (organization_id, quote_id, description, quantity, unit_price_cents, position)
select organization_id, id, 'Mow lawn', 1, 5000, 1 from public.quotes where id = (select id from _ids where key = 'q3');
select set_config('role', 'service_role', true);
select pg_temp.mint('tok3', 'q3');
select set_config('role', 'authenticated', true);
select public.pull_back_quote((select id from _ids where key = 'q3'));
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select status::text from public.quotes where id = (select id from _ids where key = 'q3')), 'draft',
  'pull back returns the quote to draft');
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select public.portal_token_view_quote(pg_temp.h('tok3'), null)$$, 'P0002', null, 'a pulled-back quote''s link stops working');

select pg_temp.mint('tok3b', 'q3');
select public.portal_token_decline_quote(pg_temp.h('tok3b'), 'too expensive', null);
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select declined_reason from public.quotes where id = (select id from _ids where key = 'q3')), 'too expensive',
  'a decline records the reason');
insert into _tap (line) select is(
  (select status::text from public.requests where id = (select id from _ids where key = 'req2')), 'reviewing',
  'a declined quote returns the request to reviewing');

-- Expiry -------------------------------------------------------------------------------------------
select set_config('role', 'authenticated', true);
insert into _ids select 'q4', public.create_quote_draft((select id from _ids where key = 'req2'), (select id from _ids where key = 'q3'));
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select count(*) from public.quote_line_items where quote_id = (select id from _ids where key = 'q4')), 1::bigint,
  'a revision can copy the previous quote''s lines');
update public.quotes set valid_until = current_date + 7 where id = (select id from _ids where key = 'q4');
select set_config('role', 'service_role', true);
select pg_temp.mint('tok4', 'q4');
select set_config('role', 'postgres', true);
update public.quote_share_tokens set expires_at = now() - interval '1 minute' where id = (select id from _ids where key = 'tok4');
select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select public.portal_token_view_quote(pg_temp.h('tok4'), null)$$, 'P0002', null, 'an expired token shows nothing');
select set_config('role', 'postgres', true);
-- Back-date past the send-time guard (triggers off for this setup step only).
set local session_replication_role = replica;
update public.quotes set valid_until = current_date - 2 where id = (select id from _ids where key = 'q4');
set local session_replication_role = origin;
select private.expire_quotes();
insert into _tap (line) select is(
  (select status::text from public.quotes where id = (select id from _ids where key = 'q4')), 'expired',
  'the expire job expires a sent quote past valid_until');
insert into _tap (line) select is(
  (select status::text from public.requests where id = (select id from _ids where key = 'req2')), 'reviewing',
  'expiry with no live quote leaves the request reviewing');

insert into _tap (line) select * from finish();
select string_agg(line, e'\n' order by n) as tap from _tap;

rollback;
