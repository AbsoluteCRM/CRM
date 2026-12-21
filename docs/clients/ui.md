# Clients UI

Screen specs; see [the design record](../design/README.md).

**Route**: `/clients` (`src/routes/_authed/clients.tsx`).

## Long histories

A client's job lists and Timeline show 40 entries, then "Showing 40 of N" and
a Show more button that adds 40. Neither appears when everything is visible.

**Code**: `ShowMore` in `src/components/crm/ui.tsx`; `JobList` and
`TimelineTab` in `clients.tsx`.
