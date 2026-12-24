See the [design record](../design/README.md) for conventions.

Designed for bulk routes, [part 1](../plans/archive/bulk-routing.md) and
[part 2](../plans/bulk-routing-geocode.md). An office user uploads a list of
addresses, checks it, and gets a saved list of stops, each located on the map.

| Screen          | Route                  | What it shows                                    |
| --------------- | ---------------------- | ------------------------------------------------ |
| Bulk routes     | `/bulk-routes`         | The company's lists, newest first                |
| New from a file | `/bulk-routes/new`     | Choosing a file, checking its columns, importing |
| One list        | `/bulk-routes/$planId` | The list's stops, problems and duplicates        |

Part 2 (locating, editing and placing) is on the boards only, so the app's
pictures of One list still show part 1. The names, addresses and map on the boards are invented. `*-mock.png` are the boards; the
rest are the running app, with [sample-300.csv](sample-300.csv) and a longer list.

## Bulk routes

- **Purpose**: find a list, start a new one, or delete one.
- **Route**: `/bulk-routes`, from "Bulk routes" in the menu, after Route
  Builder.
- **Roles**: owner, manager and dispatcher. Contractors get the no-access card
  on all three routes, and no menu entry.
- **Layout**: "New from a file" beside the title, then a table: Name, Date,
  Stops, Problems, Duplicates and a delete button. It scrolls sideways inside
  its card on a phone.
- **Interactions**: a name opens the list. "New from a file" opens
  `/bulk-routes/new`. The delete button asks first.
- **Data**: reads `bulkRoutes.list`. **Delete** sends `bulkRoutes.delete` with
  the list's id.
- **Origin**: the `BulkRoutes*` boards in [docs/design/boards](../design/boards).
- **Code**: `src/routes/_authed/bulk-routes.index.tsx` and
  `BulkRouteList`.

### Lists (`BulkRoutes`, `BulkRoutesPhone`)

<img src="shots/bulk-routes-mock.png" alt="Six lists with their dates, stops, problems and duplicates" width="620">

<img src="shots/bulk-routes-phone-mock.png" alt="The lists on a phone" width="260">

<img src="shots/bulk-routes.png" alt="In the app: the lists" width="620">

<img src="shots/bulk-routes-phone.png" alt="In the app, on a phone: the lists" width="260">

An unfinished import has an "Incomplete" badge and shows "200 of 300" under Stops.

### Loading (`BulkRoutesLoading`)

<img src="shots/bulk-routes-loading-mock.png" alt="Loading bulk routes" width="620">

"Loading…"

### Empty (`BulkRoutesEmpty`, `BulkRoutesEmptyPhone`)

<img src="shots/bulk-routes-empty-mock.png" alt="No bulk routes yet, with a New from a file button" width="620">

<img src="shots/bulk-routes-empty-phone-mock.png" alt="The empty page on a phone" width="260">

"No bulk routes yet" and the button. The one beside the title is hidden, so there is one.

### Couldn't load (`BulkRoutesLoadFailed`)

<img src="shots/bulk-routes-load-failed-mock.png" alt="Couldn't load bulk routes, with Retry" width="620">

**Retry** reads `bulkRoutes.list` again.

### Delete (`BulkRoutesDelete`, `BulkRoutesDeletePhone`)

<img src="shots/bulk-routes-delete-mock.png" alt="A dialog asking whether to delete deliveries" width="620">

<img src="shots/bulk-routes-delete-phone-mock.png" alt="The dialog at the bottom of a phone" width="260">

<img src="shots/bulk-routes-delete.png" alt="In the app: Delete deliveries, from the list's own page" width="620">

"Delete deliveries? Its 300 stops are deleted too." **Cancel**, the close button and a click outside change nothing.

### Deleting (`BulkRoutesDeleting`)

<img src="shots/bulk-routes-deleting-mock.png" alt="The dialog while the list is deleted" width="620">

**Delete** says "Deleting…" and is disabled. Then the dialog closes and the row is gone.

### Delete failed (`BulkRoutesDeleteFailed`)

<img src="shots/bulk-routes-delete-failed-mock.png" alt="The dialog saying the list couldn't be deleted" width="620">

The dialog stays open with "Couldn't delete the list". **Delete** tries again.

### Contractor (`BulkRoutesWorker`, `BulkRoutesWorkerPhone`)

