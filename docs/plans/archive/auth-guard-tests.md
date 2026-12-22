# Plan: tests for the sign-in guard, `useAuth` and `OrganizationProvider`

- **Slug / branch**: `auth-guard-tests` / `chore/auth-guard-tests`
- **Tier**: full (touches `src/integrations/organization/**`, a security-gated path)
- **Status**: implemented
- **Confidence**: 95%. The scope is user-approved. The refactor, the fake client and the stories most likely to go wrong ran in a throwaway copy of `b4a63f5` on 2026-12-21; the sources they touch are unchanged on `origin/main` since.

## Original request

> Your job is to pick up and work on ALL open github issues for this project. Plan each problem and assign the work to subagents so your thread is kept clean for other works.

Issue #87. Approved scope: "tests for the sign-in guard, `useAuth` and `OrganizationProvider`, after merging its three copies of the membership query", under "clean-up, no new behaviour".

## Goal

The session code that decides who is signed in and which company is open has tests that fail when it breaks. The membership query exists once. Users see no difference.

## Decisions

| #   | Question                     | Answer                                                                  |
| --- | ---------------------------- | ----------------------------------------------------------------------- |
| Q1  | What does #87 cover?         | The approved scope above: merge the query, then add tests               |
| Q2  | May behaviour change?        | No ("clean-up, no new behaviour")                                       |
| Q3  | Fix the bugs planning found? | Yes, in a separate PR, `fix/session-races`, right after this one merges |

Agent defaults:

- **D1: tests are Storybook stories with `play` functions**, in the existing `storybook` Vitest project. They run real effects in Chromium, CI already runs them, and nothing is installed. The `unit` project is Node-only, and a separate browser project would need a render helper that isn't installed.
- **D2: the Supabase client is faked with Storybook's `sb.mock(import('../src/lib/supabase/client.ts'), { spy: true })`** in `.storybook/preview.tsx`. `spy: true` keeps the real client for every other story. Production code is untouched.
- **D3: the router is real.** The guard story builds a small route tree with memory history around `Route.options.component` from `src/routes/_authed.tsx`, so redirects are read from `router.state.location`. `@storybook/tanstack-react` swaps the router package for its own: `useNavigate` and the other hooks are spies that call the real ones, but `Link` and `Navigate` are stubs that don't navigate. The guard uses `useNavigate`, so this works. A guard changed to `<Navigate>` would need different tests.
- **D4: only the query is merged.** The callers' error handling differs on purpose and stays (see Changes).
- **D5: stories carry `tags: ['!dev', '!autodocs']`**, so they run as tests but don't fill the Storybook sidebar.

## Open questions

- None that change this PR. For `fix/session-races`: after a successful sign-out the header goes to `/`, then the guard overrides it with `/sign-in` (seen with the real client). Is that the wanted page? Only a preference, not one of B1 to B4.

## Assumptions

| Assumption                                                               | Verified?                                                                                                                                 |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| The three queries are identical in table, columns, filters and order     | Yes: `organization/context.tsx:95-103, 140-148, 207-215`                                                                                  |
| Their different error handling is deliberate                             | Yes: `7b85df6` added the reload's friendly errors, `8920942` the silent background refresh                                                |
| `sb.mock` with `spy: true` leaves other stories alone                    | Yes: full `vitest run` and `build-storybook` in the copy; only stories written to show the bugs failed                                    |
| `tsc` and `eslint` accept the refactor and the fixtures                  | Yes, in the copy                                                                                                                          |
| The fake behaves like the installed client (`@supabase/auth-js` 2.117.2) | Yes: 21 load, sign-in, sign-up, sign-out, refresh and query cases run against the real client                                             |
| No story here has to be weakened by the B1 to B4 fixes                   | Yes for the stories built in the copy: they also pass with trial fixes in place, including one that drops `getUser()` from `AuthProvider` |
| "Route-level role gating" in the issue title needs nothing more here     | Partly: `PageShell.test.ts` covers loading, no access and onboarding, and the approved scope leaves it out                                |

## Design refs

None. No screen changes.

## Layers touched

- [x] Middleware (organization context: query extraction only)
- [x] Stories
- [x] Tests

Security-gated paths touched: `src/integrations/organization/**`, `src/integrations/auth/**` (story file only). `security` gates the merge. `src/routes/_authed.tsx` is imported, not edited.

## Changes

### `src/integrations/organization/context.tsx`

