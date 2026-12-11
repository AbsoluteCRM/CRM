-- Runner self-check: one failing assertion. Must fail with "not ok".
-- expect-reason: not ok:
begin;
set local search_path = extensions, public;

create temp table _tap (n serial primary key, line text);
select no_plan();

insert into _tap (line) select ok(true, 'passes');
insert into _tap (line) select ok(false, 'fails');

insert into _tap (line) select * from finish();
select string_agg(line, e'\n' order by n) as tap from _tap;

rollback;
