# Plan: Recurring jobs seed

- **Slug / branch**: `seed-recurring-jobs` / `claude/project-thread-l4vbnd`
- **Tier**: light (data-only SQL, no schema, auth or app code)
- **Status**: implemented

## Original request

> the list of jobs is really small, and i need someone to populate it with
> proper data (make sure its real clients/services/prices etc) so that it
> inflates all other parts of our app

## Decision

Eric chose the "Recurring jobs add-on" over more one-off jobs or running the
existing seed only. `seed_jobs_history.sql` (PR #108) already adds 100 one-off
jobs; recurring work was what was missing.

## What changes

- `supabase/seed/seed_recurring_jobs.sql`: data-only, idempotent, built on a
  company's own clients, properties, crews, services and tax rate.
- `docs/database/seed.md`: a section describing it.

## Out of scope

Applying it to the hosted database. It is run by hand in the SQL Editor.