Add one module-level function and call it from `refresh`, `loadOrganizations` and `reloadAndSelectOrganization`:

```ts
/** A user's active memberships, oldest first. Each caller handles the error. */
function fetchMemberships(
  supabase: ReturnType<typeof createSupabaseBrowserClient>,
  userId: string,
) {
  return supabase
    .from('organization_members')
    .select(
      'role, organizations!organization_members_organization_id_fkey(id, name)',
    )
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
}
```

Keep each caller's error handling, version check and user check exactly as they are: `refresh` ignores errors, the first load shows `error.message`, the reload throws its own text.

### `.storybook/preview.tsx`

Import `sb` from `storybook/test` and add the `sb.mock` line from D2 above `preview`.

### `src/test/fake-browser-supabase.ts` (new)

A fake browser client whose requests stay pending until the test settles them. `src/integrations/trpc/test/fake-supabase.ts` can't be extended for this: it answers from a queue at once and has no auth events. It needs:

- `getUser` calls and queries, recorded in order and answered by the test. A query is recorded with its `select`, `eq` and `order` calls when it is awaited, because the real builder sends nothing before that.
- `emit(event, user)`, which **throws if nobody is subscribed**, so a test can't pass by firing too early.
- A `loads` list holding only queries filtered by `user_id`. `useMyMember` in `teams.ts` also reads `organization_members`, so counting by table is wrong.

It must match the real client on these points:

| Call                           | Real behaviour to copy                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `signOut`                      | Emits `SIGNED_OUT` **even when it fails** (network or 5xx), because the local session is removed first, then returns the error. 401, 403 and 404 count as success. |
| `signInWithPassword`, `signUp` | On success, emit `SIGNED_IN` before resolving. A failure, or a sign-up that needs confirmation, emits nothing.                                                     |
| All three                      | The event comes after the request, never during the call itself.                                                                                                   |
| Subscribing                    | Never emits during the subscribe call; `INITIAL_SESSION` follows later. With a stored session, page load emits `SIGNED_IN` before `INITIAL_SESSION`.               |
| Failures                       | Arrive in `error`; no promise rejects. A query error is a **plain object, not an `Error`**.                                                                        |

### Test rules

- Each story's `beforeEach` makes a new fake, clears `localStorage`, sets `mocked(createSupabaseBrowserClient).mockImplementation(...)`, and returns a cleanup that calls `mockReset()`.
- Wait for the subscription with a 10 s timeout before the first `emit`. The guard story also awaits `router.load()` in `beforeEach`. Without both, the first story sometimes failed.
- The guard story's tRPC link records each call and never answers.
- Record every value the hook returns.
- **Proving an answer is ignored:** a `settled()` helper waits one macrotask, sets a counter shown by the probe, and waits for that counter to render. Call it before sending the stale answer and again after, then check every value recorded, not just the last. Skipping the first call let a real mistake through.
- **Stay valid after `fix/session-races`:** start sessions with an auth event, never with a `getUser()` answer. Find the reload's own `getUser` call as the newest one, not by index. Don't assert that a failed sign-out keeps the user, or the address after a menu sign-out.

### `src/integrations/auth/context.stories.tsx` (new)

| Story                        | Asserts                                                                                                | Mistake it catches                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| `StartsLoading`              | Loading and not authenticated until the first answer                                                   | Treating "unknown" as signed out       |
| `SessionFound` / `NoSession` | `INITIAL_SESSION` with and without a user ends loading in the right state                              | Loading that never ends                |
| `SignInThenOut`              | null, then the user, then null, following events                                                       | Ignoring auth events                   |
| `SessionRefresh`             | `TOKEN_REFRESHED`, and the repeat `SIGNED_IN` sent on tab focus, update `user` and keep cached queries | Wiping data on every token refresh     |
| `SwitchUserClearsCache`      | `SIGNED_IN` as another user empties the query cache                                                    | One user seeing another's cached data  |
| `SignOutFails`               | `signOut` rejects with "Could not sign out. Try again." Nothing about the user is asserted             | Callers never learning that it failed  |
| `SignInAndUpResults`         | Error text is passed on; `hasSession` is false when sign-up needs confirmation                         | Sending unconfirmed users into the app |
| `Unmount`                    | The auth subscription is removed                                                                       | Leaked listeners                       |

### `src/integrations/organization/context.stories.tsx` (new)

Uses the real `AuthProvider`.

