-- Quotes: priced proposals, their lines, and per-line tax snapshots.
-- See docs/database/tables/quotes.md.
--
-- The database owns the arithmetic. Line amounts are generated columns, tax
-- rows snapshot the rate and compute their amount, and quote totals are
-- recalculated by statement-level triggers. Totals aren't writable through
-- the API.
--
-- RLS: office staff only. Portal users read through portal_* RPCs and
-- approve or decline through RPCs.

create type public.quote_status as enum ('draft', 'sent', 'approved', 'declined', 'expired', 'converted');

------------------------------------------------------------------------------
-- quotes
------------------------------------------------------------------------------

create table public.quotes (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  number text not null,
  -- Null until the customer approves a quote that came from a request: the
  -- request has only contact details, and approval links or creates the
  -- client (see client_for_request).
  client_id uuid,
  property_id uuid,
  -- Quotes made from a request are its numbered revisions, written only by
  -- create_quote_draft.
  request_id uuid,
  revision integer check (revision > 0),
  status public.quote_status not null default 'draft',
  title text not null check (length(trim(title)) > 0),
  message text,
  conditions text check (length(conditions) <= 4000),
  internal_notes text,
  valid_until date,
  subtotal_cents bigint not null default 0,
  tax_cents bigint not null default 0,
  total_cents bigint generated always as (subtotal_cents + tax_cents) stored,
  sent_at timestamptz,
  approved_at timestamptz,
  approved_by_user_id uuid references auth.users (id) on delete set null,
  declined_reason text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, number),
  foreign key (organization_id, client_id)
    references public.clients (organization_id, id) on delete restrict,
  foreign key (organization_id, client_id, property_id)
    references public.properties (organization_id, client_id, id) on delete restrict,
  constraint quotes_request_revision_pair check ((request_id is null) = (revision is null)),
  -- Also serves the request FK.
  constraint quotes_request_revision_key unique (organization_id, request_id, revision),
  constraint quotes_request_fkey foreign key (organization_id, request_id)
    references public.requests (organization_id, id) on delete restrict,
  -- A quote without a client must come from a request (that is where the
  -- recipient's email lives) and can't be approved or converted yet. A
  -- property always belongs to a client.
  constraint quotes_client_required check (
    client_id is not null
    or (request_id is not null and status in ('draft', 'sent', 'declined', 'expired'))
  ),
  constraint quotes_property_needs_client check (property_id is null or client_id is not null)
);

comment on column public.quotes.conditions is
  'Client-facing terms shown on the quote, e.g. "price subject to a site visit".';

create index quotes_org_status_idx on public.quotes (organization_id, status, created_at desc);
create index quotes_client_property_idx on public.quotes (organization_id, client_id, property_id);
create index quotes_sent_valid_until_idx on public.quotes (valid_until) where status = 'sent';
create index quotes_approved_by_idx on public.quotes (approved_by_user_id);
create index quotes_created_by_idx on public.quotes (created_by);

create trigger assign_number
  before insert on public.quotes
  for each row execute function private.assign_document_number('quote');

create trigger set_updated_at
  before update on public.quotes
  for each row execute function extensions.moddatetime(updated_at);

-- status and declined_reason change only through the quote functions below,
-- which also re-sync the linked request's status.
grant insert (organization_id, client_id, property_id, title, message, conditions, internal_notes,
              valid_until)
  on public.quotes to authenticated;
grant update (client_id, property_id, title, message, conditions, internal_notes, valid_until)
  on public.quotes to authenticated;

-- before update:
-- - Allowed status moves: draft→sent, sent→draft|approved|declined|expired,
--   approved→converted. Stamps sent_at and approved_at/by.
-- - Once sent, the client, property, title, message, conditions and
--   valid_until are fixed (send it back to draft to change them), and the
--   request link never changes. The one exception attaches a client to a sent
--   quote that has none: only portal_token_approve does that, in the same
--   statement that moves the quote to approved. Lines have their own guard.
create function private.quote_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  attaching_client boolean :=
    old.client_id is null and new.client_id is not null
    and old.status = 'sent' and new.status = 'approved'
    and new.property_id is not distinct from old.property_id;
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

create trigger before_update
  before update on public.quotes
  for each row execute function private.quote_before_update();

------------------------------------------------------------------------------
-- quote_line_items
------------------------------------------------------------------------------

