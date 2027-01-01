# Frozen technical contracts

[ADR-075](../decisions/ADR-075-legacy-gallery-delivery.md) adds an optional `pendingReplacement` to the managing owner's cover and selection rows. The existing admin thumbnail can preview the pending file for that owner. The replacement route accepts an optional `review` with `action`, `stagedPhotoId` and `expectedRevision` to apply the edit or discard the staged copy. Existing upload calls remain compatible. Human review is pending before release.

ADR-055 refines the approved studio presentation and adds optional `source=hero|first-session` to `GET /home-hero-image/:variant` (omitted retains `hero`). `first-session` selects the ordered public Home catalogue, redirects uncached to its published variant, and retains the existing hero fallback when that first session has no uploaded image. The original package index on Contact is superseded by ADR-086. See [ADR-055](../decisions/ADR-055-atelier-direction-a.md) for compatibility, content authority and validation.

[ADR-086](../decisions/ADR-086-session-links.md) adds shareable session dialogs and opaque package IDs in migration 069. Only service readers sending both `X-Cadrora-Format: 2` and `X-Cadrora-Tariff-Ids: 1` receive IDs. The editor sends IDs with existing rows in a revision-checked PATCH. Both historical service representations and the stored copy remain unchanged. Contact asks for confirmation on a numeric or unmatched reference. Human validation is pending before release.

ADR-054 adds optional localized `tariffs` (up to eight named prices with short summaries) and `goodToKnow` to existing service copy. Legacy copy stays valid; the shared dialog and admin editor use these fields without new routes or tables. Deploy schema support before populating them. See [ADR-054](../decisions/ADR-054-session-pricing-packages.md).

ADR-048 replaces the global SPA fallback with localized static 404 documents. Only recognized dynamic gallery/admin client routes request an HTML shell, after existing middleware; public marketing documents stay asset-first except for the explicitly bounded Home optimization in ADR-056 and existing Sessions/collection handling. The gallery directory remains unindexed. See [ADR-048](../decisions/ADR-048-static-not-found-documents.md).

ADR-056 adds an optional, 250 ms bounded public-settings read to exact Home HTML aliases for the profile that opts into a full-width photo preload. Validated public settings select one responsive hint and supply the same initial client snapshot; unavailable data returns the static shell. Owner documents are never cached; no API, admin, gallery or media authorization contract changes. See [ADR-056](../decisions/ADR-056-owner-resolved-home-preload.md).

Status: accepted on 2026-09-22. Changes require an ADR and explicit human validation. Gallery lifecycle and presentation changes are recorded in [`ADR-005`](../decisions/ADR-005-gallery-lifecycle-and-presentation.md); isolated deployment and owner quota decisions are recorded in [`ADR-006`](../decisions/ADR-006-isolated-instances-and-owner-quotas.md); owner-approved public-site configuration changes are recorded in [`ADR-008`](../decisions/ADR-008-runtime-website-settings-and-maps.md).
The gallery-count cap removal is recorded in [`ADR-017`](../decisions/ADR-017-remove-gallery-count-limit.md).