| Story                     | Asserts                                                                                                                                                    | Mistake it catches                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `LoadsMemberships`        | The query has the exact columns, `user_id`, `status = active` and order; the first company is active                                                       | The merged query losing a filter                                      |
| `LoadFails`               | A plain-object error shows its message; loading ends; no company                                                                                           | Endless loading, or a check for `Error` that hides the message        |
| `NoMemberships`           | No company, no permissions, no error, not loading                                                                                                          | Showing an error instead of onboarding                                |
| `RemembersCompany`        | A saved company the user still belongs to opens                                                                                                            | Ignoring the saved choice                                             |
| `RememberedCompanyGone`   | A saved id not in the list falls back to the first membership                                                                                              | Opening a company the user left                                       |
| `SwitchUser`              | B's load is answered, then A's late one: no recorded value holds A's companies, B's stays open, and B's query uses B's id                                  | Cross-user leak, or A's answer closing B's company                    |
| `SignOutClears`           | Sign out during a load, answer it late, sign the same user back in: no recorded value has a company or permission before the new load answers              | Dropping the `cancelled` check, which shows stale companies on return |
| `ReloadBeatsFirstLoad`    | A reload finishes, then the older first load answers: every later value keeps the reload's list and choice                                                 | Old answer overwriting new                                            |
| `NewerReloadWins`         | Of two reloads, the older rejects (any text) and the newer company stays selected and saved in every later value                                           | Same, between reloads                                                 |
| `ReloadFails`             | After a normal load, a query error rejects with "Could not load your teams…" and the current company stays                                                 | Losing the open company                                               |
| `ReloadCompanyMissing`    | Rejects with "Your team is not available yet…"; nothing is saved                                                                                           | Selecting a company without membership                                |
| `ReloadUserChanged`       | Rejects with "Your account changed…" when `getUser` returns someone else                                                                                   | Opening a company for the wrong user                                  |
| `ReloadSignedOut`         | Rejects with "Sign in to open your team." and sends no query                                                                                               | Querying without a user                                               |
| `ForbiddenRefresh`        | A FORBIDDEN query error reloads memberships, updates the role, and never shows loading                                                                     | Stale permissions, or lost drafts                                     |
| `ForbiddenRefreshFails`   | The background query fails: company, role, `error: null` and not loading hold in every value                                                               | A background failure closing the company or showing an error          |
| `ReloadBeatsRefresh`      | A background FORBIDDEN refresh starts, a newer reload selects company B, then the refresh answers late with the old list: every later value keeps B's list | The background refresh overwriting a newer reload                     |
| `SetActiveIgnoresUnknown` | A valid id switches and is saved; an unknown id does nothing                                                                                               | Selecting a company outside the list                                  |

### `src/components/layout/AuthedLayout.stories.tsx` (new)

Routes: the guard with `/clients` under it, plus `/sign-in` and `/`. Starts at `/clients?id=7`.

| Story                        | Asserts                                                                                                            | Mistake it catches                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `LoadingShowsNothingPrivate` | Only "Loading…" shows; no banner, no "Main" navigation; the page never rendered; no tRPC call; still at `/clients` | Rendering or fetching before the user is known                                                    |
| `SignedOutRedirects`         | Pathname becomes `/sign-in`; the page never rendered; no tRPC call                                                 | Guard removed or redirecting elsewhere                                                            |
| `SignedInRenders`            | Header, navigation and page show; address unchanged                                                                | Guard blocking valid users                                                                        |
| `SessionEndsWhileMounted`    | `SIGNED_OUT` from another tab removes the page and goes to `/sign-in`                                              | Private page left on screen                                                                       |
| `SignOutFromMenu`            | Account menu, Sign out: page, header and navigation are gone, and the address is no longer `/clients`              | Menu item no longer signing the user out. Not guard coverage: the header navigates away by itself |
| `SessionRefreshKeepsPage`    | `TOKEN_REFRESHED` keeps the same DOM node, address and membership load count                                       | Remount that loses drafts                                                                         |

### Acceptance criteria