create table public.quote_line_items (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  quote_id uuid not null,
  service_id uuid,
  position integer not null,
  description text not null check (length(trim(description)) > 0),
  quantity numeric(10, 2) not null default 1 check (quantity > 0),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  amount_cents bigint generated always as (round(quantity * unit_price_cents)::bigint) stored,
  is_optional boolean not null default false,
  is_selected boolean not null default false,
  -- Billing frequency and the months the service is active, like the
  -- service's own. Frozen with the rest of the line once the quote leaves
  -- draft.
  frequency public.service_frequency not null default 'one_time',
  season_start_month smallint check (season_start_month between 1 and 12),
  season_end_month smallint check (season_end_month between 1 and 12),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, quote_id)
    references public.quotes (organization_id, id) on delete cascade,
  foreign key (organization_id, service_id)
    references public.services (organization_id, id) on delete set null (service_id),
  constraint quote_line_items_season_both_or_neither
    check ((season_start_month is null) = (season_end_month is null))
);

comment on column public.quote_line_items.is_selected is
  'Optional lines count toward totals only when selected (set by the client on approval).';
comment on column public.quote_line_items.frequency is
  'How often the client is billed for this line. one_time is a single charge.';
comment on column public.quote_line_items.season_start_month is
  'First month (1-12) the service is active. Null with season_end_month = year-round.';
comment on column public.quote_line_items.season_end_month is
  'Last month (1-12) the service is active. A start after the end wraps over new year.';

create index quote_line_items_quote_idx on public.quote_line_items (organization_id, quote_id, position);
create index quote_line_items_service_idx on public.quote_line_items (organization_id, service_id);

create trigger set_updated_at
  before update on public.quote_line_items
  for each row execute function extensions.moddatetime(updated_at);

-- is_selected is updated only by the approval functions. send_quote clears
-- it, so a sent total counts no optional lines.
grant insert (organization_id, quote_id, service_id, position, description, quantity,
              unit_price_cents, is_optional, is_selected, frequency, season_start_month,
              season_end_month)
  on public.quote_line_items to authenticated;
grant update (service_id, position, description, quantity, unit_price_cents, is_optional,
              frequency, season_start_month, season_end_month)
  on public.quote_line_items to authenticated;

------------------------------------------------------------------------------
-- quote_line_item_taxes
------------------------------------------------------------------------------

create table public.quote_line_item_taxes (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  line_item_id uuid not null,
  tax_rate_id uuid not null,
  percentage numeric(7, 4) not null,
  amount_cents bigint not null,
  primary key (organization_id, line_item_id, tax_rate_id),
  foreign key (organization_id, line_item_id)
    references public.quote_line_items (organization_id, id) on delete cascade,
  foreign key (organization_id, tax_rate_id)
    references public.tax_rates (organization_id, id) on delete restrict
);

create index quote_line_item_taxes_tax_rate_idx
  on public.quote_line_item_taxes (organization_id, tax_rate_id);

create trigger guard_tax_rate_usable
  before insert on public.quote_line_item_taxes
  for each row execute function private.guard_tax_rate_usable();

-- The app inserts only (organization_id, line_item_id, tax_rate_id).
grant insert (organization_id, line_item_id, tax_rate_id) on public.quote_line_item_taxes to authenticated;

------------------------------------------------------------------------------
-- Line and tax behaviour
------------------------------------------------------------------------------

-- Lines are editable only while the quote is a draft. The one exception is
-- approval, which flips is_selected on a sent quote. The quote row is locked
-- so a concurrent send can't slip between this check and the edit.
create function private.guard_quote_line_edit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  st public.quote_status;
begin
  select status into st from public.quotes
  where organization_id = coalesce(new.organization_id, old.organization_id)
    and id = coalesce(new.quote_id, old.quote_id)
  for no key update;
  if not found or st = 'draft' then
    return coalesce(new, old);  -- quote deleted (cascade), or still a draft
  end if;
  -- Generated columns (amount_cents) aren't computed yet in a BEFORE
  -- trigger, so they're excluded from the comparison too.
  if tg_op = 'UPDATE' and st = 'sent'
     and (to_jsonb(new) - '{is_selected,updated_at,amount_cents}'::text[])
       = (to_jsonb(old) - '{is_selected,updated_at,amount_cents}'::text[]) then
    return new;
  end if;
  raise exception 'quote lines can only be changed while the quote is a draft'
    using errcode = '55000';
end;
$$;

create trigger guard_edit
  before insert or update or delete on public.quote_line_items
  for each row execute function private.guard_quote_line_edit();

create function private.guard_quote_tax_edit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  st public.quote_status;
begin
  select q.status into st
  from public.quote_line_items l
  join public.quotes q on q.organization_id = l.organization_id and q.id = l.quote_id
  where l.organization_id = coalesce(new.organization_id, old.organization_id)
    and l.id = coalesce(new.line_item_id, old.line_item_id)
  for no key update of q;
  if not found or st = 'draft' then
    return coalesce(new, old);
  end if;
  raise exception 'quote taxes can only be changed while the quote is a draft'
    using errcode = '55000';
end;
$$;

