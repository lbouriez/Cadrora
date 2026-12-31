# Security and privacy boundaries

This guide summarizes engineering constraints; executable auth and authorization tests remain the final implementation evidence.

## Trust boundaries

- Browser input, page context, filenames, EXIF, cursors, and public query results are untrusted.
- Only the Worker accesses D1, R2, Vectorize, and secret bindings.
- Public SPA routing never implies API or media authorization.
- Protected media is streamed only after event-grant validation; object keys are derived from validated D1 records, never from a client-supplied storage key.
- Gallery grants use independent secure host cookies keyed by the canonical gallery ID, so separate galleries remain open concurrently. Resolve after slug lookup and require the signed ID and current D1 access version to match. A scoped cookie takes precedence over the legacy shared cookie even when invalid; legacy access remains accepted only when that gallery's scoped cookie is absent. See [ADR-051](../decisions/ADR-051-independent-gallery-grants.md).

## Fail-closed behavior

- No admin route exists without password or verified Cloudflare Access mode.
- The public demo account has a separate, signed `read-only` capability. A fail-closed exact route allowlist rejects all demo mutations and unknown future admin reads before provider access. The portfolio demo admits GET on the categories list, collections list and detail, and the four prepared image variants. Originals, exports and category or collection edits remain inaccessible.
- Missing secrets lock admin behavior and return a calm actionable error; they never open access.
- Missing sensitive-route rate-limit bindings reject login, unlock, and face-search POST requests before external provider work.
- Missing auth produces an empty auth context, followed by a route-level 401/403.
- Unknown content classification is private and not cached.
- Vectorize absence disables facial features without blocking core galleries.

## Renewing an owner session

The admin app uses one same-origin Web Lock for session refresh and logout. Each tab waits for the other tab’s response before sending a request with the shared HttpOnly cookie. Browsers without access to Web Locks confirm a 401 on the session read once after a short delay. The Worker must still verify every request. A confirmed refusal clears drafts and returns to login. A transport failure or temporary outage presents a retry action. Explicit logout clears drafts and cached owner queries. A later response from a previous session cannot restore its drafts.

## Sensitive data

Never commit, log, or expose passwords, secret hashes, session tokens, event credentials, raw vectors, selfies, face coordinates, private EXIF, or production binding identifiers. Request logs use request IDs and stable error codes, not sensitive payloads.

Facial embeddings are biometric data even though they are not images. Keep them event-scoped, versioned by model/generation, inaccessible to public APIs, and covered by an expiry and verifiable purge job.

## Release checks

- Exercise protected API and media URLs directly, including `workers.dev` and preview hosts.
- Verify invalid/expired Access JWTs and changed event `accessVersion` fail.
- Confirm admin and protected responses do not enter shared cache.
- Confirm API 404 and errors are JSON without stack traces.
- Confirm source-derived images contain none of the stripped EXIF fields.
- Confirm sensitive routes return JSON 429 after a deliberate test limit and that normal gallery browsing and imports remain unaffected.
- Sign in with the published demo identity and verify create, update, publish, import, upload, delete, and unknown admin routes all return `DEMO_READ_ONLY` without changing D1 or R2.
- The local [demo middleware tests](../../tests/unit/server/demoReadOnly.test.ts) exercise four portfolio reads, all nine portfolio write routes and additional GET requests outside the allowlist. The tests check for rejection before the route handler runs.
