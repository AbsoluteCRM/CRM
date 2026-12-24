# Plan: fix the sign-in and company-loading races

- **Slug / branch**: `session-races` / `fix/session-races`
- **Tier**: full (auth and organization context, both security-gated)
- **Status**: implemented (2026-12-23; Eric waived the re-audit of the last fix)
- **Confidence**: 95%. The bugs, fixes, landing page and message rest on user
  decisions. Everything below is built. D2, D4 and D6
  are agent defaults the user can veto.

## Original request

> Your job is to pick up and work on ALL open github issues for this project. Plan each problem and assign the work to subagents so your thread is kept clean for other works.

Planning #87 found four bugs. Asked whether to fix them, the user answered "Fix after #87".

## Goal

Signed-in people stay signed in through a network failure, signed-out people stay signed out, and loading always ends. Clicking Sign out always signs this device out, and says so when the server couldn't be reached. After signing out, people land on `/sign-in`.

## Decisions

| #   | Question                                | Answer                                                                                                                                                     |
| --- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | Fix B1 to B4?                           | Yes, in one PR after #87 (2026-12-21)                                                                                                                      |
| Q2  | Where do people land after signing out? | `/sign-in`. Remove the header's own navigation to `/`, so only the guard decides (2026-12-21)                                                              |
| Q3  | What should a failed sign-out say?      | "Signed out on this device. We couldn't reach the server, so other devices may still be signed in." replaces "Could not sign out. Try again." (2026-12-21) |

Agent defaults:

- **D1**: Q2 also covers the "Sign out" buttons on the sign-in and sign-up pages, which go to `/` today. Sign-in stays where it is; sign-up goes to `/sign-in`.
- **D2**: The message is a line on the page people land on, not a toast. It stays until someone signs in or the page reloads. A toast disappears after 3.8 seconds, and could still be showing after the next sign-in, when it would be untrue.
- **D3**: After a network failure the session check is not retried (see B1).
- **D4**: Sign-out waits 5 seconds in total for the server, then signs out on this device only. auth-js alone retries a token refresh for about 25 seconds offline, and waits as long as a hung request does. Until it ends, the person is still signed in.
- **D5**: `/accept-invite` keeps people on the page after "Use another account", because they need the invitation. Q2 doesn't apply there.
- **D6**: When Sign out, in any tab, ends the session a tab had, that tab doesn't return to a page from before, because the next person may be someone else. Sign-in opens the dashboard. This lasts until the next sign-in or a reload. A session that ends any other way, even after an earlier Sign out, and a link opened while signed out, still return to the page. `request-alerts.md` asks for no more than that.

## Open questions

None.

## Assumptions

| Assumption                                                          | Verified?                                                                 |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| auth-js 2.117.2 reports failures as listed under B1                 | Yes, by running the real client against each response                     |
| Hosted access tokens last one hour                                  | No. `supabase/config.toml` says 3600; the hosted setting would confirm it |
| Direct table reads accept a revoked session until its token expires | Not tested. It is how Supabase tokens work, and it is true today          |

## Design refs

- No mock. One existing `Alert` on the sign-in page; `/accept-invite` uses its existing error box. The landing page goes in `docs/design/decisions.md`.

## Layers touched

- [x] Middleware (auth and organization context, new `auth/sign-out.ts`)
- [x] Routes / loaders (`_authed.tsx`, `sign-in.tsx`, `sign-up.tsx`, `accept-invite.tsx`)
- [x] UI components (`Header.tsx`)
- [x] Stories and tests
- [x] Design record (decision entry, `docs/team/ui.md` and shots)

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

### B4: a sign-out that can't reach the server

Three causes on `main`:

- Nothing catches the rejection from `signOut()` (`Header.tsx:422`, `sign-in.tsx:77`, `sign-up.tsx:65`), so no message appears.
- **With an expired token, the person isn't signed out at all.** auth-js 2.117.2 refreshes the token first. When that fails, `_signOut` returns the error before it removes the session, and sends no event. The session cookies stay, and the person is signed in again once back online.
- **When the logout request gets no answer, the person stays signed in**, because auth-js removes the session only after the answer.

**Fix**: a new `src/integrations/auth/sign-out.ts`, called by the auth context:

1. For at most 5 seconds in total (D4), call `getSession()`, which refreshes an expired token, then `auth.admin.signOut(token, 'global')`. That is the request `signOut()` sends, with the person's own token and the publishable key, and no service key. Unlike `signOut()`, it never touches the stored session, so a late answer can't sign out the next person. No logout is sent if the session it gets back isn't the one being signed out, because it is then the next person's.
2. Whatever step 1 did, also an unexpected error, delete this project's session cookies, whole or in parts (`.0`, `.1`), with `clearAuthCookiesAtScopes` from `@supabase/ssr`. The name, `sb-<first part of the host>-auth-token`, is built the way supabase-js builds it. Other cookies stay.
3. Store the session's id (D6) and call `signOut()`. With no session stored it needs no server: auth-js discards any refresh still running, deletes the code verifiers, and sends `SIGNED_OUT` to this tab and the others.
4. Report "not reached" for a timeout or `isAuthRetryableFetchError`. Any other error is the server's answer, including the 401, 403 and 404 that auth-js also treats as signed out. The message would then be untrue, so it isn't shown.

No public call does this alone: `_removeSession` is private, and every `signOut` scope hits the same early return.

**Message** (Q3): the context exposes `signOutWarning`, which is null while anyone is signed in and is cleared by the next sign-in. `sign-in.tsx` shows it above the form. `accept-invite.tsx` shows `error ?? auth.signOutWarning`: a message put in its own `error` state would be wiped by the effect at lines 45-48, which clears it when the user changes. "Could not sign out. Try again." is removed from `auth/context.tsx:93`, `accept-invite.tsx:143` and `auth/context.stories.tsx:134`.

**Landing**: remove `navigate` from the header handler. The guard sends people from the app to `/sign-in`; sign-up navigates there itself.