<img src="shots/bulk-routes-worker-mock.png" alt="The no-access card" width="620">

<img src="shots/bulk-routes-worker-phone-mock.png" alt="The no-access card on a phone" width="260">

The existing no-access card.

## New from a file

- **Purpose**: turn a CSV or Excel file into a saved list.
- **Route**: `/bulk-routes/new`.
- **Roles**: owner, manager and dispatcher.
- **Layout**: one page that goes from the file, to its columns, to saving.
  - **File**: a drop area with "Choose file" and the accepted types.
  - **Columns**: the list's details, then the file: its name, how it is read
    (Sheet or Separator, and "Header row"), which rows show, how many are
    ready, and the table. Row and Result come first, so they stay in view when
    the table is wide. Import sits in a bar that stays at the bottom.
  - **Saving**: how many rows are saved.
- **Interactions**:
  - **Choose file** and **Change file** open the device's file window.
    On the boards a plain window with sample files stands in for it.
  - **Separator** reads the same file again in the browser and detects every
    column again. The name, date, country, defaults and header switch stay.
  - **Sheet** detects the columns again. **Header row** keeps them.
  - The menu over a column says what it is. Picking one that another column
    has sets that other column to Ignore.
  - **First 20**, **Problems** and **Duplicates** choose the rows. The last two
    show 100 at a time.
  - **Import** starts the import. When it can't be used it stays in view,
    disabled, with the reason beside it, such as "Pick a date".
  - Leaving, or switching company, while rows are saving asks first.
- **Data**: nothing is sent before **Import**: Sheet, Separator, the header
  switch and the column menus work in the browser. **Import** sends
  `bulkRoutes.create` with the name, date, country, headers, columns and row
  count, then `bulkRoutes.appendRows` with 200 rows at a time.
- **Origin**: the `BulkRoutesNew*` boards in
  [docs/design/boards](../design/boards).
- **Code**: `src/routes/_authed/bulk-routes.new.tsx`,
  `ImportFile` and `ColumnPreview`.

### Choose a file (`BulkRoutesNew`, `BulkRoutesNewPhone`)

<img src="shots/bulk-routes-new-mock.png" alt="A drop area with a Choose file button" width="620">

<img src="shots/bulk-routes-new-phone-mock.png" alt="The drop area on a phone" width="260">

<img src="shots/bulk-routes-new.png" alt="In the app: choosing a file" width="620">

<img src="shots/bulk-routes-new-phone.png" alt="In the app, on a phone: choosing a file" width="260">

A file can also be dropped on the area.

### File held over (`BulkRoutesNewDragOver`)

<img src="shots/bulk-routes-new-drag-over-mock.png" alt="The drop area highlighted" width="620">

The area is highlighted while a file is held over it.

### Reading (`BulkRoutesNewReading`, `BulkRoutesNewReadingPhone`)

<img src="shots/bulk-routes-new-reading-mock.png" alt="Reading deliveries.csv" width="620">

<img src="shots/bulk-routes-new-reading-phone-mock.png" alt="Reading a file on a phone" width="260">

**Change file** stops the reading. After 30 seconds it stops by itself with "Couldn't read this file".

### Refused (`BulkRoutesNewRefused`, `BulkRoutesNewRefusedPhone`)

<img src="shots/bulk-routes-new-refused-mock.png" alt="This file is larger than 5 MB, above the drop area" width="620">

<img src="shots/bulk-routes-new-refused-phone-mock.png" alt="The same message on a phone" width="260">

The area stays usable. The messages are "Choose a .csv or .xlsx file", "This file is larger than 5 MB", "This file is too large. Save it as CSV.", "Save the file as CSV UTF-8", "This file is empty" and "Couldn't read this file". The boards' file window has a sample for each.

### Columns found (`BulkRoutesNewColumns`, `BulkRoutesNewColumnsPhone`)

<img src="shots/bulk-routes-new-columns-mock.png" alt="The details, the separator, and the first rows with a role over each column" width="620">

<img src="shots/bulk-routes-new-columns-phone-mock.png" alt="The details and the Import bar on a phone" width="260">

<img src="shots/bulk-routes-new-columns.png" alt="In the app: the details, the separator and the first rows" width="620">

<img src="shots/bulk-routes-new-columns-phone.png" alt="In the app, on a phone: the details and the Import bar" width="260">

