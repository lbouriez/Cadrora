# Whole-domain operations

For the operator who controls an entire DNS zone. A studio using only a new subdomain should follow the [single-host launch checks](../after-deployment.md#cloudflare-domain-checks) and leave the existing root, `www`, mail and zone-wide policies unchanged.

## Before a zone change

1. Record the current DNS authority, services, certificate coverage, DNSSEC chain, mail provider and a tested rollback plan. Compare the complete original record set with the proposed zone. Ask each service owner to approve changes to its own records.
2. Verify the intended hostname is free or bound to this exact Worker and that the linked D1, private R2 buckets and optional Vectorize index agree with the instance record. Never substitute an unrelated existing record or wildcard route. Allow certificate activation to finish.
3. Configure a `www` redirect only if the owner chose that canonical domain, controls both names and has confirmed the source has no other use. Check TLS for both names and verify that path and query are preserved. A permanent redirect can be cached by visitors.
4. Test HTTPS before changing HSTS. Assess all subdomains, including third-party mail and customer services, before considering a subdomain policy or preload. Review DNSSEC with the registrar. Validate the published DS chain after any change. A pending zone or certificate is a reason to stop.
5. Check effective protection rules in Cloudflare, including access exceptions. Test sign-in, Turnstile, protected gallery delivery and uploads before and after policy changes. Never publish allow-list addresses, secrets or account logs.
6. Check MX, SPF, DKIM and DMARC against the actual forwarding and sending providers. Send and receive a test message through the owner's chosen account when authorized. A no-mail policy is appropriate only for a confirmed mail-free domain. Recheck both private storage access paths and maintenance status.

Keep dated findings, operator approval and provider identifiers in the operator's private release record. The observations from 26 September 2026 are historical and cannot establish current state. See the [archived source revision](https://github.com/lbouriez/Cadrora/blob/05659f7c5addf1ca76a47825dcb89b6d797eaef7/docs/after-deployment.md#verified-domain-state-on-2026-09-26) for context.
