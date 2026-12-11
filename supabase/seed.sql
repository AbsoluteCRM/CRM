-- Demo data: a busy Calgary landscaping and snow-removal company, for
-- presenting, and a small second tenant.
--
--   absolute-demo   Absolute Landscaping (Demo): ~115 clients across Calgary,
--                   five crews, a seasonal catalog, a year of recurring and
--                   one-off work with routes, monthly billing and payments,
--                   a sales pipeline (40 requests, 30 quotes, conversations),
--                   and live routes today.
--   northside-demo  Northside Snow & Yard (Demo): a small second tenant, so
--                   switching organizations shows that data stays separate.
--
-- See docs/database/seed.md for what it creates, how to run it, and how to
-- remove it (supabase/seed/teardown.sql).
--
-- Logins: set these in the same session or execute_sql call, before the
-- seed. Each one that is set must name an existing auth user. The owner
-- defaults to the first user in auth.users; the others, when unset, become
-- made-up members without a login.
--   select set_config('seed.owner_email',      'owner@example.com', false);
--   select set_config('seed.admin_email',      'admin@example.com', false);
--   select set_config('seed.dispatcher_email', 'dispatch@example.com', false);
--   select set_config('seed.worker_email',     'crew@example.com', false);
-- The worker leads Truck 1 - NW, which has a route today. More logins can
-- be added as a comma-separated email:role list; one whose email matches a
-- made-up member takes that member over (crew and all), and owners are
-- added to northside-demo too:
--   select set_config('seed.extra_members', 'qa@example.com:owner,wes.kowalski@example.com:worker', false);
--
-- The file is a set of blocks that run in order. Each later block finds
-- absolute-demo by slug and skips itself if its part is already there, so a
-- block can be re-run on its own (for example if a call times out). Dates
-- are relative to today in America/Edmonton (Calgary's zone): a year of
-- history behind, eight weeks of visits ahead. Re-seed (teardown, then
-- seed) to bring it back to today.
--
-- How it writes: as the database owner, so RLS doesn't apply, but with
-- request.jwt.claims set to the owner, so the app's own functions run as for
-- a signed-in owner (create_quote_draft, generate_visits,
-- create_invoice_for_visits, move_crew_member, set_crew_lead). Quote links
-- are minted with send_quote_as for the owner, as the staff procedure does.
-- Client quote approvals and declines go through portal_token_accept_quote
-- and portal_token_decline_quote with the claims cleared, as the public
-- quote page does. Totals, taxes, numbers, visit windows, rosters and request statuses
-- come from the schema's triggers and functions.
--
-- Run with psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed.sql or
-- pass the whole file to the Supabase MCP execute_sql tool.

------------------------------------------------------------------------------
-- Helpers (session-only, in pg_temp)
------------------------------------------------------------------------------

create or replace function pg_temp.seed_hash(p text) returns integer
language sql immutable as $$ select abs(hashtext(p)) $$;

-- Each season occurrence of months m1..m2 (wrapping over new year when
-- m2 < m1) that overlaps [p_from, p_to], clipped to it, with the season's
-- real end. No season (m1 null) is one segment covering the whole range.
create or replace function pg_temp.seed_seasons(p_m1 int, p_m2 int, p_from date, p_to date)
returns table (s date, e date, season_end date)
language sql immutable as $$
  select greatest(x.ss, p_from), least(x.se, p_to), x.se
  from (
    select make_date(y, p_m1, 1) as ss,
           (make_date(y + case when p_m2 < p_m1 then 1 else 0 end, p_m2, 1)
             + interval '1 month' - interval '1 day')::date as se
    from generate_series(extract(year from p_from)::int - 1, extract(year from p_to)::int) as y
  ) x
  where p_m1 is not null and x.se >= p_from and x.ss <= p_to
  union all
  select p_from, p_to, null::date where p_m1 is null
$$;

-- The auth user a seed.*_email setting names; null when unset.
create or replace function pg_temp.seed_user(p_setting text) returns uuid
language plpgsql as $$
declare
  v_email text := lower(nullif(trim(current_setting(p_setting, true)), ''));
  v_id uuid;
begin
  if v_email is null then
    return null;
  end if;
  select id into v_id from auth.users where lower(email) = v_email;
  if v_id is null then
    raise exception '%: no auth user has the email %', p_setting, v_email;
  end if;
  return v_id;
end;
$$;

-- A login's display name: their profile name, else the name they go by in
-- another org, else their email's local part.
create or replace function pg_temp.seed_user_name(p_user uuid) returns text
language sql stable as $$
  select coalesce(
    (select nullif(trim(full_name), '') from public.profiles where id = p_user),
    (select display_name from public.organization_members
     where user_id = p_user order by updated_at desc limit 1),
    (select initcap(replace(split_part(email, '@', 1), '.', ' ')) from auth.users where id = p_user))
$$;

-- The seed.extra_members list as (user, role) rows; errors on an unknown
-- email or role.
create or replace function pg_temp.seed_extra_members()
returns table (user_id uuid, email text, role public.org_role)
language plpgsql as $$
declare
  e text;
  v_email text;
  v_id uuid;
begin
  foreach e in array coalesce(string_to_array(current_setting('seed.extra_members', true), ','), '{}')
  loop
    continue when trim(e) = '';
    v_email := lower(trim(split_part(e, ':', 1)));
    select u.id into v_id from auth.users u where lower(u.email) = v_email;
    if v_id is null then
      raise exception 'seed.extra_members: no auth user has the email %', v_email;
    end if;
    user_id := v_id;
    email := v_email;
    role := coalesce(nullif(trim(split_part(e, ':', 2)), ''), 'worker')::public.org_role;
    return next;
  end loop;
end;
$$;

-- Calgary neighbourhoods: centre, quadrant and postal prefix.
create or replace function pg_temp.seed_hoods()
returns table (hood text, quad text, lon float8, lat float8, postal text)
language sql immutable as $$
  values
    ('Tuscany', 'NW', -114.2350, 51.1250, 'T3L'), ('Royal Oak', 'NW', -114.2050, 51.1430, 'T3G'),
    ('Varsity', 'NW', -114.1450, 51.0850, 'T3A'), ('Edgemont', 'NW', -114.1400, 51.1250, 'T3A'),
    ('Hamptons', 'NW', -114.1600, 51.1400, 'T3A'), ('Panorama Hills', 'NW', -114.0800, 51.1650, 'T3K'),
    ('Evanston', 'NW', -114.1050, 51.1750, 'T3P'), ('Bowness', 'NW', -114.2000, 51.0900, 'T3B'),
    ('Brentwood', 'NW', -114.1300, 51.0880, 'T2L'), ('Kensington', 'NW', -114.0900, 51.0530, 'T2N'),
    ('Saddle Ridge', 'NE', -113.9500, 51.1300, 'T3J'), ('Skyview Ranch', 'NE', -113.9600, 51.1600, 'T3N'),
    ('Cityscape', 'NE', -113.9450, 51.1500, 'T3N'), ('Martindale', 'NE', -113.9550, 51.1150, 'T3J'),
    ('Renfrew', 'NE', -114.0300, 51.0650, 'T2E'), ('Bridgeland', 'NE', -114.0400, 51.0530, 'T2E'),
    ('Aspen Woods', 'SW', -114.2050, 51.0450, 'T3H'), ('Springbank Hill', 'SW', -114.1900, 51.0350, 'T3H'),
    ('Signal Hill', 'SW', -114.1700, 51.0200, 'T3H'), ('Altadore', 'SW', -114.1000, 51.0170, 'T2T'),
    ('Mount Royal', 'SW', -114.0850, 51.0300, 'T2S'), ('Woodbine', 'SW', -114.1400, 50.9500, 'T2W'),
    ('Evergreen', 'SW', -114.1200, 50.9100, 'T2Y'), ('Mahogany', 'SE', -113.9700, 50.8950, 'T3M'),
    ('Auburn Bay', 'SE', -113.9600, 50.8950, 'T3M'), ('Cranston', 'SE', -114.0000, 50.8800, 'T3M'),
    ('Lake Bonavista', 'SE', -114.0560, 50.9440, 'T2J'), ('McKenzie Towne', 'SE', -113.9750, 50.9200, 'T2Z'),
    ('Douglasdale', 'SE', -113.9900, 50.9350, 'T2Z'), ('Inglewood', 'SE', -114.0200, 51.0350, 'T2G')
$$;

-- A made-up street address in a neighbourhood, stable for a given key.
create or replace function pg_temp.seed_address(p_hood text, p_key text)
returns table (line1 text, postal text, lon float8, lat float8)
language sql immutable as $$
  select (10 + pg_temp.seed_hash(p_key) % 390)::text || ' '
         || h.hood || ' '
         || (array['Ridge', 'Hills', 'Park', 'Valley', 'Glen', 'Point', 'Meadows', 'Springs', 'Landing', 'Crest'])
              [1 + pg_temp.seed_hash(p_key || 's') % 10] || ' '
         || (array['Way', 'Rd', 'Cres', 'Close', 'Dr', 'Pl', 'Gdns', 'Hts', 'Blvd', 'Mews'])
              [1 + pg_temp.seed_hash(p_key || 't') % 10] || ' ' || h.quad,
         h.postal || ' ' || (pg_temp.seed_hash(p_key || 'p') % 9 + 1)::text
           || chr(65 + pg_temp.seed_hash(p_key || 'q') % 26) || (pg_temp.seed_hash(p_key || 'r') % 10)::text,
         h.lon + ((pg_temp.seed_hash(p_key || 'x') % 2400) - 1200) / 100000.0,
         h.lat + ((pg_temp.seed_hash(p_key || 'y') % 1400) - 700) / 100000.0
  from pg_temp.seed_hoods() h where h.hood = p_hood
$$;

-- A recurring program for one property: one job per season occurrence that
-- overlaps [p_from, p_to], with visits on the given weekdays (every
-- p_every weeks) or on one day of each month. Jobs whose season ended are
-- completed. Returns the number of jobs made.
create or replace function pg_temp.seed_recurring(
  p_org uuid, p_client uuid, p_prop uuid, p_service uuid, p_title text,
  p_dows int[], p_every int, p_monthday int, p_window time, p_window_minutes int, p_duration int,
  p_crew uuid, p_periodic boolean, p_qty numeric, p_tax uuid,
  p_from date, p_to date, p_today date, p_past_only boolean, p_instructions text)
returns integer
language plpgsql as $$
declare
  sv public.services;
  seg record;
  v_dates date[];
  v_job uuid;
  v_line uuid;
  n int := 0;
begin
  select * into sv from public.services where id = p_service;
  for seg in select * from pg_temp.seed_seasons(sv.season_start_month, sv.season_end_month, p_from, p_to)
  loop
    if p_past_only and coalesce(seg.season_end, seg.e) >= p_today - 30 then
      continue;
    end if;
    if p_monthday is not null then
      v_dates := array(
        select x.d from (
          select (make_date(extract(year from m)::int, extract(month from m)::int, p_monthday)
                  + case when extract(isodow from make_date(extract(year from m)::int, extract(month from m)::int, p_monthday)) = 7
                         then 1 else 0 end) as d
          from generate_series(date_trunc('month', seg.s), seg.e, interval '1 month') m
        ) x
        where x.d between seg.s and seg.e order by x.d);
    else
      v_dates := array(
        select d::date from generate_series(seg.s, seg.e, interval '1 day') d
        where extract(isodow from d)::int = any (p_dows)
          and ((d::date - seg.s) / 7) % p_every = 0
        order by d);
    end if;
    if coalesce(cardinality(v_dates), 0) = 0 then
      continue;
    end if;

    insert into public.jobs (organization_id, client_id, property_id, kind, title, rrule, start_date, end_date,
                             window_start, window_minutes, visit_duration_minutes, preferred_crew_id,
                             billing_mode, billing_period, instructions, created_at)
    values (p_org, p_client, p_prop, 'recurring', p_title,
            case when p_monthday is not null then 'FREQ=MONTHLY;BYMONTHDAY=' || p_monthday
                 else 'FREQ=WEEKLY;' || case when p_every > 1 then 'INTERVAL=' || p_every || ';' else '' end
                      || 'BYDAY=' || array_to_string(array(
                           select (array['MO','TU','WE','TH','FR','SA','SU'])[d] from unnest(p_dows) d), ',') end,
            v_dates[1], seg.season_end, p_window, p_window_minutes, p_duration, p_crew,
            case when p_periodic then 'periodic' else 'per_visit' end::public.job_billing_mode,
            case when p_periodic then 'monthly'::public.billing_period end,
            p_instructions, (v_dates[1] - 12 + time '10:00') at time zone 'America/Edmonton')
    returning id into v_job;

    insert into public.job_line_items (organization_id, job_id, service_id, position, description, quantity, unit_price_cents)
    values (p_org, v_job, sv.id, 1, sv.name, p_qty, sv.default_price_cents)
    returning id into v_line;
    if p_tax is not null then
      insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id) values (p_org, v_line, p_tax);
    end if;

    perform public.generate_visits(v_job, v_dates, seg.e);
    if seg.season_end is not null and seg.season_end < p_today then
      update public.jobs set status = 'completed' where organization_id = p_org and id = v_job;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- A one-off job (its visit comes from the jobs trigger).
create or replace function pg_temp.seed_one_off(
  p_org uuid, p_client uuid, p_prop uuid, p_service uuid, p_title text, p_date date, p_window time,
  p_duration int, p_crew uuid, p_qty numeric, p_price bigint, p_desc text, p_tax uuid, p_instructions text)
returns uuid
language plpgsql as $$
declare
  sv public.services;
  v_job uuid;
  v_line uuid;
begin
  select * into sv from public.services where id = p_service;
  insert into public.jobs (organization_id, client_id, property_id, title, start_date, window_start, window_minutes,
                           visit_duration_minutes, preferred_crew_id, instructions, created_at)
  values (p_org, p_client, p_prop, p_title, p_date, p_window, 180,
          coalesce(p_duration, sv.default_duration_minutes, 60), p_crew, p_instructions,
          least(now(), (p_date - 9 - pg_temp.seed_hash(p_title || p_date) % 12 + time '11:00') at time zone 'America/Edmonton'))
  returning id into v_job;
  insert into public.job_line_items (organization_id, job_id, service_id, position, description, quantity, unit_price_cents)
  values (p_org, v_job, sv.id, 1, coalesce(p_desc, sv.name), p_qty, coalesce(p_price, sv.default_price_cents))
  returning id into v_line;
  if p_tax is not null then
    insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id) values (p_org, v_line, p_tax);
  end if;
  return v_job;
end;
$$;

-- The owner's claims for an org, set transaction-local; returns the org id
-- (null when the org is missing).
create or replace function pg_temp.seed_act_as_owner(p_slug text) returns uuid
language plpgsql as $$
declare
  v_org uuid;
  v_owner uuid;
begin
  select o.id, m.user_id into v_org, v_owner
  from public.organizations o
  join public.organization_members m on m.organization_id = o.id and m.role = 'owner' and m.user_id is not null
  where o.slug = p_slug
  order by m.created_at limit 1;
  if v_org is not null then
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  end if;
  return v_org;
