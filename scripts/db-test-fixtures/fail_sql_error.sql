-- Runner self-check: a SQL error after a passing test. Must fail because
-- psql exits non-zero.
-- expect-reason: psql exited with status
begin;
set local search_path = extensions, public;

select plan(2);
select ok(true, 'first');
select count(*) from db_test_fixture_table_that_does_not_exist;
select * from finish();

rollback;
