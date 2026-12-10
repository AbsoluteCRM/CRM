# Client-side state and UX correctness (bug hunt 4)

## Summary

- Three ways to silently lose typed work. In the quote builder, saving a line item wipes unsaved title, message and conditions edits (the form remounts when `quotes.updated_at` changes). In the job drawer, switching tabs throws away completion notes and photos. In Settings, switching tabs drops the unsaved Company, Hours and Request-page drafts.
- Success toasts fire before, or regardless of, the server result: calendar stop updates (the audit item, confirmed and wider than described), client profile inline edits ("Saved"), and the demo "New job" form. Every error toast also uses the success style (green check icon), because `toast()` defaults to `success`.
- Input validation failures reach users as raw Zod JSON. No tRPC `errorFormatter` exists, and the UI doesn't validate what the server rejects: an empty client name, a bad email, a negative service price. I ran a repro to confirm.
- Cross-user and role leaks on the client: sign-out never clears the TanStack Query cache, so the next user of that browser is first shown the previous user's cached boards. Dispatchers see client payment amounts and can rank clients by lifetime value (audit incidental 2, confirmed for the UI).
- Navigation that does nothing: Header search finds only demo records and links to ids no live page can open. `/requests?id=` and `?new=true` are ignored (B-23, confirmed). Lists are silently capped by PostgREST `max_rows = 1000`.
- Audit incidentals: all 5 in my area are confirmed. Details are below.

## Bugs

### U-01 Saving a quote line item discards unsaved quote-detail edits

- Severity: high (lost user edits)
- Where: src/components/quotes/QuoteEditor.tsx:146-154 (`<DetailsCard key={`${quote.id}:${quote.updated_at}`} …>`), :339-342 (the draft state); supabase/migrations/20261002014522_quotes.sql:57-59 (`moddatetime(updated_at)` on quotes) and :284-311 (`recalc_quote_totals` runs `update public.quotes` after every line-item statement)
- Trigger: an owner, admin or dispatcher opens a draft quote from Requests. They edit "Message to client" or "Conditions" without clicking "Save details", then add or edit a line and click Save on the line (or delete a line).
- Expected / Actual: the unsaved detail edits stay. Instead, the line save makes `recalc_quote_totals` update the quote row, the moddatetime trigger bumps `updated_at`, the `refresh()` invalidation refetches `quotes.get`, the key changes, and DetailsCard remounts from server values. The typed message is gone with no warning. The `unsaved` flag only guards the Send dialog, not this. The same remount happens after a pull-back.
- Evidence: the comment on that line reads "Remount when the saved values change so the form resets". The totals trigger always updates `quotes`, and moddatetime fires on every UPDATE.
- Fix direction: key DetailsCard on `quote.id` (plus status) only, and reset the draft explicitly after its own save succeeds. Or compare the saved detail fields rather than `updated_at`.
- Confidence: high

### U-02 Job drawer: completion notes and photos are lost on any tab switch

- Severity: high (lost user edits; crews use this on site)
- Where: src/components/crm/JobDrawer.tsx:216-223 (`{tab === 'completion' && <CompletionTab …/>}`), :647-650 (notes and photos are local state)
- Trigger: a worker (or office user) opens a job, goes to "Photos & completion", types completion notes and adds photos. They tap "Route" or "Overview" to check something, then come back.
- Expected / Actual: notes and photos are still there. Instead, CompletionTab unmounts on tab change, so notes reset to `job.completionNotes` and photos to `[]`. The on-screen copy says photos are "cleared when you close this job", but a tab switch clears them too, and the notes as well. Escape or closing the drawer also discards the notes with no prompt.
- Evidence: conditional render per tab, and the `useState` is local to CompletionTab.
- Fix direction: lift notes and photos into JobDrawer, or keep the tab mounted but hidden. Add a dirty-close confirm.
- Confidence: high

### U-03 Settings: switching tabs drops unsaved Company, Hours and Request-page drafts

- Severity: high (lost user edits)
- Where: src/routes/_authed/settings.tsx:112-119 (each tab is rendered conditionally); CompanyTab draft :196, HoursTab :328, OnlineRequestsSettings.tsx:218
- Trigger: an owner or admin edits the company phone and address. The tab shows "You have unsaved changes." They click "Hours" and then return to "Company".
- Expected / Actual: the draft survives, or the app warns before discarding it. Instead, CompanyTab unmounts and the draft resets to server values. Hours edits and the Online request page content (tagline, about) behave the same way.
- Evidence: `{tab === 'company' && <CompanyTab org={company.data} />}` etc. Draft state lives inside each tab.
- Fix direction: keep the tabs mounted (hidden), or block the tab change while dirty and ask to confirm.
- Confidence: high

