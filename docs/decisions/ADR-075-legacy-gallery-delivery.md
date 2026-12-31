# ADR-075 · Recovering earlier gallery deliveries

Status · Implemented for R05, R32, R33 and R34. The additive owner review fields require human review before release. This extends ADR-011, ADR-065, ADR-068 and ADR-069.

## Earlier deliveries

An older Worker could publish a ready chunk before the last declaration, or promote a completed retouch alongside its target. A subsequent cancellation closed the remaining upload. The photo state and the purpose of the import determine how to recover each delivery.

- An ordinary published photo in a cancelled batch keeps its media, hearts and choices. The owner can withdraw it and, with the usual permissions, include it in the portrait index. The cancelled import retains its declared and expected counts and rejects further uploads.
- Migration 059 returns a published, unapplied replacement in a completed import to `variants_ready`. The original target keeps its ID, choices, order, media and revision. The gallery revision advances so old cursors expire. Files stay in place. Public list and media reads both check ordinary import ownership. A D1 trigger ignores an older Worker's attempted promotion of replacement rows.
- On an import cancellation, D1 marks only its pending and ready children for deletion. A matching cover is cleared in the same transaction and the gallery revision advances once. The maintenance job key remains `delete-photo:<id>`. A published child and its cover remain intact. Gallery deletion has its own delayed job.

## Owner review

The existing cover and selection lists may return an optional `pendingReplacement` on the target to its managing owner. The owner can compare the current and staged filenames and thumbnails before choosing. The existing admin thumbnail route accepts an active completed replacement only for this owner, scoped to the same gallery and published target. Demo accounts cannot read the staged photo. It cannot become a gallery cover.

`POST /api/v1/admin/galleries/:eventId/photos/:photoId/replace` still accepts `{ importId }` for the existing upload flow. An explicit `review` sends `action` (`apply` or `discard`), `stagedPhotoId` and the target's `expectedRevision`. A stale decision cannot change either file. Applying still requires a published, selected target in a protected gallery. It moves the variants and queues the superseded files for delayed cleanup. If the extra publication had its own portrait references, they remain recorded for provider cleanup. Discarding cancels only the specified single-file replacement and retains the target. This also releases the slot if the client deselected the target in the meantime.

## Interrupted upgrades and archives

Pause imports until the release is verified. Install 059 before the new Worker. Its cancellation trigger also covers legacy settings writes after migrations, including a delayed or failed Worker release. D1 refuses a late declaration against a cancelled batch. The next scheduled run repairs up to ten affected batches before claiming maintenance jobs. Existing pending, running and failed job records are preserved. Resume the deployment normally after an interruption. Never replay recorded migrations.

The trusted archive validator runs the same 059 transitions in a private SQLite copy after loading older rows. This preserves staged variants and clears obsolete cover references without writing to the source. A cancelled import with unfinished children still requires cleanup on the source before export. Restore continues to rotate access versions, omit sessions, jobs and portraits, and compare the full referenced object inventory.

## Checks

`tests/unit/server/legacyGallery.test.ts` starts at schema 049. It covers both review outcomes, stale decisions, two additional publications, individual removal of 50 delivered photos from a 51-photo batch, portrait eligibility, late cancellation, missing cleanup jobs, alternative covers and whole-gallery removal. `tests/unit/scripts/backup.test.mjs` checks legacy archive normalization. `tests/unit/app/reviewReplacement.test.tsx` checks dismissal, confirmation, translations and read-only behavior. Rehearse D1 and R2 recovery on an isolated target before deployment.
