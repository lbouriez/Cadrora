# ADR-069 · Finishing interrupted imports and protecting concurrent uploads

Decision for A01–A04, A10 and G02. This extends ADR-020, ADR-062 and ADR-065.

## Recovering a batch without a local journal

When a browser loses its journal between chunks, the server can have 50 ready photos of an expected 51 and no pending files. The missing declaration only existed in the browser. Publication continues to require completed ordinary imports.

The owner can opt into batch summaries on the existing recovery GET. Without a local resume point, the import page identifies each open ordinary batch by first filename, last activity and counts. A pending photo still needs its exact source when variants are missing. If every declared photo is ready, the owner can explicitly close the batch at the declared count and send the rest separately. Closing changes only the import. The owner publishes separately. A device resuming a now-shorter completed import uses the final server count and clears its obsolete journal.

The alternative is explicit cancellation. A confirmation describes the loss of all unpublished files in the selected batch, including ready copies. Both operations check gallery, batch, timestamp, declared, ready and expected counts inside D1. A stale choice returns HTTP 409. Replacement staging stays outside this workflow. Cancellation uses the shared maintenance transaction. The gallery settings action also returns the affected import IDs so this browser can remove their local recovery files without touching other jobs.

The old GET shape, local cancellation without a body and all public contracts remain available. Deploy the Worker with its matching admin assets. No new storage table or binding is required.

## Concurrent uploads

Gallery variant writes use R2 create-only preconditions at the existing revision key. A retry can reuse an existing object after matching its verified checksum, size and MIME metadata. D1 inserts once per photo and variant and checks dimensions, MIME, size and checksum before accepting a replay. A late PUT cannot overwrite the winner or delete a key already referenced by D1, even if a retouch has moved that key to another photo. Cleanup of a rejected alternative encoding checks for any D1 reference first and queues a retry if immediate R2 deletion fails. Other image editors retain their existing replacement semantics.

## Verification

The migrated SQLite tests in `importLifecycle.test.ts` cover a lost journal between blocks, explicit closure, repeat submission, changed progress, cancellation and publication. `adminImportRoutes.test.ts` controls overlapping uploads with identical and conflicting data using an R2 double. React tests cover both confirmation choices and dismissal. Rehearse conditional writes with representative files on the target provider before release.
