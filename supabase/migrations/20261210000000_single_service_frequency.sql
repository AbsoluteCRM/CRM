-- Collapse the catalog cadence while leaving quote-line snapshots intact.
alter table public.services add column frequency public.service_frequency;

update public.services as s
set frequency = coalesce(
  (
    select legacy.frequency
    from unnest(s.frequencies) with ordinality as legacy(frequency, position)
    order by legacy.position
    limit 1
  ),
  'one_time'::public.service_frequency
);

alter table public.services
  alter column frequency set default 'one_time',
  alter column frequency set not null;

grant insert (frequency), update (frequency) on public.services to authenticated;

create or replace function public.get_portal(p_slug text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'organization_name', o.name,
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'description', s.description,
        'unit', s.unit,
        'default_price_cents', s.default_price_cents,
        'default_duration_minutes', s.default_duration_minutes,
        'color', s.color,
        'frequency', s.frequency,
        'season_start_month', s.season_start_month,
        'season_end_month', s.season_end_month
      ) order by s.name)
      from public.services s
      where s.organization_id = o.id and s.archived_at is null
    ), '[]'::jsonb)
  )
  from public.organizations o
  where o.slug = p_slug
$$;

create or replace function public.create_request_quote_draft(
  p_organization_id uuid,
  p_request_id uuid,
  p_copy_from_quote_id uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  lead_service_id uuid;
  new_quote uuid;
  line_count integer;
begin
  select service_id into lead_service_id from public.requests
  where organization_id = p_organization_id and id = p_request_id;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;

  new_quote := public.create_quote_draft(p_request_id, p_copy_from_quote_id);
  if p_copy_from_quote_id is not null then
    return new_quote;
  end if;

  with requested_services as (
    select service_id, position from public.request_items
    where organization_id = p_organization_id and request_id = p_request_id
  ), items as (
    select service_id, position from requested_services
    union all
    select lead_service_id, 1 where not exists (select 1 from requested_services)
  )
  insert into public.quote_line_items (
    organization_id, quote_id, service_id, position, description, quantity,
    unit_price_cents, is_optional, frequency, season_start_month, season_end_month
  )
  select p_organization_id, new_quote, service.id, item.position, service.name, 1,
    service.default_price_cents, false, service.frequency,
    service.season_start_month, service.season_end_month
  from items item
  join public.services service
    on service.organization_id = p_organization_id and service.id = item.service_id
  order by item.position;

  get diagnostics line_count = row_count;
  if line_count = 0 then
    raise exception 'request services not found' using errcode = 'P0002';
  end if;

  if line_count > 1 then
    update public.quotes set title = 'Service quote'
    where organization_id = p_organization_id and id = new_quote;
  end if;

  return new_quote;
end;
$$;

alter table public.services drop column frequencies;
