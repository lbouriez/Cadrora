# ADR-065 · Publish ordinary additions without changing gallery access

Status · Requested in the December 2026 review, action G02.

## Context

A gallery can already be available when another delivery is uploaded. A completed replacement import instead stages one file for an atomic swap. Publishing that file as an extra picture would give visitors access to a retouch before its owner confirms the swap.

## Decision

Use the existing publication routes. A repeated online state publishes any newly ready ordinary photos, even when the gallery stays unlisted. The separate additions button sends an optional `additions` object with the displayed ordinary photo counts and gallery revision. The server rejects a stale change of state, revision or counts with HTTP 409 and `PUBLICATION_CHANGED`. A retry that finds the same completed delivery is a successful no-op.

The conditional event write checks visibility, offline and deletion fences, revision, directory policy and photo counts inside the D1 batch. The immediately following photo update uses SQLite `changes()` to act only after a successful guard. Keep the statements adjacent. Failed transactions cannot change the gallery or its photos independently. Uploads still being processed cannot be partly published via a fully prepared chunk. Guest grants, access, expiry, directory inclusion, originals and retouch selections retain their settings.

Exclude replacement staging rows from publication counts, promotion, gallery photo badges and cover selection. These files still contribute to storage usage and use the existing owner-only replacement route.

## Validation

Exercise both online states, repeated and concurrent submissions, partial imports, stale tabs, disabled directory, staged replacements and read-only presentation. Run against the migrated schema and a local D1 transaction. A new deployment needs its ordinary post-release smoke check with two separate imports.