Original delivery and admin-selected gallery covers are recorded in [`ADR-009`](../decisions/ADR-009-original-delivery-and-gallery-covers.md).
The shared favorites contract for protected galleries is recorded in [`ADR-010`](../decisions/ADR-010-private-gallery-shared-favorites.md).
The separate retouch-selection, replacement, and locked-gallery index contract is recorded in [`ADR-011`](../decisions/ADR-011-private-retouch-selection-and-public-gallery-index.md).
Browser-local public hearts and the gallery retouch-closure switch are recorded in [`ADR-015`](../decisions/ADR-015-public-browser-hearts-and-retouch-closure.md).
Per-gallery D1-recorded storage in the admin list is recorded in [`ADR-016`](../decisions/ADR-016-admin-gallery-storage-usage.md).
The admin gallery photo count is recorded in [`ADR-019`](../decisions/ADR-019-admin-gallery-photo-count.md).
Permanent portfolio, service pricing details, and global gallery directory control are recorded in [`ADR-032`](../decisions/ADR-032-portfolio-and-gallery-directory.md).
Portfolio collections and gallery-style presentation are recorded in [`ADR-033`](../decisions/ADR-033-portfolio-collections.md).
Independent portfolio categories and admin sharing badges are recorded in [`ADR-034`](../decisions/ADR-034-portfolio-categories.md).
[ADR-073](../decisions/ADR-073-portfolio-collection-alias.md) adds `GET /api/v1/portfolio/collections/:slug` for collection detail. The site uses it for the valid slug `categories`. The category list at `GET /api/v1/portfolio/categories` and existing detail URLs stay unchanged. Human review of the additive route is pending before release.
Build-time presentation profiles and the optional independent-account pipeline are recorded in [`ADR-013`](../decisions/ADR-013-site-profiles.md); they do not change API or authentication contracts.
Owner-managed service cards and prepared marketing images are recorded in [`ADR-028`](../decisions/ADR-028-owner-managed-service-cards.md).
Owner-managed default and phone session-photo framing is recorded in [`ADR-044`](../decisions/ADR-044-session-photo-framing.md). Service responses default `photoAlignment` to `center` and `mobilePhotoAlignment` to null; omitted PATCH fields preserve stored settings, and explicit null clears the phone override.
The enlarged marketing image recipe and legacy-width compatibility are recorded in [`ADR-038`](../decisions/ADR-038-larger-marketing-photos.md).
Profile-selected session slides, shared navigation, and the owner-managed About page are recorded in [`ADR-039`](../decisions/ADR-039-profile-session-slides-and-about.md).
Complete built-in service example reset is recorded in [`ADR-031`](../decisions/ADR-031-service-example-reset.md).
Owner-managed Home introduction copy and photo are recorded in [`ADR-029`](../decisions/ADR-029-owner-managed-home-introduction.md).
Configurable Home introduction buttons and legacy-copy conversion are recorded in [`ADR-030`](../decisions/ADR-030-configurable-home-actions.md).
Event-date directory ordering and bounded, owner-controlled home stories are recorded in [`ADR-021`](../decisions/ADR-021-gallery-event-date-and-home-stories.md), superseding ADR-012's creation-order rule.
Future-import deduplication and bounded variant-upload retry are recorded in [`ADR-014`](../decisions/ADR-014-gallery-scoped-future-import-deduplication.md).
Admin recovery of unfinished imports from exact original files is recorded in [`ADR-020`](../decisions/ADR-020-admin-import-recovery-from-originals.md).
Owner-only media inventory and its read-only diagnostics API are recorded in [`ADR-036`](../decisions/ADR-036-owner-media-inventory.md).
The owner-only Maintenance workspace, typed application events, scheduler evidence and 90-day bounded history cleanup are recorded in [`ADR-053`](../decisions/ADR-053-owner-maintenance-and-application-log.md). The compatibility HTTP-error endpoint retains its response shape. [ADR-080](../decisions/ADR-080-verified-photo-cleanup.md) extends scheduled recovery to verified failed photo deletions while keeping the existing maintenance API. Owner review of the retry policy is pending before release.

## Platform boundaries

- React + TypeScript + Vite with the official Cloudflare plugin.
- Hono in one Worker; no SSR, microservices, ORM, Docker, CLI product surface, or Redux.
- Shared Zod validation for every API request and response.
- Raw D1 SQL, private R2 media, optional Vectorize, and browser-side heavy processing.
- TanStack Query for server state; React Context only for auth, theme, i18n, and UI hosts such as toasts.

## API routes

[ADR-077](../decisions/ADR-077-compatible-read-models.md) adds response negotiation for settings, service cards, owner collections and gallery metadata. Current clients send `X-Cadrora-Format: 2`. Unmarked reads preserve the previous models. Checking grants, expiry, visibility, quotas and edit conflicts always uses current data.

The [versioned route inventory](routes.md) is part of this contract. It names each method and path, access scope, request and response schemas or binary format, and registration module. The [operator guide](../api.md) explains workflows. `npm run check:routes` compares the live Hono registration table and checks each API operation’s inputs and success alternatives against [typed expectations](../../tests/unit/server/routeContracts.ts). It also validates representative Worker responses using the linked schemas, including the conditional results for reserved image owners and PNG originals. The full test suite runs the same checks.

[ADR-092](../decisions/ADR-092-published-photo-total.md) adds optional `totalPublished` to the authorized first gallery photo page for format 2. This count includes only published photos in ordinary imports. The first page varies by format and has distinct ETags. Unmarked reads and subsequent cursor pages retain their previous shape. Human validation is pending before release.

