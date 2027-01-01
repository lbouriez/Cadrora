# API reference

Base path: `/api/v1`. All API failures are JSON objects with `code`, `message`, and `requestId`; `message` is an i18n key, not a guaranteed human-facing sentence. `/api/*` never falls back to SPA HTML. All admin responses are `Cache-Control: no-store`.

For settings, session cards, owner collection details and gallery metadata, send the request header `X-Cadrora-Format: 2` to receive current fields such as mobile framing, booking links, deadlines and editing revisions. Without it, those reads preserve the previous representation. Keep `Vary` in any intermediate cache. See [ADR-077](decisions/ADR-077-compatible-read-models.md).

The [full Worker inventory](technical/routes.md) links each registered method and path to its access rules, request and response schemas, and handler. Run `npm run check:routes` after changing the router. This guide highlights delivery workflows. Gallery HTTP routes use `/galleries` consistently. Some TypeScript and D1 identifiers still use `eventId`; those identifiers are implementation details and do not create an `/events` alias.

## Authentication

| Context | Requirement |
| --- | --- |
| Admin routes | Worker-verified password session or Cloudflare Access assertion. State-changing methods also need a same-origin `Origin` header. |
| Protected event routes and protected media | Current signed event-grant cookie for the event and its access version. |
| Public event routes | No grant. Published public events and text-only previews of listed protected events are listable. |
| Face search | Same event-access rule plus server-side facial-search eligibility. |

### Admin session routes

| Method and path | Input | Result |
| --- | --- | --- |
| `POST /admin/login` | JSON `{ password, turnstileToken }` | A `Session` JSON object and a secure opaque session cookie in password mode. Disabled in Cloudflare Access mode. |
| `POST /admin/logout` | No body | `204`; revokes a password session and clears the cookie. |
| `GET /admin/session` | None | Current `Session`; password sessions rotate. |
| `GET /admin/site` | None | Owner-facing site settings plus effective `quotas`, deployment `quotaCeilings`, and current media/face `usage`. The showcase demo may read this exact endpoint but cannot update it. |
| `PATCH /admin/site` | Validated public site name, language/theme, enabled service keys, contact fields, optional complete map centre/radius, nullable GA4 Measurement ID, plus `{ "quotas": { "storageLimitBytes": 2000000000, "faceLimit": 5000 } }`. Send the last owner read’s `updatedAt` as `expectedUpdatedAt`. | Persists public settings and owner self-limits. Every quota must be positive and no greater than its deployment ceiling. A stale timestamp returns 409 `CATALOG_REVISION_CONFLICT`. Read again and reconcile edits. Older clients can omit the precondition. |

`password` is 1–200 characters at the transport boundary; strength belongs in operator provisioning. `turnstileToken` is required and at most 2,048 characters. Never send credentials from a cross-origin client.

Authentication failures expose only application-safe codes and a request ID. `TURNSTILE_FAILED` means the submitted challenge was rejected; `TURNSTILE_UNAVAILABLE` means verification could not be completed. Protected-event unlock can additionally return `INVALID_EVENT_PASSWORD`, `EVENT_PASSWORD_UNAVAILABLE`, or `EVENT_GRANT_UNAVAILABLE`. Provider tokens, secrets, visitor IPs, submitted passwords, the auth pepper, and stored verifiers are never API diagnostics.

### Owner diagnostics

| Method and path | Result |
| --- | --- |
| `GET /admin/worker-errors?before=` | Compatibility view: up to 50 classified HTTP 5xx entries, newest first, with `nextBefore`; 90-day history. |
| `GET /admin/maintenance/overview` | Snapshot time, job-state counts, expired running leases, latest scheduled invocation, last successful finish and retention policy. Missing run history is unknown. |
| `GET /admin/maintenance/jobs?state=&beforeCreatedAt=&beforeId=` | Up to 50 jobs, newest created first with ID tie-breaker; `state` is `active` (default), `pending`, `running`, `failed` or `completed`. Both cursor fields are required together. Returns `nextCursor`, safe job details and an existing gallery ID when available; never payloads or raw errors. |
| `GET /admin/maintenance/logs?level=&source=&before=` | Up to 50 structured events, newest ID first; optional `info|warn|error` severity and `http|maintenance|scheduler` source filters. Returns `nextBefore` and `retentionDays`. |
| `GET /admin/diagnostics/media?scope=galleries|services|portfolio&cursor=` | One read-only page of at most 100 R2 objects in the selected namespace, compared with D1 variant rows after a 15-minute upload grace period. Returns `scanned`, `untracked`, `nextCursor`, and deletion-job state counts. |

