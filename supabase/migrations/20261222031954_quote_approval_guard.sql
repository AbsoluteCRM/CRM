-- Quote approval guard (security sweep M4), expand step.
-- See docs/plans/quote-approval-guard.md, docs/database/tables/quotes.md and
-- ADR 0020.
--
-- Staff could record a quote as approved by the customer: they chose the
-- link token's hash when sending, and could open the link (or approve as a
-- portal account they added) while signed in. From here:
-- - the database makes link tokens (send_quote_as, rotate_quote_token_as;
--   service role only, with the acting staff member passed explicitly);
-- - accepting, declining and posting on the link refuse a signed-in active
--   member of the quote's company;
-- - portal-account approval (approve_quote, decline_quote) is switched off
--   until issue #46 rebuilds it with its own audit trail;
-- - a company's members can't be its portal customers;
-- - every approval made through the new functions records how it was made
--   (approved_via) with an audit trail, and staff record a phone approval
--   with record_phone_approval.
--
-- This migration only adds. The old send_quote(uuid, text),
-- rotate_quote_token(uuid, text), portal_token_get_quote(text),
-- portal_token_approve(text, uuid[]), portal_token_decline(text, text) and
-- portal_token_post_message(text, text, uuid) keep their bodies and grants,
-- so deployed servers and other branches keep working. The
-- quote_approval_guard_contract migration drops them once this is deployed.

------------------------------------------------------------------------------
-- quotes: how each approval was made
------------------------------------------------------------------------------

-- customer_account is reserved for issue #46; nothing sets it yet.
create type public.quote_approval_channel as enum ('customer_link', 'customer_account', 'staff_phone');

alter table public.quotes
  add column approved_via public.quote_approval_channel,
  add column approval_note text check (char_length(btrim(approval_note)) between 1 and 500),
  add column approval_user_agent text check (char_length(approval_user_agent) <= 256),
  add column approval_staff_session boolean,
  add column approval_same_network boolean,
  add constraint quotes_approval_fields check (
    case
      when approved_via is null then
        approval_note is null and approval_user_agent is null
        and approval_staff_session is null and approval_same_network is null
      when approved_via = 'staff_phone' then
        approval_note is not null and approval_user_agent is null
        and approval_staff_session is null and approval_same_network is null
      else approval_note is null
    end
  );

comment on column public.quotes.approved_via is
  'How the quote was approved. Null for approvals made before approval tracking.';
comment on column public.quotes.approval_note is
  'Staff note for a phone approval: who approved, and when.';
comment on column public.quotes.approval_user_agent is
  'Link approvals: the approver''s user agent, truncated to 256 characters.';
comment on column public.quotes.approval_staff_session is
  'Link approvals: the browser was signed in to an invited or disabled member of this company.';
comment on column public.quotes.approval_same_network is
  'Link approvals: the approver''s network matches the one a link of this quote was sent from. Null when unknown.';

-- The approver's IP hash, kept away from staff (they see the derived
-- approval_same_network flag). A separate table, not a revoked column, so
-- select * on quotes keeps working. Written only by portal_token_accept_quote.
create table public.quote_approval_networks (
  organization_id uuid not null,
  quote_id uuid not null,
  ip_hash text not null check (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (organization_id, quote_id),
  foreign key (organization_id, quote_id)
    references public.quotes (organization_id, id) on delete cascade
);

comment on table public.quote_approval_networks is
  'Keyed hash of the network a quote was approved from (link approvals). Service-only: '
  'a pseudonymous identifier of the customer, comparable across quotes, that staff don''t need.';

alter table public.quote_approval_networks enable row level security;
-- No policies: definer functions only.
revoke all on public.quote_approval_networks from anon, authenticated, service_role;

-- Same guard as 20261210160007_quotes, plus the approval record: a staff or account
-- approval needs a signed-in caller, and the record can't change afterwards
-- (even from definer code or the owner role). approved_at and
-- approved_by_user_id are not part of the record: no API role can write
-- them, and the seed re-dates approved_at as the owner.
create or replace function private.quote_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  attaching_client boolean :=
    old.client_id is null and new.client_id is not null
    and old.status = 'sent' and new.status = 'approved'
    and new.property_id is not distinct from old.property_id;
  approving boolean := old.status = 'sent' and new.status = 'approved';
begin
  if (new.request_id, new.revision) is distinct from (old.request_id, old.revision) then
    raise exception 'a quote''s request and revision can''t change'
      using errcode = '55000';
  end if;

  if old.status <> 'draft'
     and not attaching_client
     and (new.client_id, new.property_id, new.title, new.message, new.conditions, new.valid_until)
         is distinct from
         (old.client_id, old.property_id, old.title, old.message, old.conditions, old.valid_until) then
    raise exception 'a sent quote can''t be edited; move it back to draft first'
      using errcode = '55000';
  end if;

  if attaching_client
     and (new.title, new.message, new.conditions, new.valid_until)
         is distinct from (old.title, old.message, old.conditions, old.valid_until) then
    raise exception 'a sent quote can''t be edited; move it back to draft first'
      using errcode = '55000';
  end if;

  if approving then
    if new.approved_via in ('staff_phone', 'customer_account') and (select auth.uid()) is null then
      raise exception 'this approval needs a signed-in user' using errcode = '23514';
    end if;
  elsif (new.approved_via, new.approval_note, new.approval_user_agent,
         new.approval_staff_session, new.approval_same_network)
        is distinct from
        (old.approved_via, old.approval_note, old.approval_user_agent,
         old.approval_staff_session, old.approval_same_network) then
    raise exception 'a quote''s approval record can''t change' using errcode = '55000';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'draft' and new.status = 'sent')
      or (old.status = 'sent' and new.status in ('draft', 'approved', 'declined', 'expired'))
      or (old.status = 'approved' and new.status = 'converted')
    ) then
      raise exception 'a quote cannot move from % to %', old.status, new.status
        using errcode = '23514';
    end if;

    if new.status = 'draft' then
      new.sent_at := null;
    elsif new.status = 'sent' then
      new.sent_at := now();
    elsif new.status = 'approved' then
      new.approved_at := now();
      new.approved_by_user_id := (select auth.uid());
    end if;
  end if;
  return new;
