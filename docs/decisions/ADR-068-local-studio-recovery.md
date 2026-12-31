# ADR 068 · Portable studio data and local recovery

Accepted on 31 December 2026 for M01.

## Decision

A studio is the D1 application state plus the R2 objects referenced by its media tables. Export from a verified attached instance using the same domain, Worker profile, private-bucket and resource identity checks as deployment. Only the read adapter can contact the provider. It reads fixed application queries and private object bodies, without a hosting change or a provider migration. A second identity check and a second data read detect drift before a completion manifest is written.

Export a versioned, allowlisted JSON data set and content-checked media files. Use the real primary keys, including composite keys on WITHOUT ROWID tables, for deterministic pages. Object filenames are SHA-256 digests of storage keys. Reject missing objects, unexpected keys, size or checksum mismatches, active transfers and pending media removal. Treat the archive as sensitive plaintext on private encrypted storage. Keep the matching Git version, deployment records and secrets separately.

Only trusted repository migrations initialize the isolated target. Validate rows and references with the built-in Node SQLite implementation, bind values and never execute SQL from backup files. Restore into a fresh Miniflare state on loopback under the selected private directory. Re-read and compare application rows, references, byte counters and every restored object. Rotate gallery access versions and omit sessions, logs, provider jobs, face partitions and vectors. Keep face and nearby search disabled. The old pepper is necessary for existing gallery password verification. Do not reuse the source vector index.

## Consequences and evidence

This is a manual, offline recovery procedure, with no remote overwrite mode or remote cutover. The two data passes do not provide a remote transaction. Schedule a quiet interval, keep a provider restore point and record the verified manifest independently. A failed folder stays private and incomplete. Review column changes, new tables, media types and cleanup jobs whenever the release schema changes. Text data is bounded to 256 MiB and each object to 100 MiB.

The [operator procedure](../backup.md) covers the expected inventory and omissions. The script tests cover version 049, pagination, consistency, ownership and integrity. `npm run test:backup` uses three generated images, a protected gallery, a shared submission and a restart of a separate local Worker with the restored state. A separate portrait lifecycle test checks availability after opt-in and purge using synthetic bindings.