The authenticated admin gallery list returns at most 24 rows by default (`limit` accepts 1–48), ordered by descending gallery date and ascending ID. Its `nextCursor` continues the keyset page; the dedicated detail route returns one gallery. Each event includes `storageBytes`, the nonnegative sum of all recorded `photo_variants.byte_size` values for that gallery's photos. It includes prepared formats and retained originals, including rows from unfinished imports. Public gallery responses do not include this field.
Each event also includes `photoCount`, the nonnegative count of its D1 photo rows except those in `deleting` or `deleted` state and replacement staging rows. [ADR-065](../decisions/ADR-065-publish-gallery-additions.md) keeps those rows out of publication and adds optimistic guards for same-visibility deliveries. This matches the admin publication summary's total and can include unfinished imports. Public gallery responses do not include this field.
The owner-only Worker error list returns at most 50 newest entries per page. It records timestamp, request ID, HTTP method, route family, safe error code, and category; it excludes raw paths, exception text, headers, and payloads. Application logs and scheduler history have a 90-day retention period. Reads exclude expired entries immediately. Each scheduled run physically removes up to 1,000 expired rows per table.
The default admin import-recovery response contains pending ordinary-import photo IDs, filenames, source SHA-256 hashes, original retention and missing variant names. [ADR-069](../decisions/ADR-069-import-recovery-and-retries.md) adds opt-in batch summaries, guarded closure and cancellation for interrupted imports without a local journal. A confirmed settings cancellation returns the affected import IDs for local cleanup. Gallery variant writes use R2 create-only preconditions and immutable D1 media metadata. These owner operations grant no new media access.

[ADR-071](../decisions/ADR-071-interrupted-batches-and-backup.md) preserves the default and `?batches=1` responses. The owner can request `?batches=all` to identify empty imports and unfinished replacements. The extended cancellation snapshot also compares the batch ID, replacement target and received variant count. Neither an empty batch nor a replacement can close through the ordinary finish action.

All API errors are JSON `{ code, message, requestId }`. `message` is an i18n key. `/api/*` never falls back to HTML.

## Worker middleware

The conceptual order is fixed:

```text
requestId -> errorBoundary -> securityHeaders -> authContext -> abuseRateLimit -> turnstile -> rateLimit -> demoReadOnly -> route -> cacheHeaders
```

Hono implements the error boundary through `app.onError`; its module occupies the same boundary in the chain. Each other middleware is isolated in `src/server/middleware/`. New orthogonal behavior gets a new module and one registration in `app.ts`.

`authContext` resolves optional verified admin and event-grant state without throwing for absence. The Cloudflare binding limiter checks login, gallery unlock, and face search before any Turnstile or Vectorize work; missing bindings fail closed for those POST routes. Turnstile runs only for admin login and event unlock. The older general and failed-login limiters remain best-effort, process-local safeguards, not global quotas. `demoReadOnly` is a server capability boundary: a demo identity may use only the exact allowlisted admin reads plus login/logout. It rejects every other admin request before a route can touch D1, R2, or another provider.

[ADR-060](../decisions/ADR-060-gallery-editor-and-sharing.md) changes the default `showOnGalleryPage` for new protected galleries and public-to-protected changes to false. Existing explicit listing choices remain valid. The owner preview mirrors the metadata available to anyone with the active link.

[ADR-083](../decisions/ADR-083-gallery-session-date.md) normalizes explicit gallery start writes to UTC milliseconds and requires a runtime-supported time zone on new zone writes. Protected previews in format 2 include the optional gallery-local `sessionDate` (`YYYY-MM-DD`). Earlier readers keep the old shape. Expiry continues to use the absolute start instant. Human review is pending before release.

[ADR-072](../decisions/ADR-072-gallery-edit-revisions.md) adds optional `expectedRevision` to gallery updates. The owner editor sends the revision and changed fields. A stale update returns 409 `GALLERY_REVISION_CONFLICT` without changing the gallery, visitor credentials or cache purge queue.

[ADR-074](../decisions/ADR-074-catalog-edit-revisions.md) requires `expectedRevision` for portfolio collection and session PATCH requests and session example resets. The editor merges independent fields and asks for a choice on overlap. Migration 060 fences writes in D1. A missing or stale revision returns 409. Human review of the stricter write contract is pending before release.

[ADR-081](../decisions/ADR-081-admin-settings-navigation.md) adds optional `expectedUpdatedAt` to `PATCH /api/v1/admin/site`. The editor sends the exact `updatedAt` from the owner read. A stale value returns 409 `CATALOG_REVISION_CONFLICT` without writing. The editor rereads settings and retries independent changes once. Earlier clients can omit the field. Both read formats remain unchanged. Human review is pending before release.

