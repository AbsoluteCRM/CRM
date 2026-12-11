-- Client request portal: inbound service requests, a rate-limit log, and the
-- two service-role-only functions behind the public /portal/$orgSlug page.
-- See docs/database/tables/requests.md and docs/plans/client-request-portal.md.

create type public.request_status as enum (
  'submitted', 'reviewing', 'estimated', 'approved', 'rejected', 'scheduled', 'converted'
);
create type public.request_source as enum ('web_form', 'phone', 'email', 'client_portal');

create table public.requests (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  client_id uuid,
  service_id uuid not null,
  contact_name text not null check (length(trim(contact_name)) between 1 and 200),
  contact_email text not null
    check (contact_email = lower(contact_email) and length(contact_email) between 3 and 254),
  contact_phone text check (length(contact_phone) <= 40),
  address text not null check (length(trim(address)) between 1 and 500),
  notes text check (length(notes) <= 4000),
  -- Internal "needs info" note from the office.
  info_needed text check (length(info_needed) <= 2000),
  status public.request_status not null default 'submitted',
  source public.request_source not null default 'web_form',
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, client_id)
    references public.clients (organization_id, id) on delete set null (client_id),
  foreign key (organization_id, service_id)
    references public.services (organization_id, id) on delete restrict
);

create index requests_org_status_idx
  on public.requests (organization_id, status, submitted_at desc);
create index requests_org_service_idx on public.requests (organization_id, service_id);
create index requests_org_client_idx on public.requests (organization_id, client_id);

create trigger set_updated_at
  before update on public.requests
  for each row execute function extensions.moddatetime(updated_at);

alter table public.requests enable row level security;

-- Workers get no policy (ADR 0011). Inserts only happen through submit_request.
create policy "Office staff can view requests"
  on public.requests for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can update requests"
  on public.requests for update to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))))
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

revoke all on public.requests from authenticated;
grant select on public.requests to authenticated;
grant update (status, client_id, info_needed) on public.requests to authenticated;

------------------------------------------------------------------------------
-- request_submission_log: one row per accepted public submission. The ip_hash
-- is an HMAC computed by the server, so the key never reaches the database.
------------------------------------------------------------------------------

create table public.request_submission_log (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  ip_hash text not null check (length(ip_hash) = 64),
  created_at timestamptz not null default now()
);

create index request_submission_log_ip_idx on public.request_submission_log (ip_hash, created_at);
create index request_submission_log_org_idx
  on public.request_submission_log (organization_id, created_at);

alter table public.request_submission_log enable row level security;
revoke all on public.request_submission_log from anon, authenticated;

------------------------------------------------------------------------------
-- get_portal: public org name and bookable services, whitelisted columns.
------------------------------------------------------------------------------

create function public.get_portal(p_slug text)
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

------------------------------------------------------------------------------
-- submit_request: validates, rate-limits (5 per IP and 50 per org per hour)
-- and inserts. Errors are portal_* messages the server maps to tRPC codes.
------------------------------------------------------------------------------

create function public.submit_request(
  p_slug text,
  p_service_id uuid,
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
  v_org uuid;
  v_id uuid;
begin
  select id into v_org from public.organizations where slug = p_slug;
  if v_org is null then
    raise exception 'portal_not_found';
  end if;

  perform 1
  from public.services
  where id = p_service_id and organization_id = v_org and archived_at is null;
  if not found then
    raise exception 'portal_invalid_service';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_ip_hash, 0));
  perform pg_advisory_xact_lock(hashtextextended(v_org::text, 1));

  delete from public.request_submission_log where created_at < now() - interval '24 hours';

  if (select count(*) from public.request_submission_log
      where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 5
     or (select count(*) from public.request_submission_log
         where organization_id = v_org and created_at > now() - interval '1 hour') >= 50 then
    raise exception 'portal_rate_limited';
  end if;

  insert into public.request_submission_log (organization_id, ip_hash)
  values (v_org, p_ip_hash);

  insert into public.requests (
    organization_id, service_id, contact_name, contact_email, contact_phone,
    address, notes
  )
  values (
    v_org, p_service_id, trim(p_name), lower(trim(p_email)), nullif(trim(p_phone), ''),
    trim(p_address), nullif(trim(p_notes), '')
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.get_portal(text) from public, anon, authenticated;
revoke execute on function public.submit_request(
  text, uuid, text, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.get_portal(text) to service_role;
grant execute on function public.submit_request(
  text, uuid, text, text, text, text, text, text
) to service_role;

------------------------------------------------------------------------------
-- request_items: the full cart. requests.service_id keeps the first item for
-- older callers.
------------------------------------------------------------------------------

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
