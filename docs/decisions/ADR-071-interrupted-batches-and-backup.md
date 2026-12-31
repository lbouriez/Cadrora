# ADR-071 · Recover interrupted uploads before studio backup

This extends [ADR-069](ADR-069-import-recovery-and-retries.md) for A03, A04 and M01.

## Problem

The server can accept an import before the first photo declaration. If the local recovery copy disappears, that empty batch used to have no entry on the import page. An interrupted retouch could also reserve a replacement slot without appearing there. Either unfinished transfer blocks a consistent [studio backup](../backup.md).

## Decision

The owner import page requests `?batches=all`. This opt-in returns open batches, including those with no files and replacements still uploading. It includes the batch ID, time and counts, the first declared name if present, the current replacement target ID and name if applicable, and the number of received variants. The default response and `?batches=1` retain their existing shapes. The ordinary exact-file recovery path never reuses a replacement as a new photo.

Try the original device first. A replacement bypasses ordinary duplicate detection and has no stored source hash for exact-file recovery. If its journal is lost, the owner can explicitly cancel the unfinished transfer, keep the published photo and start another replacement from the edited file. Only ordinary batches with at least one photo and all declarations ready can close early. Completed replacements still use the separate handoff in Selections.

The cancellation confirmation sends the ID, gallery, timestamp, expected, declared and completed counts, replacement target and variant count. Check all of them in the D1 update that closes the transfer. A newly uploaded variant changes this count even before photo finalization. Reject a changed open batch with HTTP 409. Cancel only that batch, queue deletion of its unpublished media, and clear only its confirmed local journal. An empty batch requires no media cleanup. An already completed batch remains unchanged. Other devices reconcile when they next resume.

The archive still refuses an open transfer or outstanding media cleanup. Wait for maintenance to finish before retrying. No migration, automatic abandonment, new route or permission is required.

## Verification

The SQLite and component tests cover empty batches, partially transferred replacements, competing variants, retries, the earlier API and preservation of the published photo. The local backup rehearsal creates both kinds of empty transfer, confirms that each blocks export independently and cancels them in the browser before archiving and restoring the studio.