end;
$$;

------------------------------------------------------------------------------
-- absolute-demo 1/5: organization, team, crews, catalog, service areas,
-- clients and properties
------------------------------------------------------------------------------

do $$
declare
  v_slug constant text := 'absolute-demo';
  v_today date := (now() at time zone 'America/Edmonton')::date;
  v_owner uuid := pg_temp.seed_user('seed.owner_email');
  v_admin uuid := pg_temp.seed_user('seed.admin_email');
  v_dispatcher uuid := pg_temp.seed_user('seed.dispatcher_email');
  v_worker uuid := pg_temp.seed_user('seed.worker_email');
  v_org uuid;
  v_gst uuid;
  v_region uuid;
  v_downtown uuid;
  v_m jsonb;
  v_crews jsonb;
  v_lead1 text;
  v_client uuid;
  cr record;
  first_names constant text[] := array[
    'Olivia', 'Liam', 'Emma', 'Noah', 'Ava', 'Lucas', 'Sophia', 'Ethan', 'Mia', 'Mason', 'Chloe', 'Logan',
    'Grace', 'Jacob', 'Lily', 'Benjamin', 'Hannah', 'Samuel', 'Zoe', 'Daniel', 'Nora', 'Henry', 'Leah', 'Isaac',
    'Aria', 'Caleb', 'Ella', 'Ryan', 'Maya', 'Nathan', 'Claire', 'Adam', 'Sarah', 'Dylan', 'Priya', 'Arjun',
    'Mei', 'Kenji', 'Fatima', 'Omar', 'Sofia', 'Mateo', 'Amara', 'Kwame', 'Ingrid', 'Lars', 'Elena', 'Marco',
    'Aisha', 'Tariq', 'Rosa', 'Diego', 'Hiro', 'Yara', 'Colin', 'Brooke', 'Gavin', 'Jasmine', 'Reid', 'Tessa'];
  last_names constant text[] := array[
    'Anderson', 'Bergstrom', 'Chen', 'Dubois', 'Edwards', 'Fischer', 'Gill', 'Harris', 'Ivanov', 'Johansson',
    'Kaur', 'Lambert', 'MacDonald', 'Nguyen', 'Okafor', 'Patel', 'Quinn', 'Rossi', 'Sandhu', 'Tremblay',
    'Usman', 'Vasquez', 'Walsh', 'Yamamoto', 'Zimmerman', 'Abbott', 'Bishop', 'Campbell', 'Dhillon', 'Ellis',
    'Fraser', 'Grant', 'Hughes', 'Ibrahim', 'Jensen', 'Kowalczyk', 'Leblanc', 'Morrison', 'Nakamura', 'O''Neill',
    'Park', 'Reyes', 'Schmidt', 'Thompson', 'Wong', 'Young', 'Bauer', 'Carter', 'Delgado', 'Evans',
    'Fontaine', 'Gauthier', 'Holt', 'Iqbal', 'Kerr', 'Lindqvist', 'Mercer', 'Novak', 'Ortiz', 'Pearson'];
  sources constant text[] := array['Google', 'Referral', 'Website', 'Facebook', 'Door hanger', 'Home show', 'Repeat client', 'Nextdoor'];