All these routes require a manage-capable owner session and return `no-store`; the read-only demo is denied. Unknown query fields and invalid cursors/filters are rejected. Continue each media scan until `nextCursor` is null. Findings need manual review against D1 and maintenance jobs; these APIs never delete or replay an operation. The scheduled trigger purges history older than 90 days in bounded batches; outages can delay physical removal.

## Galleries

| Method and path | Access | Input/result |
| --- | --- | --- |
| `GET /galleries?access=&cursor=&limit=` | Public | Lists published, online galleries enabled for public listing, newest by event date (`startsAt DESC`, then ID). `access` is `all` (default) or `public`; `limit` defaults to 24 and must be 1–48. Returns `{ events, protectedGalleries, nextCursor }`; pass `nextCursor` to load more. Protected cards can include ID, slug, title, description, translated copy, service, event date, creation date and an optional access deadline. No cover or photo URL is included. The home page uses `access=public&limit=12`. |
| `GET /site` | Public | Validated public `SiteSettings`, including contact details and `homeGalleries: { enabled, limit }`. Portfolio collections have a separate endpoint. |
| `GET /galleries/:eventId` | Public or grant | Public event metadata, or `401` for a protected event without access. `eventId` may be the stored ID or slug. |
| `GET /galleries/:eventId/preview` | Public | The same text and identifiers as a protected card, with optional `sessionDate` and `accessEndsAt` in format 2, including unlisted online galleries. No cover or photo URL. The full gallery still requires its password. |
| `POST /galleries/:eventId/unlock` | Public + Turnstile | `{ password, turnstileToken }`; on success `{ unlocked: true }` and an event-grant cookie. |
| `GET /galleries/:eventId/photos?cursor=&limit=` | Public or grant | Published photos, their revisioned derived-source URLs, and a revision-bound cursor. `limit` is 1–100 and defaults to 40. The authorized first page in format 2 includes [`totalPublished`](decisions/ADR-092-published-photo-total.md). This count excludes unpublished and replacement staging rows. Older servers may omit it. |
| `GET /admin/galleries?cursor=&limit=` | Admin | Paginated galleries, including draft, unlisted, offline, and deletion-pending. Returns `{ events, nextCursor }`, ordered by event date and ID. `limit` defaults to 24 and must be 1–48. Each item includes `storageBytes` and `photoCount`; the count excludes photo rows in `deleting` or `deleted` state. |
| `POST /admin/galleries/:eventId/view` | Owner admin | For a published, online gallery, returns `{ slug }`. For protected galleries it also issues a current gallery-scoped grant cookie, so the owner can open the ordinary viewer without entering the visitor password. Read-only demo sessions cannot use it. |
| `POST /admin/galleries` | Admin | Creates a gallery; returns `201` with the full internal event record. |
| `PATCH /admin/galleries/:eventId` | Admin | Send one or more changed fields and optionally the last read `expectedRevision`. A stale revision returns 409 `GALLERY_REVISION_CONFLICT`. Read the latest settings before retrying. Slug changes and updates during deletion are refused. |
| `DELETE /admin/galleries/:eventId` | Admin | Body `{ "confirmation": "Exact gallery title" }`; returns `202 { "deletionQueued": true }`, removes visitor access immediately, and queues complete gallery-owned D1/R2/Vectorize cleanup. |

Gallery creation accepts:

```json
{
  "title": "Required title",
  "slug": "optional-stable-slug",
  "description": "optional or null",
  "service": "wedding",
  "startsAt": "2026-09-20T18:30:00.000Z",
  "timezone": "America/Toronto",
  "visibility": "draft",
  "access": "protected",
  "password": "replace-with-a-unique-private-password",
  "allowDownloads": false,
  "faceSearchEnabled": false,
  "nearbySearchEnabled": false,
  "showPhotoMetadata": false,
  "showOnGalleryPage": false,
  "keepOriginals": false,
  "retentionDays": null
}
```

Valid visibility values are `draft`, `published`, and `unlisted`; access values are `public` and `protected`. New galleries default to protected access. Omitting `showOnGalleryPage` sets it to `false` for protected galleries and `true` for public ones. Listing also requires published visibility, an enabled directory and a live access window. Access to photos and access to the link are independent of listing. `showPhotoMetadata` controls the authorized gallery viewer's filename, capture date/time, and dimensions panel and defaults to `false`. The capture instant comes from JPEG `DateTimeOriginal` plus its offset, or the gallery timezone when the camera omitted one; upload time is never substituted. Changing a protected password invalidates earlier grants by increasing the access version. A stale photo cursor returns `409` rather than silently changing page membership.

