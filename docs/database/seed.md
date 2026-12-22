# Demo data

`supabase/seed.sql` loads two demo organizations into a Supabase project,
and `supabase/seed/teardown.sql` removes them. Both are plain SQL. Run them
with the Supabase MCP `execute_sql` tool (pass the whole file) or with psql.

| Slug             | Name                         | Purpose                                                               |
| ---------------- | ---------------------------- | --------------------------------------------------------------------- |
| `absolute-demo`  | Absolute Landscaping (Demo)  | The presentation demo: every live screen full, with a year of history |
| `northside-demo` | Northside Snow & Yard (Demo) | A small second tenant, for checking that tenants stay apart           |

## Prerequisites

- The migrations in `supabase/migrations/` are applied.
- The people who will sign in to the demo have accounts. Name them with
  these settings, in the same session or `execute_sql` call, before the
  seed:

  ```sql
  select set_config('seed.owner_email',      'owner@example.com', false);
  select set_config('seed.admin_email',      'admin@example.com', false);
  select set_config('seed.dispatcher_email', 'dispatch@example.com', false);
  select set_config('seed.worker_email',     'crew@example.com', false);
  ```

  The owner owns both orgs; when `seed.owner_email` is unset, the first user
  in `auth.users` (oldest `created_at`) does. The admin, dispatcher and
  worker get those roles in `absolute-demo`; when a setting is unset, that
  role goes to a made-up member without a login (Alex Martin, Dana Ruiz,
  Marco Bellini). The worker leads Truck 1 - NW, which has a route today.
  A setting that names no user raises an error and creates nothing. If no
  user exists at all, the seed raises a notice and creates nothing.

  More logins can join with `seed.extra_members`, a comma-separated
  `email:role` list (role defaults to `worker`). One whose email matches a
  made-up member (for example `wes.kowalski@example.com`) takes that member
  over, crew and all; owners are added to `northside-demo` too.

  ```sql
  select set_config('seed.extra_members',
    'qa@example.com:owner,wes.kowalski@example.com:worker', false);
  ```

  A login's display name is their profile name, else the name they use in
  another org, else the part of their email before the `@`.

## Apply

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed.sql
```

Or pass the settings and the file's contents to `execute_sql` in one call.
The whole seed takes a few seconds.

The file is a set of helper functions (in `pg_temp`, so they last only for
the session) and then seven blocks: `absolute-demo` in five parts, then
`northside-demo`. Each block is its own transaction. Part 1 is skipped if
the slug exists; each later part finds the org by slug and is skipped if its
data is already there (requests, routes, invoices, time off). So re-running
the file changes nothing, and under psql, if a call fails part way, running
it again finishes the rest. `execute_sql` may run the whole call as one
transaction, so there a failure rolls everything back; to split the work,
send the helpers with one block per call. A part on its own needs the helpers in the same
session.

To get fresh data (the dates have gone stale), run the teardown and then the
seed again.

## Remove

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed/teardown.sql
```

The teardown deletes the two demo orgs and everything in them, including
anything people added to them while using the demo. It never touches other
orgs or auth users. Deleting an org cascades, but several foreign keys are
`on delete restrict` (payments, invoice visits, jobs, quote messages,
quotes, requests, routes, shifts, taxes), and a single cascade can reach
them in any order. So the script deletes those children first and the
organization last. A missing slug is skipped with a notice, so it is safe to
re-run.

## What `absolute-demo` contains

A Calgary landscaping and snow-removal company (America/Edmonton, CAD, GST
only). All dates are relative to the day you run the seed: a year of history
behind it and eight weeks of visits ahead. The work follows the seasons:
lawn mowing May to October, snow clearing and sanding November to March,
fertilizer May to September, spring and fall cleanups, summer hedges, mulch
and sod, fall gutters, and holiday lights installed in November and taken
down in January. The counts below are from a seed run on 7 December; other
days give similar numbers.

