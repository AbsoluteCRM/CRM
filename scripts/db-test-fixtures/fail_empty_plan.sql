-- Runner self-check: a plan of zero tests. Must fail with "plan is 1..0".
-- expect-reason: plan is 1..0
begin;
set local search_path = extensions, public;

select '1..0';

rollback;
