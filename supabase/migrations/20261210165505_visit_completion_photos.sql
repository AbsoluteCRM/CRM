create table public.visit_completion_photos (
  organization_id uuid not null,
  visit_id uuid not null,
  request_id uuid not null,
  kind text not null check (kind in ('before', 'after')),
  object_key text not null unique,
  public_url text not null check (public_url like 'https://%'),
  uploaded_by_member_id uuid,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  created_at timestamptz not null default now(),
  primary key (organization_id, visit_id, request_id),
  foreign key (organization_id, visit_id)
    references public.visits (organization_id, id) on delete cascade,
  foreign key (organization_id, uploaded_by_member_id)
    references public.organization_members (organization_id, id)
    on delete set null (uploaded_by_member_id),
  constraint visit_completion_photo_object_key check (
    object_key ~ ('^visit_completion_photos/' || organization_id::text || '/'
      || visit_id::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$')
  )
);

create index visit_completion_photos_gallery_idx
  on public.visit_completion_photos (organization_id, visit_id, created_at, request_id);
create index visit_completion_photos_uploader_idx
  on public.visit_completion_photos (organization_id, uploaded_by_member_id);

alter table public.visit_completion_photos enable row level security;
revoke all on public.visit_completion_photos from public, anon, authenticated, service_role;
grant select on public.visit_completion_photos to authenticated;

create policy "Office staff can view visit completion photos"
  on public.visit_completion_photos for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

-- Preflight uses the same predicate as finalization. Only finalization locks
-- records, since preflight must finish before the external R2 request.
create function private.visit_completion_photo_uploader(
  p_actor uuid, p_org uuid, p_visit uuid, p_lock boolean
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  member public.organization_members%rowtype;
  visit_state public.visit_status;
begin
  if p_lock then
    select status into visit_state from public.visits
    where organization_id = p_org and id = p_visit for update;
    select * into member from public.organization_members
    where organization_id = p_org and user_id = p_actor and status = 'active'
    for share;
  else
    select status into visit_state from public.visits
    where organization_id = p_org and id = p_visit;
    select * into member from public.organization_members
    where organization_id = p_org and user_id = p_actor and status = 'active';
  end if;

  if member.id is null or visit_state is null
     or visit_state not in ('scheduled', 'in_progress', 'completed') then
    return null;
  end if;
  if member.role in ('owner', 'admin', 'dispatcher') then
    return member.id;
  end if;
  if member.role <> 'worker' or exists (
    select 1 from public.invoice_visits
    where organization_id = p_org and visit_id = p_visit and not is_void
  ) then
    return null;
  end if;

  if p_lock then
    perform 1 from public.routes r
    join public.route_stops rs on rs.organization_id = r.organization_id and rs.route_id = r.id
    join public.route_members rm on rm.organization_id = r.organization_id and rm.route_id = r.id
    where r.organization_id = p_org and rs.visit_id = p_visit and rm.member_id = member.id
      and r.status in ('published', 'in_progress')
    order by r.id
    limit 1 for share of r, rs, rm;
  else
    perform 1 from public.routes r
    join public.route_stops rs on rs.organization_id = r.organization_id and rs.route_id = r.id
    join public.route_members rm on rm.organization_id = r.organization_id and rm.route_id = r.id
    where r.organization_id = p_org and rs.visit_id = p_visit and rm.member_id = member.id
      and r.status in ('published', 'in_progress')
    limit 1;
  end if;
  if found then
    return member.id;
  end if;
  return null;
end;
$$;

revoke all on function private.visit_completion_photo_uploader(uuid, uuid, uuid, boolean)
  from public, anon, authenticated, service_role;

create function public.visit_completion_photo_can_upload(p_organization_id uuid, p_visit_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select not coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
    and private.visit_completion_photo_uploader(auth.uid(), p_organization_id, p_visit_id, false) is not null
$$;
revoke all on function public.visit_completion_photo_can_upload(uuid, uuid)
  from public, anon, service_role;
grant execute on function public.visit_completion_photo_can_upload(uuid, uuid) to authenticated;

create function public.worker_visit_completion_photos(p_organization_id uuid, p_visit_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
     or not private.has_org_role(p_organization_id, '{worker}')
     or not exists (
       select 1 from private.worker_visits() w
       where w.organization_id = p_organization_id and w.visit_id = p_visit_id
     ) then
    raise exception 'Visit not found' using errcode = 'P0002';
  end if;
  return pg_catalog.jsonb_build_object(
    'canUpload', public.visit_completion_photo_can_upload(p_organization_id, p_visit_id),
    'photos', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('id', p.request_id, 'kind', p.kind, 'url', p.public_url)
        order by p.created_at, p.request_id
      )
      from public.visit_completion_photos p
      where p.organization_id = p_organization_id and p.visit_id = p_visit_id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.worker_visit_completion_photos(uuid, uuid)
  from public, anon, service_role;
grant execute on function public.worker_visit_completion_photos(uuid, uuid) to authenticated;

create function public.finalize_visit_completion_photo(
  p_actor_id uuid, p_organization_id uuid, p_visit_id uuid, p_request_id uuid,
  p_kind text, p_object_key text, p_public_url text, p_content_type text, p_size_bytes integer
)
returns public.visit_completion_photos
language plpgsql
security definer
set search_path = ''
as $$
declare
  uploader uuid;
  photo public.visit_completion_photos;
begin
  uploader := private.visit_completion_photo_uploader(p_actor_id, p_organization_id, p_visit_id, true);
  if uploader is null then
    raise exception 'Upload target is not permitted' using errcode = '42501';
  end if;

  insert into public.visit_completion_photos (
    organization_id, visit_id, request_id, kind, object_key, public_url,
    uploaded_by_member_id, content_type, size_bytes
  ) values (
    p_organization_id, p_visit_id, p_request_id, p_kind, p_object_key, p_public_url,
    uploader, p_content_type, p_size_bytes
  )
  on conflict (organization_id, visit_id, request_id) do nothing
  returning * into photo;

  if not found then
    select * into strict photo from public.visit_completion_photos
    where organization_id = p_organization_id and visit_id = p_visit_id and request_id = p_request_id;
    if photo.uploaded_by_member_id is distinct from uploader or photo.kind <> p_kind then
      raise exception 'Upload request conflicts with an existing photo' using errcode = '23505';
    end if;
  end if;
  return photo;
end;
$$;
revoke all on function public.finalize_visit_completion_photo(uuid, uuid, uuid, uuid, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.finalize_visit_completion_photo(uuid, uuid, uuid, uuid, text, text, text, text, integer)
  to service_role;

create or replace function public.authorize_image_upload(p_organization_id uuid, p_folder text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_match text[];
  uuid_pattern constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
begin
  if auth.uid() is null
     or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
     or not private.is_org_member(p_organization_id) then
    raise exception 'Upload target is not permitted' using errcode = '42501';
  end if;

  if p_folder = 'company_logos/' || p_organization_id::text then
    if not private.has_org_role(p_organization_id, '{owner,admin}') then
      raise exception 'Upload target is not permitted' using errcode = '42501';
    end if;
    return p_organization_id;
  end if;

  v_match := pg_catalog.regexp_match(p_folder, '^jobs/(' || uuid_pattern || ')$');
  if v_match is not null and exists (
    select 1 from public.jobs j
    where j.organization_id = p_organization_id and j.id = v_match[1]::uuid
  ) then
    return p_organization_id;
  end if;

  v_match := pg_catalog.regexp_match(p_folder, '^visit_completion_photos/(' || uuid_pattern || ')/(' || uuid_pattern || ')$');
  if v_match is not null and v_match[1]::uuid = p_organization_id
     and public.visit_completion_photo_can_upload(p_organization_id, v_match[2]::uuid) then
    return p_organization_id;
  end if;

  raise exception 'Upload target is not permitted' using errcode = '42501';
end;
$$;
comment on function public.authorize_image_upload(uuid, text) is
  'Authorizes logo, legacy job image and appointment completion photo uploads in the selected organization.';
