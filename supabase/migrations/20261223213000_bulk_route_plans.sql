-- Bulk route plans: an uploaded address list and its rows (issue #117, epic #123).
-- Only adds objects. See docs/database/tables/bulk-routes.md and ADR 0021.

------------------------------------------------------------------------------
-- bulk_route_plans: one uploaded list. An import is complete when the stored
-- rows reach row_total, so there is no status column.
------------------------------------------------------------------------------

create table public.bulk_route_plans (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) <= 120 and trim(name) <> ''),
  plan_date date not null,
  country text not null check (country ~ '^[A-Z]{2}$'),
  source_headers text[] not null check (
    cardinality(source_headers) between 1 and 100
    and char_length(array_to_string(source_headers, '')) <= 20000
    and array_position(source_headers, null) is null
  ),
  mapping jsonb not null check (
    jsonb_typeof(mapping) = 'object' and char_length(mapping::text) <= 8000
  ),
  row_total integer not null check (row_total between 1 and 1000),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);

create index bulk_route_plans_created_at_idx
  on public.bulk_route_plans (organization_id, created_at desc);
create index bulk_route_plans_created_by_idx on public.bulk_route_plans (created_by);

create trigger set_updated_at
before update on public.bulk_route_plans
for each row execute function extensions.moddatetime(updated_at);

alter table public.bulk_route_plans enable row level security;

create policy "Office staff read bulk route plans"
  on public.bulk_route_plans for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff add bulk route plans"
  on public.bulk_route_plans for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff delete bulk route plans"
  on public.bulk_route_plans for delete to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

revoke all on public.bulk_route_plans from anon, authenticated;
grant select, delete on public.bulk_route_plans to authenticated;
grant insert (organization_id, name, plan_date, country, source_headers, mapping, row_total)
  on public.bulk_route_plans to authenticated;

------------------------------------------------------------------------------
-- bulk_route_stops: one row of the list, usable or not. The unique key and the
-- row_number check together are the 1,000-row limit, without a trigger or lock.
------------------------------------------------------------------------------

create table public.bulk_route_stops (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null,
  plan_id uuid not null,
  row_number integer not null check (row_number between 1 and 1000),
  -- The row in the person's own file, counted as Excel does.
  source_row integer not null check (source_row >= 1),
  raw_values text[] not null check (
    cardinality(raw_values) <= 100
    and char_length(array_to_string(raw_values, '')) <= 16000
    and array_position(raw_values, null) is null
  ),
  -- Null means the row is usable.
  invalid_reason text check (char_length(invalid_reason) between 1 and 200),
  address_line1 text check (char_length(address_line1) between 1 and 200),
  address_line2 text check (char_length(address_line2) <= 100),
  city text check (char_length(city) <= 100),
  region text check (char_length(region) <= 60),
  postal_code text check (char_length(postal_code) <= 20),
  -- Equal keys are the same address. Duplicates are worked out when read.
  address_key text check (char_length(address_key) between 1 and 1000),
  quantity integer not null default 1 check (quantity between 0 and 10000),
  service_minutes integer check (service_minutes between 0 and 480),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, plan_id, row_number),
  foreign key (organization_id, plan_id)
    references public.bulk_route_plans (organization_id, id) on delete cascade,
  constraint bulk_route_stops_usable_or_reason
    check ((invalid_reason is null) <> (address_line1 is null)),
  constraint bulk_route_stops_key_with_address
    check ((address_key is null) = (address_line1 is null))
);

create trigger set_updated_at
before update on public.bulk_route_stops
for each row execute function extensions.moddatetime(updated_at);

alter table public.bulk_route_stops enable row level security;

create policy "Office staff read bulk route stops"
  on public.bulk_route_stops for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff add bulk route stops"
  on public.bulk_route_stops for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

revoke all on public.bulk_route_stops from anon, authenticated;
grant select on public.bulk_route_stops to authenticated;
grant insert (organization_id, plan_id, row_number, source_row, raw_values, invalid_reason,
              address_line1, address_line2, city, region, postal_code, address_key, quantity,
              service_minutes, notes)
  on public.bulk_route_stops to authenticated;

------------------------------------------------------------------------------
-- bulk_route_stop_rows: stops, each later duplicate with the source_row of the
-- first row that has the same address.
------------------------------------------------------------------------------

create view public.bulk_route_stop_rows
with (security_invoker = true)
as
select
  s.id, s.organization_id, s.plan_id, s.row_number, s.source_row, s.raw_values,
  s.invalid_reason, s.address_line1, s.address_line2, s.city, s.region, s.postal_code,
  s.address_key, s.quantity, s.service_minutes, s.notes, s.created_at, s.updated_at,
  case
    when s.address_key is not null and s.row_number > first_value(s.row_number) over same
      then first_value(s.source_row) over same
  end as duplicate_of_row
from public.bulk_route_stops s
window same as (
  partition by s.organization_id, s.plan_id, s.address_key order by s.row_number
);

------------------------------------------------------------------------------
-- bulk_route_plan_overview: plans with their row counts.
------------------------------------------------------------------------------

create view public.bulk_route_plan_overview
with (security_invoker = true)
as
select
  p.id, p.organization_id, p.name, p.plan_date, p.country, p.source_headers, p.mapping,
  p.row_total, p.created_by, p.created_at, p.updated_at,
  c.stored, c.problems, c.duplicates
from public.bulk_route_plans p
cross join lateral (
  select
    count(*)::integer as stored,
    count(s.invalid_reason)::integer as problems,
    (count(s.address_key) - count(distinct s.address_key))::integer as duplicates
  from public.bulk_route_stops s
  where s.organization_id = p.organization_id and s.plan_id = p.id
) c;

revoke all on public.bulk_route_stop_rows, public.bulk_route_plan_overview
  from anon, authenticated;
grant select on public.bulk_route_stop_rows, public.bulk_route_plan_overview to authenticated;
