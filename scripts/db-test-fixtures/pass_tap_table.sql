-- Runner self-check: a _tap table printed as one string_agg cell. Must pass.
begin;
set local search_path = extensions, public;

create temp table _tap (n serial primary key, line text);
select no_plan();

insert into _tap (line) select ok(true, 'first');
insert into _tap (line) select ok(true, 'second');

insert into _tap (line) select * from finish();
select string_agg(line, e'\n' order by n) as tap from _tap;

rollback;
