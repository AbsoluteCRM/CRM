-- Runner self-check: no finish(), so no plan line is printed. Must fail with
-- "missing plan line".
-- expect-reason: missing plan line
begin;
set local search_path = extensions, public;

create temp table _tap (n serial primary key, line text);
select no_plan();

insert into _tap (line) select ok(true, 'first');
insert into _tap (line) select ok(true, 'second');

select string_agg(line, e'\n' order by n) as tap from _tap;

rollback;