`service` is optional and can be `null`, `wedding`, `family`, `portrait`, `maternity`, `brand`, `work`, `kids`, `events`, or `other`. The chosen category appears on the public gallery card.

Use an ISO timestamp with `Z` or a signed offset for `startsAt`. Creation and explicit start changes store the instant in UTC at millisecond precision. Supply a supported `timezone` such as `America/Toronto` or `UTC`. An unknown zone returns `400`. Historical data with an unreadable zone displays in UTC. Protected directory cards and direct previews in format 2 carry the gallery day as `sessionDate` (`YYYY-MM-DD`) without disclosing the zone. Display that day unchanged in every reader location. See [ADR-083](decisions/ADR-083-gallery-session-date.md).

When `retentionDays` is a positive integer, `accessEndsAt` equals `startsAt` plus that many 24-hour periods. Server reads, previews, unlocks, photos, exports and media stop at that instant even for a current grant. Unlimited galleries have no deadline. Availability never depends on a scheduled cleanup. Expiry does not delete objects.

### Shared retouch hand-off

See [request and response types](../src/shared/schemas/selection.ts) and [ADR 063](decisions/ADR-063-shared-retouch-handoff.md). All board writes use the current `revision` and `eventRevision` and a same-origin request. Success returns `SharedSelectionSchema` with the count target, items, version and timestamps. A stale edit or mismatched count returns `409`. Reload the board and reconcile the change before retrying.

With `X-Cadrora-Format: 2`, open board responses also report [capacity](decisions/ADR-082-retouch-selection-capacity.md), the number of published photos eligible for selection, capped at 200. When the quota exceeds capacity, guests can keep choosing photos. Submission requires the studio to publish enough photos or lower the quota. Removing a choice in either mode clears its current note. Earlier receipts keep their submitted notes.

| Method and path | Access | Inputs and effect |
| --- | --- | --- |
| `PUT /galleries/:eventId/photos/:photoId/favorite` | Current protected grant | `{ liked: boolean }`. Shared hearts do not affect the retouch quota. |
| `PUT /galleries/:eventId/photos/:photoId/retouch-selection` | Current protected grant | `{ selected: boolean }`. Only when retouching is enabled without a quota. |
| `GET /galleries/:eventId/selection` | Current protected grant | Returns the current active list. No access to prior versions. |
| `PUT /galleries/:eventId/selection` | Current protected grant | `choose` with `photoId` and `selected`, `note` with `photoId` and up to 300 characters, or `submit` at the exact quota. Guests share a single list. Submission locks editing. |
| `GET /admin/galleries/:eventId/selection?version=` | Owner | Omit the query for the current list or specify a positive historical version. Submitted names and notes survive a replacement or removal until gallery deletion. |
| `PUT /admin/galleries/:eventId/selection` | Owner | `configure` with `quota` from 1 to 200 or `null` for unconstrained choices. `reopen` preserves the dated version and records when editing resumed. |
| `GET /admin/galleries/:eventId/selections` | Admin | Existing paginated workspace for hearts and retouch requests. The singular endpoint above is the versioned hand-off. |
| `GET /admin/galleries/:eventId/selections/lightroom?view=` | Owner | [Lightroom Classic beta](decisions/ADR-093-lightroom-selection-snapshot.md). For a protected gallery only, request `favorites` or `retouch` for one consistent snapshot of ordered filenames. Max 10,000 names and 4 MiB per manifest. |
| `GET /admin/galleries/:eventId/statistics` | Owner | [Gallery activity](decisions/ADR-091-gallery-delivery-and-setup.md) for up to 90 UTC days. Days without recorded activity may be absent. The separate selection summary represents current protected choices. Both owner responses use `no-store`. |

## Imports and media ingress

Owners can recover a batch after losing its local journal. Send `eventId`, `updatedAt`, `declaredPhotos`, `completedPhotos` and `totalPhotos` from the chosen batch as the recovery snapshot. For cancellation after `?batches=all`, also include `id`, `replacementPhotoId` (null for ordinary batches) and `variantCount`. Omit both display filenames. A changed batch returns HTTP 409 `IMPORT_CHANGED`. Refresh the counts and confirm again.