## Cache policy

[ADR-058](../decisions/ADR-058-gallery-access-deadline.md) overrides the defaults below for galleries with a finite access window. Gallery responses, including media and directory pages containing such galleries, use `private, no-store`. Public events and protected previews gain optional `accessEndsAt` in UTC. A timed gallery is inaccessible from that instant even with a current grant.

| Content | Public event | Protected event |
| --- | --- | --- |
| Revisioned `/media/*` display | `public, max-age=60, must-revalidate` (browser); optional five-minute inner Worker cache after D1 authorization when `FEATURE_PUBLIC_MEDIA_CACHE=true` | `private, max-age=3600` |
| `/media/*/download` and `/media/*/original` | `private, no-store` | `private, no-store` |
| Public event API | `public, max-age=60` keyed by revision | `private, no-store` |
| Admin API | `no-store` | `no-store` |
| Hashed app assets | `public, max-age=31536000, immutable` | `public, max-age=31536000, immutable` |

Workers Static Assets can serve build outputs without invoking the middleware. `scripts/build/cacheAssets.mjs` writes exact hashed asset paths to `dist/client/_headers`. The early `public-requests.js` script and unversioned images remain revalidatable.

Published service-card images use versioned `/service-media/*` URLs. The default Worker resolves the current D1 variant on every request and uses the dedicated `ServiceMediaCache` entrypoint for a five-minute public edge copy, falling back to R2 on cache failure. They are unrelated to gallery grants and never make the private R2 bucket directly public.

Unknown access classification fails closed as `private, no-store`. Changing an event from public to protected cannot revoke copies already downloaded.

## Authentication

- `ADMIN_AUTH_MODE` is `password` or `cloudflare-access`; there is no `none` mode.
- Password mode requires a versioned admin-domain HMAC-SHA-256 verifier plus a separate Worker-only `AUTH_PEPPER` of at least 32 random bytes. Protected-event verifiers use the same pepper under a distinct event domain. Clear passwords are never persisted.
- Password sessions are opaque. D1 stores only a token hash. Cookies are `__Host-*; HttpOnly; Secure; SameSite=Strict; Path=/` with an eight-hour default TTL.
- In password mode only and only with the explicit showcase gate, the published demo identity receives a separate one-hour, HMAC-signed `__Host-cadrora-demo` session with `access=read-only`. It is not an owner session and cannot mutate provider state. The gate defaults to false.
- Cloudflare Access JWTs are verified in the Worker for signature, issuer, audience, and expiry on every hostname.
- Event grants contain only `eventId` and `accessVersion`. A password change increments the version and invalidates old grants.
- [ADR-051](../decisions/ADR-051-independent-gallery-grants.md) stores signed grants in independent canonical-gallery host cookies with the existing expiry. API and media access select only the requested gallery's token; the legacy shared cookie remains a fallback only when its scoped replacement is absent. Slug resolution, signature checks, current access-version checks, and private caching remain unchanged.
- An owner with a verified `manage` admin session may request a current event grant for a published, online protected gallery through a same-origin admin POST. The ordinary protected gallery API and media checks still require that grant; draft, offline, deleting, and read-only demo access never issue an owner grant.
- The reserved `demo-private` password bypass exists only behind the explicit showcase gate; it is forbidden for normal events and real photographer deployments.
- State-changing admin requests verify `Origin` for CSRF protection.

## D1 and cross-service consistency

D1 contains `site_settings`, `events`, `event_credentials`, `photos`, `photo_variants`, `imports`, `import_chunks`, `faces`, `face_partitions`, `sessions`, `maintenance_jobs`, and `usage_counters`.

`site_settings.owner_storage_limit_bytes` and `owner_face_limit` are nullable positive self-limits. Null means the deployment ceiling. As updated by ADR-050, the effective value is the lower of the owner value and its validated deployment variable. Provider Free allowances are reflected in the checked-in defaults, not additional hardcoded ceilings. Lowering a limit never deletes data; it blocks new media or face writes until usage is below it. Gallery creation has no count quota. These limits must never be presented as an account-wide billing guarantee.