1. `organization_members` appears once in `organization/context.tsx`.
2. Every story above passes, and passes five runs in a row.
3. The organization stories also pass against `origin/main`'s `context.tsx` (swap it in locally, run, restore). This shows the merge changed nothing.
4. Each of these edits makes the named story fail, then is reverted. List the results in the PR description. Drop the `status` filter (`LoadsMemberships`); the `cancelled` checks (`SignOutClears`); the `loadVersion` checks (`ReloadBeatsFirstLoad`, `NewerReloadWins`); `refresh`'s `version !== loadVersion.current` (`ReloadBeatsRefresh`); both together in the first load (`SwitchUser`); the guard's `!isAuthenticated` render check or its `navigate` (`SignedOutRedirects`); the `throw` in `signOut` (`SignOutFails`). Make `trackUser` never clear (`SwitchUserClearsCache`).
5. No production file changes except `organization/context.tsx`.
6. The PR description says that role gating, named in the issue's title, is covered only by `PageShell.test.ts` (loading, no access, onboarding), and lists B1 to B4 with a pointer to `fix/session-races`.

## Commits

1. `Add plan for auth guard tests` (implementer)
2. `Fetch memberships through one query` (implementer): the refactor
3. `Test useAuth transitions` (implementer): `preview.tsx`, the fake client, auth stories
4. `Test OrganizationProvider loading and reload races` (implementer)
5. `Test the signed-in layout guard` (implementer)
6. `Archive the auth guard tests plan` (implementer, before the reviews): set the status to `implemented` and move this file to `docs/plans/archive/`

## Unhappy paths

- The membership query fails, returns nothing, or answers late: `LoadFails`, `NoMemberships`, `ReloadBeatsFirstLoad`, `SwitchUser`.
- The session ends or changes mid-request: `SignOutClears`, `ReloadUserChanged`, `SessionEndsWhileMounted`.
- Sign-out fails: `SignOutFails`.
- The background refresh fails: `ForbiddenRefreshFails`.
- B1 to B4 are not tested here. A test that accepts them would lock the bugs in, and a failing one can't merge.

## Out of scope

- **Four bugs found while planning.** The user decided they are fixed in a separate PR, `fix/session-races`, right after this one merges, each with its own regression story.

| #   | Bug                                                                                                                                                                                                                               | Where                                                                             | Evidence                                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| B1  | **A network failure on page load sends a signed-in user to `/sign-in`** and clears the query cache. `getUser()` returns no user plus an error, and the error is ignored.                                                          | `auth/context.tsx:52-54`                                                          | Real client: `INITIAL_SESSION` with the user, then `getUser` with none; the session is still stored. |
| B2  | **A slow `getUser()` undoes a sign-out.** The old user is back on screen. No session remains, so RLS still blocks data.                                                                                                           | `auth/context.tsx:52-54`                                                          | Real client: `SIGNED_OUT`, then `getUser` with the old user.                                         |
| B3  | **Loading never ends if `reloadAndSelectOrganization` fails during the first load.** The reload makes the first load's answer stale, and a failure sets no state.                                                                 | `organization/context.tsx:205`; throws at 217, 224 and 230                        | A story for each throw: `isLoading` stays true.                                                      |
| B4  | **"Could not sign out. Try again." never appears.** The user is signed out locally and sent to `/sign-in`, and the message becomes an unhandled rejection. The sign-out request failed, so the server may still hold the session. | `Header.tsx:420-424`; same pattern in `sign-in.tsx:64-67` and `sign-up.tsx:64-67` | Real client and providers in Chrome, for the header.                                                 |

- **A return path.** The guard always goes to plain `/sign-in` (`_authed.tsx:19`) and sign-in always goes to `/dashboard` (`sign-in.tsx:35`), so the original address is lost. Keeping it is new behaviour. The guard test checks only the pathname, so it won't block adding one.
- More role-gating tests.
- The rest of audit A-08: file headers, `useMemo`, the `error.message` check. A-08 suggests `error instanceof Error`; that would hide every query error's message, because those are plain objects.
- Moving the guard to the server. PR #112 also edits `_authed.tsx`; this PR doesn't touch that file.

## Dependencies not to add

- `jsdom`, `happy-dom`, `@testing-library/react`, `vitest-browser-react`, `msw`.

## Verify command

```
pnpm lint && pnpm check && LD_LIBRARY_PATH="${PLAYWRIGHT_LIBS:-$LD_LIBRARY_PATH}" pnpm exec vitest run && pnpm exec tsc --noEmit
```

Leave `PLAYWRIGHT_LIBS` unset on CI and most machines. On NixOS, set it to the library folders Chromium needs, or the storybook project can't start.

## Verification

- The acceptance criteria above.
- Running app: sign in, reload, switch company, sign out. Run by the coordinator against the local app.
- N/A: procedure tests, database checks and design record, because no procedure, schema or screen changes.

## Scope-change log

_None._
