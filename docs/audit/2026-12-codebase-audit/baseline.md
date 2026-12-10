# Baseline (2026-12-10, origin/main 1f4c553)

tsc and eslint: clean.

## knip (unused files, exports, dependencies)

```
Unused files (4)
instrument.server.d.mts: instrument.server.d.mts
src/components/ui/button/button.tsx: src/components/ui/button/button.tsx
src/components/ui/input.tsx: src/components/ui/input.tsx
src/components/ui/label.tsx: src/components/ui/label.tsx
Unused dependencies (1)
package.json: @faker-js/faker, @geoman-io/leaflet-geoman-free, class-variance-authority, leaflet, radix-ui, react-leaflet
Unused devDependencies (1)
package.json: @types/geojson, @types/leaflet, dotenv-cli
Unlisted dependencies (1)
supabase/functions/upload-image/index.ts: aws4fetch
Unused exports (42)
src/components/clients/AddressFields.tsx: COUNTRIES
src/components/clients/ClientAddressModal.tsx: clientAddressParts
src/components/crm/charts.tsx: Sparkline
src/components/crm/format.ts: pad, diffDays, addMonths, isWeekend, pluralize
src/components/crm/route.ts: DEPOT, depotLonLat, distanceKm
src/components/crm/ui.tsx: statusLabel, AvatarStack, useDisclosure
src/components/map/layers.ts: ACTIVE, OTHER_ROUTES
src/components/portal/AddressAutocomplete.tsx: GEOAPIFY_API_KEY
src/components/service-areas/model.ts: parseCoordinate, sameGeometry
src/components/settings/OnlineRequestsSettings.tsx: embedSnippet
src/components/team/Availability.tsx: TimeOffModal, ScheduleModal
src/integrations/clients/properties.ts: useProperties, usePropertyMutations
src/integrations/crews/crews.ts: applyMove, applyLead
src/integrations/services/services.ts: toService
src/integrations/settings/logo.ts: LOGO_TYPES, isPublicLogo
src/integrations/settings/schema.ts: dayHoursSchema, businessHoursSchema, brandColorSchema, paletteSchema, serviceAreasSchema, embedSchema, onlineRequestsSchema, DEFAULT_BRAND_COLOR
src/integrations/settings/settings.ts: LOGO_TYPES, LOGO_MAX_BYTES
src/integrations/tanstack-query/root-provider.tsx: trpcClient
src/integrations/trpc/availability.ts: TIME_OFF_COLUMNS
src/integrations/trpc/clients.ts: CLIENT_COLUMNS, PROPERTY_COLUMNS, clientAddressInput
src/integrations/trpc/jobs.ts: toRow
src/integrations/trpc/properties.ts: PROPERTY_COLUMNS
src/integrations/trpc/routes.ts: summarizeVisit, summarizeRun
src/integrations/trpc/services.ts: USAGE_DAYS
src/integrations/trpc/teams.ts: PERFORMANCE_DAYS
src/lib/map/geo.ts: isLonLat
src/lib/map/geojson.ts: MAX_SERVICE_AREA_VERTICES, positionSchema, linearRingSchema, countVertices
src/lib/map/polyline.ts: MAX_POLYLINE_LENGTH
src/mocks/crm-store.ts: useCrmState, jobEnd, invoiceBalance, isOverdue, quoteTotals, weekdayKey, memberAvailability, AVAILABILITY_LABEL, detectConflicts, forecastFor, WEATHER_LABEL
src/server/geo/address.ts: toEwkt
src/server/geo/chain.ts: KNOWN_PROVIDERS
src/server/geo/index.ts: createGeocoderChain, createGeocoderFromConfig, parseChain
src/server/geo/nominatim.ts: DEFAULT_NOMINATIM_USER_AGENT
src/server/optimizer/fake.ts: haversine
src/server/optimizer/index.ts: createFakeOptimizer, DEFAULT_TIMEOUT_MS
src/server/optimizer/osrm.ts: OSRM_MAX_POINTS
src/server/optimizer/plan.ts: DEFAULT_SHIFT_MINUTES
src/server/trusted/optimization-runner.ts: RUN_DEADLINE_MS
src/server/trusted/quote-links.ts: hashToken, recordQuoteDelivery
src/server/weather.ts: normalizeWeather
src/types/database.ts: Constants
supabase/functions/upload-image/validation.ts: UUID
Unused exported types (19)
src/components/map/MapView.tsx: MapDepot, MapRoute
src/components/quotes/QuoteEditor.tsx: QuoteLine
src/components/route-builder/RouteBuilder.tsx: RouteBuilderMap, RouteBuilderActions
src/components/service-areas/ServiceAreasEditor.tsx: AreaInput, RotationInput
src/integrations/clients/properties.ts: CreatePropertyInput, UpdatePropertyPatch
src/integrations/jobs/model.ts: InvoiceStatus, RouteStatus, JobService, JobInvoice
src/integrations/organization/context.tsx: Organization
src/integrations/routes/optimization.ts: OptimizedStopFacts
src/integrations/settings/schema.ts: CompanySettingsPatch
src/integrations/trpc/routes.ts: VisitSummary, RunSummary
src/integrations/trpc/serviceAreas.ts: FeatureCollection
src/lib/map/geojson.ts: PointGeometry
src/mocks/crm-store.ts: Tenant, Availability, Conflict, WeatherCondition, Forecast
src/mocks/crm-types.ts: Frequency, ServiceUnit, ID, BillingCycle, MemberStatus, ClientNote, QuoteLine, Photo, InvoiceStatus
src/server/geo/types.ts: LonLat, GeocodeOptions
src/server/optimizer/plan.ts: PlannedStop
src/server/optimizer/types.ts: OptimizedStep
src/server/trusted/optimization-runner.ts: RunRow
src/types/database.ts: Tables, TablesInsert, TablesUpdate, Enums, CompositeTypes
```