Photo state progresses `pending -> variants_ready -> published -> deleting -> deleted`. Facial state is independent: `disabled | pending | indexing | ready | expired | deleting | failed`. Gallery withdrawal is a reversible `events.offline_at` fence and never rewinds photo state or deletes provider objects. Permanent deletion sets `events.deleting_at`, cancels open imports, freezes photo/face writes, and enqueues one `delete_gallery` job after exact-title confirmation. Provider cleanup uses only D1-derived gallery object/vector identifiers and never touches the shared model bucket. Natural-key upserts make variant and face declarations idempotent. D1 removes access before R2 and Vectorize cleanup, which is retried from `maintenance_jobs`. Original-file delivery requires gallery downloads; disabling either choice fences original media immediately. The owner's explicit `delete_gallery_originals` job then removes only gallery-owned originals from R2 and D1 in retryable batches, leaving derived copies intact.

## UI and localization

The public and admin site-settings responses include `constructionNoticeEnabled`, a D1-backed boolean. A nullable, unconfigured D1 value resolves to false; Atelier Giulia seeds it to true once. The owner PATCH accepts this field and preserves its current value when older clients omit it. The shared public shell reads the existing settings response and shows a translated, nonblocking notice above the header only while enabled. See [ADR-037](../decisions/ADR-037-public-site-progress-notice.md).

Semantic values live in `src/app/styles/tokens.css`. Reusable typed components live in `src/app/components/` and carry a short contract/example comment. Interactive targets are at least 44 px. Modals trap focus, close on Escape, and restore focus. Every user-visible string ships in FR and EN.

The optional GA4 integration is disabled without a valid D1-backed `site_settings.analytics_measurement_id`, starts only after explicit analytics consent, and is allowlisted to `/`, `/services`, `/portfolio`, `/portfolio/:slug`, `/galleries`, `/contact`, and `/privacy`. Customer gallery viewer, admin, media, API, and facial-search routes never emit analytics events. The ID is public configuration, not a secret. No arbitrary script URL or code may be stored in Site settings.

Gallery links never acquire browser-default underlines or layout-changing hover movement. The wide gallery mosaic preserves photo aspect ratios. Viewer and result carousels use the shared SVG icon controls and retain a 44 px minimum target. Under [ADR-094](../decisions/ADR-094-immersive-photo-viewer.md), the opaque viewer fills the viewport and centres the complete photo at its largest fitted size until the visitor zooms. The counter opens the thumbnail rail. The top row includes zoom and close. The gallery heart is centred between the bottom navigation arrows. Photo metadata is exposed only when the event's `showPhotoMetadata` flag is true. Face-search match IDs may persist only in event-keyed `sessionStorage` for the current browser session; selfies, embeddings, vector IDs, and scores may not be written there. A heart is shown in the mosaic and viewer for both public and protected galleries. Protected hearts represent one shared D1 boolean per photo; a favorite write requires same-origin CSRF proof, a current gallery grant, and a published photo in that protected gallery. Public hearts live only in gallery-keyed browser `localStorage`, with in-memory fallback. The public photo API masks D1 hearts and public favorite API writes remain forbidden.

[`ADR-012`](../decisions/ADR-012-gallery-directory-and-progressive-photos.md) adds owner-controlled directory inclusion. New public galleries default to listed when the directory is enabled. New protected galleries default to unlisted under [ADR-060](../decisions/ADR-060-gallery-editor-and-sharing.md). The public listing includes only published, online galleries with `showOnGalleryPage=true`, ordered across public and protected cards by event date descending, then ID ascending as updated by ADR-021. The setting is not access control; direct links retain their normal authorization. The gallery header is compact and text-only. Its photo API remains cursor-paginated while the client requests the next page near the viewport and progressively upgrades lazy tile images from the smallest prepared variant to a responsive larger one. A manual load-more button remains available. Site settings also control whether public gallery cards appear on the home page and cap that section at 1 to 12 cards, default 6; `/galleries` remains uncapped.

ADR-032 removes `/galleries` and all `/e/*` URLs from the sitemap and `/llms.txt` for every gallery state. The directory and direct gallery pages are marked `noindex,nofollow`; their direct links and existing access checks remain usable. The admin always exposes the copyable direct URL, including before publication and while offline. ADR-033 places portfolio photos in separately published collections, indexed at `/portfolio/:slug`. Portfolio media uses the shared browser-prepared four-variant pipeline and public `ProgressivePhoto` loader.
ADR-034 gives portfolio collections an independent bilingual category table. The public portfolio and its media no longer depend on a service being enabled. The category selector can create a new category without creating a service; existing collection metadata and media are retained by migration 033.

