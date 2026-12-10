-- Isolated request checkout and quote fixtures. The transaction rolls back.
begin;
set local search_path = extensions, public;
select no_plan();

create temp table _tap (n serial primary key, line text);
create temp table _ids (key text primary key, id uuid);
grant all on _tap, _tap_n_seq, _ids to authenticated, service_role;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-00000000ca01', 'pgtap-cart-owner@test.local', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000000ca02', 'pgtap-cart-worker@test.local', 'authenticated', 'authenticated');
insert into public.organizations (name, slug)
values ('PgTap Cart A', 'pgtap-cart-a'), ('PgTap Cart B', 'pgtap-cart-b');
insert into _ids select slug, id from public.organizations where slug in ('pgtap-cart-a', 'pgtap-cart-b');

insert into public.organization_members (organization_id, user_id, role, display_name)
values
  ((select id from _ids where key = 'pgtap-cart-a'), '00000000-0000-0000-0000-00000000ca01', 'owner', 'Owner'),
  ((select id from _ids where key = 'pgtap-cart-b'), '00000000-0000-0000-0000-00000000ca01', 'dispatcher', 'Dispatcher'),
  ((select id from _ids where key = 'pgtap-cart-a'), '00000000-0000-0000-0000-00000000ca02', 'worker', 'Worker');

with services as (
  insert into public.services (organization_id, name, default_price_cents)
  values
    ((select id from _ids where key = 'pgtap-cart-a'), 'Cart Mowing', 3000),
    ((select id from _ids where key = 'pgtap-cart-a'), 'Cart Cleanup', 8000),
    ((select id from _ids where key = 'pgtap-cart-b'), 'Cart Other', 4000)
  returning id, name
)
insert into _ids select name, id from services;

update public.services
set frequencies = '{weekly,monthly}', season_start_month = 5, season_end_month = 9
where id = (select id from _ids where key = 'Cart Mowing');

select set_config('role', 'service_role', true);
insert into _tap (line) select throws_ok(
  $$select public.submit_request_cart('pgtap-cart-a',
    array(select id from _ids where key in ('Cart Mowing', 'Cart Other')),
    'Cart Person', 'cart@example.com', null, '1 Pine St', null, repeat('c', 64))$$,
  'P0001', 'portal_invalid_service', 'checkout rejects a cross-organization service');
insert into _tap (line) select throws_ok(
  $$select public.submit_request_cart('pgtap-cart-a',
    array(select id from _ids where key = 'Cart Mowing') || array(select id from _ids where key = 'Cart Mowing'),
    'Cart Person', 'cart@example.com', null, '1 Pine St', null, repeat('c', 64))$$,
  'P0001', 'portal_invalid_service', 'checkout rejects duplicates');

insert into _ids select 'cart', public.submit_request_cart('pgtap-cart-a',
  array(select id from _ids where key in ('Cart Mowing', 'Cart Cleanup') order by key),
  'Cart Person', 'cart@example.com', null, '1 Pine St', null, repeat('c', 64));
insert into _ids select 'legacy', public.submit_request('pgtap-cart-a',
  (select id from _ids where key = 'Cart Mowing'),
  'Legacy Person', 'legacy@example.com', null, '1 Pine St', null, repeat('d', 64));

select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select count(*) from public.request_submission_log where ip_hash = repeat('c', 64)),
  1::bigint, 'one successful cart uses one rate-limit event');
update public.services set archived_at = now() where id = (select id from _ids where key = 'Cart Cleanup');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca01","role":"authenticated"}', true),
       set_config('role', 'authenticated', true);
insert into _tap (line) select is(
  (select count(*) from public.request_items where request_id = (select id from _ids where key = 'cart')),
  2::bigint, 'office staff can see both cart items');
insert into _tap (line) select throws_ok(
  $$select public.create_request_quote_draft(
    (select id from _ids where key = 'pgtap-cart-b'), (select id from _ids where key = 'cart'))$$,
  'P0002', 'request not found', 'draft respects the active organization for staff in both');
