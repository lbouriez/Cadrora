# ADR-061 · Guarded instance publication

Status: requested implementation, pending provider rehearsal and maintainer validation.
Extends ADR-006 and ADR-057 without changing gallery authorization.

## Exact hostname

The Wrangler 4.151.2 Custom Domain helper examined in the initial review set
both overriding flags for noninteractive publication. [ADR-070](ADR-070-dependency-maintenance.md)
retains the separate add-only domain operation across tool upgrades. A preflight by itself cannot protect against
a concurrent change. No instance config gives Wrangler a route to manage.
The provisioner disables workers.dev and preview URLs and handles attachment
separately. It checks the active account zone, matching Worker Routes and the
exact Custom Domain before writes. An unbound name also requires clear DNS,
including possible wildcard web records. A bound name must already match the
intended service, zone and immutable domain ID throughout deployment.

List Custom Domains by exact hostname across services. The Cloudflare SDK
defines this response as a single list whose entries can omit `enabled`.
When that field is absent, follow Wrangler's read of
`/workers/domains/records/<id>` with the listed ID. Require a single active
record for the same ID, hostname, Worker and zone. A nonproduction environment,
explicitly disabled domain, incomplete list or conflicting detail stops the
operation. Windows checks the same evidence when resuming publication.

Only an unbound name with an add-only plan can receive the Worker. The API
request uses the pinned Wrangler protocol with scope, origin and DNS overrides
all false. A conflicting or uncertain result stops publication and requires a
fresh inspection. An unchanged active binding needs no write. The process
never authorizes migration of somebody else's origin or deletion of a record.
A failed last step can leave provisioned resources or a published Worker.
Check the account before retrying. No automatic rollback deletes resources.

Exercise successful and failed plans against mocks on every change. Verify
the exact request and domain ID on an authorized disposable account before
release, especially on a Wrangler upgrade. See Cloudflare's [Custom Domains
guide](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/),
[domain lookup](https://developers.cloudflare.com/api/resources/workers/subresources/domains/methods/list/)
and [DNS listing](https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/list/).

## Resource identity

An isolated deployment may create an entirely new resource set or reuse a
verified installation. In addition to a local manifest, the Worker stores a
non-secret SHA-256 fingerprint of the account, instance, hostname, D1 UUID,
private R2 bucket IDs and optional Vectorize creation time. This lets a new
runner detect a resource replaced under the same name. Verify the actual
bindings, both R2 public access controls and the Vectorize schema separately.
The fingerprint detects drift within the account. It cannot defend against
a malicious account administrator who can also replace Worker settings.

A pre-fingerprint Worker can transition once with its complete original
Cadrora bindings, active Custom Domain and matching local credentials or
existing deployment secrets. Reserve `preview` for the showcase environment.
After an interrupted local creation only a matching pending manifest and the
original credentials allow reuse before the Worker exists. An unidentifiable
partial deployment requires manual investigation. Never automatically adopt
or delete residues. The inspection command rebuilds a local backup config
from verified attached instances and never generates credentials.

## Studio settings

A profile may declare its own initial settings file. Verify the path and
read a nonempty regular file before provisioning. Run that copy after D1
migrations on every publication. Its predicates must preserve owner edits.
When the profile has no file, use its name and language only on the untouched
migration-002 row of a new or verified pending installation without a Worker.
Never infer that a live site is new from the contents of that row.

## GitHub authorization and recovery

Review the branch tip, exact added, modified and deleted paths and the
approval fingerprint before any GitHub mutation. Review the committed tree
before pushing. Never add a branch to an existing environment. Compare
individual local secret fingerprints with GitHub update timestamps and
checkpoint each confirmed write. GitHub exposes metadata only. A concurrent
change within the same timestamp resolution cannot be distinguished and a
lost write receipt requires review whenever the timestamp changes.

The public Turnstile variable is readable. Save its last acknowledged
fingerprint and the intended replacement before writing to GitHub. During
recovery, accept only the confirmed value or the exact pending replacement.
A missing or contradictory key blocks token rotation before any GitHub write.
For older checkpoints, first reconcile the original local and remote values.
Use the original Windows credentials to verify the aggregate signature and
all four GitHub timestamps before allowing the first replacement prompt.
The original token may be expired. This step reads GitHub metadata and saves
only local fingerprints. Rotation cannot re-enable repository publication.

Use a fresh dispatch for an approved key update on the current synchronized
commit. Persist a unique request ID before posting. Correlate the run,
environment and matching publication job instead of assuming a SHA identifies
one site. The workflow still refuses obsolete commits at publication time.

## Biometric capability

New isolated sites omit both `FACE_INDEX` and `MODELS_BUCKET` unless the
owner requests face search at installation. The assistant saves the choice
in its descriptor, progress file and public GitHub environment variable.
An older descriptor without that field follows the existing Worker bindings.
An in-place switch is refused to avoid abandoning biometric data and purge
jobs. Individual galleries remain responsible for activation and consent.

For an opted-in target, prepare checksum-pinned models before provisioning
and verify the uploaded objects before migration. Record a fingerprint of
the expected checksums, object keys, sizes, ETags and last modification times
in the Worker. Matching object inventories avoid repeat transfers. Changed
metadata requires verifying the bytes again. A changed immutable object or
a failed download stops publication. The showcase also prepares its demo
models before D1 migration.

## Entry points

On the supported Node releases, use `import.meta.main` for scripts that are
also imported by other commands or tests. A link or Windows junction can
give the command line and the module different path names. Comparing those
strings can silently skip a check or return success without running a child
process. A linked-checkout test verifies the child output and failure code.

## Verified output and live version

The selected profile is built once per workflow. Prepare its public Worker
settings before browser tests, digest both Vite output trees, and pass the
release ID as a GitHub step output. The publication step rechecks the bytes
and context, then uses the compiled module directly with Wrangler
`no_bundle`. D1, R2 and Vectorize identifiers, resource fingerprints and
secrets are supplied at publication. No generated Worker route is accepted.

The ID covers the commit, profile, exact host, instance, face capability,
run, attempt and artifact digest. Publish only this opaque ID in a static
marker excluded from the tree digest to avoid circularity. Verify the marker
separately before each publication. Compare its live HTTPS response and the
single active Cloudflare version's tag and message, then retain a receipt.
Cloudflare truncates `workers/message` at 100 bytes. Store the instance,
full commit and run attempt as `<instance> <commit> <run>.<attempt>` and
check the byte count before provisioning. The full SHA-256 stays in the
receipt and job summary. The opaque `workers/tag` binds that digest to the
target and run. On resume, PowerShell checks the exact message and compares
the active tag with the public HTTPS marker.
A local source archive without Git is identified by its artifact digest.
This proves release consistency, not trustworthiness of the fork or code.