end;
$$;

------------------------------------------------------------------------------
-- quote_share_tokens: who issued each link, where it went, and from where
------------------------------------------------------------------------------

alter table public.quote_share_tokens
  add column issued_by uuid references auth.users (id) on delete set null,
  add column recipient_email text,
  add column issued_ip_hash text check (issued_ip_hash ~ '^[0-9a-f]{64}$');

create index quote_share_tokens_issued_by_idx on public.quote_share_tokens (issued_by);

comment on column public.quote_share_tokens.recipient_email is
  'The address this link was emailed to, kept even if the client''s email changes later.';
comment on column public.quote_share_tokens.issued_ip_hash is
  'Keyed hash of the sender''s network. Not readable by staff; compared on approval.';

-- token_hash and issued_ip_hash stay unreadable.
grant select (issued_by, recipient_email) on public.quote_share_tokens to authenticated;

------------------------------------------------------------------------------
-- The one place a quote's recipient is chosen
------------------------------------------------------------------------------

-- As before, but whitespace of any kind (not only spaces) is no address, so a
-- blank client email falls back to the request's contact email here rather
-- than being recorded as the recipient.
create or replace function private.quote_recipient_email(p_org uuid, p_quote_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(btrim(c.email, w.chars), ''),
    nullif(lower(btrim(r.contact_email, w.chars)), ''))
  from public.quotes q
  cross join (select E' \t\n\u000B\f\r\u0085\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF' as chars) w
  left join public.clients c on c.organization_id = q.organization_id and c.id = q.client_id
  left join public.requests r on r.organization_id = q.organization_id and r.id = q.request_id
  where q.organization_id = p_org and q.id = p_quote_id
$$;

------------------------------------------------------------------------------
-- Link minting (service role; the acting staff member is passed explicitly)
------------------------------------------------------------------------------