-- Overflow the total while seeding two valid line amounts, after the draft
-- and its document number have been allocated. Only the isolated fixture is edited.
select set_config('role', 'postgres', true);
update public.services set default_price_cents = 9223372036854775807
where id = (select id from _ids where key = 'Cart Mowing');
select set_config('role', 'authenticated', true);
insert into _tap (line) select throws_ok(
  $$select public.create_request_quote_draft(
    (select id from _ids where key = 'pgtap-cart-a'), (select id from _ids where key = 'cart'))$$,
  '22003', null, 'failure during line seeding aborts draft creation');
select set_config('role', 'postgres', true);
insert into _tap (line) select is(
  (select count(*) from public.quotes where request_id = (select id from _ids where key = 'cart')),
  0::bigint, 'a failed seed leaves no quote');
insert into _tap (line) select is(
  (select count(*) from public.quote_line_items where organization_id = (select id from _ids where key = 'pgtap-cart-a')),
  0::bigint, 'a failed seed leaves no quote lines');
insert into _tap (line) select is(
  (select status::text from public.requests where id = (select id from _ids where key = 'cart')),
  'submitted', 'a failed seed restores request status');
insert into _tap (line) select is(
  (select count(*) from public.document_sequences
    where organization_id = (select id from _ids where key = 'pgtap-cart-a') and kind = 'quote'),
  0::bigint, 'a failed seed rolls back number allocation');
update public.services set default_price_cents = 3000
where id = (select id from _ids where key = 'Cart Mowing');
select set_config('role', 'authenticated', true);

insert into _ids select 'quote', public.create_request_quote_draft(
  (select id from _ids where key = 'pgtap-cart-a'), (select id from _ids where key = 'cart'));
insert into _tap (line) select results_eq(
  $$select position, service_id, description, quantity, unit_price_cents, is_optional,
      frequency, season_start_month, season_end_month
    from public.quote_line_items
    where quote_id = (select id from _ids where key = 'quote')
    order by position$$,
  $$values
    (1, (select id from _ids where key = 'Cart Cleanup'), 'Cart Cleanup', 1::numeric,
      8000::bigint, false, 'one_time'::public.service_frequency, null::smallint, null::smallint),
    (2, (select id from _ids where key = 'Cart Mowing'), 'Cart Mowing', 1::numeric,
      3000::bigint, false, 'weekly'::public.service_frequency, 5::smallint, 9::smallint)$$,
  'draft seeds required lines in cart order with the catalog defaults, including archived services');

update public.quote_line_items set quantity = 2
where quote_id = (select id from _ids where key = 'quote') and position = 1;
insert into _ids select 'copy', public.create_request_quote_draft(
  (select id from _ids where key = 'pgtap-cart-a'), (select id from _ids where key = 'cart'),
  (select id from _ids where key = 'quote'));
insert into _tap (line) select is(
  (select quantity::integer from public.quote_line_items
    where quote_id = (select id from _ids where key = 'copy') and position = 1),
  2, 'copy keeps edited quantity');

insert into _ids select 'legacy_quote', public.create_request_quote_draft(
  (select id from _ids where key = 'pgtap-cart-a'), (select id from _ids where key = 'legacy'));
insert into _tap (line) select results_eq(
  $$select position, service_id, description, quantity, unit_price_cents, is_optional,
      frequency, season_start_month, season_end_month
    from public.quote_line_items
    where quote_id = (select id from _ids where key = 'legacy_quote')$$,
  $$values (1, (select id from _ids where key = 'Cart Mowing'), 'Cart Mowing', 1::numeric,
    3000::bigint, false, 'weekly'::public.service_frequency, 5::smallint, 9::smallint)$$,
  'a legacy request seeds one required line with its original service catalog defaults');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ca02","role":"authenticated"}', true);
insert into _tap (line) select is(
  (select count(*) from public.request_items where request_id = (select id from _ids where key = 'cart')),
  0::bigint, 'workers cannot read cart items');
insert into _tap (line) select throws_ok(
  $$select public.create_request_quote_draft(
    (select id from _ids where key = 'pgtap-cart-a'), (select id from _ids where key = 'cart'))$$,
  'P0002', 'request not found', 'workers cannot create a request quote');

select set_config('role', 'postgres', true);
insert into _tap (line) select * from finish();
select string_agg(line, E'\n' order by n) as tap from _tap;
rollback;
