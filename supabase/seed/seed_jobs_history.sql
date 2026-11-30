-- Jobs history: 50 past and 50 upcoming one-off jobs for each company, on its
-- real clients, properties, crews and services, so the Jobs page, Calendar
-- and Dashboard have a proper history to show. It also fills in what the
-- other seeds left out:
--
--   1. Every visit whose job has a crew gets a stop on that crew's route for
--      the day. A visit's crew comes from its route stop (crews-routing.md),
--      and the client-history seed never made any.
--   2. Assigned visits before today that are still "scheduled" are marked
--      completed, and today's assigned visits get a status that matches the
--      time you run this: finished windows are completed, started ones are
--      in progress.
--   3. Completed visits without completion notes get one.
--
-- The 50 past jobs: mostly completed (with completion notes, an invoice, and
-- a payment for most older ones), plus a few cancelled, skipped and no-show
-- visits. The 50 upcoming jobs: 5 today, the rest over the next five weeks,
-- 5 of them without a crew so the dispatcher has something to place.
--
-- Run in the Supabase SQL Editor as the postgres user. No schema change, so
-- nothing to record in supabase_migrations.schema_migrations.
--
-- Dates and today's statuses are relative to when you run it. Safe to run
-- again: a company that already has these jobs gets no new ones, and the
-- fix-ups only touch rows that still need them.
--
-- To remove the 100 jobs again, run the block at the bottom of this file.

do $$
declare
  marker constant text := 'seed_jobs_history';
  now_ts constant timestamptz := now();
  o record;
  r record;
  prop record;
  svc record;
  svc2 record;
  has2 boolean;
  tz text;
  today date;
  crew_ids uuid[];
  prop_ids uuid[];
  svc_ids uuid[];
  touched uuid[];
  n_crews integer;
  n_props integer;
  n_svcs integer;
  tax uuid;
  i integer;
  k integer;
  d date;
  w time;
  dur integer;
  past boolean;
  crew uuid;
  lead uuid;
  job uuid;
  visit uuid;
  inv uuid;
  inv_total bigint;
  v_route uuid;
  starts constant time[] := array['08:00', '09:00', '10:30', '12:00', '13:30', '15:00']::time[];
  notes constant text[] := array[
    'All done. Gate closed and latched behind us.',
    'Finished on schedule; clippings bagged and hauled away.',
    'Edged along the driveway and front walk.',
    'Client asked us to skip the back corner next time (new seed down).',
    'Noticed a broken sprinkler head by the side gate; left a note for the client.',
    'Cleared and salted the front walk, steps and driveway apron.',
    'Took a little longer than planned: extra debris along the fence line.',
    'Dog was out in the yard, so we did the front first and came back.',
    'Beds cleaned up and edged; mulch topped up where it was thin.',
    'Client was home and happy with the work.'
  ];
  methods constant public.payment_method[] :=
    array['etransfer', 'card', 'cheque', 'etransfer', 'cash']::public.payment_method[];