A separate check-mark control selects private-gallery photos for retouching; it is not inferred from the heart. Its shared D1 boolean has the same grant, origin, availability, and photo-scope checks. `events.retouch_selection_enabled` controls whether visitors can change it; disabling hides the control and rejects writes without clearing existing selections. The authenticated admin selections route has distinct retouch and favorites views, limited to protected-gallery photos; only the retouch view offers replacement. Its download route is manage-only and prefers retained originals, then prepared copies. Replacement requires a completed one-photo import scoped to the selected photo and atomically preserves its ID, favorites, selection, order, capture time, and facial references. Old media is deleted only through a D1-recorded maintenance job. Public gallery listing may expose a protected gallery's ID, slug, title, date, and description when it is published and online, but never its cover or photo media before unlock. Its locked card uses a shared static asset unrelated to private photos; the locked page may show the same public event details while its photo API stays grant-protected.

[ADR-063](../decisions/ADR-063-shared-retouch-handoff.md) extends that flow with an optional quota of 1–200. A quota makes the versioned list authoritative and blocks changes through the earlier individual check-mark endpoint. Writers supply the gallery revision and list revision. Only a complete list can be submitted. A 409 requires a human review of the current choices before retrying, including simultaneous changes to the same note. The owner can retrieve earlier submissions and reopen the list. Guests can access only the current selection with a valid grant. Each note is limited to 300 characters.

[ADR-082](../decisions/ADR-082-retouch-selection-capacity.md) adds optional `capacity` to format 2 responses for open retouch lists. It counts eligible published photos up to 200. A higher quota may be set for a future delivery. The previous response shape, receipt contents, authorization and exact submission count remain unchanged. Human review is pending before release.

`site_settings.theme_mode` is `light`, `dark`, `both`, or `system`; `default_language` is `fr` or `en`; and `enabled_languages` is a non-empty, unique JSON list drawn from those languages that must contain the default. Only an authenticated owner can update them. `both` preserves the local visitor preference and exposes the public switch; a fixed mode enforces that presentation and removes the switch; `system` follows `prefers-color-scheme`. One enabled language is enforced and hides the public language control; multiple enabled languages expose it. The public shell falls back to build-time language selection, both languages, and visitor-selectable colour when the settings read is unavailable.

The same owner settings include public contact fields, a legacy non-empty unique list of enabled built-in service keys, either a complete map centre/radius tuple or no map tuple. The owner-managed `site_services` catalog is authoritative for actual service visibility, ordering, bilingual copy, the optional public HTTPS booking URL ([ADR-067](../decisions/ADR-067-optional-session-booking.md)), and image revisions; the legacy list remains synchronized for compatibility. On a catalog outage the product showcase can illustrate its examples. Photographer sites retain their introduction and contact fallbacks without presenting sample offers. Empty strings intentionally hide individual contact fields. The keyless OpenStreetMap iframe and optional Google Maps iframe require a visitor click; Google additionally requires a restricted public Embed API key. Contact text and the outbound map link must still work if the embed does not load. The configured radius is approximate context and must not be drawn or described as a precise service boundary.

[ADR-090](../decisions/ADR-090-public-contact-availability.md) keeps both public and admin contact response formats. All shared presentations defer direct contact invitations until the initial settings read settles and a validated email address or a usable call destination is available. Ambiguous phone values remain plain text. A session’s configured external booking URL works independently. The Contact page remains accessible by direct URL.

As updated by ADR-022, the public directory API returns a bounded combined page (`limit` 1–48, default 24) plus `nextCursor`; the cursor binds the access filter and `startsAt DESC, id ASC` position. The home page requests at most 12 public entries. The directory loads further pages near the viewport and has a manual button. `events.service` is nullable and constrained to the shared wedding, family, portrait, maternity, brand, work, kids, events, or other key set. A selected key adds a localized text tag to public and protected cards without relaxing protected media access.

ADR-045 adds static `/fr/` and `/en/` marketing documents with reciprocal language annotations and keeps the unprefixed routes available. `events.localized_copy` is optional validated bilingual JSON; public gallery responses carry it when present, while `title` and `description` remain required legacy fields. Gallery access, media fencing, and `noindex,nofollow` behavior are unchanged. The owner-entered Contact service area or address may augment client-rendered SEO metadata, but no location is inferred in the static shell.

## Import and facial-search privacy

