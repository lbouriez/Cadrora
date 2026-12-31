# ADR-079 · Concurrent gallery imports and shared media capacity

Implemented for R12–R16. Extends [ADR-050](ADR-050-configurable-deployment-capacity.md), [ADR-069](ADR-069-import-recovery-and-retries.md) and [ADR-075](ADR-075-legacy-gallery-delivery.md). Existing JSON shapes, gallery IDs, R2 keys and browser database version remain valid.

## Admission and replay

D1 reads the current original delivery flags in the creation statement. If the creation commits first, the owner's subsequent abandonment can cancel it. If the gallery has disabled originals, a new batch requesting them cannot enter. An existing import retains its earlier choice and cancellation state.

The chunk transaction counts only IDs that have yet to enter D1. It checks batch membership, the batch total, gallery capacity, chunk identity and the cancellation fence. A replacement may stage one extra photo. An exact retry uses no extra place. The transaction uses the preceding statement's SQLite `changes()` result to gate each dependent write. A hash conflict rolls the transaction back. Migration 059 still fences cancelled batches and private replacements, including earlier partially published deliveries.

A lookup and a replay of existing declarations may proceed at the storage ceiling. For interrupted ordinary uploads the browser asks which variants D1 still needs. If none are missing the browser proceeds to finalization. A replacement or older import without a source hash can try idempotent finalization first. At journal open, remove each finalized source by import ID and source index even when another photo in the same chunk failed. Keep resumable metadata and all unfinished sources, including byte-backed files.

## Concurrent media writes

Migration 063 introduces `media_upload_reservations` as temporary operational state. Install it before activating the Worker. Pause uploads during a mixed-version rollout because earlier Workers cannot participate in reservations. The migration leaves stored photos, ongoing imports and the storage counter intact. Exclude leases from a studio archive.

The Worker derives an immutable key for each gallery, service, Home, About or portfolio variant. A single conditional D1 write reserves its declared bytes against the current owner and deployment limits, committed bytes and other live reservations. Only then can R2 receive a create-only write. Concurrent writers of the same key and size share one reservation. R2 checks the checksum and D1 verifies all metadata on replay. A different encoding may require its own temporary space. A full instance rejects additional bytes with HTTP 413.

D1 consumes the live lease and inserts the metadata in one batch. It checks the owner limit again in case it dropped during transfer. The normal variant triggers move the cost into committed usage. An absent, stale or replaced token cannot authorize a new insert. A losing writer checks the winner before reporting the result. The usage display continues to show committed D1 bytes.

A failed transfer releases its writer. If no writers remain the key immediately stops consuming capacity. A lost Worker leaves a 15-minute lease. Each scheduled pass inspects up to five expired keys. Immediate and scheduled cleanup both claim the key in D1 before R2 deletion, exclude all referenced media including a replacement moved to its target, and block a new writer during deletion. A provider deletion failure queues the appropriate existing media cleanup job in `maintenance_jobs`. A D1 trigger releases the claim when that job completes. An interrupted cleanup without a job can be reclaimed after 15 minutes. The ordinary cancellation and gallery deletion jobs remain unchanged.

The limit applies to one installation. Account-wide usage and in-flight or abandoned provider objects require separate monitoring. Verify conditional writes, interrupted transfers and cleanup on an isolated deployment before release.

## Local verification

`tests/unit/server/importCapacity.test.ts` gates real migrated SQLite transactions and simulated R2 requests. It covers both original admission orders, concurrent chunk/replacement admission, exact capacity, shared quotas, retries, lost acknowledgements, cancellation, expiry and lowering the owner limit. `tests/unit/app/importPipeline.test.ts` covers replay without a new transfer. `tests/e2e/import-journal-storage.spec.ts` exercises the mixed legacy journal and both browser storage representations.