| Method and path | Access | Input/result |
| --- | --- | --- |
| `POST /admin/galleries/:eventId/imports` | Admin | `{ id, totalPhotos }`; creates or resumes a natural-ID import. |
| `GET /admin/galleries/:eventId/import-recovery` | Owner | Pending ordinary photos. Add `?batches=1` for declared ordinary batches or `?batches=all` for all open batches, including empty and replacement uploads. The full list includes nullable `firstFilename` and `replacementFilename`. |
| `POST /admin/imports/:importId/finish` | Owner | Send the five-field snapshot after confirmation. Only ordinary batches with at least one declared photo and all declarations ready can close early. This keeps the ready photos without publishing them. |
| `POST /admin/imports/:importId/cancel` | Owner | Send `{ recovery: snapshot }` from the server recovery panel. Local cancellation still accepts an empty body. An unfinished batch is cancelled and its unpublished media queued for cleanup. |
| `POST /admin/imports/:importId/photos` | Admin | `{ chunkNumber, photos }`, where `photos` contains 1–50 declarations. |
| `PUT /admin/photos/:photoId/variants/:variant` | Admin | Raw JPEG/WebP for prepared copies. A retained `original` can also be PNG. Send the verified metadata headers. Returns `{ variant }`. |
| `POST /admin/photos/:photoId/finalize` | Admin | Strict empty JSON object `{}`; returns `{ import, photo }`. |

Variant headers are `Content-Type`, `X-Cadrora-Byte-Size`, `X-Cadrora-Checksum-Sha256`, `X-Cadrora-Width`, and `X-Cadrora-Height`. The Worker accepts PNG only for an `original` in an import that retains originals. Match the declared source type and dimensions, allowing for an orientation swap. The Worker verifies byte count, magic bytes, checksum, application caps and the D1-derived storage key. It never accepts a caller-supplied R2 key.

## Publication, deletion, and usage

| Method and path | Access | Result |
| --- | --- | --- |
| `GET /admin/galleries/:eventId/publication` | Admin | Readiness, publication counts and gallery revision for one gallery. Counts exclude replacement staging photos. |
| `POST /admin/galleries/:eventId/publish` | Admin | `{ visibility: "published" \| "unlisted" }`; atomically promotes ready ordinary photos, including additions at the current visibility. It does not upload or process images and does not wait for optional facial indexing. Returns the publication summary or `409` if media is not ready. |
| `PUT /admin/galleries/:eventId/publication` | Admin | `{ state: "published" \| "unlisted" \| "offline" }`; changes visitor availability without deleting media or AI data. Offline revokes active protected-gallery grants. An online state promotes ordinary additions even when unchanged. Pass optional `additions: { publishedPhotos, totalPhotos, revision }` for an additions-only action. A stale state or stale counts return 409 `PUBLICATION_CHANGED` and an already complete delivery can be retried. |
| `DELETE /admin/photos/:photoId` | Admin | `204`; removes access first and queues cleanup. |
| `GET /admin/usage` | Admin | Application usage snapshot: events, photos, variant bytes, faces, and recorded vector-query dimensions. |

The usage endpoint is not Cloudflare billing data and is not proof that queued deletion has completed. Taking a gallery offline is reversible and preserves provider objects. Permanent gallery deletion is title-confirmed, asynchronous, and never removes shared model artifacts.

## Face-search routes

| Method and path | Access | Input/result |
| --- | --- | --- |
| `GET /admin/galleries/:eventId/face-index` | Owner | Progress, generation, pending purge and up to 12 remaining photo identifiers and revisions. |
| `GET /admin/galleries/:eventId/face-index/photos/:photoId` | Owner | Prepared medium image for local indexing of an eligible gallery photo. |
| `POST /admin/photos/:photoId/faces` | Owner | Model ID, generation, revision, expiry, and 0–100 face numbers with 128-value embeddings. An empty list records a completed scan without a detected face. |
| `POST /galleries/:eventId/face-search` | Event access | `{ embedding, cursor? }`; possible matches and optional signed cursor. |
| `GET /galleries/:eventId/photos/:photoId/related` | Event access | Up to four same-gallery photos before and four after the source capture instant, limited to five minutes in each direction; returns none when the source has no capture instant. |
| `POST /admin/galleries/:eventId/purge-faces` | Admin | `202 { "queued": true }` when a purge job is queued. |

A gallery setting permits manual processing. Public `faceSearchEnabled` requires a usable, unexpired index and the required runtime bindings. Search is withdrawn at `faceSearchExpiresAt` or earlier withdrawal. A stopped search does not remove stored photos. See [`face-search.md`](face-search.md).

## Models and media

| Method and path | Access | Result |
| --- | --- | --- |
| `GET /models/v1/face_detection_yunet_2023mar.onnx` | Public immutable | Only if the allowlisted object exists in `MODELS_BUCKET`. |
| `GET /models/v1/face_recognition_sface_2021dec.onnx` | Public immutable | Only if the allowlisted object exists in `MODELS_BUCKET`. |
| `GET /media/:eventId/:photoId/:revision/:variant` | Public or event grant | Streams an authorized published variant. |