Name starts as the file's name, Date as tomorrow in the company's time zone, and Country as the company's. "296 ready" counts the rows that can be used; Problems and Duplicates have their own counts. A check icon, named "Ready", marks each usable row. Ignored columns are grey. Choosing another file keeps a name that was typed in, the date, the country and the defaults.

### Problems (`BulkRoutesNewProblems`)

<img src="shots/bulk-routes-new-problems-mock.png" alt="The four rows that can't be used, each with its reason" width="620">

The Result column gives the reason. An Excel error in a used column is one too: "Packages is #N/A". A default city fixes "City is missing" at once.

### Duplicates (`BulkRoutesNewDuplicates`)

<img src="shots/bulk-routes-new-duplicates-mock.png" alt="Two rows with the same address as an earlier row" width="620">

"Same address as row 13", counted as in the user's file. Duplicates are imported.

### Excel, two sheets (`BulkRoutesNewSheets`)

<img src="shots/bulk-routes-new-sheets-mock.png" alt="An Excel file with a Sheet menu and no Separator" width="620">

Sheet shows only when the file has several. Separator is only for CSV files.

### No header row (`BulkRoutesNewNoHeader`)

<img src="shots/bulk-routes-new-no-header-mock.png" alt="Columns named Column A, B and C" width="620">

With "Header row" off, the columns are "Column A", "Column B" and so on, and row 1 is imported.

### No Address column (`BulkRoutesNewNoAddress`, `BulkRoutesNewNoAddressPhone`)

<img src="shots/bulk-routes-new-no-address-mock.png" alt="Every column on Ignore, and Pick the Address column beside Import" width="620">

<img src="shots/bulk-routes-new-no-address-phone-mock.png" alt="The same on a phone" width="260">

"Pick the Address column". There are no results or counts until one is picked.

### No city column (`BulkRoutesNewNoCity`)

<img src="shots/bulk-routes-new-no-city-mock.png" alt="A warning that there is no city column" width="620">

"No city column. Set a default city unless the addresses have one." It goes away when Default city is filled in. Import still works.

### All rows are problems (`BulkRoutesNewNoRows`)

<img src="shots/bulk-routes-new-no-rows-mock.png" alt="Every row says City is missing" width="620">

"No rows can be used".

### Over 1,000 rows (`BulkRoutesNewTooManyRows`)

<img src="shots/bulk-routes-new-too-many-rows-mock.png" alt="1,240 rows. The limit is 1,000." width="620">

"1,240 rows. The limit is 1,000." There are no results or counts, because the rest of the rows weren't checked.

### Over 100 columns (`BulkRoutesNewTooManyColumns`)

<img src="shots/bulk-routes-new-too-many-columns-mock.png" alt="104 columns. The limit is 100." width="620">

"104 columns. The limit is 100."

### Wrong separator (`BulkRoutesNewWrongSeparator`, `BulkRoutesNewWrongSeparatorPhone`)

<img src="shots/bulk-routes-new-wrong-separator-mock.png" alt="A comma file read with semicolons, so nothing lines up" width="620">

<img src="shots/bulk-routes-new-wrong-separator-phone-mock.png" alt="The same on a phone" width="260">

The guess was Semicolon. Choosing **Comma** goes through Reading again to Separator changed.

### Reading again (`BulkRoutesNewReadingAgain`)

<img src="shots/bulk-routes-new-reading-again-mock.png" alt="The new separator chosen, and Reading in place of the table" width="620">

Separator, the header switch and Import are disabled. **Change file** still works.

### Separator changed (`BulkRoutesNewSeparatorChanged`)

<img src="shots/bulk-routes-new-separator-changed-mock.png" alt="The same file read with commas, with its columns found" width="620">

New columns, roles and counts, starting from First 20.

### Couldn't read it that way (`BulkRoutesNewSeparatorFailed`)

<img src="shots/bulk-routes-new-separator-failed-mock.png" alt="The earlier preview under an error" width="620">

"Couldn't read the file with that separator". The earlier separator, roles and rows are back.

### One column (`BulkRoutesNewOneColumn`)

<img src="shots/bulk-routes-new-one-column-mock.png" alt="A one-column file with the separator None" width="620">

Separator is "None".

### Another separator (`BulkRoutesNewOtherSeparator`)

