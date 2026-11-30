-- Made-up team details for the Team page:
--   1. Certifications for every active contractor (role 'worker'), based on
--      the work their crew does.
--   2. A Calgary phone number for every team member, all roles.
--
-- Run in the Supabase SQL Editor as the postgres user. No schema change, so
-- nothing to record in supabase_migrations.schema_migrations.
--
-- Safe to run again. Certifications are only ever added (existing ones are
-- kept and nothing is duplicated). Phone numbers come from each member's
-- position in their company, so a rerun gives the same numbers.

------------------------------------------------------------------------------
-- 1. Certifications
------------------------------------------------------------------------------
-- Every active contractor gets the two basics an Alberta landscaping crew
-- needs (first aid and WHMIS). On top of that, each certification below is
-- added when their crew has done (or is booked for) a matching service:
--   fertilizer / weed / pest          -> Alberta Pesticide Applicator (Landscape)
--   snow / ice / sanding / salt       -> SIMA Snow & Ice Safety
--   holiday lighting / gutters / roof -> Fall Protection (Working at Heights)
--   hedges / trees / pruning          -> Chainsaw & Pruning Safety
--   sod / mulch / planting            -> Landscape Industry Certified Technician
-- Contractors who aren't on a crew get the basics only.

with crew_work as (
  -- Service names each crew has work for, from the jobs assigned to it.
  select cm.organization_id, cm.member_id,
         string_agg(distinct lower(coalesce(s.name, l.description)), ' | ') as work
  from public.crew_members cm
  join public.jobs j
    on j.organization_id = cm.organization_id and j.preferred_crew_id = cm.crew_id
  join public.job_line_items l
    on l.organization_id = j.organization_id and l.job_id = j.id
  left join public.services s
    on s.organization_id = l.organization_id and s.id = l.service_id
  group by cm.organization_id, cm.member_id
),
earned as (
  select m.id,
    array_remove(array[
      'Standard First Aid & CPR (Level C)',
      'WHMIS 2015',
      case when w.work ~ '(fertili|weed|pest|herbicid|spray)'
        then 'Alberta Pesticide Applicator (Landscape)' end,
      case when w.work ~ '(snow|ice|sanding|salt|plow)'
        then 'SIMA Snow & Ice Safety' end,
      case when w.work ~ '(holiday|lighting|light install|gutter|roof)'
        then 'Fall Protection (Working at Heights)' end,
      case when w.work ~ '(hedge|tree|prun|shrub)'
        then 'Chainsaw & Pruning Safety' end,
      case when w.work ~ '(sod|mulch|planting|garden bed)'
        then 'Landscape Industry Certified Technician' end
    ], null) as certs
  from public.organization_members m
  left join crew_work w
    on w.organization_id = m.organization_id and w.member_id = m.id
  where m.role = 'worker' and m.status = 'active'
)
update public.organization_members m
set certifications = array(
  -- Keep what they had, in order, then add anything new.
  select c from (
    select c, min(ord) as ord
    from unnest(m.certifications || e.certs) with ordinality as x(c, ord)
    group by c
  ) merged
  order by ord
)
from earned e
where e.id = m.id
  and not (e.certs <@ m.certifications);

------------------------------------------------------------------------------
-- 2. Phone numbers
------------------------------------------------------------------------------
-- Calgary area codes (403, 587, 825, 368) with 555-0100 to 555-0199, the
-- range set aside for fictional numbers, so none of them reach a real
-- person. Numbers are unique within a company (up to 100 members) and use
-- the app's format, "(403) 555-0142".
--
-- This replaces every member's phone, including real ones. To fill in only
-- members with no phone yet, uncomment the last line.

with numbered as (
  select id,
         row_number() over (partition by organization_id order by created_at, id) - 1 as n
  from public.organization_members
)
update public.organization_members m
set phone = format(
  '(%s) 555-%s',
  (array['403', '587', '825', '368'])[1 + (('x' || substr(md5(m.id::text), 1, 4))::bit(16)::integer % 4)],
  lpad((100 + numbered.n % 100)::text, 4, '0')
)
from numbered
where numbered.id = m.id
  -- and coalesce(trim(m.phone), '') = ''
;