Media variant is one of `thumb`, `small`, `medium`, `large`, `download`, or `original`; no caller-provided storage key is accepted. Untimed display responses use `public, max-age=60, must-revalidate` for public galleries or `private, max-age=3600` for protected galleries. Timed galleries and download/original responses use `private, no-store`. Download access is checked separately and originals must be enabled. Previously received files cannot be recalled.

## Site settings

`GET /api/v1/site` uses a 60-second public cache policy. The public shell reads `themeMode`, `enabledLanguages`, and `defaultLanguage` from this endpoint. One enabled language is enforced with no language button; two expose the visitor choice. If the request fails, the shell preserves its build-time language and visitor-choice fallbacks. The shell falls back to compiled contact details when settings are unavailable. An empty email address or phone number explicitly clears the corresponding fallback. All shared presentations promote Contact when a valid public email address or a dialable phone number is available. Both formats preserve `contactPhone` as nullable text up to 60 characters. The client derives the call destination separately, including an optional extension. See [ADR-090](decisions/ADR-090-public-contact-availability.md). Portfolio highlights depend on published collections with photos returned by `GET /api/v1/portfolio`.

### Contact copy and phone framing

Clients using `X-Cadrora-Format: 2` can read and edit `contactCopy` on the site settings resource. Each of `fr` and `en` contains a `notice` (160 characters), an `introduction` (400) and an `emailAction` (60). Empty text uses the standard wording or omits the additional email action. Omitting `contactCopy` preserves both translations when other settings are updated. Set `contactCopy` to `null` to clear both translations.

Use `mobilePhotoFocus` on the session PATCH to adjust the phone crop. Supply both `x` and `y` as integer percentages from 0 to 100. A non-null adjustment clears the phone preset. Selecting a preset or explicitly restoring the default removes the adjustment. The old format retains the conventional preset. Neither option replaces the photo or changes its published image revision. See [ADR-088](decisions/ADR-088-editable-mobile-framing-and-contact.md).

### Editing a collection or session

Read the current `revision` from the admin collection detail or session list. Send it as `expectedRevision` with the fields that changed on `PATCH /api/v1/admin/portfolio/collections/:id` or `PATCH /api/v1/admin/services/:id`. This edit changes one description and preserves the other translation, visibility, cover and booking URL.

```json
{ "expectedRevision": 7, "copy": { "fr": { "description": "Une séance au bord de la mer." } } }
```

To exchange session positions, send only `expectedRevision` and `swapWith`, an object containing the other session’s `id` and `expectedRevision`. To restore a built-in example, send `{ "expectedRevision": 7 }` to `POST /api/v1/admin/services/:id/reset` using its actual revision. Reset clears the owner’s text, booking link, framing and uploaded images. It preserves placement.

HTTP 409 `CATALOG_REVISION_REQUIRED` means an old editor must be updated. Copy pending changes before reloading the page. For HTTP 409 `CATALOG_REVISION_CONFLICT`, read the current row and compare edits before retrying. The owner editor carries independent changes forward once. Choose which overlapping fields to keep and review the result before saving. See [ADR-074](decisions/ADR-074-catalog-edit-revisions.md).

For package links, send `X-Cadrora-Tariff-Ids: 1` together with `X-Cadrora-Format: 2` on service requests. Each existing package has the same `id` in both languages. Return these IDs with the edited tariff arrays. Move both translations in the same PATCH. Omit the ID when adding a package. Unknown IDs, repeated IDs or mismatched translations return 400. A list submitted without IDs retires its previous links. Contact uses the new `tariff` ID and asks visitors to confirm any earlier numeric reference. See [ADR-086](decisions/ADR-086-session-links.md).

### Publishing a session, Home or About image

Start with `POST /admin/services/:id/image-revision` to obtain `{ revision }`. Upload all four prepared sizes with that revision, then call `POST /admin/services/:id/image/:revision/publish` with no body. A session returns its updated service card. For the Home introduction (`home-hero`) and About (`about-hero`), publication returns `{ revision }` only. An incomplete set returns 409.

### Session booking

`POST /api/v1/admin/services` accepts bilingual session copy plus optional `bookingUrl`. The same optional field is available on `PATCH /api/v1/admin/services/:id`. Provide a public HTTPS URL of at most 2,048 characters without credentials. The field is independent of translated copy. Omit it to preserve the existing destination on update or send `null` to remove it. Both public and admin service cards expose the URL for visible sessions. Restoring a built-in example clears its booking URL. See [ADR-067](decisions/ADR-067-optional-session-booking.md).
