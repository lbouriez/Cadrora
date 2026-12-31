# Cadrora architecture

## Context and goals

Cadrora serves photo galleries from a single Cloudflare deployment that a photographer can operate without a terminal after installation. The architecture keeps public assets cheap, private media authorized, image processing out of the Worker CPU budget, and optional facial search isolated from gallery availability. The internal D1 schema retains its original `events` table name to avoid a destructive storage migration; every HTTP route and user-facing label uses “gallery”.

Non-goals for v1 include SSR, video, RAW/HEIC import, payment, a CLI product, multi-photographer tenancy, microservices, and cross-event biometric profiles.

## System view

```mermaid
flowchart LR
  A[Photographer browser] -->|admin API, variants| W[Hono Worker]
  V[Visitor browser] -->|public API or scoped grant| W
  V -->|local selfie to embedding| V
  W --> D[(D1 reference state)]
  W --> R[(Private R2 media)]
  W -. optional embeddings .-> X[(Vectorize)]
  W --> S[Static React assets]
  M[(Immutable model bucket)] -->|lazy model download| A
  M -->|lazy model download| V
```

The React SPA is static. It contains a public photographer website at `/` and `/contact`, event galleries under `/e/*`, and the browser-operated admin surface under `/admin/*`. Cloudflare invokes the Worker first for `/api/*`, `/media/*`, authenticated admin pages, model artifacts, and event pages under `/e/*`. Event pages pass through the Worker only so recognized crawlers can receive a narrow metadata shell; ordinary navigation delegates to the static-assets binding and its SPA fallback. The public landing and contact pages retain compiled fallback content and no mandatory external runtime dependency, so they stay useful if D1/gallery API, analytics, or the optional click-to-load map is unavailable.

Marketing pages also have static `/fr/` and `/en/` variants for Home, Sessions, Portfolio, About, Contact, and Privacy. Their build-time HTML carries localized canonical, `hreflang`, and share metadata. ADR-056 narrowly routes exact Home aliases through the Worker for an optional owner-resolved photo preload and initial public settings snapshot, bounded to 250 ms with the original static shell as fallback; Contact retains asset-first routing. Under ADR-046 and [ADR-085](decisions/ADR-085-public-page-availability.md), the Worker checks each Sessions and About switch before serving its static document. Disabled URLs return a localized 404 and unknown availability returns 503. The client reads owner Contact settings to add the configured service area to rendered metadata. Demo gallery translations are optional D1 JSON; legacy gallery title and description columns remain the fallback. See ADR-045.

## Runtime responsibilities

### Browser

- React renders public and admin flows with shared components and FR/EN resources.
- Build-time `VITE_*` values provide intentionally public fallback photographer/contact content and the optional restricted Google Maps Embed API key; they never contain secrets. The contact map uses keyless, click-to-load OpenStreetMap by default. Owner-managed D1 site settings override the public presentation at runtime.
- Only the Cadrora product showcase may substitute example cards for a failed catalog. Photographer sites retain their introduction and contact without advertising examples. Owner-managed service order, bilingual copy, visibility, and published image revisions live in D1; service images are browser-prepared and stored as private R2 objects served publicly only through a D1-checked, versioned media route.
- Portfolio collections are separate D1 publications with bilingual copy, a cover, and browser-prepared photos in private R2. The public card and photo pages reuse gallery presentation components without customer gallery access or download controls.
- All public images use the shared `ProgressivePhoto` renderer, including static logos and local selfie previews through its single-source mode. `BrandPhoto` supplies generated responsive sources for cataloged build-time assets, including small demo portraits; their downloadable originals remain unchanged.
- The Home introduction uses compiled profile copy as fallback. Its optional D1 copy arrives in the existing site-settings response; the shared photo renderer waits for that response, then uses published revision URLs for an owner upload or the stable image route for the compiled fallback. About follows the same source-resolution gate. Session displays resolve the optional catalog before rendering compiled fallback photos.
- TanStack Query owns remote state.
- Import workers decode images, normalize orientation, remove private metadata, encode variants, and upload bounded concurrent streams.
- Optional ONNX models run locally. A visitor selfie is never uploaded.

### Worker

- Hono applies request identity, error conversion, headers, auth context, Turnstile scoping, rate limiting, routing, and cache policy.
- Routes validate both input and output with shared Zod schemas.
- The Worker performs authorization and orchestration only; it does not decode images or run ML.
- Media object keys come from D1 state, and R2 bodies are streamed.

### Persistence

- D1 is the source of truth for visibility, lifecycle, authorization versions, object metadata, and pending maintenance.
- R2 stores private media and immutable model artifacts.
- Vectorize stores event/generation-scoped embeddings when configured.
- Since these services do not share a transaction, `maintenance_jobs` is the durable outbox for deletion, purge, and reconciliation.