<img src="shots/bulk-routes-new-other-separator-mock.png" alt="A file starting with sep=:, with the separator Other (:)" width="620">

A first line such as `sep=:` adds "Other (:)" to the menu. It stays there after another is chosen.

### Starting (`BulkRoutesNewStarting`)

<img src="shots/bulk-routes-new-starting-mock.png" alt="The bar while the import starts" width="620">

**Import** says "Starting…". Every field, menu and switch on the page is disabled.

### Couldn't start (`BulkRoutesNewStartFailed`, `BulkRoutesNewStartFailedPhone`)

<img src="shots/bulk-routes-new-start-failed-mock.png" alt="Couldn't start the import, with Retry" width="620">

<img src="shots/bulk-routes-new-start-failed-phone-mock.png" alt="The same on a phone" width="260">

"Couldn't start the import. Check your connection and try again." **Retry** sends it again. Everything entered stays and can be changed.

### 100 lists already (`BulkRoutesNewListLimit`)

<img src="shots/bulk-routes-new-list-limit-mock.png" alt="You have 100 lists. Delete an old one first." width="620">

The server's message alone, in the same place.

### Saving (`BulkRoutesNewSaving`)

<img src="shots/bulk-routes-new-saving-mock.png" alt="Saved 200 of 300" width="620">

<img src="shots/bulk-routes-new-saving.png" alt="In the app: Saved 400 of 1,000" width="620">

Then the new list opens.

### Leaving while saving (`BulkRoutesNewLeave`, `BulkRoutesNewLeavePhone`)

<img src="shots/bulk-routes-new-leave-mock.png" alt="A dialog asking Leave now, with 200 of 300 rows saved" width="620">

<img src="shots/bulk-routes-new-leave-phone-mock.png" alt="The dialog at the bottom of a phone" width="260">

<img src="shots/bulk-routes-new-leave.png" alt="In the app: Leave now, with 400 of 1,000 rows saved" width="620">

Any link, the browser's back button, and choosing another company in the header open it. Saving goes on behind it. If saving finishes, the new list opens; if it stops, the dialog closes. **Stay**, the close button and a click outside close it. **Leave** stops saving, leaves the list incomplete, and goes to the page or company chosen. Signing out never asks. Closing the tab shows the browser's own question.

### Saving stopped (`BulkRoutesNewSaveFailed`, `BulkRoutesNewSaveFailedPhone`)

<img src="shots/bulk-routes-new-save-failed-mock.png" alt="Saving stopped at 200 of 300, with two choices" width="620">

<img src="shots/bulk-routes-new-save-failed-phone-mock.png" alt="The same on a phone" width="260">

<img src="shots/bulk-routes-new-save-failed.png" alt="In the app: Saving stopped at 400 of 1,000" width="620">

**Retry** goes on from the same rows. **Open list** opens the incomplete list.

### Deleted while saving (`BulkRoutesNewSaveDeleted`)

<img src="shots/bulk-routes-new-save-deleted-mock.png" alt="This list was deleted, with Go to bulk routes" width="620">

"This list was deleted". **Go to bulk routes** opens `/bulk-routes`.

## One list

- **Purpose**: locate the stops, and fix the ones that need it.
- **Route**: `/bulk-routes/$planId`.
- **Roles**: owner, manager and dispatcher.
- **Layout**: the list's name, its date, and **Delete**. Then All, Problems and
  Duplicates with their counts, and the table: Row, Status, two buttons (edit
  and place on the map), Address, City, Province, Postal code, Packages,
  Minutes and Notes. While stops are being located, progress or an alert sits
  above the table. Row is the row in the
  user's file. A row that can't be used shows its original cells across the
  address columns. The table scrolls sideways inside its card.
- **Interactions**: opening the list locates its stops. The pencil opens the
  row, and the pin opens the map. A row with no usable address has only the
  pencil. **Show more** adds 100 rows. **Delete** asks as on Bulk routes, then
  goes there. Leaving never asks: locating goes on when the list is opened again.
- **Data**: reads `bulkRoutes.get`, and `bulkRoutes.stops` with the filter.
  Sends `bulkRoutes.geocodeNext` with 25 stops at a time until none are waiting,
  `bulkRoutes.retryFailed` on **Retry**, `bulkRoutes.fixStop` and
  `bulkRoutes.pinStop` on **Save**, and `bulkRoutes.delete` on **Delete**.
