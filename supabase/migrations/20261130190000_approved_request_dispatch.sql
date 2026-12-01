create function public.schedule_approved_request(
  p_organization_id uuid,
  p_request_id uuid,
  p_quote_id uuid,
  p_date date,
  p_duration integer,
  p_property_id uuid default null,
  p_address jsonb default null,
  p_window_start time default null,
  p_window_minutes integer default null
)
returns table (job_id uuid, visit_id uuid, scheduled_date date)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  q public.quotes;
  r public.requests;
  property uuid;
  created_job uuid;
begin
  if not private.has_org_role(p_organization_id, '{owner,admin,dispatcher}') then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;

  select * into q from public.quotes
  where organization_id = p_organization_id and id = p_quote_id and request_id = p_request_id
  for update;
  if not found then
    raise exception 'Quote not found for this request' using errcode = 'P0002';
  end if;

  select * into r from public.requests
  where organization_id = p_organization_id and id = p_request_id
  for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;

  if q.status = 'converted' then
    return query select j.id, v.id, v.scheduled_date
    from public.jobs j
    left join public.visits v
      on v.organization_id = j.organization_id and v.job_id = j.id
    where j.organization_id = p_organization_id and j.quote_id = q.id;
    if found then
      return;
    end if;
  end if;

  if q.status <> 'approved' or r.status <> 'approved' or q.client_id is null then
    raise exception 'This request is no longer ready to schedule' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.quote_line_items l
    where l.organization_id = p_organization_id and l.quote_id = q.id
      and (not l.is_optional or l.is_selected) and l.frequency <> 'one_time'
  ) then
    raise exception 'This quote includes recurring work. Only one-time visits can be scheduled here.'
      using errcode = '23514';
  end if;

  if p_date is null or not pg_catalog.isfinite(p_date)
    or p_duration is null or p_duration not between 1 and 1440
    or (p_window_start is null) <> (p_window_minutes is null)
    or p_window_minutes not between 1 and 1440
    or p_window_start >= time '24:00'
    or (p_property_id is null) = (p_address is null) then
    raise exception 'Choose a property and enter a valid date, duration and arrival window'
      using errcode = '23514';
  end if;

  if p_property_id is not null then
    select id into property from public.properties
    where organization_id = p_organization_id and id = p_property_id
      and client_id = q.client_id and archived_at is null
    for share;
    if not found then
      raise exception 'Choose an active property for this client' using errcode = '23514';
    end if;
  else
    if jsonb_typeof(p_address) <> 'object'
      or coalesce(length(trim(p_address->>'address_line1')), 0) not between 1 and 200
      or coalesce(length(trim(p_address->>'city')), 0) not between 1 and 100
      or coalesce(p_address->>'country', '') !~ '^[A-Z]{2}$'
      or length(p_address->>'address_line2') > 100
      or length(p_address->>'region') > 60
      or length(p_address->>'postal_code') > 20
      or ((p_address->>'latitude') is null) <> ((p_address->>'longitude') is null)
      or (p_address->>'latitude')::numeric not between -90 and 90
      or (p_address->>'longitude')::numeric not between -180 and 180 then
      raise exception 'Enter a valid service address' using errcode = '23514';
    end if;

    insert into public.properties
      (organization_id, client_id, address_line1, address_line2, city, region, postal_code, country,
       location, geocoded_at, geocode_source)
    values (
      p_organization_id, q.client_id, trim(p_address->>'address_line1'),
      nullif(trim(p_address->>'address_line2'), ''), trim(p_address->>'city'),
      nullif(trim(p_address->>'region'), ''), nullif(upper(trim(p_address->>'postal_code')), ''),
      p_address->>'country',
      case when p_address->>'latitude' is not null then
        extensions.st_setsrid(extensions.st_makepoint(
          (p_address->>'longitude')::double precision, (p_address->>'latitude')::double precision
        ), 4326)::extensions.geography
      end,
      case when p_address->>'latitude' is not null then now() end,
      case when p_address->>'latitude' is not null then 'geoapify' end
    )
    returning id into property;
  end if;

  insert into public.jobs
    (organization_id, client_id, property_id, quote_id, title, start_date,
     visit_duration_minutes, window_start, window_minutes)
  values (
    p_organization_id, q.client_id, property, q.id, q.title, p_date,
    p_duration, p_window_start, p_window_minutes
  )
  returning id into created_job;

  return query select created_job, v.id, v.scheduled_date
  from public.visits v
  where v.organization_id = p_organization_id and v.job_id = created_job;
