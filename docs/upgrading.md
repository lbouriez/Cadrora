# Mettre à jour Cadrora · Upgrade an existing site

**Avant de commencer**, terminez les envois et conservez une copie des modifications non enregistrées. Suivez la ligne du tableau qui correspond à votre installation.

**Before you start**, finish any uploads and keep a copy of unsaved edits. Use the row that matches your installation.

| Votre installation / Installation | Guide |
| --- | --- |
| Copie GitHub publiée par l’assistant Windows / Guided GitHub fork | [Mise à jour du fork](#fork) |
| Publication depuis le PC ou instance isolée / Individually managed studio | [Instance avancée](#instance) |
| Exploitation de la vitrine officielle du projet / Project maintainers only | [Project release](technical/showcase-release.md) |

Les coordonnées, les textes enregistrés dans l’administration et les livraisons de photos se gèrent dans le navigateur. Ils sont enregistrés sur votre compte Cloudflare. Vous n’avez aucune commande de publication à lancer pour ces changements.

<a id="before-update"></a>
## Avant de publier · Before publishing

**Base D1 existante.** Conservez d’abord une [sauvegarde vérifiée](backup.md), la version du Worker et les secrets séparément. Les publications automatiques appliquent les migrations **avant** de remplacer le Worker. Elles s’arrêtent si `site_settings` contient encore `owner_gallery_limit` ou si `021_remove_gallery_limit.sql` manque dans `d1_migrations`. Cette migration supprime une colonne que peut encore lire une ancienne version du site.

- Pour un site antérieur à la migration 021, demandez à la personne qui l’exploite de tester une version intermédiaire sur une copie isolée. Ce Worker doit fonctionner avant et après la suppression de la colonne et ne plus la lire. Vérifiez qu’il est effectivement en service avant d’appliquer la migration 021. Vérifiez ensuite le schéma et l’historique avant de reprendre la publication normale.
- Si le schéma et l’historique se contredisent, arrêtez la mise à jour et faites vérifier la base. N’ajoutez jamais de ligne fictive dans l’historique. Seule une nouvelle installation avec une base vide et sans Worker en service peut appliquer toutes les migrations d’un coup.

**Galeries déjà livrées.** Avant de publier cette version, vérifiez la date de séance et la durée d’accès des galeries que vos clients utilisent encore. Chaque jour représente 24 heures à partir du début de la séance. La mise à jour ferme les accès dont l’échéance est passée, y compris pour un visiteur déjà connecté. Elle conserve les photos. Prolonger la durée peut rouvrir une galerie encore publiée. Pour garder une galerie fermée, [mettez-la hors ligne](livraison-privee.md#arrêter-la-diffusion-et-choisir-quoi-conserver).

**Envois et retouches.** Suspendez les imports jusqu’à la vérification du nouveau Worker. Les migrations 057 et 059 programment le nettoyage des fichiers inachevés des lots annulés. La migration 059 protège aussi les annulations tardives et remet les retouches publiées par erreur en attente de votre choix. Si la publication s’interrompt, reprenez-la normalement sans rejouer les migrations enregistrées. Vérifiez la maintenance, les couvertures et les retouches en attente avant de rouvrir les imports. Si l’export est bloqué, suivez la [procédure de sauvegarde](backup.md) avant de poursuivre.

**Accueil et séances.** Une fois la mise à jour terminée, rechargez les écrans de gestion avant de modifier une séance ou une collection. Si une autre personne a changé le même champ, relisez les deux versions avant de choisir. Vérifiez le cadrage sur téléphone, les textes de Contact et les boutons dans chaque langue. Après avoir réordonné les forfaits, ouvrez un lien enregistré et confirmez le nom dans Contact et dans l’objet du courriel. Un ancien lien numérique demande de préciser le forfait.

**Profil personnalisé issu de Studio.** L’assistant conserve les cinq fichiers du profil à la reprise. Deux générations ont utilisé `studio-v1`. Les nouvelles copies portent `studio-v2`. Dans une copie de travail de confiance avec les dépendances installées, lancez `npm run profile:review -- mon-studio` en remplaçant `mon-studio` par votre identifiant. Le rapport local charge votre module de profil et compare la composition réelle, les boutons, les textes français et anglais et les images au [modèle Studio](../sites/studio/). Il ne consulte ni votre compte ni les réglages enregistrés dans l’administration.

Choisissez une commande proposée à la fin du rapport. Avec `--keep`, vous conservez le dessin actuel. Avec `--layout`, vous adoptez la présentation Studio en gardant vos rubriques et leur ordre. Avec `--with-work`, vous ajoutez aussi les collections publiées avec photos avant ces rubriques. Les deux dernières options demandent le code affiché lors de la comparaison. Si un fichier a changé, relancez le rapport. Une composition trop personnalisée nécessite une intégration manuelle.

Seule la composition de `site.ts` peut changer. Les boutons par défaut et les liens de Studio s’adaptent au contenu disponible. Vérifiez dans les deux langues les boutons enregistrés, les séances, le titre et le cadrage mobile. Les anciennes installations conservent leurs séances, y compris les huit exemples si tous étaient visibles. Un nouveau Studio en affiche trois sur l’accueil. Réglez votre sélection dans **Séances**. Relisez `git diff`, puis compilez et testez votre profil avant la publication.

Si `profile.json` déclare `deployment.initialSettingsSql`, chaque publication du studio exécute automatiquement `initial-settings.sql` après les migrations D1. Ne le lancez pas à la main sur le site en service. Avant de publier, relisez les conditions `WHERE` de votre copie et vérifiez sur une restauration isolée que les réglages existants restent intacts après deux exécutions. Sans fichier déclaré, la publication laisse le nom et la langue d’un site déjà en ligne inchangés. Modifiez-les dans **Réglages du site**.

**Existing D1.** Keep a [verified backup](backup.md), the current Worker version and separate copies of the secrets. Automated releases migrate D1 **before** replacing the Worker. The assistant, studio and showcase releases and `release:migrate` stop if `site_settings.owner_gallery_limit` still exists or `d1_migrations` lacks `021_remove_gallery_limit.sql`. See [ADR-017](decisions/ADR-017-remove-gallery-count-limit.md).

- For a site predating migration 021, first rehearse an intermediate Worker on isolated resources. It must work with both schemas and no longer depend on that column. Verify that this compatible Worker is live before applying 021. Check both the schema and the migration history before resuming normal releases.
- If the schema and history disagree, stop and have the database reviewed. Never fabricate a migration record. A fresh installation with an empty database and no live Worker can apply the full sequence.

**Previously delivered galleries.** Check the session dates and access periods of galleries still in use before releasing this version. Each day means 24 hours from the start of the session. The upgrade closes expired galleries to new requests, even for guests with an existing session. It keeps the photos. Extending the period can reopen a still-published gallery. [Take it offline](admin-guide.md) to keep it closed.

**Imports and edits.** Pause imports until the new Worker is verified. Migrations 057 and 059 schedule cleanup of unfinished photos in cancelled batches. Migration 059 also handles late cancellations and returns accidentally published edits to owner review. Resume an interrupted release normally without replaying recorded migrations. Check maintenance, covers and pending edits before restarting imports. If export is blocked, follow the [recovery procedure](backup.md#english) first.

**Home and sessions.** After upgrading, reload the admin pages before editing a session or a collection. When another person has changed the same field, review both versions before choosing which one to save. Check phone crops, Contact wording and buttons in each language. After reordering packages, open a saved link and check the name on Contact and in the email subject. Older links with a numeric position prompt visitors to specify the package.

**Custom Studio profiles.** Resuming setup preserves all five profile files. Two generations shared `studio-v1`. New copies use `studio-v2`. In a trusted checkout with dependencies installed, run `npm run profile:review -- my-studio` with your own profile ID. The local report loads your profile module and compares the actual layout, buttons, French and English copy and images with the [Studio template](../sites/studio/). It does not access your account or saved admin settings.

Choose a command from the report. Use `--keep` for your current design, `--layout` to adopt Studio while retaining your sections and their order, or `--with-work` to also show published collections with photos before those sections. The latter two commands include the review code. Run the comparison again if a file changed. Custom composition code may require manual review.

Only the composition in `site.ts` can change. Studio adapts default buttons and links to the available content. Verify saved buttons, sessions, title and phone framing in both languages. Existing installations keep their sessions, including all eight examples if previously visible. A new Studio features three sessions on Home. Adjust your selection under **Sessions**. Review `git diff`, build and test your profile before release.

If `profile.json` declares `deployment.initialSettingsSql`, every studio release automatically runs `initial-settings.sql` after D1 migrations. Do not run it manually on the live site. Before publishing, review the `WHERE` conditions in your copy and test two runs against an isolated restore to check that existing settings survive. Without a declared file, releases leave an existing site's name and language unchanged. Edit them under **Site settings**.

<a id="fork"></a>
## 1. Copie GitHub gérée par l’assistant

Après le [contrôle de la base et du profil](#before-update), procédez en six étapes.

1. **Vérifiez la cible.** Dans `.cadrora/deployments/<installation>.json`, relevez le dépôt, la branche, le profil, le nom d’installation, le domaine et l’environnement. Si vous utilisez `photos.exemple.fr`, gardez le site principal, `www`, la zone DNS et le courrier en l’état. Arrêtez-vous si une autre configuration est proposée.
2. **Préparez un retour en arrière.** Notez la version du Worker et le commit actuellement servis. Conservez les fichiers privés d’installation, les clés séparément et une [sauvegarde vérifiée du studio](backup.md). Vérifiez la compatibilité de la base et les nouvelles migrations. Une ancienne version du Worker ne rétablit ni des photos supprimées ni une base modifiée.
3. **Travaillez sur une autre branche** qui ne publie aucun site. Pour changer votre identité, consultez `sites/<profil>/README.md`, puis limitez les modifications au profil et aux images publiques dont vous détenez les droits. Pour intégrer les nouveautés du projet, comparez votre fork avec le dépôt d’origine, importez les changements sur cette branche de travail et vérifiez les conflits, les fichiers supprimés, les procédures de publication et les dépendances. Une synchronisation directe de la branche publiée peut déclencher une mise en ligne.
4. **Testez puis fusionnez.** Relisez les modifications. Les changements qui touchent l’accès, les données ou les domaines nécessitent un essai sur une instance de test indépendante. Un envoi sur la branche configurée peut publier **tous les sites qui lui sont associés**. Obtenez les approbations requises par le dépôt, puis fusionnez les modifications dans la branche de publication indiquée par le descripteur de l’étape 1.
5. **Suivez la publication.** Dans GitHub → Actions → **Publication des sites**, choisissez le commit et l’environnement du bon studio. Vérifiez les contrôles, la version du Worker et le domaine en HTTPS. Rechargez le site, les réglages de l’administration et une galerie protégée depuis un navigateur indépendant. Contrôlez le français, l’anglais et un téléchargement autorisé.
6. **En cas d’échec**, conservez le lien de l’exécution et la référence de version. Ne forcez pas la branche ou le domaine. Si l’installation initiale a été interrompue, reprenez le même assistant sous le même compte Windows, dans le même dossier et avec le même nom. Une branche qui a avancé exige de comparer les versions.

**Renouveler le jeton Cloudflare.** Synchronisez la branche actuelle et rouvrez **Install Cadrora.cmd**. Dans **Options de l’installation**, cochez **Remplacer le jeton API Cloudflare enregistré**. Choisissez **Commencer ou reprendre**. En console, l’option correspondante est `-ReplaceToken`. Gardez les fichiers privés d’origine et le même compte Windows. Lors de la première mise à jour d’une ancienne installation, l’assistant vérifie les clés enregistrées et leurs dates dans GitHub avant de demander le nouveau jeton. Un ancien jeton expiré suffit pour ce contrôle. Si une valeur diffère ou manque, vérifiez le dossier de sauvegarde et l’environnement GitHub. L’assistant ne réactive pas une publication désactivée. [Parcours de maintenance](guided-windows-setup.md#stop-resume-and-diagnostics).

### Guided fork in English

[Check the existing database and profile first](#before-update). Browser changes persist without a Git push. Check the exact repository, branch, profile, hostname and environment in the deployment descriptor. Preserve the private setup folder, provider recovery point, Worker version and a [tested backup](backup.md). Compare upstream changes on a branch with no deployment descriptors targeting it. Review workflow changes, migration compatibility and deletions. Test the changes. A push to the publication branch can publish every site on that branch. Obtain the approvals required by the repository, then merge the reviewed changes into the publication branch named in the deployment descriptor. Follow the run for this exact commit and environment, verify the live version, HTTPS, languages, protected media and retained owner settings. A dedicated subdomain needs no changes to the main website or mail records.

For an interrupted first run, resume the same setup with the same Windows identity, checkout and installation name. Keep branch protection in force. Synchronize the current branch and reopen **Install Cadrora.cmd**. Under **Installation options**, choose **Replace the saved Cloudflare API token**, then **Start or resume**. The equivalent console option is `-ReplaceToken`. Keep the original private setup files even if the old Cloudflare token has expired. See [recovery and token maintenance](guided-windows-setup.md#stop-resume-and-diagnostics).

<a id="instance"></a>
## 2. Instance avancée ou publication depuis le PC

[Vérifiez d’abord la base et le profil](#before-update). Si votre installation a été pilotée avec `-PublishFromPC`, relancez l’assistant avec les mêmes options et la cible originale. Cette option effectue une publication Cloudflare réelle. Si vous gérez l’instance manuellement, suivez la procédure ci-dessous. La commande générique de la vitrine ne sélectionne aucun studio.

[Check D1 and your profile before updating](#before-update). For `-PublishFromPC`, run the same assistant on the same computer with your original target and options. It publishes directly to Cloudflare. Use the commands below for a studio provisioned with `deploy:instance`. Keep its original account, profile, instance, hostname, bindings, administrator verifier and pepper. Preserve its optional face-search setting and all existing private files. Compare the [permission table](deployment-advanced.md#cloudflare-permissions) with the operations required for this release. Keep secrets in the private environment. Stop if a binding cannot be identified or if the domain changed.

For an already deployed studio, use only the [isolated instance commands](deployment-advanced.md#additional-isolated-domain-or-subdomain). Generic preview and production commands belong to the official Cadrora showcase. Inspect your existing configuration under the correct profile. The following example uses the built-in Studio profile. Substitute all three public values with the original ones. The inspect command verifies the attached instance and writes a local configuration. It does not deploy.

```powershell
$env:CADRORA_SITE = 'studio'
node scripts/instances/inspect.mjs --instance luna --hostname photos.example.org --confirm
```

After a [verified backup and recovery exercise](backup.md), review pending migrations and the release's [isolated instance procedure](deployment-advanced.md#additional-isolated-domain-or-subdomain). Confirm successful tests on separate resources. **The following command writes to Cloudflare**, applies migrations and deploys the selected studio. Use it only for the matching manually managed instance.

```powershell
$env:CADRORA_SITE = 'studio'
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

Migrations in `migrations/` are ordered forward changes. Never reuse a filename. Review `054` for optional session links, `057` for interrupted import counters and cleanup, `058` for dated hand-offs and [`059`](decisions/ADR-075-legacy-gallery-delivery.md) for earlier deliveries. Confirm that old galleries with a time limit have the intended end date. The new access rule takes effect from the original session start. An already elapsed gallery stops serving new reads once upgraded. Review those dates before the release.

### Mixed-version rehearsal

**Versions différentes.** Sauvegarder la base et faire l’essai sur une copie. Après un changement de cadrage mobile, vérifier les deux langues de l’accueil et les réponses de `/api/v1/site` et `/api/v1/admin/site`. La migration 061 conserve le texte au format historique et range les options dans des colonnes distinctes. Conserver ces colonnes au retour sur une version antérieure. Suspendre les écritures tant que cette version reste en service. Recharger les anciens onglets de gestion avant de modifier une séance ou une collection.

**Mixed versions.** Back up the database and test the previous Worker on a copy after the first new edits. Migration 061 keeps the legacy introduction JSON readable and stores its phone crop and demo destinations separately. Verify both `/api/v1/site` and the owner-only `/api/v1/admin/site` with and without `X-Cadrora-Format: 2`, then inspect the public Home in both languages. Keep all new columns on rollback. Pause editing while running the older code. Reinstall a compatible Worker before resuming changes. An old editor can no longer save an unversioned collection or session to the current Worker. See [mixed-version behavior](decisions/ADR-077-compatible-read-models.md).

Use an isolated copy with separate storage. Compare counts and read the result in a fresh visitor session. The numbers below refer to the filenames present in the release. Gaps between them require no manual SQL.

| Change | Before reopening writes |
| --- | --- |
| [059 · Earlier deliveries](decisions/ADR-075-legacy-gallery-delivery.md) | Compare published photo counts with the guest gallery. Check pending edits, removed covers and scheduled cleanup. Rehearse a backup and a restore after the cleanup finishes. |
| [060 · Draft versions](decisions/ADR-074-catalog-edit-revisions.md) | Withdraw a collection in a second tab while editing its description in the first. Save the draft. The public collection and its media must stay unavailable. Check both translations. |
| [061 · Home options](decisions/ADR-077-compatible-read-models.md) | Edit only the phone crop. Verify the previous reader and check that translating a button preserves its destination. |
| [062 · Face index generations](decisions/ADR-078-portrait-generation.md) | Pause indexing during the upgrade. Check purge progress and owner status with the current Worker before starting a new scan. |
| [063 · Media reservations](decisions/ADR-079-import-capacity.md) | Pause uploads until this Worker is active. On the isolated copy, check available space and the cleanup of an interrupted upload before retrying. |
| [065 and 066 · Editable presentation](decisions/ADR-088-editable-mobile-framing-and-contact.md) | Compare Home, Contact and session pricing in both languages. Only the matching existing Atelier installation receives the targeted edits. Check that changed owner values and newer photos retain their settings. |
| [069 · Session links](decisions/ADR-086-session-links.md) | Open a saved session link in both languages. Reorder the packages and check Contact and the email subject. A removed package or an old numeric link must never select a different package. |

If a release stops after the migrations, keep their history intact. Correct the failed step and resume with the same target and profile. Follow the [backup recovery procedure](backup.md) if live data is inconsistent. A Worker rollback alone leaves D1, media and scheduled work at their current state.

### Historical compatibility notes for isolated rehearsals

Migrations `009_gallery_deletion.sql`, `010_site_languages.sql` and `011_owner_quotas.sql` added deletion jobs, enabled languages and nullable owner limits. Early installations started with both languages and the deployment storage and face limits. Verify the owner's current settings after any upgrade.

Migration `013_original_media.sql` snapshots original-file retention per import and rebuilds the `photo_variants` table to permit unchanged PNG originals. Rehearse it against a backed-up preview D1 database before production; it copies existing variant rows and does not create originals for past imports. After upgrading, verify one new original-enabled import, one generated-copy fallback, cover selection, and original/download denial when the respective gallery settings are off. Retained originals increase R2 storage and may contain source metadata.

Migration `014_original_cleanup.sql` adds a durable `delete_gallery_originals` maintenance kind without removing existing jobs. After upgrade, disable original delivery on a test gallery, confirm the admin warning reports its remaining originals, queue cleanup, wait at least five minutes and run scheduled maintenance, then verify only its `original` R2 objects and D1 variant rows disappear. Generated downloads must continue working. Do not deploy this Worker before both migrations have been applied to the target D1 database.

Migration `015_private_gallery_favorites.sql` adds the shared `photos.liked` flag, defaulting existing photos to false. Apply it before the Worker that lists or updates private-gallery hearts. After upgrade, unlock a protected gallery, mark a photo in the mosaic, confirm the viewer and a second authorized browser see the same state, clear it, and verify hearts in a public gallery stay local to that browser without a server write.

Migration `016_favorite_photo_replacement.sql` adds the independent private-gallery retouch-selection flag, replacement import tracking, and retryable old-media cleanup kind. Apply it before deploying the new Worker. Existing hearts stay unchanged; all existing photos start with no retouch request. After upgrade, check that a private gallery heart and check mark can be changed separately, the admin **Client photo choices** screen shows separate **To retouch** and **Favorites** lists, and a read-only demo cannot download or replace. Rehearse replacing a selected photo with an edited version of the same image: its link and choices must remain, the owner download must return the new best-quality file, and the old R2 keys should disappear after maintenance. Replacements keep existing face-search references, so do not substitute a different subject without planning re-indexing.

## Dependency changes

The stack is locked by `package-lock.json`. Use `npm ci` for reproducible validation. New or replacement dependencies require a same-change ADR under `docs/decisions/`, plus `npm run check`, `npm run test`, and `npm run build`. Do not use a package-manager `latest` result as production compatibility proof.

Pay special attention to Worker compatibility, browser WASM assets, Cloudflare binding types, and TypeScript strictness. The face model artifacts are separately pinned by checksum in `scripts/models/manifest.json`; a package upgrade does not authorize changing a model.
