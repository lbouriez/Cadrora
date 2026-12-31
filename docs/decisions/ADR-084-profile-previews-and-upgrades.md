# ADR-084 · Profile previews and Studio upgrades

Implemented locally for maintainer review. Extends [ADR-013](ADR-013-site-profiles.md), [ADR-057](ADR-057-guided-fork-publication.md) and [ADR-076](ADR-076-instance-publication-evidence.md). No new dependencies or public API fields.

## Pinned targets

An explicit deployment pin reserves the exact instance and hostname independently for its profile. That profile requires the complete pair. Every other profile must leave both identifiers free. The Windows wizard runs the same local validator after collecting the destination and before requesting Cloudflare account details. The GitHub preparation, installation preflight and deploy command check the target again before contacting providers about it. Live domain, ownership, release and credential checks remain mandatory.

## Raw Worker identity

The local build supplies a preview flag and the same public identity as the release. The preview reader substitutes that identity only for the exact untouched name, language and timestamp from migration 002. It makes no writes. The flag is removed before preparing the verified release digest. Without that flag, even the original migration row stays authoritative.

Vite dev and preview use a local persistence directory per profile and canonical origin. With no explicit selection, preview reads the built Worker. A conflicting selection stops before opening local state. Setup, development and browser fixtures share the D1 migration routine. It applies the guarded initial SQL and records its completion in a single local transaction. A changed owner identity skips initialization. A recorded initialization prevents subsequent runs from filling intentionally cleared fields. Production migrations, instance seeds and backup formats remain unchanged.
