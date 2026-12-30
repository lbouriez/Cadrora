# ADR-064 · Test complete deliveries on isolated local bindings

- Status: implementation for the requested delivery review, pending release validation
- Date: 2026-12-30

## Context

Mocking an API in the browser does not create its D1 row or R2 object. It cannot prove a document reload, the visibility of a second batch, or whether an existing visitor grant still works after the gallery closes. Running these tests against an existing studio would put real customers at risk.

## Decision

Declare Miniflare as a direct development dependency at the version already installed by the Cloudflare Vite plugin and pinned in the lockfile. The server and browser bundles gain no runtime dependency. A local integration test loads the compiled Studio assets and Worker, applies the actual migrations and exercises separate browser contexts. Use ephemeral secrets, generated photographs and local storage. Bind only to loopback, refuse outbound requests and stub only Turnstile at the provider boundary. Never grant the test user provider credentials.

The same isolation permits controlled load measurements. The counts and timings measure software behavior with synthetic images on one machine. They cannot establish provider quotas, human comprehension, real studio conversion or hardware-specific limits.

## Consequences

Keep the Miniflare version in sync with the build plugin. Revalidate the integration helper on Cloudflare tool upgrades. An account-based deployment rehearsal, device tests and a voluntary photographer pilot remain independent acceptance checks. No test deploys, sends messages, contacts real visitors or requests production DNS access.
