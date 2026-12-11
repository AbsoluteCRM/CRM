-- Runner self-check: two plan lines. Must fail with "more than one plan line".
-- expect-reason: more than one plan line
begin;
set local search_path = extensions, public;

select plan(1);
select ok(true, 'only');
select '1..1';

rollback;
