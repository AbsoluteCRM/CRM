-- Recent work for in-season services, so the Services page's
-- "N visits · 30d · $X" has something to show for every service that is in
-- season now, not just the three the client-history seed uses.
--
-- For each active, priced service that is in season this month (or has no
-- season) and has no completed visit in the last 30 days, it adds three
-- completed one-off jobs for different clients, dated 4, 13 and 22 days ago
-- (org timezone). Each visit gets an invoice that is sent and paid in full,
-- so client balances don't change, but lifetime value and the client's
-- service history and timeline do.
--
-- Run in the Supabase SQL Editor as the postgres user, after
-- seed_client_history.sql. No schema change, so nothing to record in
-- supabase_migrations.schema_migrations. Safe to run again: services that
-- already have this seed's jobs, or any recent completed work, are skipped.
-- To remove it, run the block at the bottom of this file.

do $$
declare
  marker constant text := 'seed_service_usage';
  methods constant public.payment_method[] :=
    array['etransfer', 'card', 'cheque', 'etransfer', 'cash']::public.payment_method[];
  starts constant time[] := array['08:00', '09:30', '10:00', '13:00', '14:30']::time[];
  notes constant text[] := array[
    'All done. Gate left latched.',
    'Cleared and salted the front walk and steps.',
    'Finished early; debris bagged and removed.',
    'Took photos of the finished work for the customer.'
  ];
  s record;
  cl record;
  tz text;
  today date;
  mon integer;
  k integer;
  d date;
  job uuid;
  visit uuid;
  inv uuid;
  tax uuid;
  inv_total bigint;
  added integer := 0;
begin
  for s in
    select sv.*, row_number() over (partition by sv.organization_id order by sv.name, sv.id) as rn
    from public.services sv
    where sv.archived_at is null and sv.default_price_cents > 0
    order by sv.organization_id, rn
  loop
    select coalesce(timezone, 'America/Edmonton') into tz
    from public.organizations where id = s.organization_id;
    today := (now() at time zone tz)::date;
    mon := extract(month from today)::integer;

    -- In season this month? A start after the end wraps over new year.
    continue when s.season_start_month is not null and not (
      case when s.season_start_month <= s.season_end_month
        then mon between s.season_start_month and s.season_end_month
        else mon >= s.season_start_month or mon <= s.season_end_month
      end);

    -- Already seeded, or already has recent completed work.
    continue when exists (
      select 1 from public.job_line_items l
      join public.jobs j on j.organization_id = l.organization_id and j.id = l.job_id
      join public.visits v on v.organization_id = j.organization_id and v.job_id = j.id
      where l.organization_id = s.organization_id and l.service_id = s.id
        and (j.internal_notes = marker
             or (v.status = 'completed' and v.scheduled_date >= today - 30))
    );

    select id into tax from public.tax_rates
    where organization_id = s.organization_id and archived_at is null
    order by (name ilike '%gst%') desc, created_at limit 1;

    k := 0;
    -- Three different clients with a property, picked by turns per service.
    for cl in
      select c.id as client_id, p.id as property_id
      from public.clients c
      join lateral (
        select id from public.properties
        where organization_id = c.organization_id and client_id = c.id and archived_at is null
        order by created_at limit 1
      ) p on true
      where c.organization_id = s.organization_id and c.archived_at is null
      order by md5(c.id::text || s.id::text)
      limit 3
    loop
      d := today - (4 + 9 * k);

      insert into public.jobs
        (organization_id, client_id, property_id, kind, status, title, internal_notes,
         start_date, window_start, window_minutes, visit_duration_minutes)
      values
        (s.organization_id, cl.client_id, cl.property_id, 'one_off', 'active', s.name, marker,
         d, starts[1 + (s.rn::integer + k) % 5], 120, coalesce(s.default_duration_minutes, 60))
      returning id into job;

      insert into public.job_line_items
        (organization_id, job_id, service_id, position, description, quantity, unit_price_cents)
      values (s.organization_id, job, s.id, 1, s.name, 1, s.default_price_cents);
      if tax is not null then
        insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id)
        select s.organization_id, id, tax from public.job_line_items
        where organization_id = s.organization_id and job_id = job;
      end if;

      select id into visit from public.visits
      where organization_id = s.organization_id and job_id = job;
      update public.visits
      set status = 'completed',
          actual_start = (d + starts[1 + (s.rn::integer + k) % 5]) at time zone tz,
          actual_end = (d + starts[1 + (s.rn::integer + k) % 5]) at time zone tz
            + make_interval(mins => coalesce(s.default_duration_minutes, 60)),
          completion_notes = notes[1 + (s.rn::integer + k) % 4]
      where organization_id = s.organization_id and id = visit;
      update public.jobs set status = 'completed'
      where organization_id = s.organization_id and id = job;

      -- Invoiced the next day and paid in full a couple of days later.
      inv := public.create_invoice_for_visits(cl.client_id, array[visit]);
      update public.invoices
      set status = 'sent', issue_date = d + 1, due_date = d + 31,
          sent_at = (d + 1 + time '09:00') at time zone tz
      where organization_id = s.organization_id and id = inv;
      select total_cents into inv_total from public.invoices
      where organization_id = s.organization_id and id = inv;
      if inv_total > 0 then
        insert into public.payments
          (organization_id, invoice_id, client_id, method, amount_cents, received_at)
        values (
          s.organization_id, inv, cl.client_id, methods[1 + (s.rn::integer + k) % 5], inv_total,
          (least(d + 3, today) + time '12:00') at time zone tz
        );
      end if;

      k := k + 1;
      added := added + 1;
    end loop;
  end loop;
  raise notice 'seed_service_usage: added % completed visits', added;
end;
$$;

-- To remove this seed again, run:
--
-- begin;
-- delete from public.payments p using public.invoice_line_items l, public.jobs j
--   where l.organization_id = p.organization_id and l.invoice_id = p.invoice_id
--     and j.organization_id = l.organization_id and j.id = l.job_id
--     and j.internal_notes = 'seed_service_usage';
-- delete from public.invoices i using public.invoice_line_items l, public.jobs j
--   where l.organization_id = i.organization_id and l.invoice_id = i.id
--     and j.organization_id = l.organization_id and j.id = l.job_id
--     and j.internal_notes = 'seed_service_usage';
-- delete from public.jobs where internal_notes = 'seed_service_usage';
-- commit;