## Key flows

The browser journals an import, declares photos in bounded groups and uploads the prepared variants. An opt-in original retains source metadata, including any EXIF and GPS information. Turning off original delivery blocks those downloads immediately. A separate maintenance action can remove only the originals. Finalization reconciles the D1 count in the same transaction. The browser releases finished sources and keeps only the files still needed to resume.

Publication explicitly promotes ready photos from completed, ordinary imports, including additions at unchanged visibility. Replacement staging is separate. Replaying publication leaves the count unchanged. When a gallery has a cutoff, the Worker checks the start instant plus the configured number of 24-hour periods on every visitor access. Downloaded copies are outside this control. Expiry does not delete originals.

Portrait search requires optional instance resources and an explicit owner indexing run. Gallery opt-in alone cannot make the visitor action appear. The Worker checks usable index state, access and expiry. See the [portrait lifecycle](technical/facial-search.md).

Protected access exchanges an event password plus Turnstile proof for a grant scoped to the event and current `accessVersion`. Admin and event password verifiers are domain-separated HMAC-SHA-256 values keyed by a Worker-only `AUTH_PEPPER`; this avoids the former PBKDF2 cost exceeding the Workers Free 10 ms CPU allowance. The same grant is checked for metadata and media. Password rotation increments the version. The reserved seeded demo credential may bypass verification only when the explicit showcase gate is enabled.

In protected galleries, a photo heart is a single D1-backed shared state. A same-origin, grant-checked Worker write changes only a published photo in that gallery. Public-gallery reads mask that state; public hearts stay in each visitor's browser storage and never call the write route. No visitor identity or reaction count is stored. A per-gallery owner switch closes private retouch selection while preserving the D1 queue. A protected gallery may also require an exact selection of 1–200 photos. Every update checks the gallery and selection revisions. Submitting freezes the list and records a private version with the filenames, notes and delivery time. The owner can export that version or reopen the list without overwriting prior receipts.

Taking a gallery offline sets a reversible D1 fence and revokes existing protected grants without removing provider objects. Permanent deletion is separate: it sets `deleting_at`, cancels open imports, freezes photos, and revokes access immediately. After a five-minute quiescence window, a retryable `delete_gallery` job deletes only the R2 keys and Vectorize IDs derived from that gallery's D1 rows, then removes dependent D1 records and the gallery itself. Shared model objects are never gallery-owned and are never deleted by this path.

## Deployment shape

`wrangler.jsonc` defines one production Worker, a separately named preview Worker, static assets, D1, private R2 bindings, required secrets, and bounded configuration vars. Local development uses emulated/persisted resources. Release automation builds the chosen environment, migrates its `DB` binding remotely, and deploys it; preview and production resources and secrets remain separate.

Each installed studio has its own Worker, D1 database, private media bucket, credentials and exact Custom Domain. Portrait resources are optional. The installer confirms the target, identifies existing resources and rechecks the domain before attachment. Existing sites keep their own ownership markers and access policies. The [deployment guide](deployment-advanced.md) distinguishes this path from the project showcase. A [verified backup](backup.md) can be restored to new local D1 and R2 bindings with fresh grants. Cloudflare credentials, sessions and biometric indexes stay outside the archive.

The static frontend selects a typed site profile at build time (`CADRORA_SITE`, default `cadrora`). `sites/cadrora` presents the project. `sites/studio` is the independent photographer default. `sites/atelier-giulia` selects a separate immersive presentation. Core components and behavior are shared, so future common design improvements flow to all profiles. Profile-owned page replacements are an exceptional escape hatch and must be reconciled manually. D1 owner settings still take precedence for editable site/contact/service fields; each Cloudflare instance has separate data and secrets. The shared GitHub publication workflow selects a profile and isolated target through a checked-in deployment descriptor and environment variables/secrets. The Windows installer configures this relationship in the user’s fork. Atelier Giulia retains its own account, exact hostname and existing environment through a compatibility caller, never targeting the Cadrora deployment. See ADR-057.

Deployment variables define hard application ceilings for stored media and total faces. The owner can lower those limits from Site settings, and the Worker enforces the lower effective value before the corresponding write. Gallery creation has no count ceiling. These are instance safeguards, not billing controls: Cloudflare allowances are pooled across the account, and request/operation/query quotas remain observable only through provider usage data.

## Related decisions

- [`ADR-001-stack.md`](decisions/ADR-001-stack.md)
- [`ADR-006-isolated-instances-and-owner-quotas.md`](decisions/ADR-006-isolated-instances-and-owner-quotas.md)
- [`ADR-013-site-profiles.md`](decisions/ADR-013-site-profiles.md)
- [`technical/contracts.md`](technical/contracts.md)
- [`technical/public-website.md`](technical/public-website.md)
- [`implementation-plan.md`](implementation-plan.md)
