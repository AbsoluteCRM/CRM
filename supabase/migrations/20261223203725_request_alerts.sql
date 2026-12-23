-- Email office staff about new online requests, off by default (issue #45).
-- Only adds objects. See docs/database/tables/requests.md and ADR 0022.

------------------------------------------------------------------------------
-- request_alert_opt_ins: a row means this person's own switch is on. user_id
-- keeps the opt-in with the person: a deleted login empties
-- organization_members.user_id, and accept_invitation can link a new one.
------------------------------------------------------------------------------

create table public.request_alert_opt_ins (
  organization_id uuid not null,
  member_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- How far this person has been told.
  alerted_through timestamptz not null default now(),
  -- When this company last had this person's turn, sent or not.
  last_attempt_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (organization_id, member_id, user_id),
  foreign key (organization_id, member_id)
    references public.organization_members (organization_id, id) on delete cascade
);

create index request_alert_opt_ins_user_idx on public.request_alert_opt_ins (user_id);

alter table public.request_alert_opt_ins enable row level security;

create policy "Office staff manage their own request alerts"
  on public.request_alert_opt_ins for all to authenticated
  using (
    user_id = (select auth.uid())
    and organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}')))
    and member_id = private.my_member_id(organization_id)
  )
  with check (
    user_id = (select auth.uid())
    and organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}')))
    and member_id = private.my_member_id(organization_id)
  );

revoke all on public.request_alert_opt_ins from anon, authenticated, service_role;
grant select, delete on public.request_alert_opt_ins to authenticated;
grant insert (organization_id, member_id, user_id)
  on public.request_alert_opt_ins to authenticated;
grant select, update (alerted_through) on public.request_alert_opt_ins to service_role;

------------------------------------------------------------------------------
-- request_alert_attempts: one row per send attempt, for the limits. Kept apart
-- so switching off and on doesn't reset them.
------------------------------------------------------------------------------

create table public.request_alert_attempts (
  id uuid primary key default private.uuid_generate_v7(),
  user_id uuid not null references auth.users (id) on delete cascade,
  attempted_at timestamptz not null default now(),
  -- Set only when the email is known not to have been sent.
  failed boolean not null default false
);

create index request_alert_attempts_user_idx
  on public.request_alert_attempts (user_id, attempted_at);

alter table public.request_alert_attempts enable row level security;
revoke all on public.request_alert_attempts from anon, authenticated, service_role;
grant select, update (failed) on public.request_alert_attempts to service_role;

------------------------------------------------------------------------------
-- claim_request_alert: picks at most one person who is due, records the attempt
-- and returns what the email needs. security definer because service_role
-- can't read auth.users.
------------------------------------------------------------------------------

create function public.claim_request_alert()
returns table (
  attempt_id uuid,
  organization_id uuid,
  member_id uuid,
  user_id uuid,
  email text,
  company_name text,
  time_zone text,
  request_count integer,
  request_id uuid,
  submitted_at timestamptz,
  service_names text[],
  alerted_through timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_now timestamptz;
  v_through timestamptz;
  v_due record;
  v_attempt uuid;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(
    pg_catalog.hashtextextended('public.claim_request_alert', 0)
  ) then
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  -- submitted_at is the submission's transaction start. After 30 seconds it has
  -- committed or timed out, so moving alerted_through can't skip it.
  v_through := v_now - interval '30 seconds';

  select i.organization_id, i.member_id, i.user_id, u.email::text as email,
    o.name as company_name, o.timezone as time_zone, w.waiting, w.latest_id
  into v_due
  from public.request_alert_opt_ins i
  join public.organizations o on o.id = i.organization_id
    and o.settings @> '{"request_alerts": {"enabled": true}}'
  join public.organization_members m on m.organization_id = i.organization_id
    and m.id = i.member_id and m.user_id = i.user_id
    and m.status = 'active' and m.role in ('owner', 'admin', 'dispatcher')
  join auth.users u on u.id = i.user_id
    and u.email is not null and u.email_confirmed_at is not null
  cross join lateral (
    select count(*)::integer as waiting, min(r.submitted_at) as oldest,
      (array_agg(r.id order by r.submitted_at desc, r.id desc))[1] as latest_id
    from public.requests r
    where r.organization_id = i.organization_id
      and r.status = 'submitted' and r.source = 'web_form'
      and r.submitted_at > i.alerted_through and r.submitted_at <= v_through
  ) w
  where w.waiting > 0
    -- The extra 30 seconds cover a slow send, so two emails are never less than
    -- 10 minutes apart, or more than 24 in 24 hours.
    and not exists (
      select 1 from public.request_alert_attempts a
      where a.user_id = u.id
        and a.attempted_at > v_now - interval '10 minutes 30 seconds'
    )
    and (
      select count(*) from public.request_alert_attempts a
      where a.user_id = u.id and not a.failed
        and a.attempted_at > v_now - interval '24 hours 30 seconds'
    ) < 24
  -- Turns, so a company whose emails keep failing can't hold back the others.
  order by i.last_attempt_at nulls first, w.oldest, m.id
  limit 1;
  if not found then
    return;
  end if;

  -- Only what no limit still counts.
  delete from public.request_alert_attempts a
  where a.attempted_at <= v_now - interval '24 hours 30 seconds';

  insert into public.request_alert_attempts (user_id, attempted_at)
  values (v_due.user_id, v_now)
  returning id into v_attempt;

  update public.request_alert_opt_ins i
  set last_attempt_at = v_now
  where i.organization_id = v_due.organization_id
    and i.member_id = v_due.member_id and i.user_id = v_due.user_id;

  return query
  select v_attempt, v_due.organization_id, v_due.member_id, v_due.user_id,
    v_due.email, v_due.company_name, v_due.time_zone, v_due.waiting,
    r.id, r.submitted_at,
    -- Cart order; requests from before the cart have only their one service.
    coalesce(
      (
        select array_agg(s.name order by ri.position)
        from public.request_items ri
        join public.services s
          on s.organization_id = ri.organization_id and s.id = ri.service_id
        where ri.organization_id = r.organization_id and ri.request_id = r.id
      ),
      (
        select array[s.name]
        from public.services s
        where s.organization_id = r.organization_id and s.id = r.service_id
      )
    ),
    v_through
  from public.requests r
  where r.organization_id = v_due.organization_id and r.id = v_due.latest_id;
end;
$$;

revoke all on function public.claim_request_alert() from public, anon, authenticated;
grant execute on function public.claim_request_alert() to service_role;
comment on function public.claim_request_alert() is
  'Request alert sender only: claims one due person and records the attempt. Returns a login email.';
