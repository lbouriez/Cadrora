# ADR 080 · Verified photo cleanup before backup

Implemented for R31, pending owner review of the retry policy before release. This extends [ADR-005](ADR-005-gallery-lifecycle-and-presentation.md), [ADR-053](ADR-053-owner-maintenance-and-application-log.md) and [ADR-068](ADR-068-local-studio-recovery.md).

## Why

After five failed attempts a photo deletion could block the whole studio export indefinitely, even when a subsequent gallery deletion had removed every recorded object. A missing photo alone gives no assurance about cleanup. The archive reader has read-only access and must continue to reject unfinished media work.

## Decision

Keep the existing job, failure count, error indication, capped backoff and 15-minute lease. A scheduled run can claim a failed photo deletion after its retry time if the idempotency key and payload identify the same D1 photo, the photo is fenced for deletion and its gallery still exists outside gallery deletion. Check these conditions again on claim. Use only the matching D1 media keys and vector IDs. On provider acknowledgement, remove only acknowledged references under the current claim. Leave the photo fenced and retry if any references remain. A superseded claim cannot complete or reopen the job.

Once a whole-gallery deletion starts it owns the delayed sweep. After processing claims, reconcile at most the invocation limit of photo jobs, including old failures. Require the matching completed gallery deletion record, a completion time no earlier than the child job, absence of the gallery and photo, and no remaining photo variant or face reference. Respect live leases. Keep the completed child record and attempt count. This check performs no provider writes and adds no job attempts to the scheduler count.

Jobs with independent object or vector lists, including replaced media, need their own acknowledgements. Unverified cleanup continues to block export. Refresh remains a read. There is no new permission, route, binding or migration. Existing installations benefit on the next eligible scheduled runs.

## Recovery and evidence

Both snapshot reads check for unexpired upload reservations when that table exists. Temporary reservations stay outside the archive. Reproduce the 061 shortcut migration when loading pre-061 settings into the trusted validation copy. Preserve an explicit later section link.

The migrated database tests cover an expired lease, a delayed failure, newly observed media, mismatched receipts and unrelated jobs. The backup test simulates five failed photo deletions, a successful R2 sweep, an interrupted vector cleanup and recovery. It verifies the surviving gallery and restores its private files with rotated grants. Live provider acknowledgement and scheduled trigger delivery still require independent verification.
