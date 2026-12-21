# Onboarding UI

**Route**: `/onboarding` (`src/routes/_authed/onboarding.tsx`), reached from
"Add a company", "Set up a new company", or automatically for a signed-in user
with no company (`PageShell`).

## Steps

Company, Address, Service area, Services, Business hours. The earlier "Team
size" step is gone: there is nowhere to store it, so it is not asked.

## What is saved

"Create my workspace" creates the organization (`create_organization`), then
writes to the new organization only, passing its id explicitly on every call
(the settings and services hooks fix the active organization at render, which
may be a different company):

- address, city, province and postal code (`settings.updateProfile`);
- business hours and service areas in one `settings.updateSettings` call;
- the chosen services (`services.create`), after listing existing services and
  creating only the ones whose name is missing.

The done screen lists only what was created. The default service list still
comes from the demo seed (`DEFAULT_SERVICES`).

## Failure and retry

If any write fails the form returns with a message naming the step ("Couldn’t
save your services: ..."). The organization is remembered, so Create my
workspace again does not create a second one: profile and settings writes set
the same values and services already created are skipped (the name is unique
per company). The user can go Back to fix a value the server rejected first.

**Code**: `src/components/crm/onboarding-persist.ts` (the writes, tested in
`onboarding-persist.test.ts`), `src/routes/_authed/onboarding.tsx`.

**Shots**: not captured; the hosted database is not reachable from the
implementation environment.