-- Sends a draft, as send_quote does, but makes the link token itself: 32
-- random bytes, hex. Only its SHA-256 is stored; the raw token is returned
-- once, to trusted server code, which emails it to the recipient_email
-- returned with it: the address recorded on the link, read once. auth.uid()
-- is null under the service role, so the actor's active office membership is
-- checked here.
create function public.send_quote_as(
  p_organization_id uuid,
  p_quote_id uuid,
  p_actor_user_id uuid,
  p_issued_ip_hash text default null
)
returns table (token_id uuid, token text, recipient_email text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  today date;
  tz text;
  recipient text;
  v_token text;
  v_token_id uuid;
begin
  if p_actor_user_id is null or not exists (
    select 1 from public.organization_members m
    where m.organization_id = p_organization_id and m.user_id = p_actor_user_id
      and m.status = 'active' and m.role in ('owner', 'admin', 'dispatcher')
  ) then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;

  select * into q from public.quotes
  where organization_id = p_organization_id and id = p_quote_id
  for update;
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  -- Serializes sends within a request, so two revisions can't both end up sent.
  if q.request_id is not null then
    perform 1 from public.requests r where r.organization_id = q.organization_id and r.id = q.request_id for update;
  end if;
  if q.status <> 'draft' then
    raise exception 'only a draft quote can be sent' using errcode = '55000';
  end if;

  select o.timezone, (now() at time zone o.timezone)::date into tz, today
  from public.organizations o where o.id = q.organization_id;
  if q.valid_until is null or q.valid_until < today then
    raise exception 'set a valid until date that is not in the past' using errcode = '55000';
  end if;

  recipient := private.quote_recipient_email(q.organization_id, q.id);
  if recipient is null then
    raise exception 'the client has no email address' using errcode = '55000';
  end if;

  if not exists (
    select 1 from public.quote_line_items l
    where l.organization_id = q.organization_id and l.quote_id = q.id
  ) then
    raise exception 'add at least one line before sending' using errcode = '55000';
  end if;

  -- A sent total must match acceptance with the currently supported empty
  -- optional-selection list. Run while the quote is still a locked draft so
  -- line triggers recalculate the stored totals within this transaction.
  update public.quote_line_items set is_selected = false
  where organization_id = q.organization_id and quote_id = q.id
    and is_optional and is_selected;

  if q.request_id is not null then
    update public.quote_share_tokens t set revoked_at = now()
    where t.organization_id = q.organization_id and t.revoked_at is null
      and t.quote_id in (
        select id from public.quotes
        where organization_id = q.organization_id and request_id = q.request_id
          and status = 'sent' and id <> q.id
      );
    update public.quotes set status = 'expired'
    where organization_id = q.organization_id and request_id = q.request_id
      and status = 'sent' and id <> q.id;
  end if;

  update public.quotes set status = 'sent' where organization_id = q.organization_id and id = q.id;

  -- A malformed p_issued_ip_hash fails the column check here, after the
  -- selections were normalized, so the whole call rolls back.
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.quote_share_tokens
    (organization_id, quote_id, token_hash, expires_at, issued_by, recipient_email, issued_ip_hash)
  values (q.organization_id, q.id, encode(extensions.digest(v_token, 'sha256'), 'hex'),
          ((q.valid_until + 1)::timestamp at time zone tz),
          p_actor_user_id, recipient, p_issued_ip_hash)
  returning id into v_token_id;

  perform private.sync_request_status(q.organization_id, q.request_id);
  return query select v_token_id, v_token, recipient;
end;
$$;

-- Resend: replaces the live link of a sent quote with a new database-made
-- token, as rotate_quote_token does. Same actor check as send_quote_as.
create function public.rotate_quote_token_as(
  p_organization_id uuid,
  p_quote_id uuid,
  p_actor_user_id uuid,
  p_issued_ip_hash text default null
)
returns table (token_id uuid, token text, recipient_email text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  old_t public.quote_share_tokens;
  recipient text;
  v_token text;
  v_token_id uuid;
begin
  if p_actor_user_id is null or not exists (
    select 1 from public.organization_members m
    where m.organization_id = p_organization_id and m.user_id = p_actor_user_id
      and m.status = 'active' and m.role in ('owner', 'admin', 'dispatcher')
  ) then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;

  select * into q from public.quotes
  where organization_id = p_organization_id and id = p_quote_id
  for update;
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if q.status <> 'sent' then
    raise exception 'only a sent quote can be resent' using errcode = '55000';
  end if;
  -- Read once: recorded on the new link and returned to be emailed. Checked
  -- before the live link is revoked.
  recipient := private.quote_recipient_email(q.organization_id, q.id);
  if recipient is null then
    raise exception 'the client has no email address' using errcode = '55000';
  end if;

  select * into old_t from public.quote_share_tokens t
  where t.organization_id = q.organization_id and t.quote_id = q.id and t.revoked_at is null
  for update;
  if not found or old_t.expires_at <= now() then
    raise exception 'this quote''s link has expired' using errcode = '55000';
  end if;

  update public.quote_share_tokens set revoked_at = now() where id = old_t.id;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.quote_share_tokens
    (organization_id, quote_id, token_hash, expires_at, delivery_attempts,
     issued_by, recipient_email, issued_ip_hash)
  values (q.organization_id, q.id, encode(extensions.digest(v_token, 'sha256'), 'hex'),
          old_t.expires_at, old_t.delivery_attempts + 1,
          p_actor_user_id, recipient, p_issued_ip_hash)
  returning id into v_token_id;

  return query select v_token_id, v_token, recipient;
end;
$$;

------------------------------------------------------------------------------
-- The customer's link (service role; the server passes who is signed in)
------------------------------------------------------------------------------

-- What the quote page shows, as portal_token_get_quote, plus whether the
-- viewer is signed in to an active member of the quote's company. A staff
-- view doesn't stamp viewed_at, so it can't look like the customer opened it.
create function public.portal_token_view_quote(p_token_hash text, p_viewer_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  staff boolean;
  result jsonb;
begin
  select * into t from private.resolve_quote_token(p_token_hash, '{sent,approved,declined,converted}');
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;

  staff := p_viewer_user_id is not null and exists (
    select 1 from public.organization_members m
    where m.organization_id = t.organization_id and m.user_id = p_viewer_user_id
      and m.status = 'active'
  );
  if not staff then
    update public.quote_share_tokens set viewed_at = now() where id = t.token_id and viewed_at is null;
  end if;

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
    'viewer_is_staff', staff,
    'approved_via', case when q.status in ('approved', 'converted') then q.approved_via end,
    'approved_at', case when q.status in ('approved', 'converted') then q.approved_at end,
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

-- Accept on the link, as portal_token_approve, refusing a signed-in active
-- member of the quote's company and recording the approval: channel, user
-- agent, whether the browser held an invited or disabled membership, and
-- whether the approver's network matches the one a link was sent from.
create function public.portal_token_accept_quote(
  p_token_hash text,
  p_selected_optional_line_ids uuid[],
  p_session_user_id uuid,
  p_ip_hash text default null,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
  q public.quotes;
  client uuid;
  member_status public.member_status;
  staff_session boolean;
  same_network boolean;
begin
  select * into t from private.resolve_quote_token(p_token_hash, '{sent}');
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;

  -- One read decides both the refusal and the recorded flag.
  select m.status into member_status from public.organization_members m
  where m.organization_id = t.organization_id and m.user_id = p_session_user_id;
  if member_status = 'active' then
    raise exception 'team accounts can''t accept or decline their own company''s quotes'
      using errcode = '42501';
  end if;
  staff_session := member_status is not null;
  if p_ip_hash is not null and p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid network hash' using errcode = '22023';
  end if;

  if p_ip_hash is not null and exists (
    select 1 from public.quote_share_tokens s
    where s.organization_id = t.organization_id and s.quote_id = t.quote_id
      and s.issued_ip_hash is not null
  ) then
    same_network := exists (
      select 1 from public.quote_share_tokens s
      where s.organization_id = t.organization_id and s.quote_id = t.quote_id
        and s.issued_ip_hash = p_ip_hash
    );
  end if;

  select * into q from public.quotes where organization_id = t.organization_id and id = t.quote_id;
  client := coalesce(q.client_id, private.client_for_request(t.organization_id, t.request_id));

  update public.quote_line_items
  set is_selected = (id = any (coalesce(p_selected_optional_line_ids, '{}')))
  where organization_id = t.organization_id and quote_id = t.quote_id and is_optional;

  update public.quotes
  set status = 'approved',
      client_id = client,
      approved_via = 'customer_link',
      approval_user_agent = left(nullif(btrim(p_user_agent), ''), 256),
      approval_staff_session = staff_session,
      approval_same_network = same_network
  where organization_id = t.organization_id and id = t.quote_id;

  if p_ip_hash is not null then
    insert into public.quote_approval_networks (organization_id, quote_id, ip_hash)
    values (t.organization_id, t.quote_id, p_ip_hash);
  end if;

  perform private.sync_request_status(t.organization_id, t.request_id);
end;
$$;

-- Decline on the link, as portal_token_decline, with the same staff refusal.
create function public.portal_token_decline_quote(
  p_token_hash text,
  p_reason text,
  p_session_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t record;
begin
  select * into t from private.resolve_quote_token(p_token_hash, '{sent}');
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;

  if p_session_user_id is not null and exists (
    select 1 from public.organization_members m
    where m.organization_id = t.organization_id and m.user_id = p_session_user_id
      and m.status = 'active'
  ) then
    raise exception 'team accounts can''t accept or decline their own company''s quotes'
      using errcode = '42501';
  end if;

  update public.quotes set status = 'declined', declined_reason = left(nullif(trim(p_reason), ''), 1000)
  where organization_id = t.organization_id and id = t.quote_id;

  perform private.sync_request_status(t.organization_id, t.request_id);
end;
$$;

-- Post as the customer on the link, as portal_token_post_message, refusing a
-- signed-in active member of the quote's company (their message would show
-- as the customer's).
create function public.portal_token_post_customer_message(
  p_token_hash text,
  p_body text,
  p_client_message_id uuid,
  p_session_user_id uuid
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
  if p_session_user_id is not null and exists (
    select 1 from public.organization_members m
    where m.organization_id = t.organization_id and m.user_id = p_session_user_id
      and m.status = 'active'
  ) then
    raise exception 'team accounts can''t post as the customer on their own company''s quotes'
      using errcode = '42501';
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

------------------------------------------------------------------------------
-- Staff-recorded phone approval
------------------------------------------------------------------------------

-- Office staff record that the customer approved by phone or in person.
-- Same effects, order and locks as portal_token_accept_quote (empty optional
-- selection, client linked or created, request status synced); the trigger
-- stamps approved_at and approved_by_user_id = auth.uid(). The live link
-- stays, so the customer sees the approval and can keep messaging.
create function public.record_phone_approval(p_organization_id uuid, p_quote_id uuid, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  today date;
  client uuid;
  clean_note text := btrim(p_note);
begin
  if not private.has_org_role(p_organization_id, '{owner,admin,dispatcher}') then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  select * into q from public.quotes
  where organization_id = p_organization_id and id = p_quote_id
  for update;
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if q.status <> 'sent' then
    raise exception 'this quote is no longer waiting for approval' using errcode = '55000';
  end if;

  select (now() at time zone o.timezone)::date into today
  from public.organizations o where o.id = q.organization_id;
  if q.valid_until is not null and q.valid_until < today then
    raise exception 'this quote has expired' using errcode = '55000';
  end if;

  if clean_note is null or char_length(clean_note) not between 1 and 500 then
    raise exception 'add a note of 1 to 500 characters' using errcode = '23514';
  end if;

  client := coalesce(q.client_id, private.client_for_request(q.organization_id, q.request_id));

  update public.quote_line_items set is_selected = false
  where organization_id = q.organization_id and quote_id = q.id and is_optional;

  update public.quotes
  set status = 'approved',
      client_id = client,
      approved_via = 'staff_phone',
      approval_note = clean_note
  where organization_id = q.organization_id and id = q.id;

  perform private.sync_request_status(q.organization_id, q.request_id);
  return q.id;
end;
$$;

------------------------------------------------------------------------------
-- Grants
------------------------------------------------------------------------------

revoke execute on function
  public.send_quote_as(uuid, uuid, uuid, text),
  public.rotate_quote_token_as(uuid, uuid, uuid, text),
  public.portal_token_view_quote(text, uuid),
  public.portal_token_accept_quote(text, uuid[], uuid, text, text),
  public.portal_token_decline_quote(text, text, uuid),
  public.portal_token_post_customer_message(text, text, uuid, uuid),
  public.record_phone_approval(uuid, uuid, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.send_quote_as(uuid, uuid, uuid, text),
  public.rotate_quote_token_as(uuid, uuid, uuid, text),
  public.portal_token_view_quote(text, uuid),
  public.portal_token_accept_quote(text, uuid[], uuid, text, text),
  public.portal_token_decline_quote(text, text, uuid),
  public.portal_token_post_customer_message(text, text, uuid, uuid)
to service_role;

grant execute on function public.record_phone_approval(uuid, uuid, text) to authenticated;

------------------------------------------------------------------------------
-- Portal accounts can't approve or decline (until issue #46)
------------------------------------------------------------------------------

-- No shipped feature uses portal accounts, and this path can't be audited: a
-- dispatcher could add a second account they control as a portal user and
-- approve as it. Bodies unchanged; only the owner can run them. Issue #46
-- must rewrite them (staff refusal, approved_via = 'customer_account', the
-- audit trail) before granting execute again.
revoke execute on function
  public.approve_quote(uuid, uuid[]),
  public.decline_quote(uuid, text)
from public, anon, authenticated, service_role;

comment on function public.approve_quote(uuid, uuid[]) is
  'Disabled until issue #46 (portal accounts): not executable by any API role. See docs/plans/quote-approval-guard.md.';
comment on function public.decline_quote(uuid, text) is
  'Disabled until issue #46 (portal accounts): not executable by any API role. See docs/plans/quote-approval-guard.md.';

------------------------------------------------------------------------------
-- client_portal_users: a company's members can't be its portal customers
------------------------------------------------------------------------------

-- Any membership row counts (active, invited or disabled), for every role,
-- the service role and the owner included. After the row, so row-level
-- security has already refused a caller who can't write this company's
-- portal users: the message can't tell an outsider who its members are.
create function private.client_portal_user_not_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.organization_members m
    where m.organization_id = new.organization_id and m.user_id = new.user_id
  ) then
    raise exception 'a team member can''t be a portal customer of their own company'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.client_portal_user_not_member() from public, anon, authenticated, service_role;

create trigger client_portal_user_not_member
  after insert or update on public.client_portal_users
  for each row execute function private.client_portal_user_not_member();
