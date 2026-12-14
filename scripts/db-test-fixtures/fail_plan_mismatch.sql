-- Runner self-check: three tests planned, two run. Must fail with
-- "planned 3, ran 2".
-- expect-reason: planned 3, ran 2
begin;
set local search_path = extensions, public;

select plan(3);
select ok(true, 'first');
select ok(true, 'second');
select * from finish();

rollback;