end;
$$;

revoke execute on function public.schedule_approved_request(uuid, uuid, uuid, date, integer, uuid, jsonb, time, integer)
  from public, anon, service_role;
grant execute on function public.schedule_approved_request(uuid, uuid, uuid, date, integer, uuid, jsonb, time, integer)
  to authenticated;

create function public.publish_route(p_organization_id uuid, p_route_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_status public.route_status;
begin
  if not private.has_org_role(p_organization_id, '{owner,admin,dispatcher}') then
    raise exception 'Route not found' using errcode = 'P0002';
  end if;

  select status into current_status from public.routes
  where organization_id = p_organization_id and id = p_route_id
  for update;
  if not found then
    raise exception 'Route not found' using errcode = 'P0002';
  end if;
  if current_status = 'published' then
    return p_route_id;
  end if;
  if current_status not in ('draft', 'optimized') then
    raise exception 'Only a draft or optimized route can be published' using errcode = '55000';
  end if;
  if not exists (
    select 1 from public.route_stops
    where organization_id = p_organization_id and route_id = p_route_id
  ) then
    raise exception 'Add a stop before publishing this route' using errcode = '23514';
  end if;

  update public.routes set status = 'published'
  where organization_id = p_organization_id and id = p_route_id;
  return p_route_id;
end;
$$;

revoke execute on function public.publish_route(uuid, uuid) from public, anon, service_role;
grant execute on function public.publish_route(uuid, uuid) to authenticated;

-- Conversion keeps existing private quote links usable until their original expiry.
create or replace function public.portal_token_get_quote(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  result jsonb;
begin
  select * into t from private.resolve_quote_token(p_token_hash, '{sent,approved,declined,converted}');
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;

  update public.quote_share_tokens set viewed_at = now() where id = t.token_id and viewed_at is null;

  select jsonb_build_object(
    'number', q.number,
    'status', case when q.status = 'converted' then 'approved' else q.status end,
    'title', q.title,
    'message', q.message,
    'conditions', q.conditions,
    'valid_until', q.valid_until,
    'subtotal_cents', q.subtotal_cents,
    'tax_cents', q.tax_cents,
    'total_cents', q.total_cents,
    'currency', o.currency,
    'organization_name', o.name,
    'client_name', coalesce(c.display_name, r.contact_name),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id,
        'position', l.position,
        'description', l.description,
        'quantity', l.quantity,
        'unit_price_cents', l.unit_price_cents,
        'amount_cents', l.amount_cents,
        'tax_cents', coalesce((
          select sum(x.amount_cents) from public.quote_line_item_taxes x
          where x.organization_id = l.organization_id and x.line_item_id = l.id
        ), 0),
        'is_optional', l.is_optional,
        'is_selected', l.is_selected,
        'frequency', l.frequency,
        'season_start_month', l.season_start_month,
        'season_end_month', l.season_end_month
      ) order by l.position)
      from public.quote_line_items l
      where l.organization_id = q.organization_id and l.quote_id = q.id
    ), '[]'::jsonb)
  ) into result
  from public.quotes q
  join public.organizations o on o.id = q.organization_id
  left join public.clients c on c.organization_id = q.organization_id and c.id = q.client_id
  left join public.requests r on r.organization_id = q.organization_id and r.id = q.request_id
  where q.organization_id = t.organization_id and q.id = t.quote_id;

  return result;
end;
$$;

