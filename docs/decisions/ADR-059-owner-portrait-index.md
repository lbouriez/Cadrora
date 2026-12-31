# ADR-059 · Optional gallery portrait indexing

Accepted on 2026-12-31 for review items G03, G04, D06 and T06.

## Decision

Publishing a gallery and indexing portraits remain independent. New instances
may omit `MODELS_BUCKET` and `FACE_INDEX`. The owner UI identifies the missing
capability. A running gallery stays usable when either binding, a model or the
signing secret is missing, or when a provider check fails.

A gallery preference permits a later owner action. The browser never starts
indexing on upload or publication. The owner checks permissions and confirms
the expiry before processing ordinary photos from completed imports. Protected
owner routes return at most twelve remaining IDs and revisions plus progress,
or one prepared medium copy. Replacement files and originals stay outside
that path. The demo identity cannot access either route. A reserved demo
gallery has its own fictional seed process.

The browser runs the existing verified YuNet and SFace models one image at a
time. It sends only face numbers and embeddings with model, photo revision,
generation and expiry. An empty detection list completes the scan without a
vector. A failed or interrupted request can be retried. D1 progress determines
which images remain. The browser closes each bitmap and releases the models.
Embedding arrays stay out of the import journal and query cache.

## Delivery and expiry

Public list responses advertise no search. Only a successful authorized detail
read can enable it. The Worker requires an unexpired, ready face on a published
photo in that gallery and a supported model. It checks model object availability
and index metadata without reading visitor images or stored vector values.
The provider may still take time to serve an accepted write. The result is
therefore an availability check, never a promise of a match. The public detail
uses no-store while probing and includes optional `faceSearchExpiresAt`. The
browser removes the search affordance at the earlier of that instant and the
gallery cutoff. The direct find route tears down capture and preview on expiry.
Each search and nearby query also checks current authorization and generation.

The full gallery index purge disables search immediately and enqueues one
active cleanup job per gallery. Owners may retry a failed purge or purge again
after a later reindex. The scheduled expiry purge removes only expired entries.
Physical provider deletion is asynchronous. Neither purge removes gallery photos.

## Limits and compatibility

New vector IDs use 32 hexadecimal characters from a deterministic digest.
A retry preserves a prior valid ID and replaces an overlong D1 reservation.
Namespaces that exceed 64 UTF-8 bytes use a deterministic 64-character digest.
Each D1 lookup binds at most 98 vector IDs plus gallery and time. Scores are
deduplicated across batches using the best match per photo.

The owner reads `GET /api/v1/admin/galleries/:eventId/face-index` and
`GET /api/v1/admin/galleries/:eventId/face-index/photos/:photoId` require
a management session and return no-store responses. The existing faces POST
accepts an empty scan and an optional expected revision. The pinned model ID
is `sface-2021dec`. The existing purge action remains available.

## Verification

Synthetic local tests cover 98, 99 and 100 matches, provider limits, model
absence, non-published and empty scans, signed-in ownership, cancellation,
retry, an expired index and repeat purges. Live provider consistency, quota
settings and physical device camera tests are separate release checks.
