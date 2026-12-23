# Plan: fix the sign-in and company-loading races

## Audit fixes: status

Suspended 2026-12-23. Remove this section when the fixes are in. **The body below doesn't have them yet, so it isn't ready to build.** The prototype is on this branch, applied to current `main`, still with the old sign-out text.

- **1. Sign-out with an expired token while offline: not started.** No way to clear the session has been found or tested. Read in auth-js 2.117.2 (`GoTrueClient`), not run for this case:
  - `_signOut` returns the session error before `removeCurrentSession()`, unless the error is `AuthSessionMissingError`. This matches the audit.
  - `_removeSession` is what emits `SIGNED_OUT`; it is private. Events go to other tabs over a `BroadcastChannel` named after the storage key.
  - A refresh already running drops its new tokens if the stored session was removed meanwhile, so clearing storage should stop a revival.
  - `@supabase/ssr` always keeps the session in cookies and ignores a custom `auth.storage`, so clearing means clearing those cookies.
  - Next: look for a public call that reaches `_removeSession` offline. If there is none, try clearing the cookies and setting the app's user to null ourselves, and check other tabs. Prove it with the real client and a stubbed `fetch`. Then add a fake mode that fails without `SIGNED_OUT`, and a story.
- **2. Message wiped on `/accept-invite`: not started.** Cause as the audit gives it (`accept-invite.tsx:45-48`). Needs a fix and a story.
- **Old text only in `auth/context.stories.tsx:134` on main: not started.** B4's "Text" line below still names two stories.
- **Verify command with the new text: not run.** The last pass (1,464 tests) used the old text.
- **Toast when `/sign-in`'s chunk isn't loaded and the device is offline: not started.**
- **Toast time: not started.** `toast()` in `lib/toast.tsx` removes every message after 3.8 s.
- **Two extra running-app steps: not added.**
- **Prototype onto current main: done.**

- **Slug / branch**: `session-races` / `fix/session-races`
- **Tier**: full (auth and organization context, both security-gated)
- **Status**: draft
- **Confidence**: not ready until the audit fixes are in. The bugs, fixes and landing page rest on user decisions, and every change below ran in a scratch copy of `main` at `aa65b3c`. Nothing is open.

## Original request

> Your job is to pick up and work on ALL open github issues for this project. Plan each problem and assign the work to subagents so your thread is kept clean for other works.

Planning #87 found four bugs. Asked whether to fix them, the user answered "Fix after #87".

## Goal

Signed-in people stay signed in through a network failure, signed-out people stay signed out, loading always ends, and a failed sign-out says so. After signing out, people land on `/sign-in`.

## Decisions

| #   | Question                                | Answer                                                                                                                                                     |
| --- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Fix B1 to B4?                           | Yes, in one PR after #87 (2026-12-21)                                                                                                                      |
| Q2  | Where do people land after signing out? | `/sign-in`. Remove the header's own navigation to `/`, so only the guard decides (2026-12-21)                                                              |
| Q3  | What should a failed sign-out say?      | "Signed out on this device. We couldn't reach the server, so other devices may still be signed in." replaces "Could not sign out. Try again." (2026-12-21) |

Agent defaults:

- **D1**: Q2 also covers the "Sign out" buttons on the sign-in and sign-up pages, which go to `/` today. Sign-in stays where it is; sign-up goes to `/sign-in`.
- **D2**: The failure message is a toast, because the header disappears with the session. The sign-in page gets a `Toaster`; the queue already outlives the page change.
- **D3**: After a network failure the session check is not retried (see B1).

## Open questions

None.

## Assumptions

| Assumption                                                          | Verified?                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| auth-js 2.117.2 reports failures as listed under B1                 | Yes, by running the real client against each response                     |
| Hosted access tokens last one hour                                  | No. `supabase/config.toml` says 3600; the hosted setting would confirm it |
| Direct table reads accept a revoked session until its token expires | Not tested. It is how Supabase tokens work, and it is true today          |

## Design refs

- No mock. One toast on the sign-in page, using the existing component. The landing page goes in `docs/design/decisions.md`.

## Layers touched