**Last page** (D6): just before the last step, sign-out stores the id of the session it ended (the token's `session_id`, which refreshes keep and every sign-in changes) in `localStorage`, and in memory in case storage is blocked or full. Nothing else is stored, and nothing needs clearing: no later session matches it. Each tab remembers the id of its last session, and the context's `leftBySignOut` is true when the two match. It is checked on every auth event, and when the stored id changes, because another tab's event can arrive first. `_authed.tsx` then leaves `redirect` out, also after browser Back. `/sign-in` drops a `redirect` already in its address, whichever tab signed out.

**Overlapping sign-outs**: a second click for the same session joins the first. A click for a newer session is a sign-out of its own. If the tab's session is another one by the end of the wait, someone has signed in on another tab, and sign-out leaves that session alone, on the server too.

**Offline landing**: `/sign-in` is a separate file that may not be loaded yet, and the router reloads the page when it can't fetch one. `codeSplitGroupings: []` in `sign-in.tsx` puts the page (2.6 kB) in the main bundle.

### Stories

"Fails today" means it failed on the current source and passed with the fix.

| File         | Story                                                                                   | Proves                                                                        | Fails today                   |
| ------------ | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------- |
| auth         | `NetworkFailureKeepsUser`, `NetworkFailureFirst`                                        | B1: user and cached data stay; before any event, still loading                | Yes                           |
| auth         | `InvalidSessionSignsOut`                                                                | A 403 `user_not_found` still signs out                                        | No, guards the fix            |
| auth         | `LateCheckAfterSignOut`, `LateCheckAfterSwitch`                                         | B2, including an old user's rejection arriving after a new sign-in            | Yes                           |
| organization | `LoadSurvivesFailedReload`, `LoadSurvivesUserCheck`, `LoadSurvivesMissingCompany`       | B3, one per throw                                                             | Yes                           |
| organization | `OlderReloadFirstLoses`                                                                 | The older of two reloads loses even when it answers first                     | No, guards the fix            |
| organization | `SwitchUserHidesCompany`, `SignOutHidesCompany`                                         | The `isCurrentUser` filter: no later value holds a company                    | No, asked for in #87's review |
| organization | `SignOutDuringReload`                                                                   | The `currentUserId` check: rejects with "Your account changed", saves nothing | No, asked for in #87's review |
| layout       | `NetworkFailureKeepsPage`                                                               | B1 at the guard: still on `/clients?id=7`                                     | Yes                           |
| layout       | `SignOutFailureShows`                                                                   | B4, expired token: the message shows on `/sign-in`                            | Yes                           |
| auth         | `SignOutFails`, `SignOutFailsWithoutEvent`                                              | The message, and that the next sign-in ends it; the second sends no event     | Yes                           |
| sign-out     | `OfflineWithExpiredToken`                                                               | Cookies gone, other tab told, still signed out after a reload and back online | Yes                           |
| sign-out     | `RefreshAnswersAfterSignOut`                                                            | A refresh that succeeds after the sign-out doesn't bring the session back     | Yes                           |
| sign-out     | `OfflineWithValidToken`, `SignInEndsWarning`                                            | The message with a valid token; gone after the next sign-in                   | Yes                           |
| sign-out     | `ServerAnswers`, `ServerRefusesRefresh`, `ServerRefusesSignOut`                         | Signed out with no message, because the server was reached                    | No, guards the fix            |
| sign-out     | `LogoutNeverAnswers`                                                                    | Signed out here, with the message, after 5 seconds                            | Yes                           |
| sign-out     | `LogoutAnswersAfterNextSignIn`, `RefreshAnswersAfterNextSignIn`                         | A late answer doesn't sign out the next person                                | Yes                           |
| sign-out     | `SecondClickJoinsFirst`                                                                 | One request, and the next person stays signed in                              | No, guards the fix            |
| sign-out     | `NextPersonClicksDuringWait`, `SamePersonClicksAfterSigningInAgain`                     | A click for a newer session signs it out while the older sign-out waits       | No, guards the fix            |
| sign-out     | `TokensWithoutSessionId`                                                                | Sign out works each time, even if a token doesn't name its session            | No, guards the fix            |
| sign-out     | `NextSignInDuringWait`, `NextSignInDuringRefresh`                                       | Someone who signed in on another tab stays signed in, here and on the server  | No, guards the fix            |
| sign-out     | `UnexpectedErrorStillSignsOut`                                                          | The cookies go whatever fails                                                 | No, guards the fix            |
| sign-out     | `ReloadDuringWait`, `ConfirmationLinkAfterSignOut`                                      | D6: an earlier Sign out doesn't affect a session the server ends              | No, guards the fix            |
| sign-out     | `RefusedRefreshIsStillSignOut`                                                          | D6: also when the refresh ends the session first; only the id is stored       | No, guards the fix            |
| layout       | `SignOutFromMenu`, `SignOutInAnotherTab`                                                | D6: `/sign-in` without the last page                                          | Yes                           |
| layout       | `SignOutWithoutStorageForgetsThePage`, `SignOutWithFullStorageForgetsThePage`           | D6: the same with storage blocked or full                                     | Yes                           |
| layout       | `BackAfterSignOutForgetsThePage`                                                        | D6: nor after a wrong password and browser Back                               | Yes                           |
| layout       | `SessionEndsWhileMounted`, `EndedSessionAfterSignOutReturns`, `LinkAfterSignOutReturns` | D6: `redirect` is kept when it should be                                      | No, guards the fix            |
| sign-in      | `SignOutForgetsTheRequestedPage`, `SignOutInAnotherTabForgetsThePage`                   | D6: `/sign-in` drops a `redirect` it already had                              | Yes                           |
| auth         | `SignInEndsLeftBySignOut`, `SignOutElsewhereStoredLate`                                 | D6: a new session doesn't match; another tab's id may arrive late             | No, guards the fix            |
| accept page  | `SignOutFailureStays`                                                                   | The message stays on `/accept-invite` until the next sign-in                  | Yes                           |

- The sign-out stories (`auth/sign-out.stories.tsx`) run the real auth-js and `@supabase/ssr` clients with real, split cookies. Only `fetch` is a stand-in. A second client is the other tab, and a new client is the reload.
- The guard stories need `signOutWarning`, so on `main`'s source they fail only because it doesn't exist there.
- The fake client gets `getSession`, `admin.signOut` and `expireOffline()`: signing out fails without an event while the session cookie is there.
- Auth errors in stories are real `AuthRetryableFetchError` and `AuthApiError` objects, because the fix checks the type.
- The layout stories render the real sign-in page. Put it under a small layout route that keeps the text "Public page /sign-in".
- **One story from PR #156 changes**: `SignOutFromMenu` accepted any address but `/clients`. It now requires `/sign-in` as the only address visited. `SessionEndsWhileMounted` also checks `redirect`.

### Acceptance criteria

1. The "Fails today" stories fail on `main`'s source and pass on the branch.
2. Each edit makes the named story fail, then is reverted: ignore every `getUser` error (`InvalidSessionSignsOut`); drop the change count (`LateCheckAfterSignOut`); drop `latestReload` (`OlderReloadFirstLoses`); drop the raise before `setState` (`ReloadBeatsFirstLoad`); drop the `currentUserId` check (`SignOutDuringReload`); drop the `isCurrentUser` filter (`SwitchUserHidesCompany`); drop the sign-in `Alert` (`SignOutFailureShows`); keep the cookies, drop the last `signOut()`, or drop the time limit (`OfflineWithExpiredToken`); use `auth.signOut()` for the request (`LogoutAnswersAfterNextSignIn`); drop the check on the token's session (`NextSignInDuringRefresh`) or on the tab's (`NextSignInDuringWait`); don't join clicks (`SecondClickJoinsFirst`), join any click or let the older sign-out clear the newer one (`NextPersonClicksDuringWait`), or never clear it (`TokensWithoutSessionId`); don't catch errors (`UnexpectedErrorStillSignsOut`); always send `redirect` (`BackAfterSignOutForgetsThePage`); keep one in the address (`SignOutInAnotherTabForgetsThePage`); match any stored id (`EndedSessionAfterSignOutReturns`); store it at the click (`ReloadDuringWait`) or after the event (`SignOutFromMenu`); ignore `localStorage` (`SignOutInAnotherTab`), the memory copy (`SignOutWithFullStorageForgetsThePage`) or the storage event (`SignOutElsewhereStoredLate`); report every error as not reached (`ServerRefusesRefresh`); drop the clearing on sign-in (`SignInEndsWarning`); use the page's own `error` state (`SignOutFailureStays`).
3. The six story files pass five runs in a row.
4. `pnpm build` makes no separate `sign-in-*.js` file.

## Commits

The prototype commits on this branch were kept and are the build: B1 to B4, their stories, the decision entry and the screen record. The review fixes follow the commit that archives this plan.

## Unhappy paths

- Server unreachable, session invalid, user changed mid-check, reload failing or overtaken: covered by the stories above.
- **Page loaded offline with an expired token, without clicking Sign out**: still ends on `/sign-in`, as today. The session stays stored, and comes back online. No sign-out was asked for, so no message shows.
- **The server refuses the sign-out (for example 429)**: this device is signed out with no message. Other devices may stay signed in. The approved message would be untrue, and auth-js already hides 401, 403 and 404 the same way.
- **The auth server answers with a 5xx**: counts as not reached, because auth-js can't tell it from a gateway failure.
- **The tab is closed during the wait of up to 5 seconds**: the person stays signed in.
- **`/sign-in` is reloaded after Sign out, then browser Back**: the tab no longer knows it was signed in, so sign-in returns to that page.
- **`localStorage` is blocked or full**: other tabs still carry their page to `/sign-in`.
- **The logout request arrives late**: it ends every session the person has at that moment, including one they started again meanwhile. They sign in once more.
- **Another tab signs in as someone else during the wait**: that person stays signed in, unless this tab hasn't heard of it yet. Then they are signed out on this device and sign in again. The message doesn't show, and the first person's other devices may still be signed in.
- **A `/q` request already running at sign-out**: the quote page's server functions may refresh an expired token and send the session cookie back after it was deleted. tRPC can't: it streams, so its headers are gone before the refresh. Needs a browser that reaches our server but not Supabase. Not handled.
- A 429 from the page-load check still signs out, as today, because it isn't a retryable error in this client.

## Out of scope

- A deleted or banned user keeps a stored session until they click Sign out.
- A server-side guard.
- The reload's "Your account changed" text when its own check fails on the network.
- **PR #112**: both edit `Header.tsx` and `_authed.tsx`. Whichever merges second resolves them.

## Dependencies not to add

- None needed. `@supabase/supabase-js` is already a dependency.

## Verify command

```
pnpm lint && pnpm check && env -u VITE_SUPABASE_URL -u VITE_SUPABASE_PUBLISHABLE_KEY -u SUPABASE_SERVICE_ROLE_KEY LD_LIBRARY_PATH="${PLAYWRIGHT_LIBS:-$LD_LIBRARY_PATH}" pnpm exec vitest run && pnpm exec tsc --noEmit
```

On NixOS, set `PLAYWRIGHT_LIBS` to the library folders Chromium needs. Leave it unset elsewhere. The `env -u` part keeps tests off a hosted project set in the shell.

## Verification

- The acceptance criteria above.
- Running app, on the local stack:
  1. Block `/auth/v1/user` and reload `/clients`: the page stays.
  2. Sign out: lands on `/sign-in`, no message.
  3. Block `/auth/v1/logout` and sign out: the message shows. Repeat with the request left unanswered: the same, after about 5 seconds. Sign in as someone else: they land on the dashboard.
  4. Sign out from `/sign-up`: lands on `/sign-in`.
  5. With an expired token and a second tab open, go offline and sign out: within about 6 seconds both tabs are on `/sign-in`, the message shows in the first, and the `sb-…-auth-token` cookies are gone. Go online and reload: still signed out.
  6. Block `/auth/v1/logout` and choose "Use another account" on `/accept-invite`: the message stays, and goes after signing in.
  7. Two tabs on `/sign-in?redirect=…`: sign in and out in one, then sign in on the other. It opens the dashboard.
- N/A: procedure and database tests, because neither changes.

## Scope-change log

- **2026-12-23**: the third audit found that a tab already on `/sign-in` kept its `redirect` after Sign out in another tab. Fixed under D6. Eric waived a fourth audit and sent the work to code review.
- **2026-12-24**: the code review found that the stored sign-out mark could outlive its sign-out, so a session the server ended later lost its return page. The mark now names the session (D6). Overlapping sign-outs are joined. A second review found that a click for a newer session joined the older sign-out and did nothing. Only clicks for the same session join now.