## Metrics

### Comment density (top 40 by ratio, files >= 60 lines)

44 40 90 src/components/map/types.ts
36 28 77 src/env.ts
27 31 114 src/server/optimizer/types.ts
22 15 68 src/integrations/organization/organizations.ts
20 15 75 src/integrations/routes/optimization.ts
17 25 144 src/components/crm/route.ts
16 15 93 src/components/crm/appThemes.ts
15 12 76 src/lib/map/polyline.ts
14 36 252 src/integrations/jobs/model.ts
14 24 163 src/components/team/availability-utils.ts
13 17 126 src/lib/map/providers.ts
13 12 91 src/components/map/MapView.tsx
12 31 255 src/integrations/settings/schema.ts
11 12 105 src/integrations/jobs/jobs.ts
10 9 82 src/lib/toast.tsx
10 7 66 src/components/crm/PageShell.tsx
10 18 170 scripts/geocode-backfill.ts
10 12 115 src/components/crm/RouteMap.tsx
10 10 97 src/integrations/organization/permissions.ts
9 7 76 src/lib/map/geojson.ts
9 24 257 src/components/service-areas/model.ts
9 14 141 src/components/crm/colors.ts
9 12 123 src/integrations/trpc/test/fake-supabase.ts
8 9 112 src/components/clients/PinLocationModal.tsx
8 7 85 src/server/geo/chain.ts
8 41 502 src/integrations/trpc/routes.ts
8 31 373 src/server/trusted/optimization-runner.ts
8 12 140 src/components/service-areas/AreaMap.tsx
7 7 99 src/integrations/auth/context.tsx
7 7 90 src/server/trusted/geocode-cache.ts
7 5 68 src/components/calendar/RouteMap.tsx
7 28 384 src/integrations/routes/routes.ts
7 21 280 src/mocks/crm-types.ts
7 17 215 src/integrations/trpc/crews.ts
6 8 120 src/server/geo/address.ts
6 7 108 src/components/service-areas/ServiceAreasSection.tsx
6 7 103 src/components/calendar/RouteStopsGrid.tsx
6 5 81 src/integrations/requests/requests.ts
6 23 345 src/server/optimizer/plan.ts
6 22 318 src/components/service-areas/AreaMapLayers.tsx

### Files > 500 lines