- [x] Middleware (auth and organization context)
- [x] Routes / loaders (`sign-in.tsx`, `sign-up.tsx`, `accept-invite.tsx`)
- [x] UI components (`Header.tsx`)
- [x] Stories and tests
- [x] Design record (decision entry)

Security-gated paths touched: `src/integrations/auth/**`, `src/integrations/organization/**`, `src/routes/**`. `security` gates the merge.

## Changes

### B1: a network failure signs people out (`auth/context.tsx:52-54`)

- **Cause**: `getUser()` answers `user: null` with an error, and the code reads only `data`.
- **Fix**: return early when `isAuthRetryableFetchError(error)`, exported by `@supabase/supabase-js`. **Every other error still signs the person out.**
- **Users see**: their page stays open instead of jumping to `/sign-in`. Requests that also fail show their own errors.

| Server answer                       | Error                                                 | After the fix                                                          |
| ----------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------- |
| No response, or 500-504 and 520-530 | `AuthRetryableFetchError`                             | Stays signed in                                                        |
| Session revoked                     | `AuthSessionMissingError`, after a `SIGNED_OUT` event | Signed out                                                             |
| User deleted or banned, bad token   | `AuthApiError` 403, with **no event**                 | Signed out by this check alone, so ignoring all errors would be unsafe |

**A revoked session can look signed in only while the server can't be reached.** Then the page shows what any tab already open at the time of revocation shows today, because the check runs only on page load. tRPC checks the user with the server on every request (`trpc/init.ts:55`) and refuses. Direct table reads work until the access token expires; the next refresh is then rejected and the client sends `SIGNED_OUT`.

### B2: a slow check undoes a sign-out (`auth/context.tsx:52-54`)

- **Cause**: the late answer is applied without asking whether the user has changed since.
- **Fix**: count user changes in the existing `createUserChangeTracker` callback. Note the count before calling `getUser()`, and ignore the answer if it has moved. Don't ignore the answer after just any event: the client always sends one on load, so deleted users would stay signed in.
- **Users see**: after signing out, the previous person no longer reappears.

### B3: loading never ends (`organization/context.tsx:205`)

- **Cause**: `reloadAndSelectOrganization` raises `loadVersion` when it starts, which discards the first load's answer. If the reload then throws (lines 209, 216 or 222), nothing sets the state.
- **Fix**: read `loadVersion` at the start and raise it only just before the successful `setState`. Add a `latestReload` counter, checked beside the version, so the newest of two reloads still wins.
- **Users see**: their companies load even if opening a team failed. If the first load answers while a reload runs, its company can show briefly before the chosen one.

### B4: the failure message never appears (`Header.tsx:420-424`, `sign-in.tsx:64-67`, `sign-up.tsx:64-67`)

- **Cause**: nothing catches the rejection from `signOut()`.
- **Fix**: `signOut().catch((e: Error) => toast(e.message, 'warning'))` in all three. Remove `navigate` from the header and sign-in handlers, and the header's now unused `useNavigate`. Sign-up navigates to `/sign-in` afterwards. Render `<Toaster />` in `sign-in.tsx`, not in `AuthShell`: error pages use `AuthShell` under the header, so the toast would show twice.
- **Text** (Q3): replace "Could not sign out. Try again." in `auth/context.tsx:93` and `accept-invite.tsx:143`, and in the two stories that expect it (`auth/context.stories.tsx`, `AuthedLayout.stories.tsx`).
- **Users see**: the message on `/sign-in`, where they land.

### Stories

"Fails today" means it failed on the current source and passed with the fix.