create trigger guard_edit
  before insert or update or delete on public.quote_line_item_taxes
  for each row execute function private.guard_quote_tax_edit();

-- before insert/update: snapshots the rate and computes the tax for its
-- line. New taxes on a tax-exempt client's quote are rejected.
create function private.compute_quote_line_tax()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  line_amount bigint;
  exempt boolean;
begin
  select l.amount_cents, c.tax_exempt
  into line_amount, exempt
  from public.quote_line_items l
  join public.quotes q on q.organization_id = l.organization_id and q.id = l.quote_id
  join public.clients c on c.organization_id = q.organization_id and c.id = q.client_id
  where l.organization_id = new.organization_id and l.id = new.line_item_id;
  if not found then
    raise exception 'quote line not found' using errcode = '23503';
  end if;
  if tg_op = 'INSERT' and exempt then
    raise exception 'this client is tax exempt' using errcode = '23514';
  end if;

  select percentage into new.percentage from public.tax_rates
  where organization_id = new.organization_id and id = new.tax_rate_id;
  new.amount_cents := round(line_amount * new.percentage / 100);
  return new;
end;
$$;

create trigger compute_tax
  before insert or update on public.quote_line_item_taxes
  for each row execute function private.compute_quote_line_tax();

-- Recomputes one quote's totals. Locks the quote first, so the sums below
-- run on a snapshot that includes every committed sibling change.
create function private.recalc_quote_totals(p_org uuid, p_quote_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.quotes where organization_id = p_org and id = p_quote_id for no key update;
  if not found then
    return;
  end if;

  update public.quotes q
  set
    subtotal_cents = coalesce((
      select sum(l.amount_cents) from public.quote_line_items l
      where l.organization_id = p_org and l.quote_id = p_quote_id
        and (not l.is_optional or l.is_selected)
    ), 0),
    tax_cents = coalesce((
      select sum(t.amount_cents)
      from public.quote_line_items l
      join public.quote_line_item_taxes t on t.organization_id = l.organization_id and t.line_item_id = l.id
      where l.organization_id = p_org and l.quote_id = p_quote_id
        and (not l.is_optional or l.is_selected)
    ), 0)
  where q.organization_id = p_org and q.id = p_quote_id;
end;
$$;

-- after each statement on quote_line_items: lines whose amount changed get
-- their taxes recomputed, then every touched quote is re-totalled once.
-- (Transition tables need one trigger per event; they share this function.)
create function private.quote_lines_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.recalc_quote_totals(s.organization_id, s.quote_id)
    from (select distinct organization_id, quote_id from new_rows) s;
  elsif tg_op = 'DELETE' then
    perform private.recalc_quote_totals(s.organization_id, s.quote_id)
    from (select distinct organization_id, quote_id from old_rows) s;
  else
    -- The no-op update re-fires compute_tax.
    update public.quote_line_item_taxes t
    set percentage = t.percentage
    from new_rows n
    join old_rows o on o.id = n.id
    where n.amount_cents is distinct from o.amount_cents
      and t.organization_id = n.organization_id and t.line_item_id = n.id;

    perform private.recalc_quote_totals(s.organization_id, s.quote_id)
    from (
      select organization_id, quote_id from new_rows
      union
      select organization_id, quote_id from old_rows
    ) s;
  end if;
  return null;
end;
$$;

create trigger recalc_totals_insert
  after insert on public.quote_line_items
  referencing new table as new_rows
  for each statement execute function private.quote_lines_changed();
create trigger recalc_totals_update
  after update on public.quote_line_items
  referencing new table as new_rows old table as old_rows
  for each statement execute function private.quote_lines_changed();
create trigger recalc_totals_delete
  after delete on public.quote_line_items
  referencing old table as old_rows
  for each statement execute function private.quote_lines_changed();

create function private.quote_taxes_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.recalc_quote_totals(s.organization_id, s.quote_id)
    from (
      select distinct l.organization_id, l.quote_id
      from old_rows t
      join public.quote_line_items l on l.organization_id = t.organization_id and l.id = t.line_item_id
    ) s;
  else
    perform private.recalc_quote_totals(s.organization_id, s.quote_id)
    from (
      select distinct l.organization_id, l.quote_id
      from new_rows t
      join public.quote_line_items l on l.organization_id = t.organization_id and l.id = t.line_item_id
    ) s;
  end if;
  return null;
end;
$$;

create trigger recalc_totals_insert
  after insert on public.quote_line_item_taxes
  referencing new table as new_rows
  for each statement execute function private.quote_taxes_changed();
create trigger recalc_totals_update
  after update on public.quote_line_item_taxes
  referencing new table as new_rows
  for each statement execute function private.quote_taxes_changed();
create trigger recalc_totals_delete
  after delete on public.quote_line_item_taxes
  referencing old table as old_rows
  for each statement execute function private.quote_taxes_changed();

------------------------------------------------------------------------------
-- Row level security (office staff only)
------------------------------------------------------------------------------

alter table public.quotes enable row level security;
alter table public.quote_line_items enable row level security;
alter table public.quote_line_item_taxes enable row level security;

create policy "Office staff can view quotes"
  on public.quotes for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can add quotes"
  on public.quotes for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can update quotes"
  on public.quotes for update to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))))
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can delete draft quotes"
  on public.quotes for delete to authenticated
  using (
    status = 'draft'
    and organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}')))
  );