- The browser accepts decodable JPEG, PNG, and WebP only in v1. For JPEG it retains a normalized capture instant from `DateTimeOriginal` plus optional `OffsetTimeOriginal`, using the gallery timezone only when the camera omitted its offset. It corrects all eight EXIF orientations and strips the source EXIF/XMP payload—including GPS, serial numbers, and private comments—from every derived variant. When enabled for a new import, the untouched source is also stored as `original` and retains that metadata.
- Variant widths are 480, 960, 1600, 2560, and 3840 pixels, without upscaling. WebP is used only after runtime encoding and MIME verification; otherwise use JPEG.
- A visitor selfie remains local. The Worker receives an embedding only and never returns embeddings or face coordinates.
- Models load only for a visitor’s consented search or an explicit owner indexing run under [ADR-059](../decisions/ADR-059-owner-portrait-index.md). Facial search is disabled by default, event-scoped, expiring, and described as possible matches rather than identity confidence.
- Search and related-photo calls remain bound to the current event. `nearbySearchEnabled` requires `faceSearchEnabled`; the related-photo endpoint and client both enforce it. Per direct match, related photos are limited to the four immediately preceding and four immediately following capture instants inside a five-minute window. Upload time and `moment_id` must not expand the result. The gallery's **Found for me** view may contain both direct matches and same-event nearby photos, but they must render as separate labelled groups. Session persistence is limited to sanitized event-photo references and must omit selfies, embeddings, scores, and vector IDs.

[ADR-085](../decisions/ADR-085-public-page-availability.md) applies the Sessions HTML availability check to About, including its four localized aliases. Disabled pages return 404 and unknown availability returns 503. The initial navigation omits optional links. Protected and missing gallery crawler responses use only the public name or a neutral localized fallback. Human validation of the routing change is pending before release.

ADR-046 adds `sessionsPageEnabled` (default true) to public/admin settings and an optional owner PATCH field that preserves the stored value when omitted. Disabled session HTML routes return 404, client routes show an unavailable page, and sitemap/llms entries are omitted; Home session membership is unchanged. See [ADR-046](../decisions/ADR-046-optional-sessions-page.md).

The shared **Public pages** block in Admin Settings > Website groups Galleries, Sessions and About. About visibility now saves through an optional `aboutEnabled` field on the main settings PATCH. The About editor retains text/photo controls and omits visibility on its PATCH; omitted `enabled` preserves the stored About availability, while older clients can still provide it. No additional migration is required.

ADR-047 makes session placement independent without changing field names: `enabled` selects Sessions and `showOnHome` selects Home. `/api/v1/services` includes complete cards selected for either placement; custom sessions require bilingual copy and published media for either placement. Contact context accepts either public placement. `ServicePhotoAlignmentSchema` additionally accepts `top` and `bottom`; migration 044 preserves default/phone values, catalog IDs and media references. Omitted framing fields and explicit null retain ADR-044 semantics.

[ADR-088](../decisions/ADR-088-editable-mobile-framing-and-contact.md) adds an optional phone crop and localized contact wording to format 2. Migration 065 stores them outside the existing copy documents. Migration 066 applies guarded edits only to matching Atelier owner fields. The catalog revision protects the custom crop just like a preset.

## Owner gallery activity

[ADR-091](../decisions/ADR-091-gallery-delivery-and-setup.md) adds `GET /api/v1/admin/galleries/:eventId/statistics` for the authenticated owner. The server validates the identifier, omits deleted galleries and returns a non-cacheable `GalleryStatisticsSchema` snapshot. A read-only demonstration account cannot request this data. The snapshot contains the gallery fields and current published count, a nullable protected selection and sparse daily UTC totals for today and 89 preceding dates. The UI fills missing dates for charting. Migration 070 introduces a single daily row per gallery, indexed by date, with deletion cascading from the gallery. Maintenance removes up to 1,000 expired rows per run.

## Owner Lightroom export

[ADR-093](../decisions/ADR-093-lightroom-selection-snapshot.md) adds `GET /api/v1/admin/galleries/:eventId/selections/lightroom` for a managing owner. The required `view` is `favorites` or `retouch`. One D1 statement reads published choices in a protected gallery outside deletion. The no-store `LightroomSnapshotSchema` response carries the gallery ID, slug, view and ordered names. The completed manifest is limited to 10,000 names and 4 MiB. Existing paginated reads and submitted receipts are unchanged. Human validation is pending before release.