- **Origin**: the `BulkRoutesPlan*` boards in
  [docs/design/boards](../design/boards).
- **Code**: `src/routes/_authed/bulk-routes.$planId.tsx` and
  `StopsTable`.

### All rows (`BulkRoutesPlan`, `BulkRoutesPlanPhone`)

<img src="shots/bulk-routes-plan-mock.png" alt="A list of 300 stops with a status for each" width="620">

<img src="shots/bulk-routes-plan-phone-mock.png" alt="The list on a phone" width="260">

<img src="shots/bulk-routes-plan.png" alt="In the app: a list of 300 stops" width="620">

<img src="shots/bulk-routes-plan-phone.png" alt="In the app, on a phone: the list" width="260">

Status is a check icon named "Ready" once the stop is located, a clock icon named "Waiting" before that, the problem, or "Same address as row 13". Blank Minutes show "—".

### Problems (`BulkRoutesPlanProblems`, `BulkRoutesPlanProblemsPhone`)

<img src="shots/bulk-routes-plan-problems-mock.png" alt="Nine problems: rows that can't be used, addresses not found, and approximate ones" width="620">

<img src="shots/bulk-routes-plan-problems-phone-mock.png" alt="The problems on a phone" width="260">

<img src="shots/bulk-routes-plan-problems.png" alt="In the app: the four problems in the sample" width="620">

<img src="shots/bulk-routes-plan-problems-phone.png" alt="In the app, on a phone: the problems" width="260">

A row that can't be used has its reason, then the cells as they were in the file. "Not found" is an address that gave no result. "Approximate" is one found only to a town or worse. "Couldn't locate" is one whose lookup failed. If it is a duplicate too, both show.

### Locating (`BulkRoutesPlanLocating`, `BulkRoutesPlanLocatingPhone`)

<img src="shots/bulk-routes-plan-locating-mock.png" alt="A progress bar with Locating 125 of 296 above the stops" width="620">

<img src="shots/bulk-routes-plan-locating-phone-mock.png" alt="The progress on a phone" width="260">

The numbers leave out the rows that can't be used. The table can be used meanwhile. A single edited row shows only its clock icon.

### Daily limit reached (`BulkRoutesPlanLimit`, `BulkRoutesPlanLimitPhone`)

<img src="shots/bulk-routes-plan-limit-mock.png" alt="Daily limit reached at 8 of 296. Resumes at 6:00 PM." width="620">

<img src="shots/bulk-routes-plan-limit-phone-mock.png" alt="The same on a phone" width="260">

The time is in the company's time zone. If the page is still open then, locating goes on by itself. Rows can still be edited and placed.

### Locating stopped (`BulkRoutesPlanStopped`, `BulkRoutesPlanStoppedPhone`)

<img src="shots/bulk-routes-plan-stopped-mock.png" alt="Locating stopped at 125 of 296, with Retry, and row 6 couldn't be located" width="620">

<img src="shots/bulk-routes-plan-stopped-phone-mock.png" alt="The same on a phone" width="260">

For a failed address service or connection, after one more try by itself. **Retry** goes on from there. Stops already located stay. A row whose own lookup failed says "Couldn't locate" and is in Problems, so it can be edited or placed if Retry doesn't help.

### Edit a row (`BulkRoutesPlanEdit`, `BulkRoutesPlanEditPhone`)

<img src="shots/bulk-routes-plan-edit-mock.png" alt="Row 5 in a dialog with its address, packages, minutes and notes" width="620">

<img src="shots/bulk-routes-plan-edit-phone-mock.png" alt="The dialog on a phone" width="260">

After **Save** the dialog closes. A new address loses its location, and the row waits until it is located again. A change to the unit, packages, minutes or notes keeps it.

### Edit a row that can't be used (`BulkRoutesPlanEditProblem`, `BulkRoutesPlanEditProblemPhone`)

<img src="shots/bulk-routes-plan-edit-problem-mock.png" alt="Row 8 with two in Packages, the reason, and Save disabled" width="620">

<img src="shots/bulk-routes-plan-edit-problem-phone-mock.png" alt="The same on a phone" width="260">

The fields start from the file's cells. **Save** is disabled, with the reason beside it, until the row can be used. The reasons are the ones on New from a file.

