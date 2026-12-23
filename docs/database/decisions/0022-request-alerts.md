# 0022. Request alerts: a polling sender

- **Status**: Accepted (2026-12-21)
- **Date**: 2026-12-21
- **Plan**: [request-alerts.md](../../plans/archive/request-alerts.md) (issue #45)

## Context

Office staff who opted in should get an email when a customer submits the public
request form. The email must not slow down or fail the submission, must not be
sent more than once every 10 minutes or 24 times a day to one person, and must
still cover a request after an outage or a restart. Production is one
long-running Node container ([deploy.md](../../deploy.md)). There is no queue,
job library or email SDK.

## Decision

- **The production server polls.** A Nitro plugin starts a 30-second timer that
  calls `claim_request_alert()` with the service-role client and sends what it
  returns with one `fetch` to Resend. Nothing runs on the customer's submission
  path, and there are no triggers on `requests`.
- **The database decides who is due.** One function picks one person, records
  the attempt and returns the email's contents, under an advisory lock, so two
  servers or an overlapping deploy can't send the same email.
- **Progress is per person**, as `alerted_through` on the opt-in. It moves only
  after Resend accepts the email, so a failed or unknown send is covered by a
  later one.
- **Companies take turns.** For someone in several companies, the one tried
  least recently goes first, so one whose emails keep failing can't hold back
  the others.
- **Failures are classed.** A send known not to have happened is marked
  `failed` and doesn't use up one of the 24. An unknown outcome does, because
  the email may have arrived.
- **Only a server told to send does**: `REQUEST_ALERTS_SENDER=1` and valid
  email settings. The variable is the real gate. The code also asks for
  `NODE_ENV=production`, but that is fixed at build time: any built server
  passes it, whatever its environment says, so it only keeps `pnpm dev` from
  sending.

Not chosen: sending from `portal.submit` (slows or fails the customer's
request), a database trigger with `pg_net` (puts the email key in the database),
and an Edge Function on `pg_cron` (a second deployment with its own secrets).

## Consequences

- An email arrives about 30 to 60 seconds after a request.
- Each server set to send queries the database every 30 seconds.
- An unknown outcome can delay a catch-up by up to 20 hours once the 24 are
  used; no request is dropped.
- A second server needs no coordination beyond the claim lock.
