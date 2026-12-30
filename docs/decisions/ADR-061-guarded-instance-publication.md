# ADR-061 · Guarded instance publication

Status: requested implementation, pending provider rehearsal and maintainer validation.
Extends ADR-006 and ADR-057 without changing gallery authorization.

## Exact hostname

The installed Wrangler 4.151.2 Custom Domain helper sets both overriding flags
for noninteractive publication. A preflight by itself cannot protect against
a concurrent change. No instance config gives Wrangler a route to manage.
The provisioner disables workers.dev and preview URLs and handles attachment
separately. It checks the active account zone, matching Worker Routes and the
exact Custom Domain before writes. An unbound name also requires clear DNS,
including possible wildcard web records. A bound name must already match the
intended service, zone and immutable domain ID throughout deployment.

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
