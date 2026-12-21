See the [design record](../design/README.md) for conventions.

| Screen             | Route       | What it shows                                                     |
| ------------------ | ----------- | ----------------------------------------------------------------- |
| Company profile    | `/settings` | Logo, app colour theme, company contact and address details       |
| Staff email alerts | `/settings` | The company switch for request alert emails (designed, not built) |

## Company profile

Implemented screen, captured during live verification with a dedicated test
organization at device scale factor 2:

<img src="shots/company-profile-desktop.png" alt="Desktop company profile with uploaded AC logo, Upload logo and Remove controls, colour theme and company details" width="720">

<img src="shots/company-profile-phone.png" alt="Phone company profile showing the uploaded AC logo and enabled Upload logo and Remove controls above the theme picker" width="260">

Desktop viewport: 1440×900. Phone viewport: 390×844.

- **Route**: `/settings`, Company profile tab.
- **Roles**: owners/admins can manage Settings, upload or replace logos, and
  remove the company reference. Other employees do not get these controls.
- **Layout**: existing Logo & brand card, initial/image preview, Upload logo and
  optional Remove buttons, file hint, then Colour theme picker. Company profile
  fields remain in the adjacent card; cards stack on phones.
- **States**: organization loading/error use the existing Settings shell;
  missing/broken image displays the company initial; uploading, saving and
  removing disable both logo actions and expose a status. Validation/service
  failures display an accessible inline alert and allow retry.
- **Interactions**: Upload selects a nonempty PNG, JPEG or WebP up to 10 MiB.
  Upload and Remove save immediately. Selecting the same file again works.
  Remove clears the reference without deleting public R2 bytes. Workspace
  switches suppress stale persistence/completion and reset the mounted control.
- **Data**: `settings.get`, authenticated `upload-image`, `settings.setLogo`;
  the existing profile/theme fields retain their procedures. The saved public
  URL includes its version query; legacy Storage logos retain signed display.
- **Origin**: built without a mock; extends the existing card and immediate save.
- **Code**: `src/routes/_authed/settings.tsx`,
  `src/components/settings/CompanyLogo.tsx`, and
  `src/integrations/settings/settings.ts`.

## Staff email alerts

Designed for [request alerts](../plans/request-alerts.md), not built yet. The
company decides here whether its staff can get an email about new online
requests.

- **Route**: `/settings`, Online requests tab.
- **Roles**: owners and managers. Dispatchers and contractors can't open
  Settings.
- **Layout**: a card directly under Public request page: mail icon, "Staff
  email alerts", and a `Toggle` on the right. While it is on, one line:
  "Owners, managers and dispatchers turn on their own emails on the Requests
  page."
- **Interactions**: the switch saves at once. "Requests page" opens
  `/requests`.
- **Data**: reads `settings.get` and `requests.alertSettings` (`sending`). The
  switch sends `settings.updateSettings` with `request_alerts: { enabled }`,
  then refreshes `requests.alertSettings`.
- **Origin**: the `Settings*` boards in [docs/design/boards](../design/boards).
- **Code**: to be added in
  `src/components/settings/OnlineRequestsSettings.tsx`.

### Off (`SettingsOff`)

<img src="shots/settings-off-mock.png" alt="Online requests tab with the Staff email alerts switch off under the Public request page card" width="620">

The default for every company. Turning it on goes through Saving to On.

### On (`SettingsOn`)

<img src="shots/settings-on-mock.png" alt="Staff email alerts switched on, with a line linking to the Requests page" width="620">

After the save, a toast says "Staff email alerts turned on", or "Staff email alerts turned off".

### Saving (`SettingsSaving`)

<img src="shots/settings-saving-mock.png" alt="The switch dimmed in its old position while the change saves" width="620">

The switch stays where it was, disabled, until the save finishes. The other switches on the tab that save at once are disabled too.

### Save failed (`SettingsSaveFailed`)

<img src="shots/settings-save-failed-mock.png" alt="The switch still off, with a toast that the settings could not be saved" width="620">

The switch still shows the saved value. The toast is the tab's existing one, "Couldn't save your settings: …". The board keeps it up; the app hides it after 3.8 seconds.

### On, server isn't sending (`SettingsNotSending`, `SettingsNotSendingPhone`)

<img src="shots/settings-not-sending-mock.png" alt="A warning in the card: Alerts aren't being sent from this server" width="620">

<img src="shots/settings-not-sending-phone-mock.png" alt="The same card and warning on a phone" width="260">

Shows when the switch is on and `sending` is false: "Alerts aren't being sent from this server."

## Drafts survive tab switches

Unsaved company profile, hours and request page drafts survive tab switches,
and leaving the page with any asks "Discard unsaved changes?"; Keep editing
changes nothing. The Subscription tab appears for billing managers
([decision D2](../design/decisions.md#2026-12-10--lost-edit-fixes-agent-defaults-d1-to-d6)).

**Code**: `src/routes/_authed/settings.tsx`,
`src/components/settings/OnlineRequestsSettings.tsx` (`onDirtyChange`),
`ConfirmDiscard` in `src/components/crm/ui.tsx`.
