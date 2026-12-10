# Plan for appointment completion photos

- **Slug and branch** `appointment-completion-photos` and `feat/appointment-completion-photos`
- **Tier** Full because storage, database access, backend and UI ship together.
- **Status** approved
- **Confidence** 95%. The user confirmed the storage visibility, optional photos and entry point. The existing drawer, completion mutation and upload handler provide the integration points.
- **Plan file** `docs/plans/appointment-completion-photos.md`

## Original request

> Lets make a plan for updating appointments with images to display completion. The plan should include uploading an image from device, either laptop or mobile. As well as an option for taking a picture and adding it. It should then upload to the R2 bucket as is already being done with the handler in the company logo upload.

## Goal

Let staff add before and after photos to a specific appointment from the job drawer, then see those photos after reopening the appointment. Staff can select files from a laptop or mobile device or take a photo with a supported camera.

## Decisions

| Question               | User decision                                                       |
| ---------------------- | ------------------------------------------------------------------- |
| Storage visibility     | Use public R2 URLs for this release. Defer private R2 delivery.     |
| Completion requirement | Photos are optional.                                                |
| Entry point            | Job drawer only.                                                    |
| Upload infrastructure  | Reuse the company-logo upload handler and its configured R2 bucket. |

## Open questions

None that change the release scope.

## Assumptions

| Assumption                                                                                                                                                                                                       | User-confirmed?                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Preserve the drawer's existing Before photos and After photos categories and attach them to individual visits.                                                                                                   | No. Based on the current completion tab and the request for appointment photos.            |
| Save each chosen photo through an explicit Add action independent of Mark job complete. Allow additions to completed appointments using the same staff access rules.                                             | No. Proposed to support photos taken before work starts and photos added after completion. |
| Use the handler's existing JPEG, PNG and WebP allowlist and 10 MiB per-file limit. Convert camera captures from an in-browser preview to JPEG and give clear format guidance for unsupported files such as HEIC. | No. Based on the existing upload contract.                                                 |

## Design references

Use the existing Completion tab in `src/components/crm/JobDrawer.tsx`. No mock supplied. Update `docs/jobs/ui.md`, capture laptop and phone screenshots in `docs/jobs/shots/` and record the user decisions in `docs/design/decisions.md`.

## Layers touched

Migration, RLS, pgTAP, database docs, generated types, Edge Function, tRPC, job drawer, stories, tests and design records. Security review gates the migration, tRPC and Edge Function changes, including the service-role grants and entrypoint. Reuse existing authentication and organization middleware.

## Changes

### Database

- Add `visit_completion_photos` with organization and visit IDs, photo kind, R2 object key, public URL, uploader member ID, content type, byte size, creation time and a client request UUID. Use composite foreign keys to keep visit and uploader references in the same organization, following existing deletion conventions. Index the organization and visit lookup with creation time and enforce a unique organization, visit and request UUID.
- Grant office reads with the existing visits office role predicate. Expose a new authenticated-only `worker_visit_completion_photos(organization_id, visit_id)` definer RPC returning crew-safe photos and upload capability. Verify the exact organization and visit using `private.worker_visits()` and include rostered completed routes for reads. Workers retain RPC-only access under ADR 0011. Office reads use RLS plus an exact-visit lookup. Scope the tRPC query explicitly to the selected organization as well. Grant no anonymous or portal access to photo rows. Public R2 URLs can be opened directly by anyone holding them.
- Extend `authorize_image_upload` with a `visit_completion_photos/<organizationId>/<visitId>` target. Match both IDs and check active staff membership, the exact appointment, and its current status. Owners, admins and dispatchers use their existing office permissions. Workers require active membership and a rostered route stop on a published or in-progress route. Completed routes and billed visits remain read-only for workers, per ADR 0011. A completed visit on an actionable route can still accept a worker photo if unbilled. Make the server return the upload capability for the exact visit and use it in the completion tab, including for completed visits. Permit scheduled, in-progress and completed visits.
- Use a service-role-only finalization RPC from the Edge Function. Lock the parent visit for status checks and lock the active membership and, for workers, the qualifying route, route stop and roster rows against update or deletion through commit. Revalidate the authorization predicates under those locks and insert the server-generated metadata idempotently. Use a consistent lock order and treat database deadlocks or serialization failures as retryable. Derive the actor ID from the validated token and the member ID from the organization. Use one private authorization helper that takes an explicit actor ID. Preflight passes `auth.uid()` and finalization passes the already validated actor ID. Keep the helper unavailable to browser roles. Keep the browser's database privileges read-only for photo rows.
- Update `docs/database` including the RLS and RPC grants. Amend ADRs 0009 and 0015 and the trusted-code rule in `docs/process/feature-workflow.md` in the approved slice to permit the Edge Function to use a trusted service-role client exclusively for visit-photo finalization after JWT authentication, visit authorization and a successful R2 PUT. Construct that client lazily for the visit-photo branch using the server-provided credential. Regenerate `src/types/database.ts` and add pgTAP cases for role, assignment, tenant, lifecycle and execute grants.

