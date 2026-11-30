-- Client history: made-up jobs, visits, invoices and payments for every
-- client, so the Clients page (lifetime value, outstanding, balance due,
-- service history, scheduled jobs, invoices, timeline) has data to show.
--
-- To remove it again, run the block at the bottom of this file.

do $$
declare
  marker constant text := 'seed_client_history';
  c record;
  n integer;
  prop uuid;
  crew uuid;
  tax uuid;
  svc_id uuid;
  job uuid;
  visit uuid;
  inv uuid;
  d date;
  i integer;
  past_count integer;
  future_count integer;
  plan integer;
  tz text;
  inv_ids uuid[];
  inv_total bigint;
  fallback constant jsonb := '[
    {"name": "Lawn mowing", "cents": 5500, "minutes": 45},
    {"name": "Hedge trimming", "cents": 12000, "minutes": 90},
    {"name": "Fall leaf cleanup", "cents": 21000, "minutes": 150},
    {"name": "Core aeration", "cents": 9500, "minutes": 60},
    {"name": "Fertilizer application", "cents": 8500, "minutes": 40},
    {"name": "Snow removal", "cents": 6500, "minutes": 45},
    {"name": "Christmas light install", "cents": 32000, "minutes": 180},
    {"name": "Garden bed winterizing", "cents": 14500, "minutes": 120}
  ]';
  notes constant text[] := array[
    'All done. Gate left latched.',
    'Finished early; clippings bagged and removed.',
    'Customer asked us to skip the back corner next time.',
    'Edges trimmed along the driveway and sidewalk.',
    'Left a note about a sprinkler head that needs replacing.',
    'Cleared and salted the front walk and steps.',
    'Took photos of the finished beds for the customer.'
  ];
  methods constant public.payment_method[] :=
    array['etransfer', 'card', 'cheque', 'etransfer', 'cash']::public.payment_method[];
  starts constant time[] := array['08:00', '09:30', '10:00', '13:00', '14:30']::time[];
  street_names constant text[] := array[
    'Aspen Ridge Way SW', 'Tuscany Springs Blvd NW', 'Auburn Bay Dr SE',
    'Evanston Way NW', 'Mahogany Blvd SE', 'Cranston Ave SE', 'Rocky Ridge Rd NW'
  ];
  line_name text;
  line_cents bigint;
  line_minutes integer;
  use_catalog boolean;
  catalog record;