begin
  if exists (select 1 from public.organizations where slug = v_slug) then
    raise notice '% already exists; skipping (run supabase/seed/teardown.sql first to re-seed)', v_slug;
    return;
  end if;
  if v_owner is null then
    select id into v_owner from auth.users order by created_at, id limit 1;
  end if;
  if v_owner is null then
    raise notice 'no auth users yet; sign up first, then re-run the seed';
    return;
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  insert into public.organizations (name, slug, timezone, email, phone, address_line1, city, region, postal_code,
                                    settings, created_at)
  values ('Absolute Landscaping (Demo)', v_slug, 'America/Edmonton', 'office@absolute-demo.example.com',
          '(403) 555-0100', '4210 12 St SE', 'Calgary', 'AB', 'T2G 3H9',
          '{"visit_horizon_weeks": 8, "default_payment_terms_days": 15}', now() - interval '420 days')
  returning id into v_org;

  ----------------------------------------------------------------------------
  -- Team. Logins for the roles that have a seed.*_email; made-up members
  -- without a login for the rest of the crew.
  ----------------------------------------------------------------------------

  insert into public.organization_members (organization_id, user_id, role, display_name, email, phone, color, created_at)
  select v_org, u.id, 'owner', pg_temp.seed_user_name(u.id), lower(u.email), '(403) 555-0101', '#7c3aed',
         now() - interval '420 days'
  from auth.users u where u.id = v_owner;

  insert into public.organization_members (organization_id, user_id, role, display_name, email, phone, color, created_at)
  select v_org, x.uid, x.role::public.org_role,
         coalesce(pg_temp.seed_user_name(x.uid), x.fallback),
         coalesce((select lower(email) from auth.users where id = x.uid), x.fallback_email),
         x.phone, x.color, now() - x.age * interval '1 day'
  from (values
    (case when v_admin <> v_owner then v_admin end,           'admin',      'Alex Martin',  'alex.martin@example.com',  '(403) 555-0102', '#0f766e', 400),
    (case when v_dispatcher <> v_owner then v_dispatcher end, 'dispatcher', 'Dana Ruiz',    'dana.ruiz@example.com',    '(587) 555-0103', '#2563eb', 360),
    (case when v_worker <> v_owner then v_worker end,         'worker',     'Marco Bellini','marco.bellini@example.com','(403) 555-0104', '#16a34a', 380)
  ) as x(uid, role, fallback, fallback_email, phone, color, age);

  select display_name into v_lead1 from public.organization_members
  where organization_id = v_org and role = 'worker';

  insert into public.organization_members (organization_id, role, status, display_name, email, phone, color, home_location, created_at)
  select v_org, 'worker', m.status::public.member_status, m.name, m.email, m.phone, m.color,
         case when m.lon is null then null
              else extensions.st_setsrid(extensions.st_makepoint(m.lon, m.lat), 4326)::extensions.geography end,
         now() - m.age * interval '1 day'
  from (values
    ('active',   'Riley Tran',    'riley.tran@example.com',    '(403) 555-0105', '#ca8a04', -114.1500, 51.1300, 300),
    ('active',   'Sam Okafor',    'sam.okafor@example.com',    '(825) 555-0106', '#dc2626', -114.2000, 51.0950, 200),
    ('active',   'Priya Nair',    'priya.nair@example.com',    '(403) 555-0107', '#9333ea', -113.9600, 51.1200, 390),
    ('active',   'Jordan Lee',    'jordan.lee@example.com',    '(587) 555-0108', '#0891b2', -113.9500, 51.1500, 260),
    ('active',   'Mateo Silva',   'mateo.silva@example.com',   '(403) 555-0109', '#ea580c', -114.0300, 51.0700, 150),
    ('active',   'Hannah Berg',   'hannah.berg@example.com',   '(368) 555-0110', '#4f46e5', -114.1200, 50.9200, 410),
    ('active',   'Liam Fraser',   'liam.fraser@example.com',   '(403) 555-0111', '#65a30d', -113.9700, 50.9000, 240),
    ('active',   'Casey Dubois',  'casey.dubois@example.com',  '(587) 555-0112', '#db2777', -114.0500, 50.9500, 90),
    ('active',   'Wes Kowalski',  'wes.kowalski@example.com',  '(403) 555-0113', '#b45309', -114.0400, 51.0100, 415),
    ('active',   'Diego Alvarez', 'diego.alvarez@example.com', '(825) 555-0114', '#0d9488', -113.9900, 51.0400, 310),
    ('active',   'Ben Carter',    'ben.carter@example.com',    '(403) 555-0115', '#475569', -114.0900, 51.0400, 180),
    ('active',   'Zara Ahmed',    'zara.ahmed@example.com',    '(587) 555-0116', '#be185d', -114.1000, 51.0200, 350),
    ('active',   'Kevin O''Brien','kevin.obrien@example.com',  '(403) 555-0117', '#7c2d12', -114.1300, 51.0600, 120),
    ('active',   'Ella Novak',    'ella.novak@example.com',    '(368) 555-0118', '#a16207', null, null, 40),
    ('invited',  'Taylor Brooks', 'taylor.brooks@example.com', '(403) 555-0119', '#78716c', null, null, 3),
    ('disabled', 'Morgan Pike',   'morgan.pike@example.com',   '(587) 555-0120', '#a8a29e', null, null, 380)
  ) as m(status, name, email, phone, color, lon, lat, age);

  select jsonb_object_agg(display_name, id) into v_m from public.organization_members where organization_id = v_org;

  insert into public.member_pay_rates (organization_id, member_id, hourly_rate_cents, effective_from, notes)
  select v_org, (v_m ->> p.name)::uuid, p.cents, v_today - p.days, p.notes
  from (values
    (v_lead1,         3000, 380, 'Crew lead'),
    (v_lead1,         3200,  60, 'Raise after season review'),
    ('Riley Tran',    2400, 300, null),
    ('Sam Okafor',    2300, 200, null),
    ('Priya Nair',    2900, 390, 'Crew lead'),
    ('Jordan Lee',    2400, 260, null),
    ('Mateo Silva',   2300, 150, null),
    ('Hannah Berg',   3100, 410, 'Crew lead, plow certified'),
    ('Liam Fraser',   2500, 240, null),
    ('Casey Dubois',  2200,  90, 'Seasonal'),
    ('Wes Kowalski',  3300, 415, 'Commercial lead'),
    ('Diego Alvarez', 2600, 310, null),
    ('Ben Carter',    2300, 180, null),
    ('Zara Ahmed',    3000, 350, 'Enhancements lead'),
    ('Kevin O''Brien',2400, 120, null),
    ('Ella Novak',    2100,  40, 'Seasonal')
  ) as p(name, cents, days, notes);

  -- Taylor hasn't accepted yet; one more pending invite and one expired.
  -- The tokens are random and never stored, so these links can't be used.
  insert into public.organization_invitations (organization_id, email, role, member_id, token_hash, expires_at, created_at)
  values
    (v_org, 'taylor.brooks@example.com', 'worker', (v_m ->> 'Taylor Brooks')::uuid,
     encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), now() + interval '4 days', now() - interval '3 days'),
    (v_org, 'jamie.ortiz@example.com', 'dispatcher', null,
     encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), now() + interval '6 days', now() - interval '1 day'),
    (v_org, 'sam.lowe@example.com', 'worker', null,
     encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), now() - interval '2 days', now() - interval '9 days');

  ----------------------------------------------------------------------------
  -- Crews (through the crew builder's functions). The yard is in SE
  -- Calgary.
  ----------------------------------------------------------------------------

  insert into public.crews (organization_id, name, color, vehicle, default_start_location, default_start_time, max_work_minutes, created_at)
  values
    (v_org, 'Truck 1 - NW',         '#16a34a', 'F-250 #1 with plow',       'SRID=4326;POINT(-114.0420 51.0080)', '05:00', 540, now() - interval '400 days'),
    (v_org, 'Truck 2 - NE',         '#2563eb', 'F-250 #2 with plow',       'SRID=4326;POINT(-114.0420 51.0080)', '05:00', 540, now() - interval '400 days'),
    (v_org, 'Truck 3 - South',      '#9333ea', 'F-250 #3 with plow',       'SRID=4326;POINT(-114.0420 51.0080)', '05:00', 540, now() - interval '400 days'),
    (v_org, 'Truck 4 - Commercial', '#ea580c', 'F-550 dump with sander',   'SRID=4326;POINT(-114.0420 51.0080)', '04:30', 600, now() - interval '400 days'),
    (v_org, 'Enhancements',         '#db2777', 'Transit van + 16 ft trailer','SRID=4326;POINT(-114.0420 51.0080)', '07:30', 480, now() - interval '300 days');

  select jsonb_object_agg(name, id) into v_crews from public.crews where organization_id = v_org;

  for cr in
    select * from (values
      ('Truck 1 - NW',         v_lead1,         true),
      ('Truck 1 - NW',         'Riley Tran',    false),
      ('Truck 1 - NW',         'Sam Okafor',    false),
      ('Truck 2 - NE',         'Priya Nair',    true),
      ('Truck 2 - NE',         'Jordan Lee',    false),
      ('Truck 2 - NE',         'Mateo Silva',   false),
      ('Truck 3 - South',      'Hannah Berg',   true),
      ('Truck 3 - South',      'Liam Fraser',   false),
      ('Truck 3 - South',      'Casey Dubois',  false),
      ('Truck 4 - Commercial', 'Wes Kowalski',  true),
      ('Truck 4 - Commercial', 'Diego Alvarez', false),
      ('Truck 4 - Commercial', 'Ben Carter',    false),
      ('Enhancements',         'Zara Ahmed',    true),
      ('Enhancements',         'Kevin O''Brien',false)
    ) as t(crew, member, lead)
  loop
    perform public.move_crew_member(v_org, (v_m ->> cr.member)::uuid, (v_crews ->> cr.crew)::uuid);
    if cr.lead then
      perform public.set_crew_lead(v_org, (v_crews ->> cr.crew)::uuid, (v_m ->> cr.member)::uuid);
    end if;
  end loop;
  -- Ella Novak stays unassigned (the crew builder's bench).

  -- Extra logins: take over the made-up member with the same email, else
  -- join as a new member.
  update public.organization_members m
  set user_id = x.user_id, role = x.role
  from pg_temp.seed_extra_members() x
  where m.organization_id = v_org and m.user_id is null and m.email = x.email
    and not exists (select 1 from public.organization_members o
                    where o.organization_id = v_org and o.user_id = x.user_id);
  insert into public.organization_members (organization_id, user_id, role, display_name, email, color)
  select v_org, x.user_id, x.role, pg_temp.seed_user_name(x.user_id), x.email, '#64748b'
  from pg_temp.seed_extra_members() x
  where not exists (select 1 from public.organization_members o
                    where o.organization_id = v_org and o.user_id = x.user_id);

  ----------------------------------------------------------------------------
  -- Tax and service catalog
  ----------------------------------------------------------------------------

  insert into public.tax_rates (organization_id, name, percentage, registration_number)
  values (v_org, 'GST', 5, '123456789RT0001')
  returning id into v_gst;

  insert into public.services (organization_id, name, description, unit, default_price_cents,
                               default_duration_minutes, color, equipment, frequency,
                               season_start_month, season_end_month, precipitation_type,
                               precipitation_action, archived_at)
  select v_org, s.name, s.descr, s.unit::public.service_unit, s.price, s.minutes, s.color, s.equipment,
         s.frequency::public.service_frequency, s.m1, s.m2,
         s.ptype::public.service_precipitation_type, s.pact::public.service_precipitation_action,
         case when s.archived then now() - interval '200 days' end
  from (values
    ('Lawn mowing', 'Mow, trim edges and blow off hard surfaces. Clippings mulched.',
     'visit', 5500, 45, '#16a34a', '{Mower,String trimmer,Blower}'::text[], 'weekly',
     5::smallint, 10::smallint, 'rain', 'reschedule', false),
    ('Spring cleanup', 'Rake out winter debris, pick up gravel along the curb, first cut.',
     'monthly', 32500, 150, '#84cc16', '{Rake,Blower,Trailer}', 'one_time', 4, 5, 'none', 'none', false),
    ('Fall cleanup', 'Leaf removal from lawn and beds, final cut, haul away.',
     'monthly', 29500, 150, '#d97706', '{Blower,Mulching mower,Trailer}', 'one_time', 9, 11, 'none', 'none', false),
    ('Core aeration', 'Core aeration of the whole lawn. Mark sprinkler heads beforehand.',
     'visit', 8900, 45, '#22c55e', '{Aerator}', 'one_time', 4, 10, 'rain', 'reschedule', false),
    ('Hedge trimming', 'Shape and trim hedges and shrubs, clippings hauled away.',
     'hour', 6500, 60, '#15803d', '{Hedge trimmer,Ladder,Tarps}', 'one_time', 5, 9, 'rain', 'reschedule', false),
    ('Fertilizer program', 'Five granular applications with weed control.',
     'visit', 6900, 30, '#a3e635', '{Broadcast spreader}', 'monthly', 5, 9, 'rain', 'reschedule', false),
    ('Snow clearing', 'Driveway and walks cleared after 5 cm of snowfall.',
     'visit', 6500, 30, '#0ea5e9', '{Plow truck,Snow blower,Shovels}', 'weekly', 11, 3, 'snow', 'schedule', false),
    ('Sidewalk sanding', 'Sand and ice melt on walks and steps.',
     'bag', 2500, 15, '#38bdf8', '{Spreader,Ice melt}', 'one_time', 11, 3, 'snow', 'schedule', false),
    ('Mulch installation', 'Shredded cedar mulch, 3 inch depth, beds edged.',
     'yard', 9500, 60, '#92400e', '{Wheelbarrow,Trailer}', 'one_time', 5, 9, 'rain', 'reschedule', false),
    ('Sod installation', 'Grade, prep and lay Kentucky bluegrass sod.',
     'sqft', 250, 240, '#4d7c0f', '{Sod cutter,Roller,Trailer}', 'one_time', 5, 9, 'rain', 'reschedule', false),
    ('Gutter cleaning', 'Hand-clean gutters and flush downspouts.',
     'linear_ft', 150, 90, '#64748b', '{Ladder,Gutter scoop}', 'one_time', null, null, 'any', 'reschedule', false),
    ('Holiday lighting', 'Install, maintain and take down roofline lights.',
     'monthly', 45000, 180, '#e11d48', '{Ladder,Light clips}', 'one_time', 11, 1, 'none', 'none', false),
    ('Tree planting', 'Discontinued: now referred to a partner arborist.',
     'hour', 8500, 120, '#166534', '{Auger}', 'one_time', 5, 9, 'none', 'none', true)
  ) as s(name, descr, unit, price, minutes, color, equipment, frequency, m1, m2, ptype, pact, archived);

  insert into public.service_default_taxes (organization_id, service_id, tax_rate_id)
  select v_org, id, v_gst from public.services where organization_id = v_org;

  ----------------------------------------------------------------------------
  -- Service areas: a Calgary region in four quadrants (NW, NE, and the two
  -- south quadrants for Truck 3), a downtown core that wins over NW and NE
  -- (Saturdays go to Truck 1), and an unassigned area at the south edge.
  -- Created before the properties so the trigger assigns them.
  ----------------------------------------------------------------------------

  insert into public.service_regions (organization_id, name, center, bbox, source)
  values (v_org, 'Calgary', 'SRID=4326;POINT(-114.0719 51.0447)',
          extensions.st_makeenvelope(-114.32, 50.84, -113.86, 51.21, 4326), 'manual')
  returning id into v_region;

  insert into public.service_areas (organization_id, crew_id, region_id, name, color, priority, boundary) values
    (v_org, (v_crews ->> 'Truck 1 - NW')::uuid,    v_region, 'NW Calgary', '#16a34a', 0,
     extensions.st_multi(extensions.st_makeenvelope(-114.31, 51.056, -114.066, 51.20, 4326))),
    (v_org, (v_crews ->> 'Truck 2 - NE')::uuid,    v_region, 'NE Calgary', '#2563eb', 0,
     extensions.st_multi(extensions.st_makeenvelope(-114.064, 51.056, -113.87, 51.20, 4326))),
    (v_org, (v_crews ->> 'Truck 3 - South')::uuid, v_region, 'SW Calgary', '#9333ea', 0,
     extensions.st_multi(extensions.st_makeenvelope(-114.31, 50.876, -114.066, 51.054, 4326))),
    (v_org, (v_crews ->> 'Truck 3 - South')::uuid, v_region, 'SE Calgary', '#7c3aed', 0,
     extensions.st_multi(extensions.st_makeenvelope(-114.064, 50.876, -113.87, 51.054, 4326))),
    (v_org, null, v_region, 'Far south (unassigned)', '#9ca3af', 0,
     extensions.st_multi(extensions.st_makeenvelope(-114.20, 50.845, -113.90, 50.874, 4326)));
  insert into public.service_areas (organization_id, crew_id, region_id, name, color, priority, boundary)
  values (v_org, (v_crews ->> 'Truck 2 - NE')::uuid, v_region, 'Downtown core', '#ca8a04', 10,
          extensions.st_multi(extensions.st_makeenvelope(-114.10, 51.03, -114.03, 51.07, 4326)))
  returning id into v_downtown;
  insert into public.service_area_rotations (organization_id, service_area_id, weekday, crew_id)
  values (v_org, v_downtown, 6, (v_crews ->> 'Truck 1 - NW')::uuid);

  ----------------------------------------------------------------------------
  -- Clients. 96 households (names from the lists above, each pair used
  -- once), 18 companies, and one household in the unassigned area.
  -- Leads are recent; long-time clients go back over a year.
  ----------------------------------------------------------------------------

  insert into public.clients (organization_id, kind, status, display_name, first_name, last_name,
                              email, phone, lead_source, tags, notes, tax_exempt, archived_at, created_at)
  select v_org, 'individual', x.status::public.client_status, x.fn || ' ' || x.ln, x.fn, x.ln,
         lower(replace(x.fn || '.' || x.ln, '''', '')) || '@example.com',
         '(' || (array['403', '587', '825', '403'])[1 + i % 4] || ') 555-' || lpad((100 + (i * 37) % 100)::text, 4, '0'),
         sources[1 + i % cardinality(sources)],
         case when x.status = 'lead' then '{residential}'::text[] else '{residential}'::text[] end,
         case i % 23 when 3 then 'Prefers a text the evening before.'
                     when 7 then 'Pays by e-transfer.'
                     when 11 then 'Gate code changes monthly; check the property notes.'
                     when 15 then 'Large dog in the back yard; call first.'
                     when 19 then 'Works nights. Please no visits before 9 if we can avoid it.' end,
         false,
         case when x.status = 'inactive' and i % 26 = 0 then now() - interval '75 days' end,
         case when x.status = 'lead' then now() - (2 + i % 40) * interval '1 day'
              when i % 10 = 0 then now() - (25 + i % 30) * interval '1 day'
              else now() - (120 + (i * 53) % 900) * interval '1 day' end
  from generate_series(1, 96) as i
  cross join lateral (
    select first_names[1 + (i * 7) % 60] as fn,
           last_names[1 + (i * 13 + i / 60) % 60] as ln,
           case when i % 9 = 0 then 'lead' when i % 13 = 0 then 'inactive' else 'active' end as status
  ) x;

  insert into public.clients (organization_id, kind, status, display_name, company_name, email, phone,
                              billing_address_line1, billing_city, billing_region, billing_postal_code, billing_country,
                              lead_source, tags, notes, tax_exempt, archived_at, created_at)
  select v_org, 'company', c.status::public.client_status, c.name, c.legal, c.email, c.phone,
         c.address, 'Calgary', 'AB', c.postal, 'CA', c.source, c.tags, c.notes, c.exempt,
         case when c.archived then now() - interval '90 days' end,
         now() - c.age * interval '1 day'
  from (values
    ('Tuscany Ridge HOA', 'Tuscany Ridge Homeowners Association', 'board@tuscanyridgehoa.example.com', '(403) 555-0150', 'active', 'PO Box 63021 Stn Tuscany', 'T3L 2Y1', 'Referral', '{commercial,hoa}'::text[], 'Invoices go to the property manager. Net 15.', false, false, 600),
    ('Aspen Woods Dental', 'Aspen Woods Dental Centre Ltd.', 'office@aspenwoodsdental.example.com', '(403) 555-0151', 'active', '8 Aspen Stone Blvd SW', 'T3H 0K3', 'Website', '{commercial,medical}', 'Clear the front walk before 7:30. Patients use the ramp.', false, false, 520),
    ('Crowfoot Business Centre', 'Crowfoot Business Centre Inc.', 'facilities@crowfootbc.example.com', '(587) 555-0152', 'active', '600 Crowfoot Cres NW', 'T3G 0B4', 'Cold call', '{commercial}', 'Three buildings; the site lead meets the crew at Building A.', false, false, 480),
    ('Bowness Community Association', 'Bowness Community Association', 'info@bownessca.example.com', '(403) 555-0153', 'active', '7904 43 Ave NW', 'T3B 4P9', 'Referral', '{commercial,non-profit}', 'Registered non-profit: tax exempt.', true, false, 590),
    ('Mahogany Lake Residents Association', 'Mahogany Lake Residents Association', 'manager@mahoganylake.example.com', '(403) 555-0154', 'active', '19575 Main St SE', 'T3M 0T9', 'Home show', '{commercial,hoa}', 'Two sites: the beach club and the west entrance.', false, false, 560),
    ('Saddletowne Plaza', 'Saddletowne Plaza Holdings Ltd.', 'manager@saddletowne.example.com', '(587) 555-0155', 'active', '4310 104 Ave NE', 'T3N 1R7', 'Cold call', '{commercial,retail}', null, false, false, 450),
    ('Bridgeland Lofts Condo Corp', 'Condominium Corporation No. 0711234', 'board@bridgelandlofts.example.com', '(403) 555-0156', 'active', '1010 1 Ave NE', 'T2E 7W4', 'Website', '{commercial,condo}', 'Fob for the parkade is in the lockbox; code on the property.', false, false, 410),
    ('Kensington Village Medical', 'Kensington Village Medical Clinic', 'admin@kvmedical.example.com', '(403) 555-0157', 'active', '1120 Kensington Rd NW', 'T2N 3P5', 'Referral', '{commercial,medical}', null, false, false, 380),
    ('Inglewood Brewing Co.', 'Inglewood Brewing Company Ltd.', 'hello@inglewoodbrewing.example.com', '(587) 555-0158', 'active', '1301 9 Ave SE', 'T2G 0T3', 'Walk-in', '{commercial,retail}', 'Patio season May to September; keep the patio swept.', false, false, 300),
    ('Southcentre Office Park', 'Southcentre Office Park Inc.', 'ops@southcentreop.example.com', '(403) 555-0159', 'active', '10201 Southport Rd SW', 'T2W 4X9', 'Cold call', '{commercial}', null, false, false, 500),
    ('Cranston Seniors Residence', 'Cranston Seniors Living Ltd.', 'maintenance@cranstonseniors.example.com', '(403) 555-0160', 'active', '10 Cranston Ave SE', 'T3M 0S9', 'Referral', '{commercial,seniors}', 'Walks must be sanded by 7am for residents.', false, false, 440),
    ('Evergreen Montessori School', 'Evergreen Montessori Society', 'office@evergreenmontessori.example.com', '(587) 555-0161', 'active', '2 Everridge Dr SW', 'T2Y 4Y5', 'Facebook', '{commercial,non-profit}', 'Registered charity: tax exempt.', true, false, 350),
    ('Panorama Hills Church', 'Panorama Hills Community Church', 'office@phchurch.example.com', '(403) 555-0162', 'active', '1 Panatella Blvd NW', 'T3K 0A6', 'Referral', '{commercial}', null, false, false, 330),
    ('Skyview Storage', 'Skyview Self Storage Ltd.', 'manager@skyviewstorage.example.com', '(587) 555-0163', 'lead', '50 Skyview Ranch Rd NE', 'T3N 0P2', 'Website', '{commercial}', null, false, false, 6),
    ('Altadore Animal Hospital', 'Altadore Animal Hospital PC', 'frontdesk@altadorevet.example.com', '(403) 555-0164', 'lead', '4505 16 St SW', 'T2T 4J1', 'Google', '{commercial,medical}', null, false, false, 9),
    ('Marda Loop Bistro', 'Marda Loop Bistro Inc.', 'manager@mardaloopbistro.example.com', '(403) 555-0165', 'inactive', '2008 33 Ave SW', 'T2T 1Z6', 'Walk-in', '{commercial}', 'Closed; archived.', false, true, 620),
    ('Cityscape Auto Body', 'Cityscape Auto Body Ltd.', 'shop@cityscapeauto.example.com', '(587) 555-0166', 'inactive', '30 Cityscape Ave NE', 'T3N 0P8', 'Cold call', '{commercial}', 'Went with another contractor last winter.', false, false, 540),
    ('Bow River Property Group', 'Bow River Property Group Inc.', 'ops@bowriverpg.example.com', '(403) 555-0167', 'active', '400 4 Ave SW', 'T2P 0J4', 'Referral', '{commercial}', 'Portfolio client: properties across the city and one in Cochrane.', false, false, 470)
  ) as c(name, legal, email, phone, status, address, postal, source, tags, notes, exempt, archived, age);

  insert into public.client_contacts (organization_id, client_id, name, role, email, phone, is_primary, receives_invoices)
  select v_org, c.id, t.name, t.role, t.email, t.phone, t.is_primary, t.invoices
  from (values
    ('Tuscany Ridge HOA',                   'Pat Chen',      'Property manager',      'pat.chen@example.com',      '(403) 555-0170', true,  true),
    ('Tuscany Ridge HOA',                   'Lee Morgan',    'Board treasurer',       'lee.morgan@example.com',    '(403) 555-0171', false, true),
    ('Aspen Woods Dental',                  'Dr. Amy Ross',  'Owner',                 'amy.ross@example.com',      '(403) 555-0172', false, false),
    ('Aspen Woods Dental',                  'Kim Park',      'Office manager',        'kim.park@example.com',      '(403) 555-0173', true,  true),
    ('Crowfoot Business Centre',            'Raj Malhotra',  'Facilities manager',    'raj.malhotra@example.com',  '(587) 555-0174', true,  true),
    ('Bowness Community Association',       'Sue Anders',    'Volunteer coordinator', 'sue.anders@example.com',    '(403) 555-0175', true,  false),
    ('Bowness Community Association',       'Tom Bell',      'Treasurer',             'tom.bell@example.com',      '(403) 555-0176', false, true),
    ('Mahogany Lake Residents Association', 'Ian Holt',      'General manager',       'ian.holt@example.com',      '(403) 555-0177', true,  true),
    ('Saddletowne Plaza',                   'Gurpreet Bains','Property manager',      'gurpreet.bains@example.com','(587) 555-0178', true,  true),
    ('Bridgeland Lofts Condo Corp',         'Nina Volkov',   'Board president',       'nina.volkov@example.com',   '(403) 555-0179', true,  true),
    ('Cranston Seniors Residence',          'Paul Ferreira', 'Maintenance lead',      'paul.ferreira@example.com', '(403) 555-0180', true,  false),
    ('Cranston Seniors Residence',          'Joan Avery',    'Accounts payable',      'joan.avery@example.com',    '(403) 555-0181', false, true),
    ('Bow River Property Group',            'Marcus Hale',   'Operations',            'marcus.hale@example.com',   '(403) 555-0182', true,  true),
    ('Bow River Property Group',            'Accounts',      'Accounts payable',      'ap@bowriverpg.example.com', '(403) 555-0183', false, true)
  ) as t(client, name, role, email, phone, is_primary, invoices)
  join public.clients c on c.organization_id = v_org and c.display_name = t.client;

  -- A household in the unassigned area (the dispatcher has to place it).
  insert into public.clients (organization_id, kind, status, display_name, first_name, last_name, email, phone,
                              lead_source, tags, created_at)
  values (v_org, 'individual', 'lead', 'Wendy Albrecht', 'Wendy', 'Albrecht', 'wendy.albrecht@example.com',
          '(403) 555-0184', 'Google', '{residential}', now() - interval '4 days')
  returning id into v_client;
  insert into public.properties (organization_id, client_id, address_line1, city, region, postal_code,
                                 location, geocoded_at, geocode_source)
  values (v_org, v_client, '88 Legacy Glen Pl SE', 'Calgary', 'AB', 'T2X 2C1',
          'SRID=4326;POINT(-114.0400 50.8600)', now(), 'manual');

  ----------------------------------------------------------------------------
  -- Properties: one per household (a few with a rental too), and the
  -- companies' sites. Located near their neighbourhood's centre.
  ----------------------------------------------------------------------------

  insert into public.properties (organization_id, client_id, name, address_line1, city, region, postal_code,
                                 location, geocoded_at, geocode_source, lot_size_sqft, access_notes, archived_at)
  select v_org, c.id, p.name, a.line1, 'Calgary', 'AB', a.postal,
         extensions.st_setsrid(extensions.st_makepoint(a.lon, a.lat), 4326)::extensions.geography,
         now(), 'manual', 3600 + pg_temp.seed_hash(c.display_name) % 4400,
         case pg_temp.seed_hash(c.display_name) % 7 when 0 then 'Side gate, no dog'
                                                     when 1 then 'Back lane access'
                                                     when 3 then 'Side gate code 4410' end,
         c.archived_at
  from public.clients c
  cross join lateral (
    select null::text as name, (select hood from pg_temp.seed_hoods() offset pg_temp.seed_hash(c.display_name) % 30 limit 1) as hood
    union all
    select 'Rental', (select hood from pg_temp.seed_hoods() offset pg_temp.seed_hash(c.display_name || 'r') % 30 limit 1)
    where pg_temp.seed_hash(c.display_name) % 19 = 4
  ) p
  cross join lateral pg_temp.seed_address(p.hood, c.display_name || coalesce(p.name, '')) a
  where c.organization_id = v_org and c.kind = 'individual' and c.display_name <> 'Wendy Albrecht';

  insert into public.properties (organization_id, client_id, name, address_line1, city, region, postal_code,
                                 location, geocoded_at, geocode_source, lot_size_sqft, access_notes, archived_at)
  select v_org, c.id, p.name, a.line1, 'Calgary', 'AB', a.postal,
         extensions.st_setsrid(extensions.st_makepoint(a.lon, a.lat), 4326)::extensions.geography,
         now(), 'manual', p.lot, p.access, c.archived_at
  from (values
    ('Tuscany Ridge HOA',                   'Common green',     'Tuscany',        40000, 'Irrigation boxes along the north path'),
    ('Tuscany Ridge HOA',                   'North entrance',   'Tuscany',        12000, null),
    ('Aspen Woods Dental',                  null,               'Aspen Woods',    15000, 'Clear the ramp first'),
    ('Crowfoot Business Centre',            'Buildings A-C',    'Royal Oak',      60000, 'Check in with security at Building A'),
    ('Bowness Community Association',       'Hall and rink',    'Bowness',        22000, null),
    ('Mahogany Lake Residents Association', 'Beach club',       'Mahogany',       35000, null),
    ('Mahogany Lake Residents Association', 'West entrance',    'Mahogany',       14000, null),
    ('Saddletowne Plaza',                   'Front lot',        'Saddle Ridge',   80000, 'Plow toward the east berm'),
    ('Bridgeland Lofts Condo Corp',         null,               'Bridgeland',     18000, 'Parkade fob in the lockbox, code 2207'),
    ('Kensington Village Medical',          null,               'Kensington',     9000,  null),
    ('Inglewood Brewing Co.',               'Patio and lot',    'Inglewood',      11000, null),
    ('Southcentre Office Park',             null,               'Lake Bonavista', 55000, null),
    ('Cranston Seniors Residence',          null,               'Cranston',       30000, 'Residents walk early; sand by 7am'),
    ('Evergreen Montessori School',         null,               'Evergreen',      25000, 'Drop-off loop busy 8:00-8:45'),
    ('Panorama Hills Church',               null,               'Panorama Hills', 32000, null),
    ('Skyview Storage',                     null,               'Skyview Ranch',  45000, null),
    ('Altadore Animal Hospital',            null,               'Altadore',       8000,  null),
    ('Marda Loop Bistro',                   null,               'Altadore',       2000,  null),
    ('Cityscape Auto Body',                 null,               'Cityscape',      9000,  null),
    ('Bow River Property Group',            'Crescent Heights', 'Renfrew',        16000, null),
    ('Bow River Property Group',            'Mount Royal',      'Mount Royal',    12000, null)
  ) as p(client, name, hood, lot, access)
  join public.clients c on c.organization_id = v_org and c.display_name = p.client
  cross join lateral pg_temp.seed_address(p.hood, p.client || coalesce(p.name, '')) a;

  -- Bow River's other sites cover the service-area edge cases: one outside
  -- every area (Cochrane) and one not geocoded yet.
  select id into v_client from public.clients where organization_id = v_org and display_name = 'Bow River Property Group';
  insert into public.properties (organization_id, client_id, name, address_line1, city, region, postal_code,
                                 location, geocoded_at, geocode_source)
  values (v_org, v_client, 'Cochrane yard', '205 1 St W', 'Cochrane', 'AB', 'T4C 1A5',
          'SRID=4326;POINT(-114.4670 51.1890)', now(), 'manual');
  insert into public.properties (organization_id, client_id, name, address_line1, city, region, postal_code)
  values (v_org, v_client, 'Bridgeland', '920 McDougall Rd NE', 'Calgary', 'AB', 'T2E 7H9');

  perform set_config('request.jwt.claims', '', true);
  raise notice 'seeded % (%) 1/5: % members, % clients, % properties', v_slug, v_org,
    (select count(*) from public.organization_members where organization_id = v_org),
    (select count(*) from public.clients where organization_id = v_org),
    (select count(*) from public.properties where organization_id = v_org);
end;
$$;

------------------------------------------------------------------------------
-- absolute-demo 2/5: requests, quotes and quote conversations
--
-- flow:
--   none       stays submitted
--   reviewing  staff set reviewing, with an info_needed note
--   rejected   staff reject it (outside the service area)
--   scheduled  staff book it directly (a one-off job is made in 3/5)
--   draft      create_quote_draft + lines (request: reviewing)
--   sent       ... + send_quote_as (request: estimated)
--   revised    revision 1 sent, revision 2 copied, 10% off and sent;
--              revision 1 becomes expired
--   approved   ... + portal_token_accept_quote (request: approved)
--   converted  approved, then a job made from the quote (request: converted)
--   declined   ... + portal_token_decline_quote, then staff reject the request
-- who: 'lead:N' / 'active:N' is the Nth household with that status (by
-- name), 'co:Name' a company, null a new contact (name, neighbourhood).
------------------------------------------------------------------------------

do $$
declare
  v_org uuid := pg_temp.seed_act_as_owner('absolute-demo');
  v_today date := (now() at time zone 'America/Edmonton')::date;
  v_claims text := current_setting('request.jwt.claims', true);
  v_owner uuid;
  v_staff uuid;
  v_gst uuid;
  v_crew_default uuid;
  r record;
  v_client uuid;
  v_req uuid;
  v_q uuid;
  v_q2 uuid;
  v_hash text;
  v_token text;
  v_tok uuid;
  v_sent timestamptz;
  v_exempt boolean;
  v_prop uuid;
  v_job uuid;
  v_start date;
  sv public.services;
  v_freq text;
  i int := 0;
  msg jsonb;
begin
  if v_org is null then
    raise notice 'absolute-demo not found; run block 1/5 first';
    return;
  end if;
  if exists (select 1 from public.requests where organization_id = v_org) then
    raise notice 'absolute-demo already has requests; skipping 2/5';
    return;
  end if;
  v_owner := (v_claims::jsonb ->> 'sub')::uuid;
  -- Replies come from the admin when they have a login, else the owner.
  select coalesce((select user_id from public.organization_members
                   where organization_id = v_org and role = 'admin' and user_id is not null limit 1), v_owner)
  into v_staff;
  select id into v_gst from public.tax_rates where organization_id = v_org and name = 'GST';

  for r in
    select * from (values
      -- who,                                    new contact,                    hood,             service,              source,          hours, flow,        qty,  freq,       optional,        notes, info, extra
      (null::text,                               'Harjit Gill',                  'Evanston',       'Snow clearing',      'web_form',      3,     'none',      null::numeric, null::text, null::text, 'Corner lot with a long driveway. Can you start this week?', null::text, null::jsonb),
      ('active:3',                               null,                           null,             'Holiday lighting',   'client_portal', 6,     'none',      null, null, null, 'Can you add the front spruce to this year''s lights?', null, null),
      (null,                                     'Rina Patel (Northgate Pharmacy)','Panorama Hills','Sidewalk sanding',  'email',         20,    'none',      null, null, null, 'Front entrance and the accessible ramp. Needs to be done before we open at 9.', null, null),
      ('lead:1',                                 null,                           null,             'Hedge trimming',     'phone',         28,    'none',      null, null, null, 'About 40 ft of cotoneaster along the back fence. Spring is fine.', null, null),
      (null,                                     'Marcel Gagnon',                'Signal Hill',    'Lawn mowing',        'web_form',      40,    'none',      null, null, null, 'Booking early for next season. Weekly, front and back.', null, null),
      (null,                                     'Yuki Sato',                    'Auburn Bay',     'Spring cleanup',     'web_form',      52,    'none',      null, null, null, 'Lots of leaves left over from the fall.', null, null),
      ('active:11',                              null,                           null,             'Gutter cleaning',    'client_portal', 9,     'none',      null, null, null, 'Ice building up at the front downspout.', null, null),
      (null,                                     'Fernando Ruiz',                'Cityscape',      'Snow clearing',      'phone',         14,    'none',      null, null, null, 'Retired, asking about pricing for the rest of the season.', null, null),
      (null,                                     'Grace Kim (Royal Oak Dental)', 'Royal Oak',      'Sidewalk sanding',   'email',         33,    'none',      null, null, null, 'Parking lot entrance and the front walk.', null, null),
      ('co:Skyview Storage',                     null,                           null,             'Snow clearing',      'phone',         70,    'reviewing', null, null, null, 'Lot and the two access lanes.', 'Need a site map with the lanes marked. Asked the manager to email one.', null),
      ('lead:2',                                 null,                           null,             'Sod installation',   'email',         96,    'reviewing', null, null, null, 'Replace the dead strip along the driveway.', 'Waiting on photos and a rough square footage.', null),
      (null,                                     'Tessa Moreau',                 'Altadore',       'Mulch installation', 'web_form',      120,   'draft',     6,    null, 'Hedge trimming', 'Front beds, about 300 sq ft.', null, null),
      ('co:Altadore Animal Hospital',            null,                           null,             'Lawn mowing',        'phone',         140,   'draft',     2,    'weekly', null, 'Front lawn and the boulevard, starting next season.', null, null),
      ('lead:3',                                 null,                           null,             'Fertilizer program', 'web_form',      75,    'draft',     null, null, null, 'Dandelions everywhere. Would like the full program.', null, null),
      ('co:Aspen Woods Dental',                  null,                           null,             'Sidewalk sanding',   'email',         190,   'sent',      4,    'weekly', null, 'Front walk, ramp and the staff entrance.', null,
        '{"convo": [["customer", "Does the weekly price include the back staff entrance too?", 20], ["staff", "Yes. The back entrance and the ramp are both in the 4 bags per visit.", 22], ["customer", "Great, I''ll run it by Dr. Ross this week.", 30]]}'),
      ('active:20',                              null,                           null,             'Holiday lighting',   'phone',         230,   'sent',      null, null, null, 'Roofline and the two front trees.', null,
        '{"convo": [["customer", "Can we do warm white instead of multicolour?", 6], ["staff", "Absolutely, warm white is the same price. I''ve noted it for the crew.", 8]]}'),
      (null,                                     'Kyle Brandt',                  'Tuscany',        'Snow clearing',      'web_form',      260,   'sent',      null, 'weekly', null, 'Weekly please, driveway and walk.', null, null),
      ('co:Panorama Hills Church',               null,                           null,             'Snow clearing',      'email',         300,   'sent',      3,    'weekly', null, 'Main lot and the walks to both entrances.', null,
        '{"convo": [["customer", "Could the crew also clear before our Wednesday evening service?", 12], ["staff", "Yes. The quote covers three visits a week, and we can make Wednesday one of them.", 15]]}'),
      ('lead:4',                                 null,                           null,             'Lawn mowing',        'web_form',      330,   'sent',      null, 'weekly', null, 'Getting quotes for next season.', null, null),
      (null,                                     'Olga Ivanova',                 'McKenzie Towne', 'Gutter cleaning',    'phone',         360,   'sent',      140,  null, null, 'Two-storey. Gutters overflow at the back.', null, null),
      ('lead:5',                                 null,                           null,             'Spring cleanup',     'email',         400,   'sent',      null, null, 'Core aeration', 'First spring in the house; the yard needs a lot.', null, null),
      ('active:27',                              null,                           null,             'Hedge trimming',     'client_portal', 420,   'sent',      3,    null, null, 'The caragana along the side is getting tall.', null, null),
      ('co:Tuscany Ridge HOA',                   null,                           null,             'Spring cleanup',     'email',         500,   'revised',   2,    null, 'Core aeration', 'Both the common green and the north entrance.',
        null, '{"message2": "Revised with the multi-site discount we discussed."}'),
      ('co:Crowfoot Business Centre',            null,                           null,             'Lawn mowing',        'email',         560,   'revised',   3,    'weekly', null, 'Renewal for next season, all three buildings.',
        null, '{"message2": "Revised: 10% off for a two-season commitment."}'),
      ('active:31',                              null,                           null,             'Fertilizer program', 'web_form',      600,   'approved',  null, null, 'Core aeration', 'The lawn is thin in the back.', null, '{"select_optional": true}'),
      ('active:35',                              null,                           null,             'Sod installation',   'phone',         650,   'approved',  600,  null, null, 'Back yard, after the deck is finished in spring.', null,
        '{"convo": [["customer", "Is the grading included?", 10], ["staff", "Yes, grading and prep are in the per-square-foot price.", 11], ["customer", "Perfect, approving now.", 26]]}'),
      ('co:Mahogany Lake Residents Association', null,                           null,             'Lawn mowing',        'email',         700,   'approved',  4,    'weekly', null, 'Both sites for next season.', null, null),
      ('active:40',                              null,                           null,             'Lawn mowing',        'web_form',      720,   'approved',  null, 'biweekly', null, 'Every other week is plenty.', null, null),
      (null,                                     'Dev Mehta',                    'Saddle Ridge',   'Snow clearing',      'web_form',      800,   'converted', null, 'weekly', null, 'New build, driveway and walk.', null, null),
      ('active:44',                              null,                           null,             'Holiday lighting',   'phone',         850,   'converted', null, null, null, 'Same as last year, plus the garage.', null, null),
      ('co:Saddletowne Plaza',                   null,                           null,             'Sidewalk sanding',   'email',         900,   'converted', 6,    'weekly', null, 'Sidewalks along the storefronts.', null, null),
      (null,                                     'Hannah Schultz',               'Woodbine',       'Snow clearing',      'web_form',      950,   'converted', null, 'weekly', null, 'Driveway and the walk to the back gate.', null, null),
      ('active:48',                              null,                           null,             'Snow clearing',      'client_portal', 1000,  'converted', null, 'weekly', null, 'Adding snow clearing this winter.', null, null),
      ('co:Kensington Village Medical',          null,                           null,             'Holiday lighting',   'email',         1100,  'converted', null, null, null, 'Storefront and the two planters.', null, null),
      ('co:Cityscape Auto Body',                 null,                           null,             'Snow clearing',      'phone',         480,   'declined',  3,    'weekly', null, 'Lot and front walk.', null, '{"decline": "Went with a cheaper contractor."}'),
      ('lead:6',                                 null,                           null,             'Lawn mowing',        'web_form',      540,   'declined',  null, 'weekly', null, 'Weekly for next season.', null, '{"decline": "Decided to do it ourselves this year."}'),
      (null,                                     'Mark Ellison',                 'Bowness',        'Holiday lighting',   'phone',         610,   'declined',  null, null, null, 'Roofline only.', null, '{"decline": "Over budget this year."}'),
      (null,                                     'Jen Tremblay',                 'Airdrie',        'Snow clearing',      'web_form',      170,   'rejected',  null, null, null, 'Weekly, driveway and walk.', 'Outside our service area (Airdrie).', null),
      (null,                                     'Brett Olsen',                  'Okotoks',        'Lawn mowing',        'email',         210,   'rejected',  null, null, null, 'Acreage, about 2 acres of lawn.', 'Outside our service area (Okotoks).', null),
      ('active:52',                              null,                           null,             'Gutter cleaning',    'email',         150,   'scheduled', null, null, null, 'Two-storey, about 160 ft of gutter.', null, null)
    ) as t(who, new_name, hood, service, source, hours, flow, qty, freq, optional, notes, info, extra)
  loop
    i := i + 1;
    select * into sv from public.services where organization_id = v_org and name = r.service;

    v_client := case
      when r.who like 'co:%' then
        (select id from public.clients where organization_id = v_org and display_name = substr(r.who, 4))
      when r.who is not null then
        (select id from public.clients
         where organization_id = v_org and kind = 'individual' and status::text = split_part(r.who, ':', 1)
           and display_name <> 'Wendy Albrecht'
         order by display_name offset split_part(r.who, ':', 2)::int - 1 limit 1)
    end;

    insert into public.requests (organization_id, client_id, service_id, contact_name, contact_email, contact_phone,
                                 address, notes, info_needed, source, submitted_at, created_at)
    select v_org, v_client, sv.id,
           coalesce(c.display_name, r.new_name),
           coalesce(c.email, lower(replace(split_part(r.new_name, ' (', 1), ' ', '.')) || '@example.com'),
           coalesce(c.phone, '(587) 555-' || lpad((140 + i)::text, 4, '0')),
           coalesce(p.address_line1 || ', ' || p.city || ', ' || p.region,
                    a.line1 || ', Calgary, AB',
                    (100 + i * 7) || ' Main St, ' || r.hood || ', AB'),
           r.notes,
           case when r.flow in ('reviewing', 'rejected') then r.info end,
           r.source::public.request_source,
           now() - r.hours * interval '1 hour', now() - r.hours * interval '1 hour'
    from (select 1) one
    left join public.clients c on c.organization_id = v_org and c.id = v_client
    left join lateral (
      select * from public.properties pp
      where pp.organization_id = v_org and pp.client_id = v_client
      order by pp.created_at, pp.id limit 1
    ) p on true
    left join lateral pg_temp.seed_address(r.hood, r.new_name) a on true
    returning id into v_req;

    if r.flow in ('reviewing', 'rejected', 'scheduled') then
      update public.requests set status = r.flow::public.request_status where id = v_req;
      continue;
    elsif r.flow = 'none' then
      continue;
    end if;

    -- A request from a new contact gets its client when the quote is
    -- approved (portal_token_accept_quote), so until then the quote has none.
    v_q := public.create_quote_draft(v_req);
    v_exempt := coalesce((select tax_exempt from public.clients where id = v_client), false);
    v_prop := (select id from public.properties
               where organization_id = v_org and client_id = v_client order by created_at, id limit 1);

    v_freq := coalesce(r.freq, sv.frequency::text);
    update public.quotes
    set property_id = v_prop,
        message = 'Thanks for reaching out! Pricing is below; let us know if you have any questions.',
        conditions = 'Price held for 30 days. GST extra unless exempt.',
        valid_until = (now() - r.hours * interval '1 hour')::date + 30 + case when r.flow in ('approved', 'converted') then 30 else 0 end,
        created_at = now() - (r.hours - 4) * interval '1 hour'
    where organization_id = v_org and id = v_q;

    insert into public.quote_line_items (organization_id, quote_id, service_id, position, description, quantity,
                                         unit_price_cents, is_optional, frequency, season_start_month, season_end_month)
    select v_org, v_q, s.id, l.pos, s.name, l.qty, s.default_price_cents, l.opt, l.freq::public.service_frequency,
           s.season_start_month, s.season_end_month
    from (values
      (sv.id, 1, coalesce(r.qty, 1), false, v_freq),
      ((select id from public.services where organization_id = v_org and name = r.optional), 2, 1, true, 'one_time')
    ) as l(service_id, pos, qty, opt, freq)
    join public.services s on s.organization_id = v_org and s.id = l.service_id;

    -- Tax needs a client (a new contact's quote has none until approval).
    if v_client is not null and not v_exempt then
      insert into public.quote_line_item_taxes (organization_id, line_item_id, tax_rate_id)
      select v_org, id, v_gst from public.quote_line_items where organization_id = v_org and quote_id = v_q;
    end if;

    if r.flow = 'draft' then
      continue;
    end if;

    v_sent := least(now() - interval '1 hour', now() - (r.hours - 22) * interval '1 hour');
    select s.token_id, s.token into v_tok, v_token from public.send_quote_as(v_org, v_q, v_owner, null) s;
    v_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
    perform public.record_quote_delivery(v_tok, 'sent', 'seed-' || v_tok, null);
    update public.quotes set sent_at = v_sent where organization_id = v_org and id = v_q;

    if r.flow = 'revised' then
      v_q2 := public.create_quote_draft(v_req, v_q);
      update public.quotes
      set message = r.extra ->> 'message2', valid_until = v_today + 30
      where organization_id = v_org and id = v_q2;
      update public.quote_line_items
      set unit_price_cents = round(unit_price_cents * 0.9)
      where organization_id = v_org and quote_id = v_q2;
      select s.token_id, s.token into v_tok, v_token from public.send_quote_as(v_org, v_q2, v_owner, null) s;
      v_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
      perform public.record_quote_delivery(v_tok, 'sent', 'seed-' || v_tok, null);
      update public.quotes set sent_at = v_sent + interval '3 days', created_at = v_sent + interval '3 days' - interval '2 hours'
      where organization_id = v_org and id = v_q2;
    elsif r.flow in ('approved', 'converted', 'declined') then
      -- The client acts through the emailed link: the service role calls
      -- these with no signed-in user.
      perform set_config('request.jwt.claims', '', true);
      if r.flow = 'declined' then
        perform public.portal_token_decline_quote(v_hash, r.extra ->> 'decline', null);
      else
        perform public.portal_token_accept_quote(v_hash, array(
          select id from public.quote_line_items
          where organization_id = v_org and quote_id = v_q and is_optional
            and coalesce((r.extra ->> 'select_optional')::boolean, false)), null, null, 'seed');
        update public.quotes set approved_at = v_sent + interval '1 day' + (i % 5) * interval '3 hours'
        where organization_id = v_org and id = v_q;
      end if;
      perform set_config('request.jwt.claims', v_claims, true);
      if r.flow = 'declined' then
        update public.requests set status = 'rejected' where id = v_req;
      end if;

      -- A client made on approval gets a property at the request's address.
      select client_id into v_client from public.quotes where organization_id = v_org and id = v_q;
      if v_client is not null then
        update public.clients set created_at = least(created_at, v_sent + interval '1 day')
        where organization_id = v_org and id = v_client;
        if not exists (select 1 from public.properties where organization_id = v_org and client_id = v_client) then
          insert into public.properties (organization_id, client_id, address_line1, city, region, postal_code,
                                         location, geocoded_at, geocode_source)
          select v_org, v_client, a.line1, 'Calgary', 'AB', a.postal,
                 extensions.st_setsrid(extensions.st_makepoint(a.lon, a.lat), 4326)::extensions.geography, now(), 'manual'
          from pg_temp.seed_address(r.hood, r.new_name) a;
        end if;
        v_prop := (select id from public.properties
                   where organization_id = v_org and client_id = v_client order by created_at, id limit 1);
      end if;
    end if;

    -- The conversation on the quote page, timed from when it was sent.
    if r.extra ? 'convo' then
      for msg in select value from jsonb_array_elements(r.extra -> 'convo')
      loop
        insert into public.quote_messages (organization_id, quote_id, body, sender_kind, staff_user_id,
                                           client_message_id, created_at, updated_at)
        values (v_org, v_q, msg ->> 1, msg ->> 0,
                case when msg ->> 0 = 'staff' then v_staff end, gen_random_uuid(),
                least(now() - interval '10 minutes', v_sent + (msg ->> 2)::int * interval '1 hour'),
                least(now() - interval '10 minutes', v_sent + (msg ->> 2)::int * interval '1 hour'));
      end loop;
    end if;

    if r.flow = 'converted' then
      -- Starts next Monday when the service is in season, else on the first
      -- Monday of its next season. The job takes the quote's lines (trigger).
      v_start := case
        when sv.season_start_month is null
          or extract(month from v_today)::int = any (array(
               select ((sv.season_start_month - 1 + k) % 12) + 1
               from generate_series(0, ((sv.season_end_month - sv.season_start_month + 12) % 12)) k))
        then v_today + (8 - extract(isodow from v_today)::int)
        else make_date(extract(year from v_today)::int
                       + case when sv.season_start_month <= extract(month from v_today)::int then 1 else 0 end,
                       sv.season_start_month, 1)
      end;
      v_start := v_start + ((8 - extract(isodow from v_start)::int) % 7);
      select coalesce(sa.crew_id, (select id from public.crews where organization_id = v_org and name = 'Truck 1 - NW'))
      into v_crew_default
      from public.properties p left join public.service_areas sa on sa.organization_id = p.organization_id and sa.id = p.service_area_id
      where p.organization_id = v_org and p.id = v_prop;
      if (select kind from public.clients where id = v_client) = 'company' then
        select id into v_crew_default from public.crews where organization_id = v_org and name = 'Truck 4 - Commercial';
      elsif sv.name = 'Holiday lighting' then
        select id into v_crew_default from public.crews where organization_id = v_org and name = 'Enhancements';
      end if;

      if v_freq = 'one_time' then
        insert into public.jobs (organization_id, client_id, property_id, quote_id, title, start_date,
                                 window_start, window_minutes, visit_duration_minutes, preferred_crew_id)
        values (v_org, v_client, v_prop, v_q, sv.name, v_start + (i % 4), time '09:00', 180,
                sv.default_duration_minutes, v_crew_default);
      else
        insert into public.jobs (organization_id, client_id, property_id, quote_id, kind, title, rrule, start_date,
                                 end_date, window_start, window_minutes, visit_duration_minutes, preferred_crew_id,
                                 billing_mode, billing_period)
        select v_org, v_client, v_prop, v_q, 'recurring', sv.name, 'FREQ=WEEKLY;BYDAY=' || (array['MO','TU','WE','TH','FR'])[1 + i % 5],
               v_start, seg.season_end, time '05:00', 180, sv.default_duration_minutes, v_crew_default,
               case when (select kind from public.clients where id = v_client) = 'company' then 'periodic' else 'per_visit' end::public.job_billing_mode,
               case when (select kind from public.clients where id = v_client) = 'company' then 'monthly'::public.billing_period end
        from (select * from pg_temp.seed_seasons(sv.season_start_month, sv.season_end_month, v_start, v_start)) seg
        returning id into v_job;
        continue when v_job is null;
        perform public.generate_visits(v_job,
          array(select d::date from generate_series(v_start, v_today + 56, interval '1 day') d
                where extract(isodow from d)::int = 1 + i % 5),
          v_today + 56);
      end if;
    end if;
  end loop;

  -- Two quotes made directly for clients (no request).
  for r in
    select c.id as client_id, x.service, x.qty, x.title
    from (values ('active:8', 'Hedge trimming', 3, 'Hedges front and back'),
                 ('co:Inglewood Brewing Co.', 'Mulch installation', 8, 'Patio planters refresh')) as x(who, service, qty, title)
    join lateral (
      select id from public.clients
      where organization_id = v_org
        and (case when x.who like 'co:%' then display_name = substr(x.who, 4)
                  else kind = 'individual' and status = 'active' and display_name <> 'Wendy Albrecht' end)
      order by display_name offset case when x.who like 'co:%' then 0 else split_part(x.who, ':', 2)::int - 1 end limit 1
    ) c on true
  loop
    insert into public.quotes (organization_id, client_id, property_id, title, message, valid_until)
    select v_org, r.client_id, p.id, r.title, 'Pricing for the work we talked about.', v_today + 30
    from public.properties p where p.organization_id = v_org and p.client_id = r.client_id
    order by p.created_at limit 1
    returning id into v_q;
    insert into public.quote_line_items (organization_id, quote_id, service_id, position, description, quantity,
                                         unit_price_cents, is_optional, frequency, season_start_month, season_end_month)
    select v_org, v_q, s.id, 1, s.name, r.qty, s.default_price_cents, false, 'one_time', s.season_start_month, s.season_end_month
    from public.services s where s.organization_id = v_org and s.name = r.service;
    if not (select tax_exempt from public.clients where id = r.client_id) then
      insert into public.quote_line_item_taxes (organization_id, line_item_id, tax_rate_id)
      select v_org, id, v_gst from public.quote_line_items where organization_id = v_org and quote_id = v_q;
    end if;
  end loop;

  -- Households bill to their home, as the app's own client form does
  -- (billingColumns in src/integrations/trpc/clients.ts): copy the first
  -- property's address to every individual that has none, including the
  -- clients created at quote approval above.
  update public.clients cl
  set billing_address_line1 = p.address_line1, billing_city = p.city, billing_region = p.region,
      billing_postal_code = p.postal_code, billing_country = 'CA'
  from (
    select distinct on (pp.client_id) pp.client_id, pp.address_line1, pp.city, pp.region, pp.postal_code
    from public.properties pp
    where pp.organization_id = v_org
    order by pp.client_id, pp.name nulls first, pp.created_at, pp.id
  ) p
  where cl.organization_id = v_org and cl.id = p.client_id and cl.kind = 'individual'
    and cl.billing_address_line1 is null;

  perform set_config('request.jwt.claims', '', true);
  raise notice 'seeded absolute-demo 2/5: % requests, % quotes, % quote messages',
    (select count(*) from public.requests where organization_id = v_org),
    (select count(*) from public.quotes where organization_id = v_org),
    (select count(*) from public.quote_messages where organization_id = v_org);
end;
$$;

------------------------------------------------------------------------------
-- absolute-demo 3/5: a year of work. Recurring programs per property
-- (lawn, snow, fertilizer), seasonal one-offs, today's extra calls, routes
-- for every crewed visit, and visit statuses (past done, today by the
-- clock).
------------------------------------------------------------------------------

do $$
declare
  v_org uuid := pg_temp.seed_act_as_owner('absolute-demo');
  v_tz constant text := 'America/Edmonton';
  v_today date := (now() at time zone 'America/Edmonton')::date;
  v_green boolean := extract(month from (now() at time zone 'America/Edmonton'))::int between 4 and 10;
  v_from date := (now() at time zone 'America/Edmonton')::date - 364;
  v_to date := (now() at time zone 'America/Edmonton')::date + 56;
  v_winter_to date;
  v_s jsonb;
  v_crews jsonb;
  v_gst uuid;
  c record;
  k record;
  seg record;
  h int;
  h2 int;
  v_crew uuid;
  v_co boolean;
  v_past boolean;
  v_start date;
  v_tax uuid;
  v_d date;
  v_n int;
  v_job uuid;
  notes constant text[] := array[
    'All done. Gate closed and latched behind us.',
    'Finished on schedule; clippings bagged and hauled away.',
    'Edged along the driveway and front walk.',
    'Client asked us to skip the back corner next time (new seed down).',
    'Noticed a broken sprinkler head by the side gate; left a note for the client.',
    'Took a little longer than planned: extra debris along the fence line.',
    'Dog was out in the yard, so we did the front first and came back.',
    'Client was home and happy with the work.'];
  snow_notes constant text[] := array[
    'Cleared and salted the front walk, steps and driveway apron.',
    'Driveway and walks cleared; sanded the steps.',
    'Heavy drifting at the side gate; cleared a path to the back door.',
    'Cleared to pavement. Windrow at the end of the driveway removed.'];
begin
  if v_org is null then
    raise notice 'absolute-demo not found; run block 1/5 first';
    return;
  end if;
  if exists (select 1 from public.routes where organization_id = v_org) then
    raise notice 'absolute-demo already has routes; skipping 3/5';
    return;
  end if;
  select jsonb_object_agg(name, id) into v_s from public.services where organization_id = v_org and archived_at is null;
  select jsonb_object_agg(name, id) into v_crews from public.crews where organization_id = v_org;
  select id into v_gst from public.tax_rates where organization_id = v_org and name = 'GST';

  ----------------------------------------------------------------------------
  -- Programs per property
  ----------------------------------------------------------------------------

  for c in
    select cl.id as client_id, cl.display_name, cl.kind, cl.status, cl.tax_exempt, cl.tags,
           (cl.created_at at time zone v_tz)::date as since,
           p.id as prop_id, coalesce(p.name, '') as prop_name,
           coalesce(sa.crew_id,
                    case when p.longitude < -114.065 and p.latitude > 51.055 then (v_crews ->> 'Truck 1 - NW')::uuid
                         when p.latitude > 51.055 then (v_crews ->> 'Truck 2 - NE')::uuid
                         else (v_crews ->> 'Truck 3 - South')::uuid end) as area_crew
    from public.clients cl
    join public.properties p on p.organization_id = cl.organization_id and p.client_id = cl.id
    left join public.service_areas sa on sa.organization_id = p.organization_id and sa.id = p.service_area_id
    where cl.organization_id = v_org and cl.status <> 'lead' and p.location is not null
    order by cl.display_name, p.created_at
  loop
    h := pg_temp.seed_hash(c.display_name || c.prop_name);
    v_co := c.kind = 'company';
    v_past := c.status = 'inactive';
    v_crew := case when v_co then (v_crews ->> 'Truck 4 - Commercial')::uuid else c.area_crew end;
    v_tax := case when c.tax_exempt then null else v_gst end;
    v_start := greatest(v_from, c.since);

    -- Lawn: every company, 4 in 5 households; weekly or every other week.
    if v_co or h % 5 <> 0 then
      perform pg_temp.seed_recurring(v_org, c.client_id, c.prop_id, (v_s ->> 'Lawn mowing')::uuid,
        case when not v_co and h % 3 = 0 then 'Biweekly lawn mowing' else 'Weekly lawn mowing' end
          || case when c.prop_name <> '' then ' - ' || c.prop_name else '' end,
        array[1 + h % 5], case when not v_co and h % 3 = 0 then 2 else 1 end, null,
        case when v_co then time '07:00' else time '08:00' end, 240,
        case when v_co then 90 + (h % 3) * 30 else 45 end,
        v_crew, v_co, case when v_co then 2 + h % 3 else 1 end, v_tax, v_start, v_to, v_today, v_past,
        case when h % 4 = 0 then 'Bag clippings on the first cut only.' end);
    end if;

    -- Clients whose winter work came from a quote (2/5) keep only the
    -- seasons before it.
    v_winter_to := case when exists (
        select 1 from public.jobs j where j.organization_id = v_org and j.client_id = c.client_id
          and j.quote_id is not null and j.title in ('Snow clearing', 'Sidewalk sanding'))
      then v_today - 150 else v_to end;

    -- Snow: every company (twice a week), most households.
    if v_co or h % 7 in (0, 2, 4, 5) then
      perform pg_temp.seed_recurring(v_org, c.client_id, c.prop_id, (v_s ->> 'Snow clearing')::uuid,
        'Snow clearing' || case when c.prop_name <> '' then ' - ' || c.prop_name else '' end,
        case when v_co then array[1 + h % 2, 4 + h % 2] else array[1 + (h / 7) % 5] end, 1, null,
        case when v_co then time '04:30' else time '05:00' end, 180,
        case when v_co then 60 + (h % 3) * 15 else 30 end,
        v_crew, v_co, case when v_co then 2 + h % 3 else 1 end, v_tax, v_start, v_winter_to, v_today, v_past,
        case when v_co then 'Clear and sand all walks before opening.' else 'Clear walks and steps; salt the front steps.' end);
    end if;

    -- Sidewalk sanding for companies, weekly.
    if v_co and h % 2 = 0 then
      perform pg_temp.seed_recurring(v_org, c.client_id, c.prop_id, (v_s ->> 'Sidewalk sanding')::uuid,
        'Sidewalk sanding' || case when c.prop_name <> '' then ' - ' || c.prop_name else '' end,
        array[3], 1, null, time '04:30', 180, 20, v_crew, true, 4 + h % 4, v_tax, v_start, v_winter_to, v_today, v_past, null);
    end if;

    -- Fertilizer program: a quarter of households and the HOAs, monthly.
    if (not v_co and h % 4 = 1) or 'hoa' = any (c.tags) then
      perform pg_temp.seed_recurring(v_org, c.client_id, c.prop_id, (v_s ->> 'Fertilizer program')::uuid,
        'Fertilizer program' || case when c.prop_name <> '' then ' - ' || c.prop_name else '' end,
        null, 1, 5 + h % 18, time '09:00', 240, 30,
        (v_crews ->> 'Enhancements')::uuid, v_co, case when v_co then 3 else 1 end, v_tax, v_start, v_to, v_today, v_past, null);
    end if;

    -- Seasonal one-offs.
    for k in
      select * from (values
        -- service,              title,                         key,                m1, m2, every, rem, qty base, qty step, price, window,      crew
        ('Spring cleanup',     'Spring cleanup',              'spring',           4,  5,  3,     0,   1,   0,  null::bigint, time '09:00', 'area'),
        ('Fall cleanup',       'Fall cleanup',                'fall',             10, 10, 3,     1,   1,   0,  null, time '09:00', 'area'),
        ('Core aeration',      'Core aeration',               'aeration',         9,  9,  6,     2,   1,   0,  null, time '10:00', 'area'),
        ('Hedge trimming',     'Hedge trimming',              'hedge',            6,  8,  8,     3,   2,   1,  null, time '10:00', 'Enhancements'),
        ('Gutter cleaning',    'Gutter cleaning',             'gutter',           10, 11, 7,     1,   120, 20, null, time '13:00', 'Enhancements'),
        ('Mulch installation', 'Mulch installation',          'mulch',            5,  6,  10,    4,   3,   1,  null, time '09:00', 'Enhancements'),
        ('Sod installation',   'Sod installation',            'sod',              6,  7,  23,    5,   400, 100, null, time '08:00', 'Enhancements'),
        ('Holiday lighting',   'Holiday lighting install',    'lights',           11, 11, 9,     2,   1,   0,  null, time '10:00', 'Enhancements'),
        ('Holiday lighting',   'Holiday lighting takedown',   'lights',           1,  1,  9,     2,   1,   0,  0,    time '10:00', 'Enhancements')
      ) as t(service, title, key, m1, m2, every, rem, qty, step, price, win, crew)
    loop
      h2 := pg_temp.seed_hash(c.display_name || c.prop_name || k.key);
      if h2 % k.every <> k.rem or (v_co and k.key in ('hedge', 'sod', 'gutter')) then
        continue;
      end if;
      for seg in select * from pg_temp.seed_seasons(k.m1, k.m2, v_start, v_to)
      loop
        v_d := seg.s + h2 % (seg.e - seg.s + 1);
        if extract(isodow from v_d) = 7 then
          v_d := v_d - 1;
        end if;
        if v_d < seg.s or (v_past and v_d >= v_today - 30) then
          continue;
        end if;
        perform pg_temp.seed_one_off(v_org, c.client_id, c.prop_id, (v_s ->> k.service)::uuid,
          k.title || case when c.prop_name <> '' then ' - ' || c.prop_name else '' end,
          v_d, k.win,
          case when k.key = 'hedge' then 60 * (k.qty + k.step * (h2 % 3))::int
               when k.key = 'lights' and k.title like '%takedown' then 90 end,
          case when k.crew = 'area' then case when v_co then (v_crews ->> 'Truck 4 - Commercial')::uuid else c.area_crew end
               else (v_crews ->> k.crew)::uuid end,
          k.qty + k.step * (h2 % 3), k.price,
          case when k.title like '%takedown' then 'Takedown and storage (included)' end,
          v_tax,
          case h2 % 5 when 0 then 'Text the client when the crew is on the way.'
                      when 1 then 'Use the side gate.' end);
      end loop;
    end loop;
  end loop;

  ----------------------------------------------------------------------------
  -- The request booked directly (status scheduled): gutters next week.
  ----------------------------------------------------------------------------

  for c in
    select r.client_id, p.id as prop_id, coalesce(sa.crew_id, (v_crews ->> 'Enhancements')::uuid) as crew
    from public.requests r
    join lateral (select * from public.properties pp where pp.organization_id = v_org and pp.client_id = r.client_id
                  order by pp.created_at limit 1) p on true
    left join public.service_areas sa on sa.organization_id = v_org and sa.id = p.service_area_id
    where r.organization_id = v_org and r.status = 'scheduled'
  loop
    perform pg_temp.seed_one_off(v_org, c.client_id, c.prop_id, (v_s ->> 'Gutter cleaning')::uuid, 'Gutter cleaning',
      v_today + 9, time '09:00', null, (v_crews ->> 'Enhancements')::uuid, 160, null, null, v_gst,
      'Booked from the request; two-storey ladder.');
  end loop;

  ----------------------------------------------------------------------------
  -- Today's extra calls for each crew (Truck 1 gets three, later in the day
  -- so its route still has work left), and five upcoming one-offs with no
  -- crew yet for the dispatcher to place.
  ----------------------------------------------------------------------------

  for c in
    select x.crew, x.n, x.win, cl.id as client_id, p.id as prop_id, x.service
    from (values
      ('Truck 1 - NW',         1, time '10:00', case when v_green then 'Core aeration' else 'Sidewalk sanding' end),
      ('Truck 1 - NW',         2, time '13:00', case when v_green then 'Hedge trimming' else 'Snow clearing' end),
      ('Truck 1 - NW',         3, time '15:30', case when v_green then 'Core aeration' else 'Sidewalk sanding' end),
      ('Truck 2 - NE',         1, time '11:00', case when v_green then 'Core aeration' else 'Sidewalk sanding' end),
      ('Truck 3 - South',      1, time '12:00', case when v_green then 'Core aeration' else 'Snow clearing' end),
      ('Truck 4 - Commercial', 1, time '14:00', case when v_green then 'Core aeration' else 'Sidewalk sanding' end),
      ('Enhancements',         1, time '13:30', case when v_green then 'Hedge trimming' else 'Gutter cleaning' end)
    ) as x(crew, n, win, service)
    join lateral (
      select pp.id, pp.client_id from public.properties pp
      join public.clients cc on cc.organization_id = pp.organization_id and cc.id = pp.client_id
      left join public.service_areas sa on sa.organization_id = pp.organization_id and sa.id = pp.service_area_id
      where pp.organization_id = v_org and cc.status = 'active' and pp.location is not null
        and (cc.kind = 'company') = (x.crew = 'Truck 4 - Commercial')
        and (x.crew in ('Truck 4 - Commercial', 'Enhancements') or sa.crew_id = (v_crews ->> x.crew)::uuid)
      order by pg_temp.seed_hash(cc.display_name || 'today') offset x.n - 1 limit 1
    ) p on true
    join public.clients cl on cl.id = p.client_id
  loop
    perform pg_temp.seed_one_off(v_org, c.client_id, c.prop_id, (v_s ->> c.service)::uuid,
      case c.service when 'Snow clearing' then 'Snow clearing (call-in)' else c.service end,
      v_today, c.win,
      case c.service when 'Hedge trimming' then 120 when 'Gutter cleaning' then 90 end,
      (v_crews ->> c.crew)::uuid,
      case c.service when 'Sidewalk sanding' then 3 when 'Hedge trimming' then 2 when 'Gutter cleaning' then 140 else 1 end,
      null, null, v_gst, 'Called in this morning.');
  end loop;

  v_n := 0;
  for c in
    select pp.id as prop_id, pp.client_id
    from public.properties pp
    join public.clients cc on cc.organization_id = pp.organization_id and cc.id = pp.client_id
    where pp.organization_id = v_org and cc.status = 'active' and cc.kind = 'individual' and pp.location is not null
    order by pg_temp.seed_hash(cc.display_name || 'unassigned') limit 5
  loop
    v_n := v_n + 1;
    perform pg_temp.seed_one_off(v_org, c.client_id, c.prop_id,
      (v_s ->> case when v_green then 'Core aeration' else 'Sidewalk sanding' end)::uuid,
      case when v_green then 'Core aeration' else 'Sidewalk sanding' end,
      v_today + 1 + v_n * 2, time '10:00', null, null, case when v_green then 1 else 2 end, null, null, v_gst, null);
  end loop;

  -- A callback with no date yet (the route builder's unscheduled list).
  insert into public.visits (organization_id, job_id, status, duration_minutes, instructions)
  select v_org, j.id, 'unscheduled', 30, 'Callback: missed the strip along the driveway.'
  from public.jobs j
  where j.organization_id = v_org and j.kind = 'recurring' and j.status = 'active'
  order by j.number limit 1;

  ----------------------------------------------------------------------------
  -- Routes: one per crew per day with work, every crewed visit a stop.
  -- Past routes completed, today's and the next six days' published, later
  -- ones drafts. Stops in window order (then west to east), each arriving at
  -- its window or after the previous stop plus 20 minutes of driving.
  ----------------------------------------------------------------------------

  -- Thousands of new rows and no statistics yet make for bad plans.
  analyze public.visits, public.jobs, public.properties;

  insert into public.routes (organization_id, crew_id, route_date)
  select distinct v_org, j.preferred_crew_id, v.scheduled_date
  from public.visits v
  join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
  where v.organization_id = v_org and v.scheduled_date is not null and j.preferred_crew_id is not null
    and v.status = 'scheduled';

  analyze public.routes;
  insert into public.route_stops (organization_id, route_id, visit_id, sequence, planned_arrival, planned_departure)
  select v_org, x.route_id, x.visit_id, x.seq,
         greatest(coalesce(x.window_start, x.base), x.base + make_interval(mins => x.before::int)),
         greatest(coalesce(x.window_start, x.base), x.base + make_interval(mins => x.before::int))
           + make_interval(mins => x.duration_minutes)
  from (
    select rt.id as route_id, v.id as visit_id, v.window_start, v.duration_minutes,
           least(rt.planned_start, min(v.window_start) over (partition by rt.id)) as base,
           row_number() over w as seq,
           coalesce(sum(v.duration_minutes + 20) over (w rows between unbounded preceding and 1 preceding), 0) as before
    from public.visits v
    join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
    join public.properties p on p.organization_id = v.organization_id and p.id = v.property_id
    join public.routes rt on rt.organization_id = v.organization_id and rt.crew_id = j.preferred_crew_id
                         and rt.route_date = v.scheduled_date
    where v.organization_id = v_org and v.status = 'scheduled'
    window w as (partition by rt.id order by v.window_start nulls last, p.longitude, v.id)
  ) x;

  ----------------------------------------------------------------------------
  -- Visit statuses
  ----------------------------------------------------------------------------

  analyze public.route_stops, public.route_members;

  -- Snow visits on days with no new snow were skipped (the same days across
  -- the city), lawn visits rained out now and then, and a few no-shows.
  update public.visits v
  set status = 'skipped',
      completion_notes = case when j.title like 'Snow%' or j.title like 'Sidewalk%'
                              then 'No new snow; nothing to clear.' else 'Rained out; client notified.' end
  from public.jobs j
  where v.organization_id = v_org and j.organization_id = v.organization_id and j.id = v.job_id
    and j.kind = 'recurring' and v.status = 'scheduled' and v.scheduled_date < v_today
    and ((j.title like 'Snow%' or j.title like 'Sidewalk%') and pg_temp.seed_hash(v.scheduled_date::text) % 3 = 0
      or j.title like '%lawn%' and pg_temp.seed_hash(v.scheduled_date::text || 'rain') % 13 = 0);

  update public.visits v
  set status = 'no_show', completion_notes = 'Gate locked and nobody home.'
  from public.jobs j
  where v.organization_id = v_org and j.organization_id = v.organization_id and j.id = v.job_id
    and j.kind = 'recurring' and v.status = 'scheduled' and v.scheduled_date < v_today - 3
    and pg_temp.seed_hash(v.job_id::text || v.scheduled_date) % 113 = 0;

  -- Past visits on a route are done; today's are done or in progress by the
  -- clock, from their planned arrival. Done by the crew lead.
  update public.visits v
  set status = (case when x.done then 'completed' else 'in_progress' end)::public.visit_status,
      actual_start = x.started,
      actual_end = case when x.done then x.started + make_interval(mins => v.duration_minutes + x.jitter) end,
      completed_by_member_id = case when x.done then x.lead end,
      completion_notes = case when x.done and pg_temp.seed_hash(v.id::text) % 3 = 0 then
                           case when x.snow then snow_notes[1 + pg_temp.seed_hash(v.id::text) % 4]
                                else notes[1 + pg_temp.seed_hash(v.id::text) % 8] end end
  from (
    select v2.id,
           rs.planned_arrival + make_interval(mins => pg_temp.seed_hash(v2.id::text) % 4 * 5) as started,
           (pg_temp.seed_hash(v2.id::text) % 3 - 1) * 5 as jitter,
           v2.scheduled_date < v_today
             or rs.planned_arrival + make_interval(mins => v2.duration_minutes + 15) <= now() as done,
           j.title like 'Snow%' or j.title like 'Sidewalk%' as snow,
           (select cm.member_id from public.crew_members cm
            where cm.organization_id = rt.organization_id and cm.crew_id = rt.crew_id
            order by cm.is_lead desc, cm.member_id limit 1) as lead
    from public.visits v2
    join public.jobs j on j.organization_id = v2.organization_id and j.id = v2.job_id
    join public.route_stops rs on rs.organization_id = v2.organization_id and rs.visit_id = v2.id
    join public.routes rt on rt.organization_id = rs.organization_id and rt.id = rs.route_id
    where v2.organization_id = v_org and v2.status = 'scheduled' and v2.scheduled_date <= v_today
      and (v2.scheduled_date < v_today or rs.planned_arrival <= now())
  ) x
  where v.organization_id = v_org and v.id = x.id;

  update public.jobs j set status = 'completed'
  where j.organization_id = v_org and j.kind = 'one_off' and j.status = 'active'
    and not exists (select 1 from public.visits v
                    where v.organization_id = j.organization_id and v.job_id = j.id
                      and v.status in ('scheduled', 'in_progress', 'unscheduled'));

  update public.routes rt
  set status = case
        when rt.route_date < v_today then 'completed'
        when rt.route_date = v_today and exists (
          select 1 from public.route_stops rs join public.visits v on v.organization_id = rs.organization_id and v.id = rs.visit_id
          where rs.organization_id = rt.organization_id and rs.route_id = rt.id and v.status in ('in_progress', 'completed'))
          then 'in_progress'
        when rt.route_date <= v_today + 6 then 'published'
        else 'draft' end::public.route_status,
      published_at = case when rt.route_date <= v_today + 6
                          then least(now(), (rt.route_date - 2 + time '16:00') at time zone v_tz) end
  where rt.organization_id = v_org;

  perform set_config('request.jwt.claims', '', true);
  raise notice 'seeded absolute-demo 3/5: % jobs, % visits (% completed), % routes, % stops',
    (select count(*) from public.jobs where organization_id = v_org),
    (select count(*) from public.visits where organization_id = v_org),
    (select count(*) from public.visits where organization_id = v_org and status = 'completed'),
    (select count(*) from public.routes where organization_id = v_org),
    (select count(*) from public.route_stops where organization_id = v_org);
end;
$$;

------------------------------------------------------------------------------
-- absolute-demo 4/5: invoices and payments. Recurring work is billed per
-- client per month after the month ends (companies with a billing period);
-- one-off jobs the day after. Older invoices are mostly paid; the last
-- month's are a mix of paid, part paid and open; a few clients pay late.
------------------------------------------------------------------------------

do $$
declare
  v_org uuid := pg_temp.seed_act_as_owner('absolute-demo');
  v_tz constant text := 'America/Edmonton';
  v_today date := (now() at time zone 'America/Edmonton')::date;
  v_month date := date_trunc('month', (now() at time zone 'America/Edmonton'))::date;
  r record;
  v_inv uuid;
  v_issue date;
  v_total bigint;
  v_h int;
  v_age int;
  v_paid date;
  v_late boolean;
  v_void uuid;
  v_visits uuid[];
  v_client uuid;
  methods_home constant public.payment_method[] := array['etransfer', 'card', 'etransfer', 'cash', 'etransfer']::public.payment_method[];
  methods_co constant public.payment_method[] := array['cheque', 'etransfer', 'cheque', 'card']::public.payment_method[];
begin
  if v_org is null then
    raise notice 'absolute-demo not found; run block 1/5 first';
    return;
  end if;
  if exists (select 1 from public.invoices where organization_id = v_org) then
    raise notice 'absolute-demo already has invoices; skipping 4/5';
    return;
  end if;
  analyze public.visits, public.jobs, public.clients;

  for r in
    -- Recurring: per client per ended month.
    select j.client_id, cl.kind, cl.display_name, date_trunc('month', v.scheduled_date)::date as m_start,
           array_agg(v.id order by v.scheduled_date) as ids, max(v.scheduled_date) as last_date, true as monthly
    from public.visits v
    join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
    join public.clients cl on cl.organization_id = j.organization_id and cl.id = j.client_id
    where v.organization_id = v_org and v.status = 'completed' and j.kind = 'recurring'
      and v.scheduled_date < v_month
    group by j.client_id, cl.kind, cl.display_name, date_trunc('month', v.scheduled_date)
    union all
    -- One-off: each job's visit, once it's a day old.
    select j.client_id, cl.kind, cl.display_name, null, array[v.id], v.scheduled_date, false
    from public.visits v
    join public.jobs j on j.organization_id = v.organization_id and j.id = v.job_id
    join public.clients cl on cl.organization_id = j.organization_id and cl.id = j.client_id
    where v.organization_id = v_org and v.status = 'completed' and j.kind = 'one_off'
      and v.scheduled_date <= v_today
      and exists (select 1 from public.job_line_items l where l.organization_id = j.organization_id
                  and l.job_id = j.id and l.unit_price_cents > 0)
    order by 6
  loop
    if r.monthly then
      v_inv := public.create_invoice_for_visits(r.client_id, r.ids,
        case when r.kind = 'company' then r.m_start end,
        case when r.kind = 'company' then (r.m_start + interval '1 month' - interval '1 day')::date end);
      v_issue := (r.m_start + interval '1 month')::date + 1;
    else
      v_inv := public.create_invoice_for_visits(r.client_id, r.ids);
      v_issue := r.last_date + 1;
    end if;

    v_h := pg_temp.seed_hash(v_inv::text);
    -- This week's one-offs: some still drafts.
    if not r.monthly and r.last_date >= v_today - 6 and (v_h % 3 = 0 or r.last_date = v_today) then
      continue;
    end if;
    v_issue := least(v_issue, v_today);
    update public.invoices
    set status = 'sent', issue_date = v_issue, due_date = v_issue + 15,
        sent_at = (v_issue + time '08:30') at time zone v_tz,
        message = case when r.monthly then 'Thanks for your business! This covers ' || to_char(r.m_start, 'FMMonth YYYY') || '.' end
    where organization_id = v_org and id = v_inv;

    select total_cents into v_total from public.invoices where organization_id = v_org and id = v_inv;
    v_age := v_today - v_issue;
    v_late := pg_temp.seed_hash(r.display_name || 'late') % 17 = 0;
    if v_total = 0 or v_age < 3 then
      continue;
    end if;
    -- Late payers leave the last two months open; everyone else pays most
    -- invoices within a few weeks.
    if v_late and v_age < 70 then
      if v_h % 3 = 0 then
        v_total := round(v_total * 0.5);
      else
        continue;
      end if;
    elsif v_age > 35 then
      if v_h % 40 = 0 then
        continue;
      end if;
    elsif v_age > 12 then
      if v_h % 10 = 9 then
        continue;
      elsif v_h % 10 = 8 then
        v_total := round(v_total * 0.5);
      end if;
    elsif v_h % 10 >= 4 then
      continue;
    end if;
    v_paid := least(v_today - 1, v_issue + 2 + v_h % greatest(1, least(v_age - 2, 21)));
    insert into public.payments (organization_id, invoice_id, client_id, method, amount_cents, received_at, reference)
    values (v_org, v_inv, r.client_id,
            case when r.kind = 'company' then methods_co[1 + v_h % 4] else methods_home[1 + v_h % 5] end,
            v_total, (v_paid + time '11:00' + (v_h % 360) * interval '1 minute') at time zone v_tz,
            case when r.kind = 'company' and methods_co[1 + v_h % 4] = 'cheque' then 'Cheque #' || (1000 + v_h % 9000)
                 when (case when r.kind = 'company' then methods_co[1 + v_h % 4] else methods_home[1 + v_h % 5] end) = 'etransfer'
                   then 'INTERAC ' || upper(substr(md5(v_inv::text), 1, 8)) end);
  end loop;

  -- One invoice voided (billed at last year's rate) and re-issued.
  select i.id, i.client_id into v_void, v_client from public.invoices i
  where i.organization_id = v_org and i.status = 'sent' and i.issue_date between v_today - 45 and v_today - 3
    and i.amount_paid_cents = 0
  order by i.number limit 1;
  if v_void is not null then
    v_visits := array(select visit_id from public.invoice_visits where organization_id = v_org and invoice_id = v_void);
    update public.invoices set status = 'void', void_reason = 'Billed at last year''s rate.' where id = v_void;
    v_inv := public.create_invoice_for_visits(v_client, v_visits);
    update public.invoices set status = 'sent', issue_date = v_today - 2, due_date = v_today + 13,
                               sent_at = (v_today - 2 + time '09:00') at time zone v_tz,
                               message = 'Corrected invoice; replaces the voided one.'
    where id = v_inv;
  end if;

  perform set_config('request.jwt.claims', '', true);
  raise notice 'seeded absolute-demo 4/5: % invoices (% paid, % open or part paid, % draft, % void), % payments',
    (select count(*) from public.invoices where organization_id = v_org),
    (select count(*) from public.invoices where organization_id = v_org and status = 'paid'),
    (select count(*) from public.invoices where organization_id = v_org and status in ('sent', 'partially_paid')),
    (select count(*) from public.invoices where organization_id = v_org and status = 'draft'),
    (select count(*) from public.invoices where organization_id = v_org and status = 'void'),
    (select count(*) from public.payments where organization_id = v_org);
end;
$$;

------------------------------------------------------------------------------
-- absolute-demo 5/5: team details. Working hours, time off, ratings,
-- certifications from the work each crew does, and jobs completed and hours
-- worked from the visits they finished.
------------------------------------------------------------------------------

do $$
declare
  v_org uuid := pg_temp.seed_act_as_owner('absolute-demo');
  v_today date := (now() at time zone 'America/Edmonton')::date;
  v_owner_member uuid;
  v_m jsonb;
begin
  if v_org is null then
    raise notice 'absolute-demo not found; run block 1/5 first';
    return;
  end if;
  if exists (select 1 from public.time_off where organization_id = v_org) then
    raise notice 'absolute-demo already has time off; skipping 5/5';
    return;
  end if;
  select id into v_owner_member from public.organization_members where organization_id = v_org and role = 'owner' limit 1;
  select jsonb_object_agg(display_name, id) into v_m from public.organization_members where organization_id = v_org;

  -- Working hours: crews start early for snow; office staff keep office
  -- hours; the seasonal worker is part time.
  update public.organization_members m
  set work_days = case when m.display_name in ('Casey Dubois', 'Ella Novak') then '{2,3,4}'::smallint[]
                       when m.role = 'worker' and pg_temp.seed_hash(m.display_name) % 3 = 0 then '{1,2,3,4,5,6}'
                       else '{1,2,3,4,5}' end,
      work_start = case when m.role = 'worker' then time '05:00' else time '08:00' end,
      work_end = case when m.role = 'worker' then time '15:00' else time '17:00' end
  where m.organization_id = v_org and m.status = 'active';

  insert into public.time_off (organization_id, member_id, kind, start_date, end_date, note, status,
                               requested_by_member_id, reviewed_by_member_id, reviewed_at, review_note, created_at)
  select v_org, (v_m ->> t.name)::uuid, t.kind::public.time_off_kind, v_today + t.s, v_today + t.e, t.note,
         t.status::public.time_off_status, (v_m ->> t.name)::uuid,
         case when t.status in ('approved', 'declined') then v_owner_member end,
         case when t.status in ('approved', 'declined') then now() - (t.age - 1) * interval '1 day' end,
         t.review, now() - t.age * interval '1 day'
  from (values
    ('Riley Tran',    'vacation', 14, 26, 'Family visit in Vancouver.', 'approved', null::text, 20),
    ('Jordan Lee',    'sick',     -1, -1, 'Flu.', 'approved', null, 1),
    ('Mateo Silva',   'personal',  4,  4, 'Moving apartments.', 'pending', null, 1),
    ('Liam Fraser',   'vacation', 40, 47, 'Ski trip.', 'pending', null, 2),
    ('Casey Dubois',  'vacation', 18, 22, 'Long weekend away.', 'declined', 'We''re short that week; can you take the week after?', 10),
    ('Diego Alvarez', 'personal', -30, -30, 'Kid''s school event.', 'approved', null, 40),
    ('Sam Okafor',    'vacation', 60, 66, null, 'cancelled', null, 15)
  ) as t(name, kind, s, e, note, status, review, age);

  -- Ratings between 3.8 and 5.0 for crew and dispatch.
  update public.organization_members
  set rating = 3.8 + (pg_temp.seed_hash(display_name || 'rating') % 13) / 10.0
  where organization_id = v_org and status = 'active' and role in ('worker', 'dispatcher');

  -- Certifications: the basics for every active worker, plus those their
  -- crew's work calls for.
  update public.organization_members m
  set certifications = array_remove(array[
        'Standard First Aid & CPR (Level C)',
        'WHMIS 2015',
        case when w.work ~ '(fertili|weed)' then 'Alberta Pesticide Applicator (Landscape)' end,
        case when w.work ~ '(snow|sanding)' then 'SIMA Snow & Ice Safety' end,
        case when w.work ~ '(holiday|gutter)' then 'Fall Protection (Working at Heights)' end,
        case when w.work ~ '(hedge|tree)' then 'Chainsaw & Pruning Safety' end,
        case when w.work ~ '(sod|mulch)' then 'Landscape Industry Certified Technician' end
      ], null)
  from (
    select mm.id, coalesce((
      select string_agg(distinct lower(j.title), ' | ')
      from public.crew_members cm
      join public.jobs j on j.organization_id = cm.organization_id and j.preferred_crew_id = cm.crew_id
      where cm.organization_id = mm.organization_id and cm.member_id = mm.id), '') as work
    from public.organization_members mm
    where mm.organization_id = v_org and mm.role = 'worker' and mm.status = 'active'
  ) w
  where m.organization_id = v_org and m.id = w.id;

  -- Jobs completed and hours worked: visits finished on routes they were on.
  update public.organization_members m
  set jobs_completed = x.n, hours_worked = round(x.hours, 1)
  from (
    select rm.member_id, count(*) as n,
           sum(extract(epoch from (v.actual_end - v.actual_start)) / 3600.0) as hours
    from public.route_members rm
    join public.route_stops rs on rs.organization_id = rm.organization_id and rs.route_id = rm.route_id
    join public.visits v on v.organization_id = rs.organization_id and v.id = rs.visit_id
    where rm.organization_id = v_org and v.status = 'completed'
    group by rm.member_id
  ) x
  where m.organization_id = v_org and m.id = x.member_id;

  raise notice 'seeded absolute-demo 5/5: % time off entries, % members with certifications',
    (select count(*) from public.time_off where organization_id = v_org),
    (select count(*) from public.organization_members where organization_id = v_org and cardinality(certifications) > 0);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

------------------------------------------------------------------------------
-- northside-demo: a small second tenant with the same owner, so the org
-- switcher has two demo orgs and nothing from one shows in the other.
------------------------------------------------------------------------------

do $$
declare
  v_slug constant text := 'northside-demo';
  v_owner uuid := pg_temp.seed_user('seed.owner_email');
  v_org uuid;
  v_today date := (now() at time zone 'America/Edmonton')::date;
  v_green boolean := extract(month from (now() at time zone 'America/Edmonton'))::int between 4 and 10;
  v_rec_name text;
  v_gst uuid;
  v_crew uuid;
  v_c jsonb;
  v_s jsonb;
  v_m jsonb;
  v_client uuid;
  v_req uuid;
  v_q uuid;
  v_job uuid;
  v_line uuid;
begin
  if exists (select 1 from public.organizations where slug = v_slug) then
    raise notice '% already exists; skipping (run supabase/seed/teardown.sql first to re-seed)', v_slug;
    return;
  end if;
  if v_owner is null then
    select id into v_owner from auth.users order by created_at, id limit 1;
  end if;
  if v_owner is null then
    raise notice 'no auth users yet; sign up first, then re-run the seed';
    return;
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_rec_name := case when v_green then 'Lawn mowing' else 'Snow clearing' end;

  insert into public.organizations (name, slug, timezone, email, phone, address_line1, city, region, postal_code)
  values ('Northside Snow & Yard (Demo)', v_slug, 'America/Edmonton', 'hello@northside-demo.example.com', '(587) 555-0300',
          '300 Country Hills Blvd NW', 'Calgary', 'AB', 'T3K 5J9')
  returning id into v_org;

  insert into public.organization_members (organization_id, user_id, role, display_name, email, color)
  select v_org, u.id, 'owner', pg_temp.seed_user_name(u.id), lower(u.email), '#7c3aed'
  from auth.users u where u.id = v_owner;
  insert into public.organization_members (organization_id, user_id, role, display_name, email, color)
  select distinct on (x.user_id) v_org, x.user_id, 'owner', pg_temp.seed_user_name(x.user_id), x.email, '#64748b'
  from pg_temp.seed_extra_members() x
  where x.role = 'owner' and x.user_id <> v_owner;
  insert into public.organization_members (organization_id, role, display_name, email, phone, color)
  values
    (v_org, 'worker', 'Kai Northcott', 'kai.northcott@example.com', '(587) 555-0301', '#0284c7'),
    (v_org, 'worker', 'Lena Halvorsen', 'lena.halvorsen@example.com', '(587) 555-0302', '#c026d3');
  select jsonb_object_agg(display_name, id) into v_m from public.organization_members where organization_id = v_org;

  insert into public.crews (organization_id, name, color, vehicle, default_start_location, default_start_time)
  values (v_org, 'Plow 1', '#0284c7', 'Ram 2500 with plow', 'SRID=4326;POINT(-114.0900 51.1600)', '06:00')
  returning id into v_crew;
  perform public.move_crew_member(v_org, (v_m ->> 'Kai Northcott')::uuid, v_crew);
  perform public.move_crew_member(v_org, (v_m ->> 'Lena Halvorsen')::uuid, v_crew);
  perform public.set_crew_lead(v_org, v_crew, (v_m ->> 'Kai Northcott')::uuid);

  insert into public.tax_rates (organization_id, name, percentage, registration_number)
  values (v_org, 'GST', 5, '987654321RT0001')
  returning id into v_gst;

  insert into public.services (organization_id, name, description, unit, default_price_cents, default_duration_minutes,
                               color, equipment, frequency, season_start_month, season_end_month,
                               precipitation_type, precipitation_action)
  values
    (v_org, 'Snow clearing', 'Residential driveway and walk, cleared after 5 cm.', 'visit', 5900, 25, '#0284c7',
     '{Plow truck,Shovels}', 'weekly', 11, 3, 'snow', 'schedule'),
    (v_org, 'Lawn mowing', 'Mow and trim, clippings mulched.', 'visit', 4900, 40, '#65a30d',
     '{Mower,String trimmer}', 'weekly', 5, 10, 'rain', 'reschedule'),
    (v_org, 'Fall cleanup', 'Leaves out of lawn and beds, hauled away.', 'monthly', 27500, 150, '#c2410c',
     '{Blower,Trailer}', 'one_time', 9, 11, 'none', 'none');
  insert into public.service_default_taxes (organization_id, service_id, tax_rate_id)
  select v_org, id, v_gst from public.services where organization_id = v_org;
  select jsonb_object_agg(name, id) into v_s from public.services where organization_id = v_org;

  insert into public.clients (organization_id, kind, status, display_name, first_name, last_name, company_name,
                              email, phone, lead_source, tags)
  values
    (v_org, 'company',    'active', 'Country Hills Plaza', null, null, 'Country Hills Plaza Holdings',
     'manager.chplaza@example.com', '(587) 555-0310', 'Cold call', '{commercial}'),
    (v_org, 'individual', 'active', 'Gwen Ishikawa', 'Gwen', 'Ishikawa', null,
     'gwen.ishikawa@example.com', '(587) 555-0311', 'Referral', '{residential}'),
    (v_org, 'individual', 'active', 'Ray Delorme', 'Ray', 'Delorme', null,
     'ray.delorme@example.com', '(587) 555-0312', 'Google', '{residential}'),
    (v_org, 'individual', 'lead', 'Tomasz Nowak', 'Tomasz', 'Nowak', null,
     'tomasz.nowak@example.com', '(587) 555-0313', 'Website', '{residential}');
  select jsonb_object_agg(display_name, id) into v_c from public.clients where organization_id = v_org;

  insert into public.properties (organization_id, client_id, name, address_line1, city, region, postal_code,
                                 location, geocoded_at, geocode_source)
  select v_org, (v_c ->> p.client)::uuid, p.name, p.address, 'Calgary', 'AB', p.postal,
         extensions.st_setsrid(extensions.st_makepoint(p.lon, p.lat), 4326)::extensions.geography, now(), 'manual'
  from (values
    ('Country Hills Plaza', 'Front lot', '500 Country Hills Blvd NE', 'T3K 4Y7', -114.0600, 51.1550),
    ('Gwen Ishikawa',       null,        '88 Harvest Oak Way NE',     'T3K 4K6', -114.0500, 51.1450),
    ('Ray Delorme',         null,        '120 Coventry Hills Dr NE',  'T3K 5J2', -114.0450, 51.1600),
    ('Tomasz Nowak',        null,        '34 Kincora Glen Rise NW',   'T3R 0B5', -114.1350, 51.1600)
  ) as p(client, name, address, postal, lon, lat);

  -- A recurring job with visits for the next eight weeks.
  v_client := (v_c ->> 'Gwen Ishikawa')::uuid;
  insert into public.jobs (organization_id, client_id, property_id, kind, title, rrule, start_date, window_start,
                           window_minutes, visit_duration_minutes, preferred_crew_id)
  select v_org, v_client, p.id, 'recurring', v_rec_name, 'FREQ=WEEKLY;BYDAY=MO,TH', v_today,
         case when v_green then time '09:00' else time '06:00' end, 180, 30, v_crew
  from public.properties p where p.organization_id = v_org and p.client_id = v_client
  returning id into v_job;
  insert into public.job_line_items (organization_id, job_id, service_id, position, description, unit_price_cents)
  values (v_org, v_job, (v_s ->> v_rec_name)::uuid, 1, v_rec_name, case when v_green then 4900 else 5900 end)
  returning id into v_line;
  insert into public.job_line_item_taxes (organization_id, line_item_id, tax_rate_id) values (v_org, v_line, v_gst);
  perform public.generate_visits(v_job,
    array(select d::date from generate_series(v_today, v_today + 55, interval '1 day') d
          where extract(isodow from d)::int in (1, 4)),
    v_today + 55);

  -- Requests: one new, one with a draft quote.
  insert into public.requests (organization_id, service_id, contact_name, contact_email, contact_phone, address, notes,
                               source, submitted_at)
  values (v_org, (v_s ->> v_rec_name)::uuid, 'Priscilla Dube', 'priscilla.dube@example.com', '(587) 555-0320',
          '15 Panamount Gdns NW, Calgary, AB', 'Corner lot near the school.', 'web_form', now() - interval '7 hours');

  v_client := (v_c ->> 'Ray Delorme')::uuid;
  insert into public.requests (organization_id, client_id, service_id, contact_name, contact_email, contact_phone,
                               address, notes, source, submitted_at)
  values (v_org, v_client, (v_s ->> 'Fall cleanup')::uuid, 'Ray Delorme', 'ray.delorme@example.com', '(587) 555-0312',
          '120 Coventry Hills Dr NE, Calgary, AB', 'Big elm out front.', 'phone', now() - interval '3 days')
  returning id into v_req;
  v_q := public.create_quote_draft(v_req);
  update public.quotes
  set property_id = (select id from public.properties where organization_id = v_org and client_id = v_client),
      valid_until = v_today + 30
  where id = v_q;
  insert into public.quote_line_items (organization_id, quote_id, service_id, position, description, quantity,
                                       unit_price_cents, frequency, season_start_month, season_end_month)
  values (v_org, v_q, (v_s ->> 'Fall cleanup')::uuid, 1, 'Fall cleanup', 1, 27500, 'one_time', 9, 11);
  insert into public.quote_line_item_taxes (organization_id, line_item_id, tax_rate_id)
  select v_org, id, v_gst from public.quote_line_items where organization_id = v_org and quote_id = v_q;

  -- Households bill to their home, as in absolute-demo.
  update public.clients cl
  set billing_address_line1 = p.address_line1, billing_city = p.city, billing_region = p.region,
      billing_postal_code = p.postal_code, billing_country = 'CA'
  from public.properties p
  where cl.organization_id = v_org and p.organization_id = v_org and p.client_id = cl.id
    and cl.kind = 'individual';

  perform set_config('request.jwt.claims', '', true);
  raise notice 'seeded % (%)', v_slug, v_org;
end;
$$;
