-- Runner self-check: direct selects with a declared plan. Must pass.
begin;
set local search_path = extensions, public;

select plan(2);
select ok(true, 'first');
select ok(true, 'second');
select * from finish();

rollback;
