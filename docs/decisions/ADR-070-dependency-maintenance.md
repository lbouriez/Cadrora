# ADR-070 · Dependency maintenance for the December review

Date 2026-12-31. This extends [ADR-001](ADR-001-stack.md), [ADR-061](ADR-061-guarded-instance-publication.md) and [ADR-064](ADR-064-local-delivery-rehearsal.md).

## Scope

A registry review of the previous lockfile flagged direct and indirect packages. The application uses Hono for the Worker and its access middleware, React Router for browser routes and Zod for shared validation. Keep those interfaces and patch the three runtime packages within their current release lines. The separate development chain supplies the local server, Cloudflare packaging, isolated tests and lint checks.

## Decision

- Retain Vite 8 and the Cloudflare Vite plugin 1.x. Align Wrangler 4.176.1 and Miniflare 5.20261217.0 with the plugin. Keep deployment binding types separate from the local simulator.
- Use the same majors of ESLint, typescript-eslint and Vitest. Refresh compatible indirect packages, including the HTTP library used by jsdom. Pin `ws` 8.23.4 only under the Cloudflare plugin and Miniflare because both still request 8.23.1 exactly. Remove these scoped overrides when both parents select a patched release themselves and the full lockfile passes the registry check.
- Keep the existing Node support window and pin upgraded direct packages. Check installed versions and lockfile integrity metadata. npm can omit optional binaries for other operating systems, CPUs or C libraries and their private dependencies. Follow lockfile paths and permit absent helpers only when every known parent is excluded. Missing shared or unknown helpers remain errors.
- Provide Wrangler with a private JSON secrets file. Its dotenv expansion can change dollar-delimited verifiers. The release still grants access only to the deploying identity, excludes credentials from the public build, verifies the built Worker and keeps DNS operations separate.

## Tooling boundary

The npm substitutions affect packages resolved from the lockfile. They cannot rewrite code bundled into upstream tools. Wrangler 4.176.1 still carries bundled fragments labelled `ws` 8.23.1, `cross-spawn` 7.0.6, `semver` 7.8.5 and `minimatch` 10.2.5. The Vite plugin also bundles `semver` 7.8.5. The upstream releases inspected on this date (Wrangler 4.177.0 and plugin 2.2.3) still contain older fragments. These labels alone do not establish exposure. Keep development services local, run releases from trusted checkouts, and recheck the upstream distributions on the next upgrade.

## Verification

Compare all resolved copies and run a clean `npm ci`. Run `npm audit` and `npm audit --omit=dev` against the resulting lockfile. Run type checking, linting, unit, browser and integration tests, all three profile builds, and exercise Wrangler on a synthetic local instance in dry-run mode. Check the effective bundle, the local D1 and R2 adapters and restart of a restored studio. Repeat the [account qualification](../deployment-qualification.md) for a release to a real provider. A registry result describes only the checked versions at that date.