| Table                                                          | Rows            | Notes                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organization_members`                                         | 20              | Owner, admin, dispatcher and crew lead (logins, see Prerequisites), 14 active workers without a login, 1 `invited`, 1 `disabled`. Working days and hours, ratings, certifications from their crew's work, and jobs completed and hours worked from the visits they finished                                                       |
| `organization_invitations`                                     | 3               | One linked to the invited worker, one pending without a member row, one expired. Token hashes are random, so the links can't be used                                                                                                                                                                                              |
| `member_pay_rates`                                             | 16              | One per worker, plus a raise for the Truck 1 lead                                                                                                                                                                                                                                                                                 |
| `time_off`                                                     | 7               | Approved, pending, declined (with a review note) and cancelled; sick, vacation and personal; past and upcoming                                                                                                                                                                                                                    |
| `crews` / `crew_members`                                       | 5 / 14          | Truck 1 - NW (the worker login leads it), Truck 2 - NE, Truck 3 - South, Truck 4 - Commercial and Enhancements, each with a lead. One active worker is on the bench. Built with `move_crew_member` and `set_crew_lead`                                                                                                            |
| `tax_rates` / `service_default_taxes`                          | 1 / 13          | GST 5%                                                                                                                                                                                                                                                                                                                            |
| `services`                                                     | 13              | 12 active and 1 archived. Every unit, every frequency, seasons that wrap over new year, one year-round, and every precipitation setting                                                                                                                                                                                           |
| `service_regions` / `service_areas` / `service_area_rotations` | 1 / 6 / 1       | Calgary: NW (Truck 1), NE (Truck 2), SW and SE (Truck 3), a downtown core over NW and NE at priority 10 (Saturdays to Truck 1), and an unassigned area at the south edge                                                                                                                                                          |
| `clients`                                                      | ~115            | 96 households (names from two lists, each pair once), 18 companies (HOAs, clinics, a church, a school, retail, a property group), and the clients made from approved quotes. Active, leads (recent) and inactive (4 archived); 2 tax exempt. Long-time clients go back over a year. Households bill to their home property        |
| `client_contacts`                                              | 14              | On the companies, with primary and billing contacts                                                                                                                                                                                                                                                                               |
| `properties`                                                   | ~125            | One per household (a few with a rental too) placed around 30 real neighbourhood centres, the companies' sites, one property in the unassigned area, one in Cochrane (outside every area) and one not geocoded. Street names are made up                                                                                           |
| `requests`                                                     | 40              | submitted 9, reviewing 5 (2 with an `info_needed` note, 3 with a draft quote), estimated 10, approved 4, converted 6, rejected 5 (2 outside the service area, 3 declined), scheduled 1. Every source. New contacts as well as existing clients                                                                                    |
| `quotes` / `quote_line_items`                                  | 30 / ~35        | draft 5 (2 without a request), sent 10, expired 2 (superseded by revisions at 10% off), approved 4 (one with its optional line chosen), converted 6, declined 3. Backdated to their requests                                                                                                                                      |
| `quote_messages`                                               | 10              | Conversations on 4 quotes, between the client and the admin (or owner)                                                                                                                                                                                                                                                            |
| `jobs`                                                         | ~450            | Recurring programs per property, one job per season (finished seasons `completed`): lawn weekly or biweekly, snow weekly (companies twice a week), sanding, fertilizer monthly. Seasonal one-offs. 6 jobs converted from quotes, today's call-ins, and 5 upcoming one-offs with no crew                                           |
| `visits`                                                       | ~4,900          | Past visits completed by the crew lead (some with notes), snow visits skipped on days with no snow, lawn visits rained out now and then, a few no-shows. Today's by the clock. One callback unscheduled                                                                                                                           |
| `routes` / `route_stops`                                       | ~1,100 / ~4,900 | One route per crew per working day, every crewed visit a stop, in window order. Past `completed`, today `in_progress`, the next six days `published`, later ones `draft`                                                                                                                                                          |
| `invoices` / `payments`                                        | ~885 / ~800     | Recurring work billed per client per month after the month ends (companies with a billing period), one-offs the next day. Most older invoices paid (e-transfer, card, cash, cheque); recent ones a mix of paid, part paid and open; a few late payers overdue; this week's one-offs partly still drafts; one voided and re-issued |

## What `northside-demo` contains

The same owner, so the org switcher shows both demo orgs: 2 workers without
a login in one crew, GST, 3 services, 4 clients with properties in north
Calgary, a recurring job with 16 visits, a new request, and a request with a
draft quote (Q-1001, its own numbering). Its people, clients and
addresses don't overlap with `absolute-demo`'s (service and tax names do),
so anything leaking across tenants is easy to spot.
Because one user owns both, this checks the app's org filter. To check RLS
between users, sign in as someone who is in neither demo org.

## How it writes

The seed runs as the database owner, so RLS doesn't apply. Inside each block
it sets `request.jwt.claims` to the owner (transaction-local), so the app's
own functions run as they do for a signed-in owner: `create_quote_draft`,
`record_quote_delivery`, `generate_visits`, `create_invoice_for_visits`,
`move_crew_member` and `set_crew_lead`. Quote links are minted with
`send_quote_as` for the owner, as trusted code does behind `quotes.send`.
Quote approval and decline go through `portal_token_accept_quote` (user
agent `seed`) and `portal_token_decline_quote` with the claims cleared and
no session user, as the service role calls them from the public quote page.
So `approved_by_user_id` is null and `approved_via` is `customer_link`, as for
a real client approval, and a new contact's client is created at approval,
as in the app (until then the quote has no client and no tax).

No derived column is written directly. Document numbers, line amounts, tax
snapshots, totals, amount paid, invoice status, visit windows, route rosters
and planned starts, request statuses and service-area assignment all come
from the schema's triggers and functions. `created_by`-style columns are
stamped with the owner.

Some rows are written directly, because there is no function for them or
the function doesn't fit:

- **Requests** are inserted directly (as staff-entered requests), not through
  `submit_request`, which allows 5 submissions per client (IPv4 address or IPv6 /64) per hour.
  `submitted_at` is backdated. The `reviewing`, `rejected` and `scheduled`
  statuses are set directly, as staff do.
- **Quote lines, line taxes and messages** are inserted directly, as the
  quote builder does. `post_quote_message` stamps the current time, so
  messages are inserted with backdated times instead.
- **Jobs, job lines, visit statuses, routes, route stops, invoice issue,
  payments, time off and member details** are plain inserts and updates.
  Created, sent, approved, issued and paid times are backdated.
- The seed runs `analyze` on the tables it fills, because thousands of new
  rows without statistics make the planner pick very slow plans.

## Caveats

- The data is a snapshot of the moment you seed, including today's visit
  statuses (done or in progress by the clock). Seed on the morning of a
  presentation to have today's routes part done. Re-seed (teardown, then
  seed) to bring it back to today.
- Quote links, invitation links and Stripe are not usable: tokens are
  random and never stored, and no Stripe ids exist.
- All emails other than the logins are `@example.com`, and phone numbers
  are `555-01xx`. Neighbourhoods are real; streets, people and businesses
  are made up.
- Shifts, visit time entries, attachments, portal users and optimization
  runs are not seeded.
- The add-ons below were written for the older, smaller seed. `seed.sql`
  now covers what they add, so they aren't needed for the demo; they run
  against every org, so running them would add to the demo too.
- Validated on a local Supabase Postgres 17 image (the project runs
  PostgreSQL 17) with GoTrue's auth schema and stand-ins for Supabase
  storage.

## Jobs history (`supabase/seed/seed_jobs_history.sql`)

An add-on for any company, run after the main seed (or on a real company):
paste it into the Supabase SQL Editor and run it as the postgres user. It is
data only, so nothing is recorded in `supabase_migrations.schema_migrations`.
For every company that has a crew with members, an active client with a
property, and a priced service, it adds:

- **50 past one-off jobs** over the last nine weeks: mostly completed (by
  the crew lead, with completion notes, an invoice issued the next day, and
  a payment for most invoices older than ten days), plus a few cancelled,
  skipped and no-show visits.
- **50 upcoming one-off jobs**: 5 today and the rest over the next five
  weeks, 5 of them without a crew.

Jobs use the company's real clients, properties (geocoded ones when there
are at least five), crews and services (priced per visit or per hour when
there are at least three). They are marked with
`internal_notes = 'seed_jobs_history'`.

It then fixes up the whole company, including other seeds' rows:

- every visit whose job has a crew gets a route stop on that crew's route
  for the day (routes are created as `completed`, `in_progress` or
  `published` by date), with stops ordered and planned by arrival window;
- assigned visits before today that are still `scheduled` are completed,
  and today's assigned visits are completed or in progress by the clock;
- completed visits without completion notes get one.

Re-running adds no more jobs; the fix-ups only touch rows that need them.
The block at the bottom of the file removes the 100 jobs (with their
invoices and payments) and any routes left without stops.

## Recurring jobs (`supabase/seed/seed_recurring_jobs.sql`)

A second add-on, run the same way (SQL Editor as the postgres user, data
only, after the main seed and `seed_jobs_history.sql` if you use them). For
every company with a crew that has members, an active client with a property,
and a priced service offered weekly, biweekly or monthly (per visit or per
hour), it adds:

- **About 30 in-season recurring jobs.** The service must be in season on the
  day you run it (or year-round). Weekly, biweekly or monthly, on one weekday
  Monday to Saturday, started up to eight weeks ago (or at the start of the
  season, if later), with visits for the next six weeks.
- **Up to 12 jobs from the season that just ended** (only if it ended in the
  last 150 days): `completed`, with an `end_date`, ten weeks of visits, all
  done.
- Prices come from the service's listed price. Hourly services use the
  service's duration as the quantity; companies get 2 to 4 units per visit
  and monthly (`periodic`) billing. GST is added from the company's tax rate
  unless the client is tax exempt.
- Past visits are completed by the crew lead, with a few skipped for weather
  or no-shows. Completed visits in months that have ended are invoiced per
  client per month, and most are paid (some part-paid or open). The current
  month is left unbilled.
- Route stops for every visit whose job has a crew, and today's visit
  statuses by the clock (the same fix-ups as the jobs history seed).

Jobs are marked `internal_notes = 'seed_recurring_jobs'`. A company that
already has them gets no more. The block at the bottom of the file removes
them, with their invoices and payments. Validated on a local PostgreSQL 16 with
PostGIS after the main seed and `seed_jobs_history.sql`: 48 jobs, about 700
visits and about 36 invoices across the two demo orgs, and a second run added
nothing.

## Check what was loaded

```sql
select o.slug,
  (select count(*) from public.clients c where c.organization_id = o.id) as clients,
  (select count(*) from public.requests r where r.organization_id = o.id) as requests,
  (select count(*) from public.quotes q where q.organization_id = o.id) as quotes,
  (select count(*) from public.jobs j where j.organization_id = o.id) as jobs,
  (select count(*) from public.visits v where v.organization_id = o.id) as visits,
  (select count(*) from public.invoices i where i.organization_id = o.id) as invoices
from public.organizations o
where o.slug in ('absolute-demo', 'northside-demo');
```
