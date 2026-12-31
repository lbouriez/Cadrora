# Operations runbook

Use this runbook for a deployed Cadrora Worker. The owner Maintenance workspace includes scheduled-run evidence, job status, structured application history and an on-demand media inventory; it has no automatic alerts. Remote D1 migrations are available only through the explicit release scripts; do not turn an uncertain provider operation into a claimed success.

## Before changing production

1. Record the target hostname, Worker version, intended D1/R2 resources, and change owner in the protected operator record.
2. Run `npm run check`, `npm run test`, and `npm run build` from the exact source revision. Rehearse a schema change on an isolated copy before production. Use the [instance upgrade path](upgrading.md#before-update) for every photographer’s site, including subdomains.
3. Confirm `/` and `/contact` remain public static routes and do not depend on login or the gallery API.
4. Verify custom hostname, preview hostname, and `workers.dev` behavior separately for admin and protected media.
5. Never put secrets, cookies, raw embeddings, selfies, private EXIF, or event passwords into change notes.

### Official Cadrora showcase only

The Cadrora operator can rehearse migrations with `npm run release:migrate -- --env preview --confirm` on the showcase preview resources. See the [showcase release instructions](deployment-advanced.md#deployment-and-release-checks). A studio uses its own instance, hostname and database.

## Monitor the deployed site

Classified Worker 5xx errors, maintenance failures and scheduled-run outcomes are recorded in D1 under a 90-day retention policy. An owner can open **Admin → Maintenance → Application logs** (`/admin/maintenance?section=logs`); read-only demo access is denied. The old `/admin/diagnostics` link redirects here. Each error row contains a timestamp, request ID, HTTP method, route family, code, and category. Raw paths, exception messages, stacks, headers, and payloads are omitted because provider messages can contain private object keys or payload fragments. A D1 outage can also prevent this history from being written. Use the request ID and safe API code for triage; do not copy raw provider exceptions into tickets.

The **Media checks** section offers owner-triggered R2 inventory scans for gallery, service, and portfolio images. Each click reads at most 100 objects from one prefix and compares objects older than 15 minutes with the corresponding D1 variant table. Continue with **Scan next 100** until the scope is complete; an early page with no findings does not certify the whole bucket. The page also reports pending, running, and failed deletion jobs. An untracked object may be an in-flight operation or a deletion awaiting maintenance; compare its upload time, related job, and D1 state before acting. The scan is read-only and never deletes an R2 object without a D1-derived cleanup record. It does not prove that every D1 row has a corresponding R2 object or that Vectorize has no orphan vectors.

`npm run build` removes the Cloudflare Vite plugin's local `.dev.vars`/`.env` preview copies from the generated Worker/client output after compilation. The source files remain local and git-ignored; production secrets are supplied through Cloudflare bindings and the release script's temporary secrets file. Before archiving or uploading a build, verify that no development-variable file remains under `dist/cadrora` or `dist/client`. Do not treat a successful local build as evidence that production secrets are configured.

## Routine checks

| Area | What to verify | Current evidence boundary |
| --- | --- | --- |
| Public site | `/`, `/galleries`, and `/contact` render with public build-time content or a clear unconfigured state | Covered locally by Playwright; still verify the deployed hostname. |
| API routing | An unknown `/api/*` path returns JSON with request ID, not index HTML | `app.notFound` implements this. |
| Admin | `/admin` remains protected on every hostname; state-changing admin calls reject a mismatched/missing Origin | The SPA mounts login, dashboard, and import routes; verify live behavior on every hostname. |
| Gallery | Draft is 404; protected metadata/media reject missing or stale grants | Test the exact deployed event/version. |
| Cache | Admin `no-store`; unknown/protected content private; untimed public display media revalidated after 60 s, timed media and downloads private with no storage | Inspect actual response headers. |
| Models | Only the two allowlisted `/models/v1/...` paths return immutable objects | Model objects and Vectorize binding need independent deployment confirmation. |
| Abuse limits | Login/unlock and face-search POSTs have distinct Worker binding counters; the zone WAF rule catches larger floods | Confirm both bindings and the WAF rule on each deployed site. The current zone rules block after 30 matching requests per IP in 10 seconds for 10 seconds. Check 429 volume and legitimate shared-network use. |

## Maintenance jobs

Photo deletion, gallery deletion, and face purge write a `maintenance_jobs` record after D1 access changes. A lost face-index lease also writes a targeted `delete_face_vector` compensation job when its immediate provider rollback fails. `MaintenanceRunner` defaults to up to 10 jobs per direct invocation and retries provider failures with exponential delay up to one hour. Ordinary jobs are retained as `failed` on the fifth failure for operator attention; `delete_gallery` remains pending and inaccessible while it retries, so gallery-owned provider data is not silently stranded. A `running` job has a 15-minute lease based on `updated_at`; a later scheduled invocation may reclaim it after an isolate termination. Provider deletes and completion writes must therefore remain idempotent.

[Photo deletion recovery](decisions/ADR-080-verified-photo-cleanup.md) keeps the fifth failure visible. After the retry time, maintenance checks the photo and gallery before claiming it again. When a whole-gallery deletion takes over, maintenance checks its completed record and the absence of remaining references before closing the photo task. Check **Maintenance → Background jobs** and the application logs. Refresh reads the status. Keep all jobs and D1 references intact while resolving a failed cleanup. A backup waits for this check.

The checked-in Worker has a Cron Trigger every 15 minutes. Its scheduled handler calls `enqueueExpiredFacePurges` and then `runMaintenance(bindings, 25)`. The Maintenance overview records each invocation and its outcome; Background jobs shows individual recorded states. A successful invocation can include retrying/failed jobs, so inspect both. Missing or stale run history is unknown and does not prove the deployed trigger is active. Confirm trigger delivery and job completion before promising R2/Vectorize cleanup, storage reclamation, or final physical deletion.

The same scheduled handler purges application-log and run-history rows older than 90 days, at most 1,000 per table per invocation. Log queries hide expired entries immediately; physical cleanup can lag after an outage or large backlog. Maintenance-job records are not age-deleted. Apply migration 046 and confirm actual scheduled executions before relying on this policy. See [the maintenance guide](technical/maintenance.md) for extension points and logging boundaries.

Inspect the queue only with approved, least-privilege D1 access. Preserve job ID, state, attempts, and request IDs; do not hand-edit rows or delete media keys as an unrecorded workaround. A repaired runner must be tested against an isolated environment before retrying production jobs.

### Gallery removal verification

1. Confirm the gallery stopped responding publicly immediately after title confirmation.
2. Wait at least for the five-minute quiescence window and one 15-minute Cron cycle.
3. With approved D1 access, verify the `delete_gallery` job reached `completed` and the gallery row no longer exists.
4. Do not infer R2 or Vectorize cleanup from the missing public page alone. Investigate provider errors through the job's safe `last_error` value without copying private object keys or vectors into tickets.
5. Never remove the shared `MODELS_BUCKET` objects as part of gallery cleanup.

## Incident handling

### Protected content appears accessible

Treat as a security incident. Capture only URL, timestamp, hostname, response status/headers, and request ID. Do not download or redistribute the asset. Check whether the event is public, whether its revision/access version changed, and whether the route was reached through an unexpected hostname. Disable public exposure through the authenticated event path when available, then follow [`SECURITY.md`](../SECURITY.md).

### Admin sign-in or protected-gallery unlock fails

Check the configured auth mode, presence of required secret/bindings, correct Turnstile hostname configuration, and `Origin` behavior. Password mode requires a matching versioned `ADMIN_SECRET_HASH` and `AUTH_PEPPER`; protected-event credentials use the same pepper under a separate HMAC domain. Cloudflare Access mode requires a valid assertion, issuer, and audience. Record only the request ID and safe API code: `TURNSTILE_FAILED` means a challenge was rejected, `TURNSTILE_UNAVAILABLE` means verification could not be performed, and `EVENT_PASSWORD_UNAVAILABLE` or `EVENT_GRANT_UNAVAILABLE` means the Worker failed closed around event credential/grant handling. Do not share a password, pepper, Turnstile token/secret, stored verifier, or session cookie.

### Import fails or stops

Preserve the browser journal and import ID. Check application limits, browser decode/encoding support, checksum/MIME metadata, and network availability. Reuse the same IDs and chunk order for a supported retry. Do not create arbitrary duplicate photo IDs.

### Face search unavailable

Leave galleries available. Check feature binding/configuration, model-object integrity, cursor-signing material, event enablement/expiry, and real browser support. Never request a visitor’s selfie for remote debugging.

## Backup, restore, and rollback status

Use the [studio backup and isolated recovery procedure](backup.md) before a release. The publication workflow verifies the tested artifact, commit and live Worker. Operators remain responsible for scheduling, protected key escrow and provider-side rollback. Before production use, establish provider-account backup, retention, tested restore, deploy rollback, and change-approval procedures. Do not represent local `npm run setup` as a remote backup or migration rollback.
