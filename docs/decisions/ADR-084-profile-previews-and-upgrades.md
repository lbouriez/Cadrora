# ADR-084 · Profile previews and Studio upgrades

Implemented locally for maintainer review. Extends [ADR-013](ADR-013-site-profiles.md), [ADR-057](ADR-057-guided-fork-publication.md) and [ADR-076](ADR-076-instance-publication-evidence.md). No new dependencies or public API fields.

## Pinned targets

An explicit deployment pin reserves the exact instance and hostname independently for its profile. That profile requires the complete pair. Every other profile must leave both identifiers free. The Windows wizard reads the local profile inventory and runs the same validator after collecting the destination, before GitHub login or Cloudflare account details. The GitHub preparation, installation preflight and deploy command check the target again before contacting providers about it. Live domain, ownership, release and credential checks remain mandatory.

## Raw Worker identity

The local build supplies a preview flag and the same public identity as the release. The preview reader substitutes that identity only for the exact untouched name, language and timestamp from migration 002. It makes no writes. The flag is removed before preparing the verified release digest. Without that flag, even the original migration row stays authoritative.

Vite dev and preview use a local persistence directory per profile and canonical origin. With no explicit selection, preview reads the built Worker. A conflicting selection stops before opening local state. Setup, development and browser fixtures share the D1 migration routine. It applies the guarded initial SQL and records its completion in a single local transaction. A changed owner identity skips initialization. A recorded initialization prevents subsequent runs from filling intentionally cleared fields. Production migrations, instance seeds and backup formats remain unchanged.

## Static images and sharing

The selected site definition, the manifest and the enabled shared sections determine required images. A featured site may deliberately use another profile's logo. A custom component can declare extra local photos in `additionalImages`. Static icon and share references require the original. Only images used through a responsive renderer need variants. Vite may copy files left by earlier builds, so the build verifies every required file and prunes unrelated pictures only from the managed output directories before signing. The source tree and owner media are untouched.

A text-only masthead declares `logoUrl: null` in its profile. It still renders the name and may use a document icon, a footer credit and a separate social image. The resolved `document.shareImage` from `buildMetadata` supplies both the static generators and React. An omitted Studio image uses the existing Home photo endpoint. A legacy `site.ts` hint is ignored. A collection's own social cover remains independent of the organization's image.

## Bilingual composition checks

Check the selected definition against a list of keys required by its components, including section-specific keys, short and long action labels and featured site descriptions. Resolve each language independently against the exact shared resources loaded by the client. Reject malformed or asymmetric overrides and required labels that are missing, blank or raw keys before generating photos. A deliberately empty caption, decorative image description or emphasis remains valid. Shared Studio defaults let an existing bilingual profile opt into the new layout without replacing its own wording. Extend the requirements when adding a component or translation dependency.

## Studio version and upgrade choices

New profiles record `studio-v2` as provenance. Resuming either generation preserves all five files. Both classic and recent layouts shipped with the older `studio-v1` stamp, so the report inspects the actual composition. The provenance label stays intact even if an owner chooses to add layout options later.

The opt-in local comparison loads trusted profile modules like a build. It groups differences in composition, actions, photographs, document settings and FR/EN copy by section. It explains the first-install session counts, availability rules, phone crop and launch guidance. It cannot describe private data saved through the admin. Keeping the current design is a no-op. Two explicit edits can enable Studio or additionally insert the portfolio section at the front. Both preserve existing order and values. They require a fresh report code over the two sets of files, shared resources and template revision. An unsupported expression or changed snapshot requires another review. Only literal insertions into the generated Home object are supported. Neither command runs SQL or publishes anything. Test an upgrade in both languages before releasing.
