# ADR-078 · Keep portrait generations across cleanup

Implemented locally for review before release. Extends [ADR-059](ADR-059-owner-portrait-index.md) and keeps the read formats of [ADR-077](ADR-077-compatible-read-models.md).

## Context

An owner can start a fresh scan of the same photo with the same gallery cutoff after a purge. The first write may still be awaiting provider acknowledgement. Reusing its generation would reproduce the same vector identifier. A late cleanup could then remove the fresh vector.

Earlier API clients also left D1 reservations whose gallery prefix made them longer than the provider's 64-byte identifier limit. Retrying the original scan repairs a reservation, but an owner may choose to purge immediately.

## Decision

Migration 062 keeps one generation per indexed gallery in `face_generations`. D1 restores the largest existing partition generation, including zero. For an empty gallery with completed full purges it uses the recorded purge history, including numeric generation suffixes from the earlier API. Deployment-specific UUID job keys carry no generation. A new gallery starts at 1. The synthetic demonstration retains its separate generation 0.

A full purge or an expiry purge that removes the last partition advances the generation in the transaction that completes the job. Provider failure leaves D1 ready for a retry at the same generation. A remaining live partition keeps its namespace and expiry. Gallery deletion removes the counter. The counter belongs to the local index and stays outside portable archives under [ADR-068](ADR-068-local-studio-recovery.md). An isolated restore has no index, no portrait jobs and no enabled search.

The owner reads the current generation before submitting a batch. A stale batch, including an empty detection, returns the existing 409 conflict. The operator must refresh progress before another attempt. D1 checks the generation alongside the photo lease through reservation and completion. A new generation creates a distinct deterministic vector ID even at an identical expiry. A reclaimed lease within the same generation may intentionally use the old ID. Both immediate compensation and a deferred `delete_face_vector` job check whether another live operation owns the ID.

A UTF-8 length check separates invalid reservations from provider deletions. Migration 062 preserves their original deadlines and references for retry or purge. It marks affected ready scans as failed and records only a count in `usage_counters`. A cleanup must still obtain acknowledgement for every valid ID before removing D1 references. It never sends an invented replacement ID for deletion.

## Rollout and checks

Apply migration 062 before the new Worker. The prior Worker can still read existing partitions. After a purge it may propose generation 1 again. D1 blocks a stale partition insert. Finish the rollout and refresh owner status before resuming indexing. No gallery access, model download, quota or retention rules change.

Exercise an upgrade from 049, both orders of provider acknowledgement after a purge, a delayed cleanup, a reclaimed scan and a mixed purge with an unavailable provider. Local doubles validate the IDs sent and the resulting D1 state. They cannot establish historical provider acceptance or production propagation time.