create or replace function public.post_quote_message(
  p_organization_id uuid,
  p_quote_id uuid,
  p_body text,
  p_client_message_id uuid
)
returns table (id uuid, body text, sender_kind text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  previous public.quote_messages;
  caller uuid := (select auth.uid());
  clean_body text := btrim(p_body);
begin
  if caller is null or not private.has_org_role(p_organization_id, '{owner,admin,dispatcher}') then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  select * into q from public.quotes
  where organization_id = p_organization_id and public.quotes.id = p_quote_id for update;
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if q.status not in ('sent', 'approved', 'declined', 'converted') or not exists (
    select 1 from public.quote_share_tokens t
    where t.organization_id = q.organization_id and t.quote_id = q.id
      and t.revoked_at is null and t.expires_at > now()
  ) then
    raise exception 'this conversation is read-only' using errcode = '55000';
  end if;
  if p_client_message_id is null or clean_body is null
     or char_length(clean_body) not between 1 and 4000 or clean_body !~ '[^[:space:]]' then
    raise exception 'enter a message between 1 and 4000 characters' using errcode = '22023';
  end if;
  select m.* into previous from public.quote_messages m
  where m.organization_id = q.organization_id and m.quote_id = q.id
    and m.sender_kind = 'staff' and m.client_message_id = p_client_message_id;
  if found then
    if previous.staff_user_id is distinct from caller or previous.body <> clean_body then
      raise exception 'message retry conflicts with the original' using errcode = '23505';
    end if;
    return query select previous.id, previous.body, previous.sender_kind, previous.created_at;
    return;
  end if;
  return query
  insert into public.quote_messages as m
    (organization_id, quote_id, body, sender_kind, staff_user_id, client_message_id)
  values (q.organization_id, q.id, clean_body, 'staff', caller, p_client_message_id)
  returning m.id, m.body, m.sender_kind, m.created_at;
end;
$$;

create or replace function public.portal_token_list_messages(
  p_token_hash text,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns table (id uuid, body text, sender_kind text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
begin
  select * into t from private.resolve_quote_token(p_token_hash, '{sent,approved,declined,converted}');
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'supply both cursor fields' using errcode = '22023';
  end if;
  return query select m.id, m.body, m.sender_kind, m.created_at
  from public.quote_messages m
  where m.organization_id = t.organization_id and m.quote_id = t.quote_id
    and (p_before_created_at is null or (m.created_at, m.id) < (p_before_created_at, p_before_id))
  order by m.created_at desc, m.id desc limit 50;
end;
$$;

create or replace function public.portal_token_post_message(
  p_token_hash text,
  p_body text,
  p_client_message_id uuid
)
returns table (id uuid, body text, sender_kind text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  previous public.quote_messages;
  clean_body text := btrim(p_body);
  recent_count bigint;
  daily_count bigint;
begin
  select * into t from private.resolve_quote_token(p_token_hash, '{sent,approved,declined,converted}');
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if p_client_message_id is null or clean_body is null
     or char_length(clean_body) not between 1 and 4000 or clean_body !~ '[^[:space:]]' then
    raise exception 'enter a message between 1 and 4000 characters' using errcode = '22023';
  end if;
  select m.* into previous from public.quote_messages m
  where m.organization_id = t.organization_id and m.quote_id = t.quote_id
    and m.sender_kind = 'customer' and m.client_message_id = p_client_message_id;
  if found then
    if previous.body <> clean_body then
      raise exception 'message retry conflicts with the original' using errcode = '23505';
    end if;
    return query select previous.id, previous.body, previous.sender_kind, previous.created_at;
    return;
  end if;

  -- Token resolution holds the quote lock: concurrent writes share this
  -- quota, including after link rotation. No plaintext token or IP is kept.
  select count(*) filter (where m.created_at > now() - interval '60 seconds'), count(*)
  into recent_count, daily_count from public.quote_messages m
  where m.organization_id = t.organization_id and m.quote_id = t.quote_id
    and m.sender_kind = 'customer' and m.created_at > now() - interval '24 hours';
  if recent_count >= 10 or daily_count >= 100 then
    raise exception 'quote_message_rate_limited' using errcode = 'P0001';
  end if;

  return query
  insert into public.quote_messages as m
    (organization_id, quote_id, body, sender_kind, client_message_id)
  values (t.organization_id, t.quote_id, clean_body, 'customer', p_client_message_id)
  returning m.id, m.body, m.sender_kind, m.created_at;
end;
$$;
