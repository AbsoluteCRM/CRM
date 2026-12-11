-- Accepting an invitation requires an email Supabase has confirmed (security
-- sweep M3). An unconfirmed caller gets the same refusal as a mismatched email.
-- This only holds while email confirmation is on for the project: turning it
-- off makes Supabase confirm every account at sign-up.

create or replace function public.accept_invitation(p_token text)
returns public.organization_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  user_email text;
  user_name text;
  inv public.organization_invitations;
  member public.organization_members;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select lower(u.email), coalesce(nullif(trim(p.full_name), ''), u.email)
  into user_email, user_name
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = uid
    and u.email_confirmed_at is not null;

  select * into inv
  from public.organization_invitations
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and accepted_at is null
    and expires_at > now()
  for update;

  if not found or inv.email is distinct from user_email then
    raise exception 'invitation is invalid or has expired' using errcode = '22023';
  end if;

  -- An invitation never carries the owner role, so one that names an owner
  -- row would demote it. Owners are changed only by owners.
  if inv.member_id is not null and exists (
    select 1 from public.organization_members
    where organization_id = inv.organization_id and id = inv.member_id and role = 'owner'
  ) then
    raise exception 'an invitation can''t target an owner' using errcode = '42501';
  end if;

  if inv.member_id is not null then
    update public.organization_members
    set user_id = uid, status = 'active', role = inv.role
    where organization_id = inv.organization_id and id = inv.member_id and user_id is null
    returning * into member;
  else
    insert into public.organization_members (organization_id, user_id, role, display_name, email)
    values (inv.organization_id, uid, inv.role, user_name, user_email)
    on conflict (organization_id, user_id) do nothing
    returning * into member;
  end if;

  if member.id is null then
    raise exception 'you are already a member of this organization' using errcode = '23505';
  end if;

  update public.organization_invitations set accepted_at = now() where id = inv.id;

  return member;
end;
$$;

revoke execute on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;
