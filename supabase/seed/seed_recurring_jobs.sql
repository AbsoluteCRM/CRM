-- Recurring jobs: about 30 in-season recurring jobs per company (weekly,
-- biweekly and monthly) and about a dozen from the season that just ended, on
-- the company's real clients, properties, crews and services at their listed
-- prices, so the Jobs list, Calendar, Dashboard, Clients, Services and Team
-- pages have steady recurring work behind them.
--
--   * In-season jobs started up to eight weeks ago (or at the start of the
--     season, if later) and have visits for the next six weeks.
--   * Jobs from a service that is now out of season ran for the ten weeks
--     before the season ended. They are `completed`, with every visit done.
--   * Past visits are completed by the crew lead (a few skipped for weather
--     or no-shows). Companies are billed monthly (qty 2 to 4 per visit);
--     households per visit.
--   * Completed visits in months that have ended are invoiced per client per
--     month (issued after the month, most paid, some part-paid, some open or
--     overdue). The current month's visits are left unbilled.
--   * Route stops for every visit whose job has a crew, and today's visit
--     statuses by the clock (the same fix-ups as seed_jobs_history.sql).
--
-- Run in the Supabase SQL Editor as the postgres user, after the other seeds
-- (it works without them, but needs at least one crew with members, one
-- active client with a property, and one priced service that is offered
-- weekly, biweekly or monthly). No schema change, so nothing is recorded in
-- supabase_migrations.schema_migrations.
--
-- Dates are relative to when you run it. Safe to run again: a company that
-- already has these jobs gets no new ones. To remove them, run the block at
-- the bottom of this file.

do $$
declare
  marker constant text := 'seed_recurring_jobs';
  now_ts constant timestamptz := now();
  o record;
  r record;
  svc public.services;
  prop_id uuid;
  prop_client uuid;
  prop_name text;
  tz text;
  today date;
  mon int;
  crew_ids uuid[];
  prop_ids uuid[];
  svc_ids uuid[];
  used text[];
  touched uuid[];
  n_crews int;
  n_props int;
  n_svcs int;
  tax uuid;
  i int;
  g int;
  tries int;
  n_jobs int;
  in_season boolean;
  freq text;
  every int;
  dow int;
  dom int;
  qty numeric;
  dur int;
  s_start date;
  s_end date;
  j_start date;
  j_end date;
  thru date;
  w time;
  w_min int;
  crew uuid;
  lead uuid;
  job uuid;
  line uuid;
  v_dates date[];
  v_rrule text;
  is_company boolean;
  inv uuid;
  inv_total bigint;
  m_end date;
  issue date;
  k int;
  v_route uuid;
  starts constant time[] := array['08:00', '09:00', '10:00', '11:00', '13:00', '14:30']::time[];
  notes constant text[] := array[
    'Done. Gate closed and latched behind us.',
    'Finished on schedule; clippings bagged and hauled away.',
    'Edged along the driveway and front walk.',
    'Client asked us to leave the back corner for next visit.',
    'Cleared and salted the front walk, steps and driveway apron.',
    'A little slow today: wet and heavy conditions.',
    'Dog was out in the yard, so we did the front first and came back.',
    'Client was home and happy with the work.',
    'Noticed a broken sprinkler head by the side gate; left a note.'
  ];
  methods constant public.payment_method[] :=
    array['etransfer', 'card', 'cheque', 'etransfer', 'cash']::public.payment_method[];
