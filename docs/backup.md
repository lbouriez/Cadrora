# Sauvegarder et restaurer un studio

[English](#english) · [Mises à jour](upgrading.md) · [Première livraison](livraison-privee.md)

Ce parcours copie les données d’une **instance Cadrora isolée déjà installée** vers un dossier privé. Il permet de recréer la base et les médias sur ce PC sans toucher au site en ligne. La remise en production chez Cloudflare reste une opération distincte avec ses propres autorisations et points de restauration.

## 1. Préparer deux emplacements protégés

- Gardez à part le dépôt avec le profil et son commit, les fichiers d’installation privés, les identifiants administrateur et surtout **la valeur originale de `AUTH_PEPPER`**. Les vérificateurs des mots de passe des galeries ne fonctionnent qu’avec cette même valeur. Les secrets de publication et les clés ne figurent pas dans la copie. Une partie des données de l’assistant Windows est liée au compte Windows d’origine.
- L’archive et le dossier restauré sont **en clair sur disque**. Utilisez un volume chiffré avec accès limité au studio, hors du dépôt et de toute synchronisation publique. Gardez une seconde copie chiffrée séparée et une date d’effacement adaptée à vos engagements. Les fichiers comprennent les originaux conservés avec leurs éventuels EXIF/GPS, les coordonnées, les choix, les notes et les vérificateurs privés des galeries.
- Mettez à jour les dépendances de la version retenue avec `npm ci`. Utilisez les versions Node indiquées par `package.json`. Dans les exemples, le dossier parent `E:\Sauvegardes` existe et chaque nom de destination est neuf.
- Choisissez un moment sans modifications par les invités ou le studio. Terminez ou annulez les transferts, attendez la fin des nettoyages et vérifiez la maintenance. Une copie prend du temps et consomme des lectures D1, des lectures d’objets R2 et le quota d’API du compte.

Si un envoi bloque la sauvegarde, ouvrez l’importation de la galerie. Reprenez le lot sur l’appareil d’origine si possible. Si la copie de reprise a disparu, cherchez le lot dans **Lots inachevés sur le serveur**. Vérifiez la date, le numéro du lot et les fichiers reçus. Vous pouvez annuler un lot vide ou un remplacement interrompu. Conservez le fichier retouché pour le renvoyer. L’annulation préserve la photo publiée et ses sélections. Attendez la fin du nettoyage avant de relancer la sauvegarde.

Si une suppression de photo reste à examiner, ouvrez **Maintenance → Tâches en arrière-plan** et vérifiez la date de reprise. Une fois le stockage et le service de portraits rétablis, laissez la maintenance planifiée réessayer. Si vous avez déjà supprimé la galerie entière, elle vérifiera la fin du nettoyage. Actualiser relit l’état. Vous pouvez garder la galerie pour résoudre une panne liée à une seule photo. Si le blocage persiste, vérifiez le déclencheur, la référence de la tâche et le journal avec votre opérateur. Conservez les tâches et les références en base. Une réservation d’envoi active bloque aussi la copie jusqu’à la fin du transfert ou à l’expiration de la réservation.

## 2. Copier la bonne instance

Retrouvez le profil, le nom d’installation et l’hôte exact dans le descripteur `.cadrora/deployments/<installation>.json` ou dans les fichiers privés de l’installation depuis le PC. Pour l’exemple, ces trois valeurs sont `studio`, `luna` et `photos.example.org`. Un profil personnalisé porte son propre nom.

Faites fournir dans l’environnement privé `CLOUDFLARE_ACCOUNT_ID` et `CLOUDFLARE_API_TOKEN`. Le jeton doit permettre de lire la zone active et les routes, les domaines et les liaisons du Worker, l’inventaire et les données D1, les domaines des compartiments R2 et les objets privés. Un studio avec index exige aussi la lecture des métadonnées Vectorize. Consultez les [droits et leur qualification](deployment-advanced.md#cloudflare-permissions). La requête de lecture D1 passe par le point d’API `POST /query` et contient uniquement un `SELECT`. Le comportement de ces droits reste à valider sur le compte d’essai indépendant. Ne placez aucun jeton dans une commande, un commit ou un ticket.

```powershell
$env:CADRORA_SITE = 'studio'
npm run backup:create -- --instance luna --hostname photos.example.org --out E:\Sauvegardes\luna-01
npm run backup:verify -- --from E:\Sauvegardes\luna-01
```

Contrôlez le profil, la date UTC, l’empreinte de la base, le nombre d’objets et les octets. Conservez le manifeste et son empreinte dans votre registre privé, séparément de la copie. Les empreintes détectent des dommages accidentels. Restaurez uniquement des archives de provenance connue. Sans manifeste final, ou après une erreur, traitez le dossier comme privé et incomplet. Corrigez la cause puis recommencez dans un autre dossier.

Le programme compare les données D1 avant et après la copie. Il recontrôle l’identité des ressources et la taille et l’empreinte SHA-256 de chaque fichier référencé. Ce contrôle détecte une évolution entre les deux lectures sans verrouiller les écritures distantes. Il ne remplace pas un point de restauration Cloudflare à un instant précis.

## 3. Recréer le studio hors ligne

Retirez les identifiants Cloudflare de l’environnement, ou ouvrez une nouvelle fenêtre PowerShell qui n’en contient aucun. Depuis le même dépôt, lancez la restauration. Le premier chemin désigne la copie, le second un **nouveau dossier**.

```powershell
npm run backup:restore -- --from E:\Sauvegardes\luna-01 --to E:\Sauvegardes\essai-luna-01
```

Le programme utilise les migrations du dépôt, vérifie toutes les lignes et tous les objets relus, compare le stockage, contrôle les références et écrit `restored.json` uniquement en cas de réussite. Les sessions sont vides et les droits de visite antérieurs sont invalidés. Les mots de passe restent requis. Sans modifier le site distant, vous pouvez faire relire les compteurs par Wrangler.

```powershell
npx --no-install wrangler d1 execute DB --config wrangler.jsonc --local --persist-to E:\Sauvegardes\essai-luna-01 --command "SELECT (SELECT COUNT(*) FROM events) AS galleries, (SELECT COUNT(*) FROM photos) AS photos, (SELECT COUNT(*) FROM selection_submissions) AS lists, (SELECT COUNT(*) FROM faces) AS faces"
```

L’option `--local` et le dossier de l’essai sont essentiels. Le profil de présentation, la configuration publique de la zone et les secrets restent à fournir séparément pour une remise en service. N’utilisez jamais une copie d’essai pour envoyer des messages ou rouvrir un lien client. Retirez le dossier d’essai de manière sûre après validation.

| À comparer à la source | Résultat attendu |
| --- | --- |
| Réglages, séances, portfolio, galeries, couvertures | Valeurs et références identiques après application des valeurs par défaut du schéma de cette version. |
| Lien, accès, mot de passe, téléchargement, échéance | Même politique. Nouvelle session requise. Conservez le même secret de vérification. |
| Cœurs, retouches, notes, versions remises | Mêmes identifiants, noms, dates et choix. |
| Images de présentation, variantes et originaux conservés | Même inventaire référencé, tailles et empreintes. |
| Sessions, journaux, tâches, portraits et modèles | Exclus. Les index et la recherche de proximité restent désactivés. |

**Données biométriques.** Aucune partition, aucun vecteur ni aucune tâche de purge de la source ne sont rejoués. Les index de la source ne sont pas modifiés. Pour les effacer, déclenchez et vérifiez une purge sur cette source. Pour reconstruire sur une instance séparée, vérifiez à nouveau les autorisations, provisionnez des modèles et un index **propres à la cible**, puis relancez explicitement l’indexation. [Procédure et limites](face-search.md).

**Anciennes annulations.** Si la commande signale des photos inachevées dans un lot annulé, le nettoyage du site doit se terminer avant l’export. Avant toute mise à jour, conservez un point de restauration de la base chez le fournisseur et une copie privée des objets R2 correspondants. Vérifiez la copie. Terminez le [parcours de mise à jour](upgrading.md) jusqu’à la migration 059 et son Worker. Si elle est déjà enregistrée, laissez le planificateur rapprocher les annulations et terminer le nettoyage. Vérifiez la maintenance, puis recommencez la sauvegarde. L’export ne supprime aucune photo du site. Une galerie publique hors annuaire peut être restaurée avec l’annuaire désactivé.

**Anciennes livraisons.** Les photos déjà livrées restent gérables même si la fin du lot a été annulée. Les anciennes couvertures liées à un fichier supprimé du lot sont effacées. Une retouche publiée par erreur redevient privée et les deux fichiers sont conservés. Comparez-les dans les réglages de la galerie ou la liste des retouches. La confirmation programme l’effacement de la version écartée.

**Limites.** Le programme traite les installations possédant les tables de la version 049 ou les suivantes compatibles avec ce dépôt. Il conserve les objets référencés dans D1. Les objets orphelins, les fichiers de reprise de votre navigateur, les secrets et le code ne sont pas copiés. Le fichier structuré est limité à 256 Mio et chaque objet à 100 Mio. Sur des volumes supérieurs, préparez une restauration avec les outils du fournisseur. Aucune sauvegarde périodique ni publication de secours ne se lance automatiquement.

<a id="english"></a>
## English recovery instructions

This is a manual, read-only export of an identified studio, followed by a **local-only restore into a new directory**. Cloudflare rollback and traffic changes require a separate operator procedure. Keep the exact Git profile and version, administrator files and original `AUTH_PEPPER` in independent protected storage. Gallery password verifiers depend on the same pepper. The archive contains private photos, possible GPS metadata, guest notes, choices and password verifiers in plaintext. Use an encrypted volume with restrictive access and a retention policy. No keys, browser resume files, jobs, sessions, logs, model weights or face index are included.

1. Install dependencies with `npm ci`. Stop editing, finish imports and wait for media cleanup. Check the account, profile, instance and hostname. Load `CLOUDFLARE_ACCOUNT_ID` and the token privately. Allow the required account and zone inventory reads, Worker settings and domains, Worker routes, D1 queries, R2 inventory, privacy checks and object reads, plus Vectorize metadata only if enabled. Check the [deployment scopes](deployment-advanced.md#cloudflare-permissions) on a dedicated account. D1 uses a SELECT-only POST. Provider quotas and object reads apply.
2. Use the exact target, replace all example values and choose an existing private parent with new child paths. The export checks hostname ownership, resources, table contents before and after copying, and object length and SHA-256. This is a consistency check without a remote write lock. Preserve an independent provider restore point and a protected record of the manifest. Reject untrusted, incomplete or changed copies. Retry in a fresh directory when idle.
3. Use a new shell without Cloudflare credentials for verification and local recovery. Run from the same trusted release with the original profile available.

```sh
CADRORA_SITE=studio npm run backup:create -- --instance luna --hostname photos.example.org --out /private/backup-01
npm run backup:verify -- --from /private/backup-01
npm run backup:restore -- --from /private/backup-01 --to /private/check-01
npx --no-install wrangler d1 execute DB --config wrangler.jsonc --local --persist-to /private/check-01 --command "SELECT count(*) AS galleries FROM events"
```

4. Check `restored.json`, the exact gallery, photo and submission counts, bytes and profile. Trusted repository migrations create a clean D1 and R2 state. The program compares settings, services, portfolio, access rules, hearts, choices, submission history, referenced media, object hashes and counters. Access versions increase. All visitors and administrators must authenticate again. A failure leaves private, incomplete local state. Preserve the original backup and choose a fresh target after resolution.
5. Face search and nearby search stay disabled. If allowed, provision separate models and an empty index, reauthorize each gallery and rebuild explicitly. Purge the original index on the source separately when required. Verify cleanup. Never connect the test site to the source index. Remove the private rehearsal copy once the checks are recorded.

If an upload blocks backup, resume it on the original device if possible. If the recovery copy is gone, open the gallery import page and check **Unfinished batches on the server**. Verify the date, batch ID and received files. You can cancel an empty upload or an unfinished replacement. Keep the edit to upload again. The published photo and selections stay in place. Wait for cleanup before retrying backup.

For a failed photo deletion, open **Maintenance → Background jobs** and check the retry time. After storage and any required portrait service recover, allow scheduled maintenance to retry. If the gallery was already removed, maintenance verifies the completed gallery cleanup. Refresh reads the latest status. You can keep the gallery while resolving a single photo failure. If blocked, review the trigger, job reference and logs with the operator. Preserve the job and database references. Active media reservations also block export until upload completion or lease expiry.

If the command flags a legacy cancellation, unfinished photos still belong to a cancelled batch. Secure and verify a provider database recovery point and a matching private R2 copy before upgrading. Complete the [upgrade procedure](upgrading.md) through migration 059 and its Worker. If already applied, allow scheduled maintenance to reconcile the remaining cancellations and finish cleanup, then retry. Export never removes source photos. An unlisted public gallery can be restored with its directory disabled.

Previously delivered photos remain manageable when the rest of the upload was cancelled. Obsolete covers on removed files in those batches are cleared. Accidentally published edits return to private review with both files preserved. Compare the versions in gallery settings or the retouch list. Confirming one version queues deletion of the other files.

This tool expects the application tables from schema 049 or a compatible newer release. Limits are 256 MiB for structured data and 100 MiB per object. It only copies referenced objects. Use provider tools for other recovery needs. To rehearse with generated images and independent browsers, run `npm run test:backup` with Chromium installed. The test uses temporary storage and does not access any provider account.