Keep R2 visit photos in a dedicated table. The existing `attachments` table enforces a Supabase Storage bucket path used by its storage policies. Preserve that contract and use its composite visit foreign key as the model for the new table.

### Upload and read

| Entry point                                                | Input                                                                     | Result                                                                                                                                                                                                             |
| ---------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Existing `upload-image` Edge Function, visit photo target  | Multipart org ID, target folder, file, before/after kind and request UUID | Saved photo metadata, after the R2 PUT and database finalization succeed.                                                                                                                                          |
| `jobs.completionPhotos` in `src/integrations/trpc/jobs.ts` | Organization ID and visit ID                                              | Ordered photo metadata and upload capability for an appointment the caller can read. Reject requests outside office visit visibility or the caller's rostered worker route stops, even when a visit has no photos. |

- Extend `supabase/functions/upload-image/{handler,validation,index}.ts` to validate visit-photo multipart fields, reuse byte validation and the R2 PUT, and generate unique object keys per attempt. Preserve the existing logo and legacy job image contracts. The server generates the public URL and object key. The browser submits neither as a database reference.
- Retain the client request UUID across retries. The RPC returns the existing authorized row on a duplicate request. Delete the unused attempt's object on a confirmed duplicate or a definitive database rejection. If commit outcome is uncertain, preserve the object and log the attempt for reconciliation, so a successful write never points at an object that was removed. Log failed cleanup with the object key and request UUID.
- Keep binaries on the existing Edge Function path. Keep request bodies and image URLs out of telemetry. Invalidate the visit-photo query under the captured organization and visit after a successful upload.

### Routes and UI

