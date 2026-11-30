-- Make a member available again on a date range: owners and admins clear
-- approved time off between two dates. Rows fully inside the range are
-- cancelled; rows that stick out are trimmed, and a row that covers the whole
-- range and more is split in two. Pending requests are left for review.
-- See docs/database/tables/tenancy.md ("time_off").

create function public.clear_time_off(p_member_id uuid, p_start date, p_end date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  org uuid;
  t public.time_off;
  changed integer := 0;
begin
  select organization_id into org from public.organization_members where id = p_member_id;
  if org is null or not private.has_org_role(org, '{owner,admin}') then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
  if p_end < p_start then
    raise exception 'the end date is before the start date' using errcode = '22023';
  end if;
  -- The same lock as private.assert_no_time_off_overlap, so a concurrent
  -- record or request for this member waits for the split to finish.
  perform pg_advisory_xact_lock(hashtextextended(p_member_id::text, 3));

  for t in
    select * from public.time_off
    where organization_id = org and member_id = p_member_id
      and status = 'approved'
      and start_date <= p_end and end_date >= p_start
    order by start_date
    for update
  loop
    if t.start_date >= p_start and t.end_date <= p_end then
      update public.time_off set status = 'cancelled' where id = t.id;
    elsif t.start_date < p_start and t.end_date > p_end then
      update public.time_off set end_date = p_start - 1 where id = t.id;
      insert into public.time_off
        (organization_id, member_id, kind, start_date, end_date, note, status,
         requested_by_member_id, reviewed_by_member_id, reviewed_at, review_note)
      values (org, t.member_id, t.kind, p_end + 1, t.end_date, t.note, 'approved',
              t.requested_by_member_id, t.reviewed_by_member_id, t.reviewed_at, t.review_note);
    elsif t.start_date < p_start then
      update public.time_off set end_date = p_start - 1 where id = t.id;
    else
      update public.time_off set start_date = p_end + 1 where id = t.id;
    end if;
    changed := changed + 1;
  end loop;

  return changed;
end;
$$;

revoke execute on function public.clear_time_off(uuid, date, date) from public, anon;
grant execute on function public.clear_time_off(uuid, date, date) to authenticated;