| File         | Story                                                                             | Proves                                                                        | Fails today                   |
| ------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------- |
| auth         | `NetworkFailureKeepsUser`, `NetworkFailureFirst`                                  | B1: user and cached data stay; before any event, still loading                | Yes                           |
| auth         | `InvalidSessionSignsOut`                                                          | A 403 `user_not_found` still signs out                                        | No, guards the fix            |
| auth         | `LateCheckAfterSignOut`, `LateCheckAfterSwitch`                                   | B2, including an old user's rejection arriving after a new sign-in            | Yes                           |
| organization | `LoadSurvivesFailedReload`, `LoadSurvivesUserCheck`, `LoadSurvivesMissingCompany` | B3, one per throw                                                             | Yes                           |
| organization | `OlderReloadFirstLoses`                                                           | The older of two reloads loses even when it answers first                     | No, guards the fix            |
| organization | `SwitchUserHidesCompany`, `SignOutHidesCompany`                                   | The `isCurrentUser` filter: no later value holds a company                    | No, asked for in #87's review |
| organization | `SignOutDuringReload`                                                             | The `currentUserId` check: rejects with "Your account changed", saves nothing | No, asked for in #87's review |
| layout       | `NetworkFailureKeepsPage`                                                         | B1 at the guard: still on `/clients?id=7`                                     | Yes                           |
| layout       | `SignOutFailureShows`                                                             | B4: the message shows on `/sign-in`                                           | Yes                           |

- Auth errors in stories are real `AuthRetryableFetchError` and `AuthApiError` objects, because the fix checks the type.
- The layout stories render the real sign-in page. Put it under a small layout route that keeps the text "Public page /sign-in".
- **One story from PR #156 changes**: `SignOutFromMenu` accepted any address but `/clients`. It now requires `/sign-in` as the only address visited. All 34 #156 stories also pass unedited with the fixes.

### Acceptance criteria

1. The "Fails today" stories fail on `main`'s source and pass on the branch.
2. Each edit makes the named story fail, then is reverted: ignore every `getUser` error (`InvalidSessionSignsOut`); drop the change count (`LateCheckAfterSignOut`); drop `latestReload` (`OlderReloadFirstLoses`); drop the raise before `setState` (`ReloadBeatsFirstLoad`); drop the `currentUserId` check (`SignOutDuringReload`); drop the `isCurrentUser` filter (`SwitchUserHidesCompany`); drop the sign-in `Toaster` (`SignOutFailureShows`).
3. The three story files pass five runs in a row.

## Commits

1. `Add plan for session races` (main agent)
2. `Keep the session through network failures and late checks` (implementer): B1, B2 and stories
3. `Let the first company load finish when a reload fails` (implementer): B3 and the organization stories
4. `Land on sign-in after signing out and show failures` (implementer): B4, layout stories, decision entry
5. `Archive the session races plan` (main agent, after the reviews pass): status `implemented`, file moved to `docs/plans/archive/`

## Unhappy paths

- Server unreachable, session invalid, user changed mid-check, reload failing or overtaken: covered by the stories above.
- **Offline with an expired token**: still ends on `/sign-in`. The real client retried for about 25 seconds, then reported no session. The session stays stored, and nothing could load with that token anyway.
- A 429 from the check still signs out, as today, because it isn't a retryable error in this client.

## Out of scope

- Returning to the original page after sign-in, and a server-side guard.
- The reload's "Your account changed" text when its own check fails on the network.
- **PR #112**: this PR doesn't edit `_authed.tsx`, so there is no conflict there. Both edit `Header.tsx` in different places, and a trial merge of that file was clean.

## Dependencies not to add

- None needed. `@supabase/supabase-js` is already a dependency.

## Verify command

```
pnpm lint && pnpm check && env -u VITE_SUPABASE_URL -u VITE_SUPABASE_PUBLISHABLE_KEY -u SUPABASE_SERVICE_ROLE_KEY LD_LIBRARY_PATH="${PLAYWRIGHT_LIBS:-$LD_LIBRARY_PATH}" pnpm exec vitest run && pnpm exec tsc --noEmit
```

On NixOS, set `PLAYWRIGHT_LIBS` to the library folders Chromium needs. Leave it unset elsewhere. The `env -u` part keeps tests off a hosted project set in the shell.

## Verification

- The acceptance criteria above.
- Running app, on the local stack: block `/auth/v1/user` and reload `/clients` (the page stays); sign out (lands on `/sign-in`); block `/auth/v1/logout` and sign out (the message shows); sign out from `/sign-up`.
- N/A: procedure and database tests, because neither changes.

## Scope-change log

_None._
