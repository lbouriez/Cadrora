# Mettre à jour Cadrora · Upgrade an existing site

| Votre installation / Installation | Guide |
| --- | --- |
| Copie GitHub publiée par l’assistant Windows / Guided GitHub fork | [Mise à jour du fork](#fork) |
| Publication depuis le PC ou instance isolée / Individually managed studio | [Instance avancée](#instance) |
| Exploitation de la vitrine officielle du projet / Project maintainers only | [Project release](technical/showcase-release.md) |

Les coordonnées, les textes enregistrés dans l’administration et les livraisons de photos se gèrent dans le navigateur. Ils sont enregistrés sur votre compte Cloudflare. Vous n’avez aucune commande de publication à lancer pour ces changements.

<a id="fork"></a>
## 1. Copie GitHub gérée par l’assistant

1. **Vérifiez la cible.** Dans `.cadrora/deployments/<installation>.json`, relevez le dépôt, la branche, le profil, le nom d’installation, le domaine et l’environnement. Si vous utilisez `photos.exemple.fr`, gardez le site principal, `www`, la zone DNS et le courrier en l’état. Arrêtez-vous si une autre configuration est proposée.
2. **Préparez un retour en arrière.** Notez la version du Worker et le commit actuellement servis. Conservez les fichiers privés d’installation, les clés séparément et une [sauvegarde vérifiée du studio](backup.md). Vérifiez la compatibilité de la base et les nouvelles migrations. Une ancienne version du Worker ne rétablit ni des photos supprimées ni une base modifiée.
3. **Travaillez sur une autre branche** qui ne publie aucun site. Pour changer votre identité, consultez `sites/<profil>/README.md`, puis limitez les modifications au profil et aux images publiques dont vous détenez les droits. Pour intégrer les nouveautés du projet, comparez votre fork avec le dépôt d’origine, importez les changements sur cette branche de travail et vérifiez les conflits, les fichiers supprimés, les procédures de publication et les dépendances. Une synchronisation directe de la branche publiée peut déclencher une mise en ligne.
4. **Testez**, puis relisez le diff. Les changements qui touchent l’accès, les données ou les domaines nécessitent un essai sur une instance de test indépendante. Respectez les règles et approbations du dépôt. Un envoi sur la branche configurée peut publier **tous les sites qui lui sont associés**.
5. **Suivez la publication.** Dans GitHub → Actions → **Publication des sites**, choisissez le commit et l’environnement du bon studio. Vérifiez les contrôles, la version du Worker et le domaine en HTTPS. Rechargez le site, les réglages de l’administration et une galerie protégée depuis un navigateur indépendant. Contrôlez le français, l’anglais et un téléchargement autorisé.
6. **En cas d’échec**, conservez le lien de l’exécution et la référence de version. Ne forcez pas la branche ou le domaine. Si l’installation initiale a été interrompue, reprenez le même assistant sous le même compte Windows, dans le même dossier et avec le même nom. Une branche qui a avancé exige de comparer les versions. Pour renouveler uniquement le jeton Cloudflare, synchronisez la branche actuelle et ajoutez `-ReplaceToken` à la commande initiale. [Parcours de maintenance](guided-windows-setup.md#stop-resume-and-diagnostics).

### Guided fork in English

Browser changes persist without a Git push. Check the exact repository, branch, profile, hostname and environment in the deployment descriptor. Preserve the private setup folder, provider recovery point, Worker version and a [tested backup](backup.md). Compare upstream changes on a branch with no deployment descriptors targeting it. Review workflow changes, migration compatibility and deletions. Test before merging into the published branch. A push can publish every site on that branch. Follow the run for this exact commit and environment, verify the live version, HTTPS, languages, protected media and retained owner settings. A dedicated subdomain needs no changes to the main website or mail records.

For an interrupted first run, resume the same setup with the same Windows identity, checkout and installation name. Keep branch protection in force. See [recovery and token maintenance](guided-windows-setup.md#stop-resume-and-diagnostics). Check the current branch before rotating a token.

<a id="instance"></a>
## 2. Instance avancée ou publication depuis le PC

Si votre installation a été pilotée avec `-PublishFromPC`, relancez l’assistant avec les mêmes options et la cible originale. Cette option effectue une publication Cloudflare réelle. Si vous gérez l’instance manuellement, suivez la procédure ci-dessous. La commande générique de la vitrine ne sélectionne aucun studio.

Use this path for a studio provisioned with `deploy:instance`. Keep its original account, profile, instance, hostname, bindings, administrator verifier and pepper. Preserve its optional face-search setting and all existing private files. Compare the [permission table](deployment-advanced.md#cloudflare-permissions) with the operations required for this release. Keep secrets in the private environment. Stop if a binding cannot be identified or if the domain changed.

For an already deployed studio, inspect the existing configuration under the correct profile. The following example uses the built-in Studio profile. Substitute all three public values with the original ones. The inspect command verifies the attached instance and writes a local configuration. It does not deploy.

```powershell
$env:CADRORA_SITE = 'studio'
node scripts/instances/inspect.mjs --instance luna --hostname photos.example.org --confirm
```

After a [verified backup and recovery exercise](backup.md), review pending migrations and the release's [isolated instance procedure](deployment-advanced.md#additional-isolated-domain-or-subdomain). Confirm successful tests on separate resources. **The following command writes to Cloudflare**, applies migrations and deploys the selected studio. Use it only for the matching manually managed instance.

```powershell
npm run deploy:instance -- --instance luna --hostname photos.example.org --confirm
```

Check the deployed release and HTTPS on the intended hostname only. Verify public pages, admin, a private gallery and any opted-in portrait index. Stop and preserve release evidence if verification fails. Only revert to an earlier Worker when the current D1 schema, credentials and object keys remain compatible. Review provider recovery options separately.

## Technical checks for both studio paths

Run these in a separate checkout with the target dependencies. For an individual profile, choose its settings for the build. The unit suite uses Cadrora defaults.

```powershell
npm ci
npm run check
npm run test
npm run build
```

Migrations in `migrations/` are ordered forward changes. Never reuse a filename. Review `054` for optional session links, `057` for interrupted import counters and cleanup, and `058` for dated hand-offs. Confirm that old galleries with a time limit have the intended end date. The new access rule takes effect from the original session start. An already elapsed gallery stops serving new reads once upgraded. Review those dates before the release.

Migrations `009_gallery_deletion.sql`, `010_site_languages.sql`, and `011_owner_quotas.sql` added deletion fencing/jobs, the enabled-language list, and nullable owner self-limits. Deploy them before code that reads `events.deleting_at`, `site_settings.enabled_languages`, or the retained storage/face limit columns; the checked-in release script does this automatically. Existing sites start with both French and English enabled and use the deployment storage/face ceilings until an owner saves lower limits. [ADR-017](decisions/ADR-017-remove-gallery-count-limit.md) removes the gallery-count setting and enforcement. Deploy `021_remove_gallery_limit.sql` only after the updated Worker is live; it drops the former D1 gallery-limit column.

Migration `013_original_media.sql` snapshots original-file retention per import and rebuilds the `photo_variants` table to permit unchanged PNG originals. Rehearse it against a backed-up preview D1 database before production; it copies existing variant rows and does not create originals for past imports. After upgrading, verify one new original-enabled import, one generated-copy fallback, cover selection, and original/download denial when the respective gallery settings are off. Retained originals increase R2 storage and may contain source metadata.

Migration `014_original_cleanup.sql` adds a durable `delete_gallery_originals` maintenance kind without removing existing jobs. After upgrade, disable original delivery on a test gallery, confirm the admin warning reports its remaining originals, queue cleanup, wait at least five minutes and run scheduled maintenance, then verify only its `original` R2 objects and D1 variant rows disappear. Generated downloads must continue working. Do not deploy this Worker before both migrations have been applied to the target D1 database.

Migration `015_private_gallery_favorites.sql` adds the shared `photos.liked` flag, defaulting existing photos to false. Apply it before the Worker that lists or updates private-gallery hearts. After upgrade, unlock a protected gallery, mark a photo in the mosaic, confirm the viewer and a second authorized browser see the same state, clear it, and verify a public gallery shows no heart or writable favorite route.

Migration `016_favorite_photo_replacement.sql` adds the independent private-gallery retouch-selection flag, replacement import tracking, and retryable old-media cleanup kind. Apply it before deploying the new Worker. Existing hearts stay unchanged; all existing photos start with no retouch request. After upgrade, check that a private gallery heart and check mark can be changed separately, the admin **Client photo choices** screen shows separate **To retouch** and **Favorites** lists, and a read-only demo cannot download or replace. Rehearse replacing a selected photo with an edited version of the same image: its link and choices must remain, the owner download must return the new best-quality file, and the old R2 keys should disappear after maintenance. Replacements keep existing face-search references, so do not substitute a different subject without planning re-indexing.

## Dependency changes

The stack is locked by `package-lock.json`. Use `npm ci` for reproducible validation. New or replacement dependencies require a same-change ADR under `docs/decisions/`, plus `npm run check`, `npm run test`, and `npm run build`. Do not use a package-manager `latest` result as production compatibility proof.

Pay special attention to Worker compatibility, browser WASM assets, Cloudflare binding types, and TypeScript strictness. The face model artifacts are separately pinned by checksum in `scripts/models/manifest.json`; a package upgrade does not authorize changing a model.
