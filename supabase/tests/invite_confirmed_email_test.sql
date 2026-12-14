-- pgTAP tests for the invite_confirmed_email migration: accepting an invitation
-- requires an email Supabase has confirmed. Hermetic: its own org ('pgtap-ic')
-- and users. See supabase/tests/README.md.

begin;
set local search_path = extensions, public;

create temp table _tap (n serial primary key, line text);
create temp table _ids (key text primary key, id uuid);
grant all on _tap, _tap_n_seq, _ids to authenticated, anon;

select no_plan();

insert into auth.users (id, email, aud, role, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000c1', 'pgtap-ic-owner@test.local', 'authenticated', 'authenticated', now()),
  ('00000000-0000-0000-0000-0000000000c2', 'pgtap-ic-new@test.local', 'authenticated', 'authenticated', null),
  ('00000000-0000-0000-0000-0000000000c3', 'pgtap-ic-other@test.local', 'authenticated', 'authenticated', now());

insert into public.organizations (name, slug) values ('PgTap IC', 'pgtap-ic');
insert into _ids select 'org', id from public.organizations where slug = 'pgtap-ic';

insert into public.organization_members (organization_id, user_id, role, display_name) values
  ((select id from _ids where key = 'org'), '00000000-0000-0000-0000-0000000000c1', 'owner', 'Owner');

insert into public.organization_invitations (organization_id, email, role, token_hash) values
  ((select id from _ids where key = 'org'), 'pgtap-ic-new@test.local', 'worker',
   encode(extensions.digest('ic-new', 'sha256'), 'hex')),
  ((select id from _ids where key = 'org'), 'pgtap-ic-elsewhere@test.local', 'worker',
   encode(extensions.digest('ic-elsewhere', 'sha256'), 'hex'));

-- An unconfirmed account can't accept its own invitation -----------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}', true),
       set_config('role', 'authenticated', true);
insert into _tap (line) select throws_ok(
  $$select public.accept_invitation('ic-new')$$, '22023', null,
  'an unconfirmed account is refused like a mismatched email');

select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select count(*) from public.organization_members
   where organization_id = (select id from _ids where key = 'org')
     and user_id = '00000000-0000-0000-0000-0000000000c2'),
  0::bigint, 'the refused account gets no membership');
insert into _tap (line) select ok(
  (select accepted_at is null from public.organization_invitations
   where token_hash = encode(extensions.digest('ic-new', 'sha256'), 'hex')),
  'the refused invitation stays open');

-- Once confirmed, the same account accepts it ----------------------------------
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-0000000000c2';
select set_config('role', 'authenticated', true);
insert into _tap (line) select lives_ok(
  $$select public.accept_invitation('ic-new')$$, 'a confirmed account accepts its invitation');

select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select role::text from public.organization_members
   where organization_id = (select id from _ids where key = 'org')
     and user_id = '00000000-0000-0000-0000-0000000000c2' and status = 'active'),
  'worker', 'the confirmed account joins with the invited role');
insert into _tap (line) select ok(
  (select accepted_at is not null from public.organization_invitations
   where token_hash = encode(extensions.digest('ic-new', 'sha256'), 'hex')),
  'the accepted invitation is closed');

-- A confirmed account still can't take someone else's invitation ----------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true),
       set_config('role', 'authenticated', true);
insert into _tap (line) select throws_ok(
  $$select public.accept_invitation('ic-elsewhere')$$, '22023', null,
  'a confirmed account with another email is refused');

-- Grants are unchanged -----------------------------------------------------------
select set_config('role', 'postgres', true);
insert into _tap (line) select ok(
  not has_function_privilege('anon', 'public.accept_invitation(text)', 'execute'),
  'anon can''t run accept_invitation');
insert into _tap (line) select ok(
  has_function_privilege('authenticated', 'public.accept_invitation(text)', 'execute'),
  'authenticated can run accept_invitation');

insert into _tap (line) select * from finish();
select string_agg(line, e'\n' order by n) as tap from _tap;

rollback;