### U-04 Dispatchers see payment amounts and can rank clients by revenue (audit incidental 2, UI side confirmed)

- Severity: high (a role sees what it shouldn't within its org)
- Where: src/routes/_authed/clients.tsx:1305-1306 (TimelineTab `sub: money(p.amountCents)`, no `viewRevenue` check); clients.tsx:272-274 (the "Sort: Lifetime value" option, offered to everyone) together with :151-153 (sorting by `clientMoney[c.id].lifetimeCents`); src/integrations/trpc/client-history.ts:63-99 (`summaries` is gated by `manageClients`, so dispatchers receive `lifetimeCents`)
- Trigger: a dispatcher opens Clients, picks "Sort: Lifetime value", and opens a client's Timeline tab.
- Expected / Actual: under `can.viewRevenue` (owner or admin only), dispatchers see no revenue. Instead, the timeline lists "Payment received · INV-… $1,240.00", the list sorts clients by real lifetime value (the column shows "—" but the order reveals the ranking), and the network response carries the cents.
- Evidence: permissions.ts:34 `viewRevenue: owner|admin`, :36 `manageClients: r !== 'worker'`. Other money on the page is gated, but these two paths aren't.
- Fix direction: zero or omit money fields server-side for roles without viewRevenue (the agent A area), gate the timeline amount, and hide the LTV sort.
- Confidence: high

### U-05 Calendar "Update stop" toasts success before saving; workers' notes are silently dropped; completion notes are always blanked (audit item, confirmed and wider)

- Severity: med
- Where: src/components/calendar/WeekCalendar.tsx:117-132 (`save` calls `onUpdateStop`, not awaited, then toasts right away); src/routes/_authed/calendar.tsx:103-133 (`updateStop`)
- Trigger:
  1. A worker opens a stop, types "Gate code 4411" in "Notes for the crew", and saves. They see "<customer> updated", and nothing is saved, because notes are only written when `manage` is true (calendar.tsx:106-123). The textarea is enabled for workers.
  2. Anyone marks a stop Completed while typing notes. The code calls `jobs.complete(row.id, '')`, so the server stores `completion_notes = null` (jobs.ts:503-506). A manager's typed notes go to job-level `jobs.notes` via `updateNotes(row.jobId, …)`, which for recurring jobs changes the notes on every visit.
  3. Any reschedule that fails (conflict, closed visit). The user sees "<customer> moved to Tue, Dec 15 at 9:00" and then a second "Couldn't save: …" toast.
  4. Choosing "Scheduled" on an in-progress stop shows both "…marked scheduled" and "A job that has started can't go back to scheduled."
- Expected / Actual: the toast reflects the outcome, and notes are saved or the field is disabled. Actual behavior is as listed above.
- Evidence: the code is quoted at the lines above. `onUpdateStop={(stop, u) => void updateStop(stop, u)}` is fire-and-forget.
- Fix direction: make `onUpdateStop` return `Promise<boolean>` and toast after it settles. Disable the notes field for non-managers, or route worker notes to completion notes. Pass the typed notes to `complete`.
- Confidence: high

### U-06 Client profile inline edits toast "Saved" before saving; rejected values stay in the input

- Severity: med
- Where: src/routes/_authed/clients.tsx:770-833 (OverviewTab calls `updateClient(...)`, which is `mutate`, fire-and-forget, then `saved()` right away); InlineEdit :731-762 uses `defaultValue` with no key on Name and Email; src/integrations/clients/clients.ts:66-113 (optimistic update, then refetch on settle)
- Trigger: a dispatcher clears the client's Name (or types "bob@" as Email) and tabs out.
- Expected / Actual: a validation message, and the value isn't saved. Actual: a green "Saved" toast, then "Couldn't save: [ { "origin": "string", "code": "too_small", … } ]" (see U-07). The cache reverts to the old name (the drawer title shows it), but the uncontrolled input still shows blank or "bob@", so the screen contradicts itself. The next blur re-submits the bad value. The status select (:673-683) also toasts "Marked inactive" before the save.
- Evidence: zod `display_name: z.string().trim().min(1)` and the `emailField` pipe in trpc/clients.ts:194-201. No client-side check exists.
- Fix direction: await `saveClient` and toast on the result. Validate name and email client-side. Key InlineEdit on the server value so it resyncs.
- Confidence: high

### U-07 Server validation errors are shown as raw Zod JSON, in success-styled toasts

- Severity: med
- Where: src/integrations/trpc/init.ts:18-20 (`initTRPC…create({ transformer })`, no `errorFormatter`); src/lib/toast.tsx:19 (`tone = 'success'` default) and :59-75 (success renders a CheckCircle2); the onError toasts in clients.ts:60,112,160,217, services.ts:92-104, settings.ts:58-64, crews.ts:95-187, jobs.ts:51 and properties.ts all omit a tone
- Trigger: any input the UI lets through but zod rejects. Examples: Services → Add service with price "-5" (UI `Number(form.price)`, server `default_price_cents: z.number().int().min(0)`, services.ts:52); a client name cleared (U-06); an invalid email.
- Expected / Actual: "Price can't be negative" in a warning style. Actual: a green check toast reading `Couldn't add the service: [\n {\n "origin": "number", "code": "too_small" …`.
- Evidence: I ran a repro at /tmp/claude-0/s/542298950376/scratchpad/bugs/repro/z.mjs, a minimal tRPC v11 + zod v4 caller with `min(1)` given `''`. Its `e.message` is the pretty-printed issues JSON array.
- Fix direction: add an `errorFormatter` (or a client-side mapper) that turns ZodError into the first issue's message, and pass `'warning'` on error toasts. Behavior changes app-wide, and tests that assert on raw messages will need updates.
- Confidence: high

### U-08 Sign-out keeps the query cache; the next user of the browser sees the previous user's data first

- Severity: med
- Where: src/integrations/auth/context.tsx:81-85 (`signOut` only calls supabase); src/components/layout/Header.tsx:440-446; src/integrations/tanstack-query/root-provider.tsx:28-34 (one QueryClient per page load in the browser). Nothing calls `queryClient.clear()` (grep: only accept-invite invalidates).
- Trigger: an owner opens Jobs ("This week") on a shared office tablet, signs out, and a worker in the same org signs in without reloading, within the 5-minute gcTime.
- Expected / Actual: the worker sees only their crew's published jobs and no prices. Actual: `jobs.board {organizationId, from, to}` has the same key for both users, so the owner's cached board, with every crew's jobs and `priceCents`, renders immediately and is replaced only once the refetch lands. The same applies to `['team-members', orgId]` (emails and phones) and any other query whose key has no user id.
- Evidence: query keys include the org id but not the user. Nothing resets on auth change.
- Fix direction: call `queryClient.clear()` (or `resetQueries`) when the user id changes, inside AuthProvider's `onAuthStateChange`.
- Confidence: high (the mechanism); med (how long the window is visible)

### U-09 Header search only searches demo data, and every result opens nothing

- Severity: med
- Where: src/components/layout/Header.tsx:79-150 (`useTenant()` mock store), :144-149 (navigates to `/clients|/jobs|/requests` with mock ids such as `org_greenleaf_req_1`)
- Trigger: any signed-in user types a real client's name into "Search clients, jobs, addresses…".
- Expected / Actual: the real client is found and opens. Actual: only demo records are listed (with a "Sample data" badge). Clicking a client goes to `/clients?id=<mock id>`, where `selectedClient` is undefined and nothing opens. A job result opens JobDrawer, where `jobs.visit` gets a non-uuid id and shows "Job not found". A request result is ignored (U-10). Real clients can never be found. After onboarding, the mock store's active org switches to the new empty mock org (crm-store.ts:553-557), so the search returns nothing at all.
- Evidence: see the code at the lines above. The live pages look ids up in tRPC data.
- Fix direction: back the search with tRPC (clients.list plus the jobs board), or hide it until it is.
- Confidence: high

### U-10 `/requests` ignores `?id=` and `?new=true` (audit B-23, confirmed)

- Severity: low-med
- Where: src/routes/_authed/requests.tsx:10-12 (no `validateSearch`, no `useSearch`); links in Header.tsx:368-370 (`search={{ id: r.id }}`) and dashboard.tsx:152-158 (`search={{ new: true }}`); RequestsPanel.tsx:73 (`selectedId` starts null)
- Trigger: a dispatcher clicks a request in the bell menu, or the dashboard "New request" button.
- Expected / Actual: the request's drawer opens, or a new-request form opens. Actual: the plain list appears, filtered to "open". The clicked request may not even be visible (for example a `submitted` request is visible, but the user must search for it). There is no create-request UI on that page at all, so "New request" is a dead button.
- Fix direction: add `validateSearch` and seed `selectedId`. Remove or retarget the "New request" link.
- Confidence: high

### U-11 Lists are silently truncated at 1,000 rows (PostgREST max_rows)

- Severity: med (realistic for recurring-job businesses)
- Where: supabase/config.toml:18 `max_rows = 1000` (the hosted default is also 1000); src/integrations/trpc/jobs.ts:197-209 (board visits ordered by `scheduled_date` ascending, no paging); trpc/clients.ts:146-156 (clients.list); requests list
- Trigger: an org with more than 1,000 visits in a range. Example: 80 weekly recurring clients is about 1,100 visits per 14 weeks, so the owner dashboard's ~14-week window qualifies. Jobs with "All dates" also hits it. So does an org with more than 1,000 clients.
- Expected / Actual: everything is shown, or the UI pages through it. Actual: the response stops at row 1,000. Jobs "All dates" sorts newest-first in the UI, so the newest and upcoming visits are the ones missing. Dashboard revenue and job counts are silently low. Clients after roughly the 1,000th name alphabetically can't be listed or searched. Nothing on screen indicates truncation.
- Evidence: the config and query shapes above. The UI "Show more" (jobs.tsx:373-383) only pages within the truncated array.
- Fix direction: server-side ranges or pagination, or at least detect `count > rows` and show a notice. Dashboard stats belong in SQL aggregates.
- Confidence: med (I didn't verify the hosted project's max_rows; see Unresolved)

### U-12 Dashboard "This month vs last period" pulls current-month jobs into "last month" at month end

- Severity: med (wrong money comparison on edge days)
- Where: src/routes/_authed/dashboard.tsx:220-221, 256-260 (`earned(jobs, prevMonthStart, addDays(prevMonthStart, daysIntoMonth))`)
- Trigger: an owner views the dashboard on March 29, 30 or 31 (or on the 31st after any 30-day month).
- Expected / Actual: last month's window is clamped to the end of last month. Actual: on Mar 31 the window is Feb 1 + 30 days = Mar 3, so March 1-3 completed revenue counts in both "now" and "before", and the % change is wrong.
- Fix direction: clamp the end to `min(addDays(prevMonthStart, daysIntoMonth), monthStart - 1)`.
- Confidence: high

### U-13 Escape closes drawers without saving blur-saved fields

- Severity: med
- Where: src/components/crm/ui.tsx:673-679 (`useEscape` calls `onClose`); blur-to-save fields: clients.tsx InlineEdit :731-762 (Name, Email, Phone, Notes), JobDrawer.tsx:489-501 (Job notes), CrewBuilder.tsx:221-231, 319-326
- Trigger: a dispatcher types a long client note in the Notes tab and presses Escape. Or a manager edits Job notes and presses Escape.
- Expected / Actual: the note is saved, or the user is asked to confirm. Actual: the drawer unmounts while the field still has focus. React doesn't deliver `onBlur` for an element removed during unmount, so the save never runs and the text is lost silently.
- Fix direction: on Escape, blur the active element first (`document.activeElement.blur()`) before `onClose`, or flush pending edits on unmount.
- Confidence: med (based on React's unmount behaviour; not run in a browser)

### U-14 Onboarding saves only the org name; the "done" screen claims more (audit incidental 1, confirmed)

- Severity: med
- Where: src/routes/_authed/onboarding.tsx:120-172 (RPC `create_organization` gets name, slug and fixed timezone/currency/country; `actions.createOrganization(...)` writes everything else to the in-memory mock store); Creating screen :530-620
- What the user sees: after steps for address, service areas, team size, services and business hours, the screen shows "All set / Welcome to <name>!" with four green checks: "Company workspace for <name>", "Admin account (you, as Owner)", "<N> default services", and "CRM records: clients, jobs, crews, invoices". No "sample data" label anywhere. In reality the hosted DB has only the org and owner membership. No services, no business hours (Settings → Hours shows defaults), no address, no service areas, and the timezone is hardcoded to America/Edmonton. The mock-store entries disappear on reload.
- Extra effect: the mock store's `activeOrgId` switches to the new, empty mock org (crm-store.ts:553-557), so the demo "New job" form now has no clients and can't be submitted, and Header search returns nothing.
- Fix direction: persist the settings through `settings.updateProfile` and `updateSettings` and create services through `services.create`. Otherwise remove those steps and checks, or label them as sample data.
- Confidence: high

### U-15 "New job" demo form toasts "Job scheduled" for a save that never happens

- Severity: low (the form carries a SampleDataNote)
- Where: src/components/crm/JobFormModal.tsx:86-108; opened from jobs.tsx:107-109 and calendar.tsx:150-152
- Trigger: a manager fills the form and clicks "Schedule job".
- Actual: a green "Job scheduled for Dec 11" toast, then nothing appears in Jobs or the Calendar. The note in the form says so, but the toast contradicts it.
- Also: `/calendar?new=true` opens this modal for workers too (`useState(!!search.new)` isn't gated by `manage`), calendar.tsx:93.
- Fix direction: drop the success toast, or say "Demo only: not saved". Gate `search.new` on `manage`.
- Confidence: high

### U-16 Route Builder shows the previous date's draft results and feedback after a date change

- Severity: low
- Where: src/components/route-builder/RouteBuilder.tsx:175-181 (`draftRun` and `feedback` state); RouteBuilderLive.tsx:73 (RouteBuilder isn't keyed by date); DraftRoutesPanel.tsx:132, 181-235
- Trigger: a dispatcher clicks "Build routes" for Monday, then switches to Tuesday.
- Actual: the panel heading says "Drafts Tue, …'s unrouted visits…" but shows Monday's result, for example "12 visits placed on 3 routes" or "Every scheduled visit on this date is already on a route", plus Monday's "needs attention" list.
- Fix direction: `key={date}` on RouteBuilder, or reset `draftRun` and `feedback` when the date changes.
- Confidence: high

### U-17 Client history lists are silently capped while tab counts show the full total

- Severity: low
- Where: clients.tsx:1066 (`visits.slice(0, 40)`) against the tab counts at :634-646; TimelineTab :1313 (`events.slice(0, 60)`)
- Trigger: a long-standing weekly client with more than 40 completed visits.
- Actual: the "Service history 75" tab lists 40, with no "show more" or hint. The timeline stops at 60 events.
- Fix direction: add "Show more", or show "40 of 75".
- Confidence: high

### U-18 JobDrawer photo object URLs are never revoked (audit item, confirmed)

- Severity: low
- Where: src/components/crm/JobDrawer.tsx:657-664 (`URL.createObjectURL(f)`), :667 (remove only filters the array). No revoke on remove or unmount.
- Effect: the blobs for full-resolution phone photos stay in memory until reload. A crew adding 10-20 photos across jobs on a phone can bloat memory. Re-selecting the same file doesn't fire `onChange` either, because the input value isn't reset (:782-789).
- Fix direction: revoke on remove and in an unmount cleanup. Reset `input.value`.
- Confidence: high

### U-19 Stale role after a role change or removal; actions fail with "You do not have permission to manageClients"

- Severity: low
- Where: src/integrations/organization/context.tsx:83-139 (memberships load once per user id; nothing refreshes them); init.ts:93-97 (the message includes the permission key)
- Trigger: an owner demotes an admin to Contractor while that admin's tab is open. Or the owner removes them.
- Actual: the admin keeps the admin UI until reload. Every save fails with a toast like "Couldn't save: You do not have permission to manageClients" (raw permission key). A removed user gets "You do not have access to this organization" on every query, and the only way out is to reload.
- Fix direction: refetch memberships on FORBIDDEN (or on window focus), and map permission keys to readable text.
- Confidence: high

### U-20 Role-gated pages flash "no access" while the organization loads

- Severity: low
- Where: src/components/crm/PageShell.tsx:58-63; clients.tsx:183 (`allowed={access.can('manageClients')}`), and services, teams and route-builder likewise. `useRole()` returns role `null` while loading (use-role.ts:10-12).
- Trigger: a hard reload on /clients as an owner.
- Actual: the NoAccess card renders briefly before the page. A user with no memberships sees "no access" on every page rather than a prompt to create a company. requests.tsx is the only page that handles `isLoading`.
- Fix direction: treat "role unknown and loading" as a loading state in PageShell.
- Confidence: high

## Audit incidental bugs: confirmed / refuted

- Onboarding saves only the org name, with no sample-data label: **confirmed** (U-14), including what the user sees. The audit also missed the side effect on the mock store's active org.
- Client timeline payment amounts not gated by viewRevenue: **confirmed** for the UI (U-04). The "Sort: Lifetime value" leak to dispatchers is new.
- Calendar `updateStop` drops note edits for non-managers but still toasts "updated": **confirmed**, and broader (U-05). The toast fires before any save, so it also shows on failed reschedules. Completion notes from the calendar are always blanked. A manager's notes go to job-level notes, which spread to every recurring visit.
- JobDrawer object URLs never revoked: **confirmed** (U-18).
- `/requests` links lose their search params (B-23): **confirmed** (U-10). The dashboard "New request" button has no target UI at all.
- The audit's "Sample-data labelling: every live screen that reads mocks shows the label": **true as far as it goes**, but the labelled Header search is effectively broken (U-09), and the demo job form's success toast contradicts its label (U-15).

## Unresolved

- Hosted `max_rows`: local config.toml is 1000. Running `select current_setting('pgrst.db_max_rows', true);` or checking Dashboard → API settings on the hosted project would settle U-11's threshold. Also count visits per org: `select organization_id, count(*) from visits group by 1 order by 2 desc;`.
- U-13 depends on browser and React blur-on-removal behaviour. A Storybook interaction test would settle it: type in Notes, press Escape, and assert the `clients.update` mutation was called.
- Whether `worker_complete_visit` accepts a visit that is still `scheduled` (calendar "Completed" straight from Scheduled for a worker). I didn't read the SQL. It's agent A/E territory.
- Crew, job and route mutations only invalidate their own key families. For example, `jobs.assignCrew` and `reschedule` create routes and route_stops but don't invalidate `routes.list` or `availableVisits`, and route edits don't invalidate `jobs.board`. These pages are never on screen together and refetch on mount (staleTime 0), so I found no visible stale screen. It would matter if a second, simultaneously mounted view were added.

## Questions for the user (intended behavior)

- Calendar stop "Notes for the crew": should a manager's edit change the job-level notes (every visit of a recurring job) or only this visit? Should workers be able to leave notes here at all? Today theirs are discarded.
- accept-invite.tsx:97-104 allows sign-up only from `https://terraformaflow.com` or `http://localhost:3000`. On any other origin (preview deploys, a renamed production domain), invited users get "Account confirmation is not configured for this app origin". Is that domain current for AbsoluteCRM?
- Should dispatchers see any client money: lifetime value ordering, invoice balances ("Due"), payment amounts? The code comment says "amounts stay revenue-only", but the server sends them to dispatchers.

## Flows traced

- Auth: AuthProvider → sign-in, sign-out (Header, sign-in page) → `_authed` guard → OrganizationProvider load, switch, `reloadAndSelectOrganization`, the localStorage fallback (`pickActiveOrganizationId` handles orgs you were removed from correctly on load).
- Query client lifecycle (root-provider) and org scoping (`useOrgScope`, `settleList`): query keys include the org id everywhere I checked (clients, crews, services, settings, jobs, routes, requests, team-members, timeOff).
- Clients page: list, filters and sort; AddClientModal; ClientProfile (Overview inline edits, AddressCard, PropertiesCard locate/pin, history tabs, Invoices plus PaymentModal, Notes, Timeline) → clients.ts hooks → trpc clients.update and recordPayment zod.
- Jobs page: list, range, "Show more"; Routes tab; JobDrawer (Overview reschedule, crew, duration, notes; Route optimize; Completion) → jobs.ts hooks → trpc jobs start, complete and reschedule.
- Calendar: WeekCalendar → StopUpdateModal → calendar `updateStop` → job mutations; `?new=true`.
- Requests: RequestsPanel → RequestWorkspace → RequestDetail (info-needed note) → QuoteEditor (DetailsCard, LineForm, send, pull back) → quotes.ts hooks → quote totals triggers in SQL.
- Route Builder: RouteBuilderLive → useRouteMutations (optimistic plus rollback; verified the snapshot restore) → useOptimization polling; draft build.
- Teams: members list, MemberProfile role and certifications, CrewBuilder inline edits, Availability time-off modal, Invite.
- Settings: CompanyTab, HoursTab, OnlineRequestsSettings, logo upload guard (org-switch-safe).
- Services: list, active toggle, ServiceModal create, update, archive.
- Dashboard: owner stats (revenue windows), worker view, header actions.
- Onboarding: create_organization RPC → mock store → Creating screen.
- Header: workspace switcher, GlobalSearch (mock), notifications (useNewRequests), user menu.
- Public: accept-invite, portal RequestModal (double-submit guard OK), PublicQuote and QuoteLinkView (decision flow OK).
