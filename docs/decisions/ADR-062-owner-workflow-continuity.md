# ADR 062 — Recoverable imports and owner workspace continuity

Accepted 2026-12-30. Relates to ADRs 051, 053, 058 and 065.

## Context

Losing a network acknowledgement is different from losing the file. In the old workflow the browser kept all sources indefinitely, a second pause waiter could remain parked, and the last of two D1 writes could report an outdated total. Two cancellation paths had different effects. Renewing a password session also discarded in-memory edits.

## Decision

- Scope each run to its own abort signal. Bound the validation, encoding and upload work. Pause at checkpoints, wake all pending workers and let creation settle before sending a cancellation. If browser storage fails before creation, permit a new selection.
- The import id remains stable. Read the existing server result before re-declaring work. A terminal response ends local processing even after a lost acknowledgement. Keep only unfinished sources in the IndexedDB journal. Commit removal with the photo checkpoint. Drop all three sets of rows on completion or confirmed cancellation, including legacy terminal rows on opening the database. An explicit local purge has no Worker side effects.
- Both cancellation actions use a single D1 batch that closes the import, marks its unserved photos for deletion and queues idempotent maintenance. Never delete published photos in this operation. Migration 057 repairs pending rows from previously cancelled imports and reconciles open counts. Each first transition to ready increments the count once in the same batch. Replays do not increment it. Refetch counts during activity and at its boundaries.
- Keep the opaque login identifier stable during a password cookie refresh. Replace the token hash conditionally and atomically, never expose the token to the application, and clear tab-local drafts on logout, new login or changed authority. Keep text edits separate from media updates.

## Consequences

Uploaded media, locally recoverable sources and published photos have separate lifetimes. Browser storage remains evictable. Keep the camera originals. Cancelling an import does not guarantee the immediate removal of a provider object. Maintenance records report the pending work. Apply the migrations before the new Worker. Back up first, as old explicitly cancelled batches can enter the cleanup queue.