begin
  for o in select id, timezone from public.organizations order by created_at
  loop
    tz := coalesce(o.timezone, 'America/Edmonton');
    today := (now_ts at time zone tz)::date;
    touched := '{}';

    --------------------------------------------------------------------------
    -- New jobs (once per company)
    --------------------------------------------------------------------------
    if not exists (
      select 1 from public.jobs where organization_id = o.id and internal_notes = marker
    ) then
      -- Crews that have people on them.
      crew_ids := array(
        select c.id from public.crews c
        where c.organization_id = o.id and c.archived_at is null
          and exists (select 1 from public.crew_members cm
                      where cm.organization_id = c.organization_id and cm.crew_id = c.id)
        order by c.name);

      -- Properties of active clients; only geocoded ones when there are
      -- enough, so the route map can place every stop.
      prop_ids := array(
        select p.id from public.properties p
        join public.clients cl on cl.organization_id = p.organization_id and cl.id = p.client_id
        where p.organization_id = o.id and p.archived_at is null
          and cl.archived_at is null and cl.status = 'active'
          and (p.location is not null or (
            select count(*) from public.properties p2
            join public.clients c2 on c2.organization_id = p2.organization_id and c2.id = p2.client_id
            where p2.organization_id = o.id and p2.archived_at is null and p2.location is not null
              and c2.archived_at is null and c2.status = 'active') < 5)
        order by p.id);

      -- Services priced per visit or per hour when there are enough of them,
      -- so a job's price is one visit's price.
      svc_ids := array(
        select s.id from public.services s
        where s.organization_id = o.id and s.archived_at is null and s.default_price_cents > 0
          and (s.unit in ('visit', 'hour') or (
            select count(*) from public.services s2
            where s2.organization_id = o.id and s2.archived_at is null
              and s2.default_price_cents > 0 and s2.unit in ('visit', 'hour')) < 3)
        order by s.name);

      n_crews := coalesce(cardinality(crew_ids), 0);
      n_props := coalesce(cardinality(prop_ids), 0);
      n_svcs := coalesce(cardinality(svc_ids), 0);

      select id into tax from public.tax_rates
      where organization_id = o.id and archived_at is null
      order by (name ilike '%gst%') desc, created_at limit 1;

      if n_crews = 0 or n_props = 0 or n_svcs = 0 then
        raise notice 'Skipping new jobs for organization %: it needs a crew with members, an active client with a property, and a priced service.', o.id;
      else
        for i in 1..100 loop
          past := i <= 50;
          k := i - 50;
          if past then
            d := today - (1 + (i * 37) % 63);
          elsif k <= 5 then
            d := today;
          else
            d := today + 1 + (k * 13) % 34;
          end if;
          -- No Sunday work.
          if extract(isodow from d) = 7 and d <> today then
            d := d + case when past then -1 else 1 end;
          end if;

          select p.id, p.client_id into prop from public.properties p
          where p.organization_id = o.id and p.id = prop_ids[1 + (i * 7) % n_props];

          crew := crew_ids[1 + i % n_crews];
          if not past and k % 10 = 0 then
            crew := null;
          end if;

          
          select * into svc from public.services
          where id = svc_ids[1 + (i * 3) % n_svcs];

          has2 := i % 6 = 0 and n_svcs > 1;

          -- Always assign svc2 so its record structure is known.
          if has2 then
            select * into svc2 from public.services
            where id = svc_ids[1 + (i * 3 + 1) % n_svcs];
          else
            select * into svc2 from public.services
            where id = svc.id;
          end if;

          dur := coalesce(svc.default_duration_minutes, 60)
                + case when has2 then coalesce(svc2.default_duration_minutes, 60) else 0 end;

          dur := least(240, greatest(30, (ceil(dur / 15.0) * 15)::integer));
          w := case when not past and k <= 5 then starts[k] else starts[1 + i % 6] end;

          insert into public.jobs
            (organization_id, client_id, property_id, kind, status, title, instructions, internal_notes,
             start_date, window_start, window_minutes, visit_duration_minutes, preferred_crew_id)
          values
            (o.id, prop.client_id, prop.id, 'one_off', 'active',
             svc.name || case when has2 then ' + ' || svc2.name else '' end,
             case when i % 5 = 0 then 'Text the client when the crew is on the way.'
                  when i % 9 = 0 then 'Use the side gate; the front walk is being redone.' end,
             marker, d, w, 120, dur, crew)
          returning id into job;

          insert into public.job_line_items
            (organization_id, job_id, service_id, position, description, quantity, unit_price_cents)
          values (o.id, job, svc.id, 1, svc.name, 1, svc.default_price_cents);
          if has2 then
            insert into public.job_line_items
              (organization_id, job_id, service_id, position, description, quantity, unit_price_cents)
            values (o.id, job, svc2.id, 2, svc2.name, 1, svc2.default_price_cents);
          end if;
          if tax is not null then
            insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id)
            select o.id, id, tax from public.job_line_items
            where organization_id = o.id and job_id = job;
          end if;

          -- The jobs trigger made the one visit on start_date.
          select id into visit from public.visits where organization_id = o.id and job_id = job;

          if past then
            if i % 17 = 0 then
              update public.visits set status = 'cancelled', completion_notes = 'Cancelled by the client.'
              where organization_id = o.id and id = visit;
              update public.jobs set status = 'cancelled' where organization_id = o.id and id = job;
            elsif i % 23 = 0 then
              update public.visits set status = 'skipped', completion_notes = 'Skipped for weather; client notified.'
              where organization_id = o.id and id = visit;
            elsif i % 29 = 0 then
              update public.visits set status = 'no_show', completion_notes = 'Gate locked and nobody home.'
              where organization_id = o.id and id = visit;
            else
              select cm.member_id into lead from public.crew_members cm
              where cm.organization_id = o.id and cm.crew_id = crew
              order by cm.is_lead desc, cm.member_id limit 1;

              update public.visits
              set status = 'completed',
                  actual_start = (d + w) at time zone tz + make_interval(mins => (i % 4) * 10),
                  actual_end = (d + w) at time zone tz + make_interval(mins => (i % 4) * 10 + dur + (i % 3 - 1) * 10),
                  completed_by_member_id = lead,
                  completion_notes = notes[1 + i % cardinality(notes)]
              where organization_id = o.id and id = visit;
              update public.jobs set status = 'completed' where organization_id = o.id and id = job;

              inv := public.create_invoice_for_visits(prop.client_id, array[visit]);
              update public.invoices
              set status = 'sent', issue_date = d + 1, due_date = d + 31,
                  sent_at = (d + 1 + time '09:00') at time zone tz
              where organization_id = o.id and id = inv;

              -- Most invoices older than ten days are paid; every 11th only half.
              select total_cents into inv_total from public.invoices where organization_id = o.id and id = inv;
              if inv_total > 0 and d < today - 10 and i % 7 <> 0 then
                insert into public.payments
                  (organization_id, invoice_id, client_id, method, amount_cents, received_at, reference)
                values (
                  o.id, inv, prop.client_id, methods[1 + i % 5],
                  case when i % 11 = 0 then round(inv_total * 0.5) else inv_total end,
                  (least(d + 3 + i % 10, today - 1) + time '12:00') at time zone tz,
                  case methods[1 + i % 5] when 'cheque' then 'Cheque #' || (2100 + i) end
                );
              end if;
            end if;
          end if;
        end loop;
      end if;
    end if;

    --------------------------------------------------------------------------
    -- 1. Route stops for visits whose job has a crew but no stop yet
    --------------------------------------------------------------------------
    for r in
      select v.id as visit_id, v.scheduled_date, j.preferred_crew_id as crew_id
      from public.visits v
      join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
      join public.crews c on c.organization_id = j.organization_id and c.id = j.preferred_crew_id
      where v.organization_id = o.id
        and v.scheduled_date is not null
        and v.status not in ('cancelled', 'unscheduled')
        and not exists (select 1 from public.route_stops rs
                        where rs.organization_id = v.organization_id and rs.visit_id = v.id)
      order by v.scheduled_date, j.preferred_crew_id, v.window_start nulls last, v.id
    loop
      select id into v_route from public.routes
      where organization_id = o.id and crew_id = r.crew_id and route_date = r.scheduled_date;

      if v_route is null then
        insert into public.routes (organization_id, crew_id, route_date, status)
        values (o.id, r.crew_id, r.scheduled_date,
                (case when r.scheduled_date < today then 'completed'
                      when r.scheduled_date = today then 'in_progress'
                      else 'published' end)::public.route_status)
        returning id into v_route;
        update public.routes set published_at = least(now_ts, planned_start)
        where organization_id = o.id and id = v_route;
      end if;

      insert into public.route_stops (organization_id, route_id, visit_id, sequence)
      values (o.id, v_route, r.visit_id,
              coalesce((select max(sequence) from public.route_stops
                        where organization_id = o.id and route_id = v_route), 0) + 1);

      if not v_route = any (touched) then
        touched := touched || v_route;
      end if;
    end loop;

    -- Order the stops on the routes touched above by arrival window, and
    -- plan each arrival at its window (or back to back from the route start
    -- with 20 minutes of driving when it has none).
    if cardinality(touched) > 0 then
      update public.route_stops rs
      set sequence = s.seq,
          planned_arrival = s.arrival,
          planned_departure = s.arrival + make_interval(mins => s.duration_minutes)
      from (
        select x.id, x.seq, x.duration_minutes,
               coalesce(x.window_start, x.route_start + make_interval(mins => x.before::integer)) as arrival
        from (
          select rs2.id, v.duration_minutes, v.window_start, rt.planned_start as route_start,
                 row_number() over w as seq,
                 coalesce(sum(v.duration_minutes + 20) over (w rows between unbounded preceding and 1 preceding), 0) as before
          from public.route_stops rs2
          join public.visits v on v.organization_id = rs2.organization_id and v.id = rs2.visit_id
          join public.routes rt on rt.organization_id = rs2.organization_id and rt.id = rs2.route_id
          where rs2.organization_id = o.id and rs2.route_id = any (touched)
          window w as (partition by rs2.route_id order by v.window_start nulls last, rs2.sequence)
        ) x
      ) s
      where rs.organization_id = o.id and rs.id = s.id;
    end if;

    --------------------------------------------------------------------------
    -- 2. Statuses: assigned visits before today, and today's by the clock
    --------------------------------------------------------------------------
    -- Start and finish times are set here, because the visits trigger would
    -- otherwise stamp the time this script runs.
    update public.visits v
    set status = (case when x.done then 'completed' else 'in_progress' end)::public.visit_status,
        actual_start = coalesce(v.actual_start, x.started),
        actual_end = case when x.done
                          then coalesce(v.actual_end, coalesce(v.actual_start, x.started)
                                                      + make_interval(mins => v.duration_minutes))
                     end,
        completed_by_member_id = case when x.done then coalesce(v.completed_by_member_id, (
          select cm.member_id
          from public.route_stops rs
          join public.routes rt on rt.organization_id = rs.organization_id and rt.id = rs.route_id
          join public.crew_members cm on cm.organization_id = rt.organization_id and cm.crew_id = rt.crew_id
          where rs.organization_id = v.organization_id and rs.visit_id = v.id
          order by cm.is_lead desc, cm.member_id limit 1)) end
    from (
      select v2.id,
             s.started,
             v2.scheduled_date < today
               or s.started + make_interval(mins => v2.duration_minutes) <= now_ts as done
      from public.visits v2
      cross join lateral (
        select coalesce(v2.window_start, (v2.scheduled_date + time '08:00') at time zone tz) as started
      ) s
      where v2.organization_id = o.id
        and v2.status in ('scheduled', 'in_progress')
        and v2.scheduled_date <= today
        and (v2.scheduled_date < today or s.started <= now_ts)
        and exists (select 1 from public.route_stops rs
                    where rs.organization_id = v2.organization_id and rs.visit_id = v2.id)
        and not exists (select 1 from public.invoice_visits iv
                        where iv.organization_id = v2.organization_id and iv.visit_id = v2.id and not iv.is_void)
    ) x
    where v.organization_id = o.id and v.id = x.id;

    -- One-off jobs whose only visit is now done.
    update public.jobs j set status = 'completed'
    where j.organization_id = o.id and j.kind = 'one_off' and j.status = 'active'
      and exists (select 1 from public.visits v
                  where v.organization_id = j.organization_id and v.job_id = j.id and v.status = 'completed')
      and not exists (select 1 from public.visits v
                      where v.organization_id = j.organization_id and v.job_id = j.id
                        and v.status in ('scheduled', 'in_progress', 'unscheduled'));

    --------------------------------------------------------------------------
    -- 3. Completion notes where missing
    --------------------------------------------------------------------------
    update public.visits v
    set completion_notes = notes[1 + (abs(hashtext(v.id::text)) % cardinality(notes))]
    where v.organization_id = o.id and v.status = 'completed'
      and nullif(btrim(v.completion_notes), '') is null;
  end loop;
end;
$$;

-- To remove the 100 jobs per company again (the fix-ups stay), run:
--
-- begin;
-- delete from public.payments p using public.jobs j, public.invoice_line_items l
--   where l.organization_id = p.organization_id and l.invoice_id = p.invoice_id
--     and j.organization_id = l.organization_id and j.id = l.job_id
--     and j.internal_notes = 'seed_jobs_history';
-- delete from public.invoices i using public.invoice_line_items l, public.jobs j
--   where l.organization_id = i.organization_id and l.invoice_id = i.id
--     and j.organization_id = l.organization_id and j.id = l.job_id
--     and j.internal_notes = 'seed_jobs_history';
-- delete from public.jobs where internal_notes = 'seed_jobs_history';
-- delete from public.routes r
--   where not exists (select 1 from public.route_stops rs
--                     where rs.organization_id = r.organization_id and rs.route_id = r.id);
-- commit;