1756 src/components/route-builder/RouteBuilder.stories.tsx
1594 src/mocks/crm-seed.ts
1337 src/routes/_authed/clients.tsx
1145 src/components/route-builder/RouteBuilder.tsx
1106 src/mocks/crm-store.ts
1022 src/components/crm/ui.tsx
918 src/components/landing/LandingPage.tsx
897 src/components/team/Availability.tsx
891 src/routes/_authed/dashboard.tsx
880 src/components/team/CrewBuilder.tsx
877 src/integrations/trpc/quotes.test.ts
874 src/routes/_authed/teams.tsx
792 src/components/crm/JobDrawer.tsx
777 src/integrations/trpc/jobs.ts
764 src/routes/_authed/settings.tsx
740 src/integrations/trpc/routes.optimize.test.ts
740 src/components/service-areas/ServiceAreasEditor.stories.tsx
714 src/integrations/trpc/jobs.test.ts
713 src/routes/_authed/services.tsx
707 src/components/quotes/QuoteEditor.tsx
657 src/routes/_authed/jobs.tsx
647 src/routes/_authed/onboarding.tsx
640 src/components/portal/PortalView.tsx
554 src/components/settings/OnlineRequestsSettings.tsx
543 src/integrations/trpc/services.test.ts
518 src/integrations/trpc/clients.ts
513 src/integrations/trpc/requests.test.ts
510 src/components/service-areas/ServiceAreasEditor.tsx
505 src/integrations/trpc/clients.properties.test.ts
502 src/integrations/trpc/routes.ts

### Escape hatches (count per file)

src/server/optimizer/vroom.test.ts:4
src/integrations/trpc/serviceAreas.ts:4
src/server/trusted/geocode-cache.test.ts:3
src/components/service-areas/ServiceAreasEditor.stories.tsx:3
src/server/trusted/quote-links.ts:1
src/server/trusted/optimization-runner.ts:1
src/mocks/crm-seed.ts:1
src/integrations/trpc/teams.test.ts:1
src/integrations/trpc/serviceAreas.test.ts:1
src/components/team/availability-utils.test.ts:1

### useMemo/useCallback/memo usages (React Compiler is on)

src/routes/_authed/dashboard.tsx:6
src/components/calendar/WeekCalendar.tsx:3
src/routes/_authed/jobs.tsx:2
src/routes/_authed/clients.tsx:2
src/routes/_authed/calendar.tsx:2
src/mocks/crm-store.ts:2
src/integrations/organization/context.tsx:2
src/integrations/auth/context.tsx:2
src/components/requests/RequestsPanel.tsx:2
src/components/layout/Header.tsx:2
src/components/crm/JobFormModal.tsx:2
src/components/crm/JobDrawer.tsx:2

### useEffect counts

src/components/map/OlMap.tsx:10
src/components/service-areas/AreaMapLayers.tsx:7
src/integrations/routes/routes.ts:3
src/integrations/quotes/public.ts:3
src/components/route-builder/RouteBuilder.tsx:3
src/components/portal/Turnstile.tsx:3
src/routes/auth.callback.tsx:2
src/routes/accept-invite.tsx:2
src/routes/_authed/settings.tsx:2
src/routes/_authed.tsx:2
src/integrations/settings/settings.ts:2
src/integrations/organization/context.tsx:2
src/integrations/auth/context.tsx:2
src/components/team/CrewBuilder.tsx:2
src/components/settings/QrCode.tsx:2
src/components/settings/AppThemePicker.tsx:2
src/components/quotes/QuoteEditor.tsx:2
src/components/portal/AddressAutocomplete.tsx:2
src/components/layout/Header.tsx:2
src/components/layout/AppTheme.tsx:2

### console.* outside tests

scripts/geocode-backfill.ts:40: console.error('--org must be an organization uuid')
scripts/geocode-backfill.ts:46: console.error('--limit must be a positive integer and --interval-ms >= 0')
scripts/geocode-backfill.ts:74: console.error(`Could not read properties: ${error.message}`)
scripts/geocode-backfill.ts:78:console.log(
scripts/geocode-backfill.ts:86: console.log(
scripts/geocode-backfill.ts:118: console.error(
scripts/geocode-backfill.ts:137: console.log(`  miss  ${row.id}  ${normalizeAddress(address)}`)
scripts/geocode-backfill.ts:155: console.log(`  error ${row.id}  ${writeError.message}`)
scripts/geocode-backfill.ts:158: console.log(`  skip  ${row.id}  (changed since read)`)
scripts/geocode-backfill.ts:162: console.log(
scripts/geocode-backfill.ts:168:console.log(
supabase/functions/upload-image/index.ts:36: console.error(
supabase/functions/upload-image/index.ts:63: log: (event) => console.error(JSON.stringify({ event })),
supabase/functions/upload-image/index.ts:71: console.error(JSON.stringify({ event: 'upload_image_failure_503' }))

### TODO/FIXME

src/components/landing/LandingPage.tsx:892: {/* TODO: point these at real /terms and /privacy routes once they exist. */}
