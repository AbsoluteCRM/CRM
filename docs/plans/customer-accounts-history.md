# Plan: Customer accounts, part 3: visits and invoices (issue #46)

- **Slug / branch**: `customer-accounts-history` /
  `feat/customer-account-history`
- **Tier**: full. It recreates and re-grants portal read functions and
  adds procedures and pages.
- **Status**: draft. Not audited. It is audited and approved on its own
  before its branch is created, after part 1
  ([customer-accounts.md](customer-accounts.md)) has merged.
- **Confidence**: 40%. Whether this part exists, and which columns
  customers see, are the user's answers to part 1's Q1 and Q5.
- **Plan-mode file**: none.

## Original request

The issue (#46): "quote email that sends 'accept and create account'". The
user's answer: "Yes, but disabled and opt-in." The coordinator's summary
includes seeing visits and invoices while signed in; part 1's Q1 asks the
user to confirm it.

## Goal

A linked customer sees their upcoming and past visits and their non-draft
invoices with payments, for companies that have opted in. Part 1 closed
the underlying reads; this part reopens them with only the columns the
user approves.

## Decisions

Inherits part 1's decisions and answers. Agent defaults, pending part 1's
Q5:

- **D1 Completion notes hidden**: `portal_my_visits` is recreated without
  `completion_notes` (workers write them for the office).
- **D2 Access notes hidden**: `portal_my_properties` is recreated without
  `access_notes` (gate codes and crew notes).
- **D3 Payments only on issued invoices**: `portal_my_payments` joins
  `invoices` and keeps `status <> 'draft'`, matching
  `portal_my_invoices`, so the read states the rule that
  `guard_payment_invoice` enforces today.

## Open questions

- Part 1's Q1 (is this part built) and Q5 (completion and access notes).
- Whether jobs are shown on their own or only through visits (default:
  only through visits; `portal_my_jobs` stays closed).

## Changes

### Schema: migration `customer_account_history`

- `drop function public.portal_my_visits(date, date)` and recreate it per
  D1; `drop function public.portal_my_properties()` and recreate it per
  D2; `create or replace` `portal_my_payments` per D3 (same columns).
- Re-grant `execute` to `authenticated` only (not `service_role`) on
  `portal_my_visits`, `portal_my_properties`, `portal_my_invoices`,
  `portal_invoice_lines`, `portal_my_payments`.

### pgTAP

`supabase/tests/customer_account_history_test.sql`: visits without notes,
only linked clients, cancelled excluded; properties without access notes;
invoices and payments non-draft only; a switched-off company hidden; a
member of the company sees nothing; `portal_my_jobs` still closed.

### Procedures

| Procedure                  | Input                                | Output                                         | Who            |
| -------------------------- | ------------------------------------ | ---------------------------------------------- | -------------- |
| `customerAccount.visits`   | `{ from?, to? }` (dates, ≤ 400 days) | `portal_my_visits` rows                        | signed-in user |
| `customerAccount.invoices` | none                                 | `portal_my_invoices`                           | same           |
| `customerAccount.invoice`  | `{ invoiceId }`                      | header + `portal_invoice_lines` + its payments | same           |

### Routes and UI

| Route               | Screen                   | States                                                   |
| ------------------- | ------------------------ | -------------------------------------------------------- |
| `/account/visits`   | Upcoming and past visits | loading; empty; populated (next 60 days and last 90)     |
| `/account/invoices` | Invoices and payments    | loading; empty; populated; overdue badge; invoice detail |

## Commits

1. `Add customer account history plan` (planner): this file, audited.
2. `Add customer account history migration and tests` (main agent).
3. `Regenerate database types` (main agent).
4. `Add visits and invoices to the customer account` (implementer):
   procedures, pages, stories, tests.
5. `Record customer account history screens` (main agent).
6. `Mark the customer account history plan implemented` (main agent).

## Verify command

```
pnpm lint && pnpm check && pnpm exec vitest run && pnpm exec tsc --noEmit
```

## Audit log

_No audit rounds yet._

## Scope-change log

_None._
