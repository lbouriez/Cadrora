# ADR-084 · Profile previews and Studio upgrades

Implemented locally for maintainer review. Extends [ADR-013](ADR-013-site-profiles.md), [ADR-057](ADR-057-guided-fork-publication.md) and [ADR-076](ADR-076-instance-publication-evidence.md). No new dependencies or public API fields.

## Pinned targets

An explicit deployment pin reserves the exact instance and hostname independently for its profile. That profile requires the complete pair. Every other profile must leave both identifiers free. The Windows wizard runs the same local validator after collecting the destination and before requesting Cloudflare account details. The GitHub preparation, installation preflight and deploy command check the target again before contacting providers about it. Live domain, ownership, release and credential checks remain mandatory.
