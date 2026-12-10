-- Store the full cart while preserving requests.service_id for old callers.
create table public.request_items (
  organization_id uuid not null,
  request_id uuid not null,
  service_id uuid not null,
  position integer not null check (position between 1 and 100),
  primary key (organization_id, request_id, service_id),
  unique (organization_id, request_id, position),
  foreign key (organization_id, request_id)
    references public.requests (organization_id, id) on delete cascade,
  foreign key (organization_id, service_id)
    references public.services (organization_id, id) on delete restrict
);

create index request_items_org_service_idx
  on public.request_items (organization_id, service_id);

alter table public.request_items enable row level security;
revoke all on public.request_items from public, anon, authenticated;
grant select on public.request_items to authenticated;
grant insert on public.request_items to service_role;

create policy "Office staff can view request items"
  on public.request_items for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

create function public.submit_request_cart(
  p_slug text,
  p_service_ids uuid[],
  p_name text,
  p_email text,
  p_phone text,
  p_address text,
  p_notes text,
  p_ip_hash text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  org_id uuid;
  new_request uuid;
  available_count integer;
begin
  if p_service_ids is null
    or cardinality(p_service_ids) not between 1 and 100
    or array_ndims(p_service_ids) <> 1
    or (select count(distinct id) from unnest(p_service_ids) as item(id)) <> cardinality(p_service_ids)
  then
    raise exception 'portal_invalid_service';
  end if;

  select id into org_id from public.organizations where slug = p_slug;
  if not found then
    raise exception 'portal_not_found';
  end if;

  -- Share locks prevent archive updates and allow legacy FK key-share locks.
  perform id from public.services
  where organization_id = org_id and id = any(p_service_ids) and archived_at is null
  order by id
  for share;
  get diagnostics available_count = row_count;
  if available_count <> cardinality(p_service_ids) then
    raise exception 'portal_invalid_service';
  end if;

  new_request := public.submit_request(
    p_slug, p_service_ids[array_lower(p_service_ids, 1)],
    p_name, p_email, p_phone, p_address, p_notes, p_ip_hash
  );

  insert into public.request_items (organization_id, request_id, service_id, position)
  select org_id, new_request, item.id, item.position
  from unnest(p_service_ids) with ordinality as item(id, position);

  return new_request;
end;
$$;

revoke execute on function public.submit_request_cart(
  text, uuid[], text, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.submit_request_cart(
  text, uuid[], text, text, text, text, text, text
) to service_role;

create function public.create_request_quote_draft(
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
    service.default_price_cents, false, coalesce(service.frequencies[1], 'one_time'),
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

revoke execute on function public.create_request_quote_draft(uuid, uuid, uuid)
  from public, anon, service_role;
grant execute on function public.create_request_quote_draft(uuid, uuid, uuid)
  to authenticated;