create policy "Office staff can view quote lines"
  on public.quote_line_items for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can add quote lines"
  on public.quote_line_items for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can update quote lines"
  on public.quote_line_items for update to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))))
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can delete quote lines"
  on public.quote_line_items for delete to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

create policy "Office staff can view quote taxes"
  on public.quote_line_item_taxes for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can add quote taxes"
  on public.quote_line_item_taxes for insert to authenticated
  with check (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));
create policy "Office staff can delete quote taxes"
  on public.quote_line_item_taxes for delete to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

------------------------------------------------------------------------------
-- Portal RPCs
------------------------------------------------------------------------------

create function public.portal_my_quotes()
returns table (
  quote_id uuid,
  client_id uuid,
  property_id uuid,
  number text,
  status public.quote_status,
  title text,
  message text,
  valid_until date,
  subtotal_cents bigint,
  tax_cents bigint,
  total_cents bigint,
  sent_at timestamptz,
  approved_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id, q.client_id, q.property_id, q.number, q.status, q.title, q.message,
         q.valid_until, q.subtotal_cents, q.tax_cents, q.total_cents, q.sent_at, q.approved_at
  from private.portal_clients() pc
  join public.quotes q on q.organization_id = pc.organization_id and q.client_id = pc.client_id
  where q.status <> 'draft'
  order by q.sent_at desc nulls last
$$;

create function public.portal_quote_lines(p_quote_id uuid)
returns table (
  line_item_id uuid,
  "position" integer,
  description text,
  quantity numeric,
  unit_price_cents bigint,
  amount_cents bigint,
  tax_cents bigint,
  is_optional boolean,
  is_selected boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.position, l.description, l.quantity, l.unit_price_cents, l.amount_cents,
         coalesce((
           select sum(t.amount_cents) from public.quote_line_item_taxes t
           where t.organization_id = l.organization_id and t.line_item_id = l.id
         ), 0)::bigint,
         l.is_optional, l.is_selected
  from private.portal_clients() pc
  join public.quotes q on q.organization_id = pc.organization_id and q.client_id = pc.client_id
  join public.quote_line_items l on l.organization_id = q.organization_id and l.quote_id = q.id
  where q.id = p_quote_id
    and q.status <> 'draft'
  order by l.position
$$;

-- A portal user approves a sent quote, choosing which optional lines to
-- include. Approving and declining also re-sync the linked request's status.
create function public.approve_quote(p_quote_id uuid, p_selected_optional_line_ids uuid[] default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  today date;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select q2.* into q
  from private.portal_clients() pc
  join public.quotes q2 on q2.organization_id = pc.organization_id and q2.client_id = pc.client_id
  where q2.id = p_quote_id
  for update of q2;
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if q.status <> 'sent' then
    raise exception 'only a sent quote can be approved' using errcode = '55000';
  end if;

  select (now() at time zone o.timezone)::date into today
  from public.organizations o where o.id = q.organization_id;
  if q.valid_until is not null and q.valid_until < today then
    raise exception 'this quote has expired' using errcode = '55000';
  end if;

  update public.quote_line_items
  set is_selected = (id = any (coalesce(p_selected_optional_line_ids, '{}')))
  where organization_id = q.organization_id and quote_id = q.id and is_optional;

  update public.quotes set status = 'approved' where organization_id = q.organization_id and id = q.id;

  perform private.sync_request_status(q.organization_id, q.request_id);
end;
$$;

create function public.decline_quote(p_quote_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select q2.* into q
  from private.portal_clients() pc
  join public.quotes q2 on q2.organization_id = pc.organization_id and q2.client_id = pc.client_id
  where q2.id = p_quote_id
  for update of q2;
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if q.status <> 'sent' then
    raise exception 'only a sent quote can be declined' using errcode = '55000';
  end if;

  update public.quotes set status = 'declined', declined_reason = p_reason
  where organization_id = q.organization_id and id = q.id;

  perform private.sync_request_status(q.organization_id, q.request_id);
end;
$$;

revoke execute on function
  public.portal_my_quotes(),
  public.portal_quote_lines(uuid),
  public.approve_quote(uuid, uuid[]),
  public.decline_quote(uuid, text)
from public, anon;
grant execute on function
  public.portal_my_quotes(),
  public.portal_quote_lines(uuid),
  public.approve_quote(uuid, uuid[]),
  public.decline_quote(uuid, text)
to authenticated;

------------------------------------------------------------------------------

------------------------------------------------------------------------------

------------------------------------------------------------------------------
-- quote_share_tokens: one row per issued magic link. Only the SHA-256 hash
-- of the token is stored. Staff can read delivery state (never the hash);
-- every write goes through the functions below.
------------------------------------------------------------------------------

create type public.quote_delivery_status as enum ('pending', 'sent', 'failed');

create table public.quote_share_tokens (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  quote_id uuid not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  viewed_at timestamptz,
  delivery_status public.quote_delivery_status not null default 'pending',
  delivery_attempts integer not null default 1,
  resend_message_id text,
  last_delivery_error text check (length(last_delivery_error) <= 1000),
  created_at timestamptz not null default now(),
  foreign key (organization_id, quote_id)
    references public.quotes (organization_id, id) on delete cascade
);

-- One live link per quote.
create unique index quote_share_tokens_live_idx
  on public.quote_share_tokens (organization_id, quote_id) where revoked_at is null;
create index quote_share_tokens_quote_idx
  on public.quote_share_tokens (organization_id, quote_id, created_at desc);

alter table public.quote_share_tokens enable row level security;

create policy "Office staff can view quote share tokens"
  on public.quote_share_tokens for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

revoke all on public.quote_share_tokens from anon, authenticated;
grant select (id, organization_id, quote_id, expires_at, revoked_at, viewed_at,
              delivery_status, delivery_attempts, last_delivery_error, created_at)
  on public.quote_share_tokens to authenticated;

------------------------------------------------------------------------------
-- Request status follows its quotes. Staff own rejected and scheduled.
------------------------------------------------------------------------------

create function private.sync_request_status(p_org uuid, p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cur public.request_status;
  target public.request_status;
begin
  if p_request_id is null then
    return;
  end if;

  select status into cur from public.requests
  where organization_id = p_org and id = p_request_id
  for update;
  if not found or cur in ('rejected', 'scheduled') then
    return;
  end if;

  select case
    when bool_or(status = 'converted') then 'converted'
    when bool_or(status = 'approved') then 'approved'
    when bool_or(status = 'sent') then 'estimated'
    else 'reviewing'
  end::public.request_status
  into target
  from public.quotes
  where organization_id = p_org and request_id = p_request_id
  having count(*) > 0;

  if target is not null and target is distinct from cur then
    update public.requests set status = target
    where organization_id = p_org and id = p_request_id;
  end if;
end;
$$;

revoke execute on function private.sync_request_status(uuid, uuid) from public, anon, authenticated;

------------------------------------------------------------------------------
-- Staff functions (owner, admin, dispatcher of the quote's org)
------------------------------------------------------------------------------

-- Creates the next draft revision for a request. Locks the request, so
-- concurrent calls get consecutive revisions. The draft takes the request's
-- client when staff already linked one, and has no client otherwise. With
-- p_copy_from_quote_id, copies that revision's content and lines (each line's
-- frequency and months included).
create function public.create_quote_draft(p_request_id uuid, p_copy_from_quote_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.requests;
  src public.quotes;
  next_revision integer;
  new_quote uuid;
  new_title text;
  l public.quote_line_items;
  new_line uuid;
begin
  select * into r from public.requests where id = p_request_id for update;
  if not found or not private.has_org_role(r.organization_id, '{owner,admin,dispatcher}') then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  if r.status = 'converted' then
    raise exception 'this request was already converted' using errcode = '55000';
  end if;

  if p_copy_from_quote_id is not null then
    select * into src from public.quotes
    where organization_id = r.organization_id and id = p_copy_from_quote_id and request_id = r.id;
    if not found then
      raise exception 'quote not found' using errcode = 'P0002';
    end if;
  end if;

  select coalesce(max(revision), 0) + 1 into next_revision
  from public.quotes where organization_id = r.organization_id and request_id = r.id;

  select coalesce(src.title, s.name) into new_title
  from public.services s where s.organization_id = r.organization_id and s.id = r.service_id;

  insert into public.quotes
    (organization_id, client_id, property_id, title, message, internal_notes, conditions,
     request_id, revision)
  values
    (r.organization_id, r.client_id,
     case when r.client_id is not null then src.property_id end,
     coalesce(new_title, 'Quote'), src.message, src.internal_notes, src.conditions,
     r.id, next_revision)
  returning id into new_quote;

  if src.id is not null then
    for l in
      select * from public.quote_line_items
      where organization_id = src.organization_id and quote_id = src.id
      order by position
    loop
      insert into public.quote_line_items
        (organization_id, quote_id, service_id, position, description, quantity, unit_price_cents,
         is_optional, frequency, season_start_month, season_end_month)
      values
        (l.organization_id, new_quote, l.service_id, l.position, l.description, l.quantity,
         l.unit_price_cents, l.is_optional, l.frequency, l.season_start_month, l.season_end_month)
      returning id into new_line;

      insert into public.quote_line_item_taxes (organization_id, line_item_id, tax_rate_id)
      select t.organization_id, new_line, t.tax_rate_id
      from public.quote_line_item_taxes t
      where t.organization_id = l.organization_id and t.line_item_id = l.id;
    end loop;
  end if;

  perform private.sync_request_status(r.organization_id, r.id);
  return new_quote;
end;
$$;

-- Sends a draft: validates it, supersedes the request's previously sent
-- revision, marks it sent, and records the new share token (the caller
-- generates the token and passes its SHA-256 hex hash). Returns the token
-- row id, which the server uses as the email idempotency key. A quote with
-- no client goes to the request's email. Optional lines are deselected under
-- the send lock, so the sent total counts none of them.
create function public.send_quote(p_quote_id uuid, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  today date;
  tz text;
  recipient text;
  token_id uuid;
begin
  select * into q from public.quotes where id = p_quote_id for update;
  if not found or not private.has_org_role(q.organization_id, '{owner,admin,dispatcher}') then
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

  insert into public.quote_share_tokens (organization_id, quote_id, token_hash, expires_at)
  values (q.organization_id, q.id, p_token_hash,
          ((q.valid_until + 1)::timestamp at time zone tz))
  returning id into token_id;

  perform private.sync_request_status(q.organization_id, q.request_id);
  return token_id;
end;
$$;

-- Moves a sent quote back to draft and kills its link.
create function public.pull_back_quote(p_quote_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
begin
  select * into q from public.quotes where id = p_quote_id for update;
  if not found or not private.has_org_role(q.organization_id, '{owner,admin,dispatcher}') then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if q.status <> 'sent' then
    raise exception 'only a sent quote can be pulled back' using errcode = '55000';
  end if;

  update public.quote_share_tokens set revoked_at = now()
  where organization_id = q.organization_id and quote_id = q.id and revoked_at is null;
  update public.quotes set status = 'draft' where organization_id = q.organization_id and id = q.id;

  perform private.sync_request_status(q.organization_id, q.request_id);
end;
$$;

-- Resend: replaces the live link of a sent quote with a new one. The old
-- link stops working. Locks the quote and live token, so concurrent calls
-- serialize and at most one live token exists.
create function public.rotate_quote_token(p_quote_id uuid, p_new_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.quotes;
  old_t public.quote_share_tokens;
  token_id uuid;
begin
  select * into q from public.quotes where id = p_quote_id for update;
  if not found or not private.has_org_role(q.organization_id, '{owner,admin,dispatcher}') then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;
  if q.status <> 'sent' then
    raise exception 'only a sent quote can be resent' using errcode = '55000';
  end if;

  select * into old_t from public.quote_share_tokens
  where organization_id = q.organization_id and quote_id = q.id and revoked_at is null
  for update;
  if not found or old_t.expires_at <= now() then
    raise exception 'this quote''s link has expired' using errcode = '55000';
  end if;

  update public.quote_share_tokens set revoked_at = now() where id = old_t.id;
  insert into public.quote_share_tokens
    (organization_id, quote_id, token_hash, expires_at, delivery_attempts)
  values (q.organization_id, q.id, p_new_token_hash, old_t.expires_at, old_t.delivery_attempts + 1)
  returning id into token_id;
  return token_id;
end;
$$;

revoke execute on function
  public.create_quote_draft(uuid, uuid),
  public.send_quote(uuid, text),
  public.pull_back_quote(uuid),
  public.rotate_quote_token(uuid, text)
from public, anon;
grant execute on function
  public.create_quote_draft(uuid, uuid),
  public.send_quote(uuid, text),
  public.pull_back_quote(uuid),
  public.rotate_quote_token(uuid, text)
to authenticated;

-- send_quote acts for a signed-in office user (it checks the caller's active
-- office membership), so the service role doesn't get it either.
revoke execute on function public.send_quote(uuid, text) from service_role;

------------------------------------------------------------------------------
-- Service-role functions (trusted server code only; the caller holds a
-- token, not a session)
------------------------------------------------------------------------------

-- Records the outcome of an email attempt for a live token.
create function public.record_quote_delivery(
  p_token_id uuid,
  p_status public.quote_delivery_status,
  p_message_id text,
  p_error text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status = 'pending' then
    raise exception 'invalid delivery status' using errcode = '22023';
  end if;
  update public.quote_share_tokens
  set delivery_status = p_status,
      resend_message_id = p_message_id,
      last_delivery_error = left(p_error, 1000)
  where id = p_token_id and revoked_at is null;
end;
$$;

-- The one definition of "this token is usable": hash match, not revoked, not
-- expired, quote in one of the allowed statuses. Locks the quote row, then
-- checks again on a fresh snapshot, so a token revoked by a concurrent resend
-- or pull-back while this call waited for the lock is not honoured.
create function private.resolve_quote_token(p_token_hash text, p_statuses public.quote_status[])
returns table (token_id uuid, organization_id uuid, quote_id uuid, request_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  cand record;
begin
  select t.organization_id as org, t.quote_id as qid into cand
  from public.quote_share_tokens t where t.token_hash = p_token_hash;
  if not found then
    return;
  end if;

  perform 1 from public.quotes q where q.organization_id = cand.org and q.id = cand.qid for update;

  return query
  select t.id, t.organization_id, q.id, q.request_id
  from public.quote_share_tokens t
  join public.quotes q on q.organization_id = t.organization_id and q.id = t.quote_id
  where t.token_hash = p_token_hash
    and t.revoked_at is null
    and t.expires_at > now()
    and q.status = any (p_statuses);
end;
$$;

revoke execute on function private.resolve_quote_token(text, public.quote_status[])
  from public, anon, authenticated;

-- What the quote page shows. Approved, converted (shown as approved) and
-- declined quotes stay readable until the link expires, so the link shows the
-- outcome; superseded, pulled-back and expired quotes do not. Shows each
-- line's frequency and months, and names the request's contact when there is
-- no client yet. Stamps the first view. Never returns internal notes.
create function public.portal_token_get_quote(p_token_hash text)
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

create function public.portal_token_approve(
  p_token_hash text,
  p_selected_optional_line_ids uuid[] default '{}'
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
begin
  select * into t from private.resolve_quote_token(p_token_hash, '{sent}');
  if not found then
    raise exception 'quote not found' using errcode = 'P0002';
  end if;

  select * into q from public.quotes where organization_id = t.organization_id and id = t.quote_id;
  client := coalesce(q.client_id, private.client_for_request(t.organization_id, t.request_id));

  update public.quote_line_items
  set is_selected = (id = any (coalesce(p_selected_optional_line_ids, '{}')))
  where organization_id = t.organization_id and quote_id = t.quote_id and is_optional;

  update public.quotes set status = 'approved', client_id = client
  where organization_id = t.organization_id and id = t.quote_id;

  perform private.sync_request_status(t.organization_id, t.request_id);
end;
$$;

create function public.portal_token_decline(p_token_hash text, p_reason text default null)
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

  update public.quotes set status = 'declined', declined_reason = left(nullif(trim(p_reason), ''), 1000)
  where organization_id = t.organization_id and id = t.quote_id;

  perform private.sync_request_status(t.organization_id, t.request_id);
end;
$$;

revoke execute on function
  public.record_quote_delivery(uuid, public.quote_delivery_status, text, text),
  public.portal_token_get_quote(text),
  public.portal_token_approve(text, uuid[]),
  public.portal_token_decline(text, text)
from public, anon, authenticated;
grant execute on function
  public.record_quote_delivery(uuid, public.quote_delivery_status, text, text),
  public.portal_token_get_quote(text),
  public.portal_token_approve(text, uuid[]),
  public.portal_token_decline(text, text)
to service_role;

------------------------------------------------------------------------------
-- Scheduled: expire sent quotes past valid_until (org-local date) and re-sync
-- their requests. Hourly, so every timezone expires shortly after its own
-- midnight.
------------------------------------------------------------------------------

create function private.expire_quotes()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
begin
  for e in
    with expired as (
      update public.quotes q
      set status = 'expired'
      from public.organizations o
      where o.id = q.organization_id
        and q.status = 'sent'
        and q.valid_until < (now() at time zone o.timezone)::date
      returning q.organization_id, q.request_id
    )
    select distinct organization_id, request_id from expired where request_id is not null
  loop
    perform private.sync_request_status(e.organization_id, e.request_id);
  end loop;
end;
$$;

revoke execute on function private.expire_quotes() from public, anon, authenticated;

select cron.schedule('expire-quotes', '15 * * * *', $cron$ select private.expire_quotes() $cron$);

------------------------------------------------------------------------------
-- quote_messages: secure per-quote conversations. Public callers hold a quote
-- share token; only trusted server code can invoke the token RPCs.
------------------------------------------------------------------------------

create table public.quote_messages (
  id uuid primary key default private.uuid_generate_v7(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  quote_id uuid not null,
  body text not null check (char_length(body) between 1 and 4000 and body ~ '[^[:space:]]'),
  sender_kind text not null check (sender_kind in ('staff', 'customer')),
  staff_user_id uuid references auth.users (id) on delete set null,
  client_message_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint quote_messages_quote_fkey foreign key (organization_id, quote_id)
    references public.quotes (organization_id, id) on delete restrict,
  constraint quote_messages_customer_attribution check (sender_kind <> 'customer' or staff_user_id is null),
  constraint quote_messages_retry_key unique (organization_id, quote_id, sender_kind, client_message_id)
);

create index quote_messages_history_idx
  on public.quote_messages (organization_id, quote_id, created_at desc, id desc);
create index quote_messages_staff_user_idx on public.quote_messages (staff_user_id);

create trigger set_updated_at before update on public.quote_messages
  for each row execute function extensions.moddatetime(updated_at);

alter table public.quote_messages enable row level security;
revoke all on public.quote_messages from public, anon, authenticated;
grant select on public.quote_messages to authenticated;
create policy "Office staff can read quote messages"
  on public.quote_messages for select to authenticated
  using (organization_id = any (array(select private.my_org_ids('{owner,admin,dispatcher}'))));

create function public.post_quote_message(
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

revoke execute on function public.post_quote_message(uuid, uuid, text, uuid)
  from public, anon, service_role;
grant execute on function public.post_quote_message(uuid, uuid, text, uuid) to authenticated;

create function public.portal_token_list_messages(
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

create function public.portal_token_post_message(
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

revoke execute on function
  public.portal_token_list_messages(text, timestamptz, uuid),
  public.portal_token_post_message(text, text, uuid)
from public, anon, authenticated;
grant execute on function
  public.portal_token_list_messages(text, timestamptz, uuid),
  public.portal_token_post_message(text, text, uuid)
to service_role;

------------------------------------------------------------------------------
-- Clients are created when the customer approves a quote, not when staff
-- start one. A request from the public page has only contact details, so its
-- quotes start without a client. When the customer approves through the
-- emailed link, portal_token_approve links the request's email to an existing
-- client of that organization, or creates one from the request's details.
-- See docs/database/tables/quotes.md ("Clients and approval").
------------------------------------------------------------------------------

-- Where a quote's email goes: the client's email, or the request's when the
-- quote has no client yet.
create function private.quote_recipient_email(p_org uuid, p_quote_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(trim(c.email), ''), nullif(lower(trim(r.contact_email)), ''))
  from public.quotes q
  left join public.clients c on c.organization_id = q.organization_id and c.id = q.client_id
  left join public.requests r on r.organization_id = q.organization_id and r.id = q.request_id
  where q.organization_id = p_org and q.id = p_quote_id
$$;

revoke execute on function private.quote_recipient_email(uuid, uuid) from public, anon, authenticated;

------------------------------------------------------------------------------
-- Approval links or creates the client
------------------------------------------------------------------------------

-- Returns the client for a request's contact: the client staff already
-- linked to the request, else the oldest non-archived client of the org with
-- the same email, else a new one built from the request. Links the request
-- to it. Serialized per (org, email), so two approvals for one email can't
-- create two clients.
create function private.client_for_request(p_org uuid, p_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.requests;
  v_email text;
  found_client uuid;
begin
  select * into r from public.requests
  where organization_id = p_org and id = p_request_id
  for update;
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  if r.client_id is not null then
    return r.client_id;
  end if;

  v_email := nullif(lower(trim(r.contact_email)), '');
  if v_email is null then
    raise exception 'the request has no email address' using errcode = '55000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':' || v_email, 2));

  select c.id into found_client
  from public.clients c
  where c.organization_id = p_org and c.email = v_email and c.archived_at is null
  order by c.created_at, c.id
  limit 1;

  if found_client is null then
    insert into public.clients
      (organization_id, status, display_name, email, phone, lead_source, notes)
    values
      (p_org, 'active', trim(r.contact_name), v_email, nullif(trim(r.contact_phone), ''),
       'Online request',
       'Service address from request: ' || trim(r.address))
    returning id into found_client;
  end if;

  update public.requests set client_id = found_client
  where organization_id = p_org and id = r.id;
  return found_client;
end;
$$;

revoke execute on function private.client_for_request(uuid, uuid) from public, anon, authenticated;

------------------------------------------------------------------------------
-- create_request_quote_draft: a new draft revision for a request. A copy
-- keeps the copied quote's lines; otherwise there is one line per requested
-- service (the cart, or the request's one service), priced from the catalog.
------------------------------------------------------------------------------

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

revoke execute on function public.create_request_quote_draft(uuid, uuid, uuid)
  from public, anon, service_role;
grant execute on function public.create_request_quote_draft(uuid, uuid, uuid)
  to authenticated;