- On `/jobs`, in the job drawer Completion tab, put **Upload from device** and **Take photo** in the existing before/after sections. Show the pending preview with an explicit Add or Discard action. Display saved thumbnails that open the full image.
- Use a mobile camera file input on supported devices and a camera preview with `getUserMedia` where native capture is unavailable and webcam access is supported. Stop camera tracks on capture, cancel, close or organization change, including when a pending permission request resolves after the user leaves. Keep device upload available if permission is denied or camera access is unavailable. [MDN mobile capture](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture) · [MDN camera access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- Handle loading, empty, preview, uploading, retry and saved states. Clearing a pending preview releases its object URL. Ignore old responses after switching organization or appointment. Keep the existing completion notes and completion flow. Warn about an unsaved preview before the completion action would close its tab and let staff discard it or return to Add.

### Acceptance criteria

1. Staff can select an existing image on a laptop or phone and take a picture on supported phone and laptop cameras.
2. Saved before and after photos display after reload. Separate appointments in a recurring job each display their own photos.
3. Staff can complete a visit with zero photos, including through the existing calendar action. Eligible staff can reopen a completed visit and add a photo.
4. The photo loads from its public R2 URL. CRM attachment metadata follows staff visit access. Wrong-org, unassigned worker, anonymous and portal upload attempts are rejected. Existing logo upload and legacy image clients retain their contracts.
5. Failed uploads produce actionable feedback. Retrying after a lost success response produces one visible attachment.

## Commits

1. Main agent adds visit photo schema, authorization, pgTAP and database documentation, then applies the approved migration and regenerates types following the repo workflow.
2. Implementer adds Edge Function and tRPC changes and their tests.
3. Implementer wires the drawer, adds interaction stories and records the verified desktop and mobile UI.
4. Main agent verifies the approved migration and types are current, deploys with `supabase functions deploy upload-image` against the linked project using the existing `verify_jwt = true` configuration, and verifies its legacy branches and the new target using a dedicated test organization before releasing the drawer. The Docker deploy workflow does not deploy Edge Functions. If deployment fails, hold the drawer release and fix or restore the previous function.
5. Main agent records audits and implementation status in the same PR.

## Unhappy paths

- Invalid type, empty image or oversized file gives a per-file error. Camera denial and cancellation return staff to the device upload option.
- R2 failure leaves the preview retryable. If access or visit status changes during the upload, finalization rejects it. If Mark job complete races an upload, the permitted completed status still allows the attachment to save.
- A photo list failure gives a retry action. An unavailable object has a thumbnail error state. Each list operation remains scoped to the captured visit and active org.

## Out of scope

Private R2 delivery, portal display, calendar photo controls, offline queues, and editing or deleting saved photos.

## Dependencies not to add

No new upload service, image storage SDK, camera package or HEIC transcoder. Use the existing R2 writer and browser APIs.

## Verify command

```sh
pnpm exec tsc --noEmit && pnpm lint && pnpm check && pnpm exec vitest run && pnpm dlx deno@2.9.6 check --config supabase/functions/upload-image/deno.json supabase/functions/upload-image/index.ts && pnpm dlx deno@2.9.6 test --config supabase/functions/upload-image/deno.json --allow-env supabase/functions/upload-image/
```

## Verification

Run the workflow Definition of done, Supabase advisors, pgTAP and the existing `upload-image` Deno tests. Use a dedicated test organization for a live R2 upload and smoke test, including a logo regression check. Verify desktop file and camera capture, iOS Safari and Android Chrome camera and picker flows, camera denial, reload, recurring-visit isolation, missing and malformed files, retry and concurrent requests, staff role and cross-tenant behavior, and finalization racing a membership disable, roster removal, invoice creation or visit status change. Test leaving the drawer while camera permission is pending. Capture design shots from the running app.

## Audit log

### Round 1

Independent audit requested changes. All four blocking findings were addressed before the second audit.

| Finding                                               | Resolution                                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Worker gallery read path conflicted with ADR 0011.    | Added a scoped worker read RPC and kept worker access to the table closed.                              |
| Edge finalization expanded the service role boundary. | Specified narrowly scoped ADR 0009 and 0015 amendments and an RPC restricted to the service role.       |
| A concurrent access change could race finalization.   | Added locks and revalidation for the visit, membership, route, stop and roster and required race tests. |
| The release omitted Edge Function deployment.         | Added deployment ownership and sequencing before app release.                                           |

Adopted server-driven upload eligibility and the exact Deno verification commands. Live verification covers native mobile camera output and browser-preview capture.

### Round 2

Independent audit requested one additional correction. The feature workflow also restricts service-role clients to `src/server/trusted/`. Added a narrowly scoped workflow amendment alongside the ADR amendments. Included the Edge handler and entrypoint in security review, and added pending camera permission and invoice creation to race verification.

### Round 3

Independent audit passed. The auditor verified the workflow and ADR amendments, the visit-only finalization exception, and the Edge security review. No blocking findings or unresolved questions. Implementation note from the audit: take a `FOR UPDATE` lock on the parent visit before rechecking billing.

### Implementation review

Review round 1 requested changes. An office gallery with more photos than the
Supabase page limit silently truncated the saved list. A rejected background
refetch also left cached photo links visible after access was removed. The
reviewer identified viewer-scoped browser caching as part of the correction.
Commit `9d04c63` fixed both issues with cursor pagination, viewer-scoped
query keys and removal of the gallery when a refresh fails. The live office
query returned all 1,001 unique fixture photos.

Review round 2 found that a transient refresh discarded an unsaved photo.
Commit `7087e0d` preserves the draft and its retry ID during transient errors,
while suppressing saved links. Explicit authorization failures clear the
draft. Added regression coverage for both cases.

Review round 3 and the security review passed with high confidence on
`7087e0d`. Security reviewed the Edge upload and finalization flow, database
access grants and locks, exact appointment scope, and cached gallery access.
Physical-device camera and picker verification remains a release check.

### Verification and release

- Applied the hosted migration `20261210165505_visit_completion_photos`,
  regenerated types and deployed `upload-image` with JWT verification.
  Confirmed authenticated upload, anonymous and invalid-target denial, retry
  without a duplicate attachment, direct public byte retrieval and the
  existing logo upload contract against a dedicated test organization.
- Passed 26 photo pgTAP assertions and seven concurrency scenarios covering
  membership disable, roster removal, visit cancellation and invoice creation.
  The broader hosted database checks passed with the optimizer's fixture
  lookups restricted to test organizations and member-metadata TAP captured
  in a temporary table for the query API.
- Verified the authenticated drawer with desktop file selection and a simulated
  webcam, phone viewport file selection, and simulated mobile capture input.
  Verified reopening saved photos, completing an appointment with an empty
  gallery and adding a photo after completion. Physical iOS Safari and Android
  Chrome camera checks remain pending.
- Integrating main at `35a93b4` introduced the separately deployed
  `as_needed` service frequency migration. Regenerating the required Supabase
  types after that merge exposed five TypeScript errors in service and quote
  consumers that still support the four previous frequency values. The
  upstream schema-only plan defers application support. The integrated
  branch, with current types, cannot pass the merge gate until that support
  lands.
- The full Vitest suite on main independently reproduced the route builder's
  **Live Failed Published Add Rolls Back** story failure. The photo-specific
  jobs and browser tests passed.

## Scope-change log

None.
