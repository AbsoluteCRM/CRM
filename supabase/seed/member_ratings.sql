-- Made-up customer ratings for team members, so the Team page's "Avg.
-- rating" card and the Performance tab have something to show. There is no
-- customer feedback feature yet; organization_members.rating is the stored
-- value both read.
--
-- Gives every active contractor and dispatcher with no rating one between
-- 3.8 and 5.0, picked from their id so reruns give the same numbers. Owners
-- and admins are left unrated.
--
-- Run in the Supabase SQL Editor as the postgres user. No schema change, so
-- nothing to record in supabase_migrations.schema_migrations. Safe to run
-- again: members who already have a rating are skipped.
--
-- To remove the made-up ratings again (this clears every rating):
--   update public.organization_members set rating = null;

update public.organization_members
set rating = 3.8 + (('x' || substr(md5(id::text), 1, 4))::bit(16)::integer % 13) / 10.0
where rating is null
  and status = 'active'
  and role in ('worker', 'dispatcher');