### Saving a row (`BulkRoutesPlanEditSaving`)

<img src="shots/bulk-routes-plan-edit-saving-mock.png" alt="The dialog with Saving on its button" width="620">

"Saving…". The fields are disabled.

### Couldn't save a row (`BulkRoutesPlanEditFailed`)

<img src="shots/bulk-routes-plan-edit-failed-mock.png" alt="Couldn't save this row, above the fields" width="620">

What was typed stays. **Save** tries again.

### Place on map (`BulkRoutesPlanPin`, `BulkRoutesPlanPinPhone`)

<img src="shots/bulk-routes-plan-pin-mock.png" alt="A map with the address above it and no pin" width="620">

<img src="shots/bulk-routes-plan-pin-phone-mock.png" alt="The map on a phone" width="260">

Opens on the approximate point, or around the list's other stops. **Save** is disabled until a pin is placed. A stop that is already located starts with its pin.

### Pin placed (`BulkRoutesPlanPinPlaced`, `BulkRoutesPlanPinPlacedPhone`)

<img src="shots/bulk-routes-plan-pin-placed-mock.png" alt="The map with a green pin" width="620">

<img src="shots/bulk-routes-plan-pin-placed-phone-mock.png" alt="The pin on a phone" width="260">

A click or tap on the map places the pin, and another moves it. After **Save** the stop is "Ready", and stays there until its address changes.

### Saving a location (`BulkRoutesPlanPinSaving`)

<img src="shots/bulk-routes-plan-pin-saving-mock.png" alt="The map with Saving on its button" width="620">

"Saving…".

### Couldn't save a location (`BulkRoutesPlanPinFailed`)

<img src="shots/bulk-routes-plan-pin-failed-mock.png" alt="Couldn't save the location, above the map" width="620">

The pin stays. **Save** tries again. If someone changed the address meanwhile: "The address changed. Check it and try again."

### Couldn't load more (`BulkRoutesPlanMoreFailed`)

<img src="shots/bulk-routes-plan-more-failed-mock.png" alt="Couldn't load more rows, with Retry, under the last row" width="620">

Under the last row, "Couldn't load more rows". The rows already loaded stay. **Retry** loads the next 100.

### Duplicates (`BulkRoutesPlanDuplicates`)

<img src="shots/bulk-routes-plan-duplicates-mock.png" alt="The two duplicate rows" width="620">

Only the later rows. The first one isn't marked.

### Everything located (`BulkRoutesPlanClean`, `BulkRoutesPlanCleanPhone`)

<img src="shots/bulk-routes-plan-clean-mock.png" alt="A list with every stop located and no problems or duplicates" width="620">

<img src="shots/bulk-routes-plan-clean-phone-mock.png" alt="The same on a phone" width="260">

The progress is gone, every row has the check icon, and the counts show 0.

### No problems (`BulkRoutesPlanNoProblems`)

<img src="shots/bulk-routes-plan-no-problems-mock.png" alt="No problems" width="620">

"No problems", or "No duplicates".

### Incomplete import (`BulkRoutesPlanIncomplete`, `BulkRoutesPlanIncompletePhone`)

<img src="shots/bulk-routes-plan-incomplete-mock.png" alt="A warning that 200 of 300 rows were saved" width="620">

<img src="shots/bulk-routes-plan-incomplete-phone-mock.png" alt="The warning on a phone" width="260">

<img src="shots/bulk-routes-plan-incomplete.png" alt="In the app: 400 of 1,000 rows saved" width="620">

"200 of 300 rows saved. Delete this list and upload the file again." Its stops aren't located, so usable rows have no icon, and there are no edit or map buttons.

### Loading (`BulkRoutesPlanLoading`)

<img src="shots/bulk-routes-plan-loading-mock.png" alt="Loading list" width="620">

"Loading…"

### Couldn't load (`BulkRoutesPlanLoadFailed`)

<img src="shots/bulk-routes-plan-load-failed-mock.png" alt="Couldn't load this list, with Retry" width="620">

**Retry** reads the list again.

### Not found (`BulkRoutesPlanNotFound`)

<img src="shots/bulk-routes-plan-not-found-mock.png" alt="List not found, with Go to bulk routes" width="620">

For a deleted or missing list, or another company's. **Go to bulk routes** opens `/bulk-routes`.
