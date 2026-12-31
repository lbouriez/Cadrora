# ADR-076 · Evidence for setup and publication

Status: implemented locally, pending maintainer review and provider rehearsal.
Extends [ADR-061](ADR-061-guarded-instance-publication.md). Gallery API,
storage and authentication contracts stay unchanged.

## Before attaching a new hostname

The exact account must report an active full zone and explicitly report
`paused=false`. An empty record list in a partial zone can omit records
served elsewhere. Check the same evidence before provisioning, during
publication and after the add-only plan. Maintenance of an existing,
verified Custom Domain continues to rely on the original domain ID, Worker
and zone. Keep the no-overwrite flags and refuse changes in these identities.

## Before resuming an interrupted installation

The local pending manifest binds the Cloudflare resource fingerprint, profile
ID, initial name, language and declared seed to the original administrator
verifier and pepper. A domain-separated HMAC in the private manifest permits
comparison without storing secret values there. The installer validates the
local password file when that file supplies the credentials. A changed
profile or credential pair and an older pending manifest lacking this proof
require review. A successful release clears the pending proof. The active
Worker's existing ownership checks continue to protect completed sites.

## Before configuring a fork

Validate every supplied metadata block even when the hostname comes from
the environment. Build the proposed tree in a temporary index against the
reviewed branch tip. Check required files in that tree, including shared
images already committed outside the setup scope. Compare the tree again
before writing GitHub settings and committing. Check the commit against the
reviewed tree before pushing. GitHub Actions still performs the actual build.

## Before signing off on a release

The build checks the selected profile's images and generated responsive
files. The workflow requests the first-visit and share images on the preview,
including the dynamic Home routes. The private version 2 receipt covers the
default language, name, theme and image references in addition to the original
release context. Validate Home and each FR/EN marketing document during the
digest. Keep only the opaque release ID in the public marker. Pin the static
asset directory to `dist/client` and verify Wrangler's on-disk configuration
before every invocation. Verify the marker and the live Home identity over
HTTPS before retaining the deployment receipt.

These checks assume a trusted checkout, local machine and account. A writer
able to replace the installer or its inputs concurrently remains outside this
guarantee. Real GitHub, Windows and Cloudflare qualification is still required.
