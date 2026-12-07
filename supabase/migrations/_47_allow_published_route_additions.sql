-- Allow dispatchers to append scheduled visits to a published route.
create or replace function public.add_route_stop(
  p_organization_id uuid, p_route_id uuid, p_visit_id uuid, p_position integer default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status public.route_status;
  v_visit_status public.visit_status;
  v_count integer;
  v_pos integer;
  v_id uuid;
begin
  select status into v_status from public.routes
  where organization_id = p_organization_id and id = p_route_id
  for update;
  if not found then
    raise exception 'route not found' using errcode = 'P0002';
  end if;
  if v_status not in ('draft', 'optimized', 'published') then
    raise exception 'stops can only be added to a draft, optimized or published route' using errcode = '55000';
  end if;

  select status into v_visit_status from public.visits
  where organization_id = p_organization_id and id = p_visit_id
  for no key update;
  if not found then
    raise exception 'visit not found' using errcode = 'P0002';
  end if;
  if v_visit_status <> 'scheduled' then
    raise exception 'only a scheduled visit can be routed' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.route_stops
    where organization_id = p_organization_id and visit_id = p_visit_id
  ) then
    raise exception 'that visit is already on a route' using errcode = '23505';
  end if;

  if v_status = 'published' then
    -- Published routes can have gaps after a visit is rescheduled.
    -- Append without changing the sequence of any existing stop.
    select coalesce(max(sequence), 0) + 1 into v_pos from public.route_stops
    where organization_id = p_organization_id and route_id = p_route_id;
  else
    select count(*) into v_count from public.route_stops
    where organization_id = p_organization_id and route_id = p_route_id;
    v_pos := least(greatest(coalesce(p_position, v_count + 1), 1), v_count + 1);

    update public.route_stops
    set sequence = sequence + 1
    where organization_id = p_organization_id and route_id = p_route_id and sequence >= v_pos;
  end if;

  insert into public.route_stops (organization_id, route_id, visit_id, sequence)
  values (p_organization_id, p_route_id, p_visit_id, v_pos)
  returning id into v_id;
  return v_id;
end;
$$;
