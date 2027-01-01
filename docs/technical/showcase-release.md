# Cadrora project showcase release

This runbook is for the maintainers of the Cadrora project website. A photographer updating a fork or a managed instance should use the [studio upgrade guide](../upgrading.md). The generic release entry points restrict the profile to `cadrora`. They cannot select a studio from its descriptor.

1. Verify the project account and profile, environment-specific D1 and R2 bindings, optional model/index bindings, hostname routes, Turnstile, deployment authority, last known good release and provider restore point. Check the proposed D1 migrations against the current database. Record the exact commit and compatibility of the preceding Worker. There is no automatic rollback.
2. Use a clean checkout, `npm ci`, `npm run check`, `npm run test` and `npm run build`. Review [deployment details](../deployment-advanced.md) and [schema contracts](contracts.md). For the showcase, seed data is opt-in. Existing owner settings stay authoritative. For a demo build, run `npm run test:showcase -- --built` on the packaged output.
3. Verify the distinct preview resources and secrets before running `npm run release:deploy -- --env preview --confirm`. This builds, applies remote migrations and publishes the selected environment. Exercise the demo login, read-only restrictions, gallery, contact, language, media and opt-in portrait paths. Stop on any target mismatch.
4. After approval, use the project's production entry point `npm run deploy` or the explicit `npm run release:deploy -- --production --confirm` once. Both target **live project production** and include remote migration. Do not invoke both. Standalone project migrations use `release:migrate` with the same explicit target and confirmation only when the migration plan calls for a separate operation.
5. Verify HTTPS and the active version, compare branding, canonical URLs, locale and sitemap, and record the result. Check the [bundled reading guides](public-website.md#publishing-the-guides) anonymously in both languages on each published domain. If a failure occurs, prevent further releases. Check migrations and data compatibility before any Worker rollback. Use an independently rehearsed provider recovery plan for data recovery.

## Release and build number

Run `npm run version:show` from a full Git checkout to inspect the version for a fresh build. The Cadrora and Atelier Giulia footers display `vYY.MM.N-build`. For example, a revision with 535 reachable commits built in January 2027 displays `v27.01.1-585` on the first release of the month.

- The build clock supplies the UTC year and month. Each month starts at `.1`. The counter in [release-version.json](../../release-version.json) applies only to its own month. A normal build leaves that file untouched.
- To publish another numbered release in the same month, run `npm run version:bump` and commit the updated file. The optional month guard, as in `npm run version:bump -- 27.01`, rejects other UTC months. The first explicit bump advances to `.2` even if the file still refers to an earlier month.
- The build ID is `git rev-list --count HEAD` plus 50, including merged history. A retry of the same commit keeps the same ID. Independent builds on opposite sides of a UTC month boundary can have different release prefixes.

GitHub publication checks out the full history. Workers Builds completes a shallow checkout at its exact revision before counting. For a local shallow clone, run `git fetch --unshallow` first. Versioned builds fail if the history cannot be verified.

Compare `dist/build-info.json` with the footer and the HTML generator tag after building. This local file records the commit, branch, commit date and UTC build time outside the published asset directory. The public number is independent of the installation's opaque deployment receipt. Preview keeps the identifier compiled into the assets.

## Publishing the 500-photo gallery

Only the opt-in showcase release with `CADRORA_SEED_DEMO=true` seeds `/e/parcs-500`. Check `CLOUDFLARE_ACCOUNT_ID` and the existing deployment token’s R2 list and write access to the selected media bucket. A local release can use a single-account Wrangler session. Reserve about 94 MB of R2 storage and 1,500 object writes on the first publication. The upload is paced at one start per 300 ms with four simultaneous requests at most. Allow at least eight extra minutes for the first build. Subsequent runs compare R2 sizes with the published inventory. A partial upload can be resumed by rerunning the release on the same revision. Investigate any size or checksum conflict before proceeding.

Use `npm run test:parks` for the local browser exercise. After release check the French and English home links, the 500-photo count, the first and last pages, the opening of a photo and its credits link. The profile’s home teaser ships separately. Studio deployments never seed the parks gallery. The [catalog and credits](../../demo/seed/parks/CREDITS.md) stay in the repository.