begin
  for o in select id, timezone from public.organizations order by created_at
  loop
    tz := coalesce(o.timezone, 'America/Edmonton');
    today := (now_ts at time zone tz)::date;
    mon := extract(month from today)::int;
    touched := '{}';
    used := '{}';

    if not exists (
      select 1 from public.jobs where organization_id = o.id and internal_notes = marker
    ) then
      crew_ids := array(
        select c.id from public.crews c
        where c.organization_id = o.id and c.archived_at is null
          and exists (select 1 from public.crew_members cm
                      where cm.organization_id = c.organization_id and cm.crew_id = c.id)
        order by c.name);

      -- Properties of active clients; geocoded ones first.
      prop_ids := array(
        select p.id from public.properties p
        join public.clients cl on cl.organization_id = p.organization_id and cl.id = p.client_id
        where p.organization_id = o.id and p.archived_at is null
          and cl.archived_at is null and cl.status = 'active'
        order by (p.location is null), p.id);

      -- Services that can repeat, at their listed price per visit or hour.
      svc_ids := array(
        select s.id from public.services s
        where s.organization_id = o.id and s.archived_at is null and s.default_price_cents > 0
          and s.unit in ('visit', 'hour')
          and s.frequencies && array['weekly', 'biweekly', 'monthly']::public.service_frequency[]
        order by s.name);

      n_crews := coalesce(cardinality(crew_ids), 0);
      n_props := coalesce(cardinality(prop_ids), 0);
      n_svcs := coalesce(cardinality(svc_ids), 0);

      select id into tax from public.tax_rates
      where organization_id = o.id and archived_at is null
      order by (name ilike '%gst%') desc, created_at limit 1;

      if n_crews = 0 or n_props = 0 or n_svcs = 0 then
        raise notice 'Skipping recurring jobs for organization %: it needs a crew with members, an active client with a property, and a priced repeating service.', o.id;
      else
        -- g = 1: in-season jobs, g = 2: jobs from the season that just ended.
        for g in 1..2 loop
          n_jobs := case g when 1 then 30 else 12 end;
          for i in 1..n_jobs loop
            -- Pick a service for this pass.
            svc := null;
            for tries in 0..(n_svcs - 1) loop
              select * into svc from public.services
              where id = svc_ids[1 + (i * 5 + tries) % n_svcs];
              in_season := svc.season_start_month is null
                or (svc.season_start_month <= svc.season_end_month
                    and mon between svc.season_start_month and svc.season_end_month)
                or (svc.season_start_month > svc.season_end_month
                    and (mon >= svc.season_start_month or mon <= svc.season_end_month));
              if g = 1 and in_season then exit; end if;
              if g = 2 and not in_season then
                -- Last day of the season's final month, before today.
                s_end := (make_date(extract(year from today)::int, svc.season_end_month, 1)
                          + interval '1 month' - interval '1 day')::date;
                if s_end >= today then s_end := (s_end - interval '1 year')::date; end if;
                exit when today - s_end <= 150;
              end if;
              svc := null;
            end loop;
            continue when svc.id is null;

            -- Pick a property that doesn't already have this service.
            prop_id := null;
            for tries in 0..(n_props - 1) loop
              select p.id, p.client_id, p.name into prop_id, prop_client, prop_name from public.properties p
              where p.organization_id = o.id and p.id = prop_ids[1 + (i * 7 + g * 3 + tries) % n_props];
              exit when not (prop_id::text || svc.id::text) = any (used);
              prop_id := null;
            end loop;
            continue when prop_id is null;
            used := used || (prop_id::text || svc.id::text);

            select (kind = 'company') into is_company from public.clients
            where organization_id = o.id and id = prop_client;

            freq := case
              when 'weekly' = any (svc.frequencies) and (i % 4 <> 0 or not 'biweekly' = any (svc.frequencies)) then 'weekly'
              when 'biweekly' = any (svc.frequencies) then 'biweekly'
              when 'monthly' = any (svc.frequencies) then 'monthly'
              else 'weekly' end;
            every := case freq when 'biweekly' then 2 else 1 end;
            dow := 1 + (i * 5 + g) % 6;          -- Monday to Saturday
            dom := 3 + (i * 7) % 22;
            qty := case when svc.unit = 'hour'
                        then greatest(1, round(coalesce(svc.default_duration_minutes, 60) / 30.0) * 0.5)
                        when is_company then 2 + i % 3
                        else 1 end;
            dur := least(240, greatest(15, (ceil((coalesce(svc.default_duration_minutes, 45)
                   * case when svc.unit = 'visit' then qty else 1 end) / 15.0) * 15)::int));

            if svc.precipitation_type = 'snow' then
              w := time '05:00'; w_min := 180;
            else
              w := starts[1 + i % 6]; w_min := 120;
            end if;

            crew := crew_ids[1 + (i + g) % n_crews];
            select cm.member_id into lead from public.crew_members cm
            where cm.organization_id = o.id and cm.crew_id = crew
            order by cm.is_lead desc, cm.member_id limit 1;

            if g = 1 then
              s_start := case when svc.season_start_month is null then today - 56
                else make_date(extract(year from today)::int - case when mon < svc.season_start_month then 1 else 0 end,
                               svc.season_start_month, 1) end;
              j_start := greatest(today - 49 - (i % 4) * 7, s_start);
              j_end := null;
              thru := today + 42;
            else
              s_start := make_date(extract(year from s_end)::int - case when svc.season_start_month > svc.season_end_month then 1 else 0 end,
                                   svc.season_start_month, 1);
              j_start := greatest(s_end - 70 - (i % 3) * 7, s_start);
              j_end := s_end;
              thru := s_end;
            end if;

            v_rrule := case freq
              when 'monthly' then 'FREQ=MONTHLY;BYMONTHDAY=' || dom
              else 'FREQ=WEEKLY;' || case when every > 1 then 'INTERVAL=' || every || ';' else '' end
                   || 'BYDAY=' || (array['MO','TU','WE','TH','FR','SA'])[dow] end;

            insert into public.jobs
              (organization_id, client_id, property_id, kind, status, title, instructions, internal_notes,
               rrule, start_date, end_date, window_start, window_minutes, visit_duration_minutes,
               preferred_crew_id, billing_mode, billing_period)
            values
              (o.id, prop_client, prop_id, 'recurring', 'active',
               svc.name || coalesce(' - ' || nullif(prop_name, ''), ''),
               case when i % 5 = 0 then 'Text the client when the crew is on the way.'
                    when i % 7 = 0 then 'Use the side gate; the front walk is being redone.' end,
               marker, v_rrule, j_start, j_end, w, w_min, dur, crew,
               case when is_company then 'periodic' else 'per_visit' end::public.job_billing_mode,
               case when is_company then 'monthly'::public.billing_period end)
            returning id into job;

            insert into public.job_line_items
              (organization_id, job_id, service_id, position, description, quantity, unit_price_cents)
            values (o.id, job, svc.id, 1, svc.name, qty, svc.default_price_cents)
            returning id into line;
            if tax is not null and not exists (
              select 1 from public.clients where organization_id = o.id and id = prop_client and tax_exempt) then
              insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id)
              values (o.id, line, tax);
            end if;

            -- The app-side RRULE expander is not in the database, so list the
            -- dates here.
            if freq = 'monthly' then
              v_dates := array(
                select d from (
                  select (m::date + (dom - 1))
                         + case when extract(isodow from m::date + (dom - 1)) = 7 then 1 else 0 end as d
                  from generate_series(date_trunc('month', j_start), date_trunc('month', thru), interval '1 month') m
                ) x where d >= j_start and d <= thru);
            else
              v_dates := array(
                select d::date from generate_series(j_start, thru, interval '1 day') d
                where extract(isodow from d)::int = dow
                  and ((d::date - j_start) / 7) % every = 0);
            end if;
            perform public.generate_visits(job, v_dates, thru);

            -- Past visits: mostly completed, a few skipped or no-shows.
            update public.visits v
            set status = (case
                  when abs(hashtext(v.id::text)) % 47 = 0 then 'no_show'
                  when abs(hashtext(v.id::text)) % 29 = 0 then 'skipped'
                  else 'completed' end)::public.visit_status,
                actual_start = case when abs(hashtext(v.id::text)) % 29 > 0 and abs(hashtext(v.id::text)) % 47 > 0
                  then coalesce(v.window_start, (v.scheduled_date + time '08:00') at time zone tz)
                       + make_interval(mins => abs(hashtext(v.id::text)) % 4 * 10) end,
                actual_end = case when abs(hashtext(v.id::text)) % 29 > 0 and abs(hashtext(v.id::text)) % 47 > 0
                  then coalesce(v.window_start, (v.scheduled_date + time '08:00') at time zone tz)
                       + make_interval(mins => abs(hashtext(v.id::text)) % 4 * 10 + dur + (abs(hashtext(v.id::text)) % 3 - 1) * 10) end,
                completed_by_member_id = case when abs(hashtext(v.id::text)) % 29 > 0 and abs(hashtext(v.id::text)) % 47 > 0
                  then lead end,
                completion_notes = case
                  when abs(hashtext(v.id::text)) % 47 = 0 then 'Gate locked and nobody home.'
                  when abs(hashtext(v.id::text)) % 29 = 0 then 'Skipped for weather; client notified.'
                  else notes[1 + abs(hashtext(v.id::text)) % cardinality(notes)] end
            where v.organization_id = o.id and v.job_id = job
              and v.scheduled_date < today and v.status = 'scheduled';

            if g = 2 then
              update public.jobs set status = 'completed' where organization_id = o.id and id = job;
            end if;
          end loop;
        end loop;

        ----------------------------------------------------------------------
        -- Invoices: one per client per month that has ended
        ----------------------------------------------------------------------
        k := 0;
        for r in
          select j.client_id, date_trunc('month', v.scheduled_date)::date as m_start,
                 array_agg(v.id order by v.scheduled_date) as ids,
                 bool_or(c.kind = 'company') as company
          from public.visits v
          join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
          join public.clients c on c.organization_id = j.organization_id and c.id = j.client_id
          where v.organization_id = o.id and j.internal_notes = marker
            and v.status = 'completed'
            and v.scheduled_date < date_trunc('month', today)::date
            and not exists (select 1 from public.invoice_visits iv
                            where iv.organization_id = v.organization_id and iv.visit_id = v.id and not iv.is_void)
          group by 1, 2
          order by 2, 1
        loop
          k := k + 1;
          m_end := (r.m_start + interval '1 month' - interval '1 day')::date;
          issue := least(m_end + 1 + k % 3, today);
          if r.company then
            inv := public.create_invoice_for_visits(r.client_id, r.ids, r.m_start, m_end);
          else
            inv := public.create_invoice_for_visits(r.client_id, r.ids);
          end if;
          update public.invoices
          set status = 'sent', issue_date = issue,
              due_date = issue + case when k % 3 = 0 then 14 else 30 end,
              sent_at = (issue + time '09:00') at time zone tz
          where organization_id = o.id and id = inv;

          select total_cents into inv_total from public.invoices where organization_id = o.id and id = inv;
          -- Months before last month are mostly paid; last month's about
          -- half paid, a few part-paid, the rest open or overdue.
          if inv_total > 0 and issue < today and (
               (m_end < today - 45 and k % 9 <> 0)
               or (m_end >= today - 45 and k % 5 in (0, 1, 2, 3))) then
            insert into public.payments
              (organization_id, invoice_id, client_id, method, amount_cents, received_at, reference)
            values (
              o.id, inv, r.client_id, methods[1 + k % 5],
              case when k % 5 = 3 or k % 13 = 0 then round(inv_total * 0.5) else inv_total end,
              (least(issue + 3 + k % 9, today - 1) + time '12:00') at time zone tz,
              case methods[1 + k % 5] when 'cheque' then 'Cheque #' || (3100 + k) end
            );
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

  end loop;
end;
$$;

-- To remove these jobs (and their invoices and payments) again, run:
--
-- begin;
-- delete from public.payments p using public.invoice_line_items l, public.jobs j
--   where l.organization_id = p.organization_id and l.invoice_id = p.invoice_id
--     and j.organization_id = l.organization_id and j.id = l.job_id
--     and j.internal_notes = 'seed_recurring_jobs';
-- delete from public.invoices i using public.invoice_line_items l, public.jobs j
--   where l.organization_id = i.organization_id and l.invoice_id = i.id
--     and j.organization_id = l.organization_id and j.id = l.job_id
--     and j.internal_notes = 'seed_recurring_jobs';
-- delete from public.jobs where internal_notes = 'seed_recurring_jobs';
-- delete from public.routes r
--   where not exists (select 1 from public.route_stops rs
--                     where rs.organization_id = r.organization_id and rs.route_id = r.id);
-- commit;
