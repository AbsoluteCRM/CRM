# Clients UI

**Route**: `/clients` (`src/routes/_authed/clients.tsx`).

## Long histories

A client's job lists and Timeline show the first 40 entries with "Showing 40 of
N" and a Show more button (40 more each time) instead of silently cutting the
list. Nothing shows when everything is visible.

**Code**: `ShowMore` in `src/components/crm/ui.tsx`; `JobList` and
`TimelineTab` in `clients.tsx`.