begin
  for c in
    select cl.*, row_number() over (partition by cl.organization_id order by cl.display_name, cl.id) as rn
    from public.clients cl
    where cl.archived_at is null
      and not exists (
        select 1 from public.jobs j
        where j.organization_id = cl.organization_id and j.client_id = cl.id
          and j.internal_notes = marker
      )
    order by cl.organization_id, rn
  loop
    n := c.rn;
    select timezone into tz from public.organizations where id = c.organization_id;

    -- A property to do the work at.
    select id into prop from public.properties
    where organization_id = c.organization_id and client_id = c.id and archived_at is null
    order by created_at limit 1;
    if prop is null then
      insert into public.properties
        (organization_id, client_id, name, address_line1, city, region, postal_code, country)
      values (
        c.organization_id, c.id, 'Main property',
        coalesce(c.billing_address_line1, (100 + n * 17) || ' ' || street_names[1 + n % 7]),
        coalesce(c.billing_city, 'Calgary'),
        coalesce(c.billing_region, 'AB'),
        c.billing_postal_code,
        coalesce(c.billing_country, 'CA')
      )
      returning id into prop;
    end if;

    select id into crew from public.crews
    where organization_id = c.organization_id and archived_at is null
    order by name offset (n % greatest(1, (select count(*) from public.crews
      where organization_id = c.organization_id and archived_at is null))::integer)
    limit 1;

    select id into tax from public.tax_rates
    where organization_id = c.organization_id and archived_at is null
    order by (name ilike '%gst%') desc, created_at limit 1;

    use_catalog := (select count(*) from public.services
      where organization_id = c.organization_id and archived_at is null and default_price_cents > 0) >= 3;

    past_count := 3 + n % 4;
    future_count := 1 + n % 3;
    plan := n % 4;
    inv_ids := '{}';

    -- Completed work, oldest first, and an invoice for each visit.
    for i in reverse past_count..1 loop
      d := date '2026-11-27' - (i - 1) * 16 - n % 5;
      if use_catalog then
        select * into catalog from public.services
        where organization_id = c.organization_id and archived_at is null and default_price_cents > 0
        order by name offset ((n + i) % 3) limit 1;
        line_name := catalog.name;
        line_cents := catalog.default_price_cents;
        line_minutes := coalesce(catalog.default_duration_minutes, 60);
        svc_id := catalog.id;
      else
        svc_id := null;
        line_name := fallback -> ((n + i) % 5) ->> 'name';
        line_cents := (fallback -> ((n + i) % 5) ->> 'cents')::bigint;
        line_minutes := (fallback -> ((n + i) % 5) ->> 'minutes')::integer;
      end if;

      insert into public.jobs
        (organization_id, client_id, property_id, kind, status, title, internal_notes,
         start_date, window_start, window_minutes, visit_duration_minutes, preferred_crew_id)
      values
        (c.organization_id, c.id, prop, 'one_off', 'active', line_name, marker,
         d, starts[1 + (n + i) % 5], 120, line_minutes, crew)
      returning id into job;

      insert into public.job_line_items
        (organization_id, job_id, service_id, position, description, quantity, unit_price_cents)
      values (c.organization_id, job, svc_id, 1, line_name, 1, line_cents);
      if tax is not null then
        insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id)
        select c.organization_id, id, tax from public.job_line_items
        where organization_id = c.organization_id and job_id = job;
      end if;

      select id into visit from public.visits where organization_id = c.organization_id and job_id = job;
      update public.visits
      set status = 'completed',
          actual_start = (d + starts[1 + (n + i) % 5]) at time zone tz,
          actual_end = (d + starts[1 + (n + i) % 5]) at time zone tz + make_interval(mins => line_minutes),
          completion_notes = notes[1 + (n + i) % 7]
      where organization_id = c.organization_id and id = visit;
      update public.jobs set status = 'completed' where organization_id = c.organization_id and id = job;

      inv := public.create_invoice_for_visits(c.id, array[visit]);
      update public.invoices
      set status = 'sent', issue_date = d + 1, due_date = d + 31,
          sent_at = (d + 1 + time '09:00') at time zone tz
      where organization_id = c.organization_id and id = inv;
      inv_ids := inv_ids || inv;
    end loop;

    -- Payments. Older invoices are paid; the newest depend on the plan:
    -- 0 newest unpaid, 1 all paid, 2 newest part-paid, 3 newest unpaid plus
    -- one from late October that is now overdue.
    for i in 1..cardinality(inv_ids) loop
      select total_cents, issue_date into inv_total, d from public.invoices
      where organization_id = c.organization_id and id = inv_ids[i];
      continue when inv_total <= 0;
      if i = cardinality(inv_ids) and plan in (0, 3) then
        continue;
      elsif i = cardinality(inv_ids) - 2 and plan = 3 then
        continue;
      elsif i = cardinality(inv_ids) and plan = 2 then
        inv_total := round(inv_total * 0.5);
      end if;
      insert into public.payments
        (organization_id, invoice_id, client_id, method, amount_cents, received_at, reference)
      values (
        c.organization_id, inv_ids[i], c.id, methods[1 + (n + i) % 5], inv_total,
        (d + 4 + (n + i) % 12 + time '12:00') at time zone tz,
        case methods[1 + (n + i) % 5] when 'cheque' then 'Cheque #' || (1040 + n * 7 + i) end
      );
    end loop;

    -- Upcoming work between November 30 and December 20.
    for i in 1..future_count loop
      d := date '2026-11-30' + ((n * 5 + i * 7) % 21);
      if use_catalog then
        select * into catalog from public.services
        where organization_id = c.organization_id and archived_at is null and default_price_cents > 0
        order by name offset ((n + i + 1) % 3) limit 1;
        line_name := catalog.name;
        line_cents := catalog.default_price_cents;
        line_minutes := coalesce(catalog.default_duration_minutes, 60);
        svc_id := catalog.id;
      else
        -- Winter work for December.
        svc_id := null;
        line_name := fallback -> (5 + (n + i) % 3) ->> 'name';
        line_cents := (fallback -> (5 + (n + i) % 3) ->> 'cents')::bigint;
        line_minutes := (fallback -> (5 + (n + i) % 3) ->> 'minutes')::integer;
      end if;

      insert into public.jobs
        (organization_id, client_id, property_id, kind, status, title, internal_notes,
         start_date, window_start, window_minutes, visit_duration_minutes, preferred_crew_id)
      values
        (c.organization_id, c.id, prop, 'one_off', 'active', line_name, marker,
         d, starts[1 + (n + i) % 5], 120, line_minutes, crew)
      returning id into job;

      insert into public.job_line_items
        (organization_id, job_id, service_id, position, description, quantity, unit_price_cents)
      values (c.organization_id, job, svc_id, 1, line_name, 1, line_cents);
      if tax is not null then
        insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id)
        select c.organization_id, id, tax from public.job_line_items
        where organization_id = c.organization_id and job_id = job;
      end if;
    end loop;
  end loop;
end;
$$;

-- To remove this history again, run:
--
-- begin;
-- delete from public.payments p using public.jobs j, public.invoice_line_items l
--   where l.organization_id = p.organization_id and l.invoice_id = p.invoice_id
--     and j.organization_id = l.organization_id and j.id = l.job_id
--     and j.internal_notes = 'seed_client_history';
-- delete from public.invoices i using public.invoice_line_items l, public.jobs j
--   where l.organization_id = i.organization_id and l.invoice_id = i.id
--     and j.organization_id = l.organization_id and j.id = l.job_id
--     and j.internal_notes = 'seed_client_history';
-- delete from public.jobs where internal_notes = 'seed_client_history';
-- commit;
