# Recette de publication · Release qualification

[Français](#français) · [English](#english) · [Permissions](deployment-advanced.md#cloudflare-permissions)

## Français

**Fiche vierge.** Une exécution sur doubles ne valide ni un compte Cloudflare
neuf ni Windows natif. Dupliquez cette fiche par version et par scénario.
Cochez uniquement les résultats observés. Utilisez un poste Windows de test,
un fork isolé, un compte Cloudflare de test autorisé, une zone dédiée et un
hôte libre. Les photos et coordonnées doivent être fictives.

| À renseigner | Résultat |
| --- | --- |
| Date UTC, personne chargée du test, version et SHA complet | |
| Version de Windows, PowerShell 5.1 et 7, Node, npm, Git et gh | |
| Référence interne du fork, branche, instance, scénario avec ou sans visages | |
| Liens privés des deux exécutions, SHA-256 des artefacts et versions Worker | |
| Écart, étape de l’arrêt, décision de diffusion et responsable du nettoyage | |

**Confidentialité.** Notez les noms des droits et les résultats uniquement.
Aucun jeton, mot de passe, vérificateur, secret Turnstile, contenu du dossier
`.artifacts`, capture d’écran de clés ni journal brut ne doit figurer ici.
Gardez les références de compte et les liens de test dans une copie privée.

### 1. Windows natif, sans publication

Depuis le clone vérifié, exécutez le [bloc commun](#commandes).
Les téléchargements de dépendances ont lieu avant les tests hors ligne.

- [ ] Les deux exécutables existent et les tests Windows se terminent sans
  échec ni test ignoré. Les deux aperçus et les diagnostics n’ouvrent
  aucun navigateur et ne modifient aucun compte.
- [ ] Le scénario Windows vérifie les droits NTFS limités à l’utilisateur,
  DPAPI, les verrous, la reprise après interruption, les codes de sortie
  natifs et la suppression des fichiers temporaires. Les tests GitHub
  reprennent une publication sans renvoyer les clés ni le commit.
- [ ] Sur une image Windows vierge distincte, contrôlez les demandes
  winget/UAC et le repli vers les téléchargements officiels. Refusez une
  fois l’installation et vérifiez qu’aucune publication ne démarre.

### 2. Création sur compte de test neuf

- [ ] Vérifiez le SHA attendu, les quotas et la facturation R2 avec le
  propriétaire. Aucun site existant, enregistrement web, wildcard ou autre
  Worker ne dessert l’hôte choisi. Gardez la branche stable pendant le test.
- [ ] Dans PowerShell 5.1, lancez `.\setup.ps1 -Language fr`. Utilisez
  le fork du test et un profil Studio inédit. Pour un **second** essai
  isolé, choisissez une autre instance et ajoutez `-FaceSearch` uniquement
  si la politique de confidentialité a été validée.
- [ ] Appliquez la colonne « First installation » de la
  [matrice](deployment-advanced.md#cloudflare-permissions). Limitez le
  jeton de création dans le temps. Pour Turnstile, utilisez un jeton
  utilisateur temporaire distinct et révoquez-le après la lecture.
- [ ] Contrôlez le compte, l’hôte, la branche, le diff avec suppressions,
  les ressources, le coût possible et l’environnement. Appuyez sur Entrée.
  Le plan reste local. Aucun envoi Git, secret GitHub, Worker, D1, bucket
  ni index ne doit avoir été créé par l’assistant.
- [ ] Reprenez dans PowerShell 7 avec la même instance. Retapez l’hôte
  complet. Interrompez le suivi après le push puis reprenez. Une seule
  exécution doit correspondre à la branche, au SHA et à cette instance.
- [ ] Vérifiez dans le résumé le SHA du commit publié, l’empreinte de
  l’artefact, la version active à 100 % et la réponse HTTPS de
  `/cadrora-release.json`. Le champ `workers/tag` doit correspondre au
  marqueur HTTPS. Vérifiez que `workers/message` conserve l’instance, le
  commit et le numéro de tentative sans coupure, y compris après reprise.
  Si la liste des domaines omet `enabled`, confirmez que la fiche du même
  identifiant indique `enabled=true` pour la zone, l’hôte et le Worker prévus.
  Les deux accès publics R2 sont fermés. Sans
  l’option visages, aucun bucket de modèles ni index n’est créé.
- [ ] Connectez-vous, créez une galerie protégée de test, importez et
  téléchargez une photo fictive. Conservez un réglage modifié pour
  vérifier sa persistance.

### 3. Entretien avec droits réduits

- [ ] Créez un autre jeton selon la colonne « Attached site update ».
  Aucun Workers Admin ni Workers Routes Write. Synchronisez le clone
  avec le dernier commit relu de la branche, puis exécutez
  `.\setup.ps1 -Language fr -ReplaceToken`. Entrée doit suspendre la
  mise à jour. Reprenez et confirmez l’hôte pour ce seul environnement.
- [ ] Une nouvelle exécution ciblée publie le commit actuel. Seule la
  date de modification du jeton Cloudflare doit changer parmi les quatre
  secrets GitHub. Les identifiants D1, R2, le domaine et l’index éventuel
  restent identiques. Contrôlez la nouvelle version, la galerie, le
  téléchargement, le mot de passe et le réglage conservé.
- [ ] Révoquez le jeton initial après ce succès. Publiez un changement
  visible et réversible du profil par le flux habituel. Confirmez que la
  publication fonctionne toujours et que la nouvelle page est servie.
- [ ] Sur une cible fictive séparée, contrôlez un refus en lecture et
  la protection d’un environnement réservé à `release`. Le configurateur
  n’ajoute pas `main` et aucune écriture de publication ne doit suivre.

### 4. Arrêt et nettoyage

**Arrêtez au premier écart** de cible, de droits, de facturation, de version,
de confidentialité ou d’identité de ressource. Consignez l’étape, l’heure
et la catégorie d’erreur. N’élargissez pas les droits et ne relancez pas une
écriture dont le résultat est incertain. Le propriétaire doit vérifier l’état
réel avant toute reprise.

- [ ] Suspendez les publications automatiques du fork d’essai et vérifiez
  qu’aucune exécution ne reste active. Révoquez les jetons temporaires et
  de maintenance puis retirez les secrets du seul environnement de test.
- [ ] Sous contrôle du propriétaire, supprimez les données fictives et les
  éventuels vecteurs. Vérifiez les identifiants avant de retirer exclusivement
  les ressources créées pour cet essai, le rattachement, le widget, le Worker,
  D1, les buckets et l’index éventuel. Préservez toute ressource incertaine.
- [ ] Contrôlez les coûts et abonnements restants. Retirez les fichiers
  privés du poste d’essai selon la politique de conservation. Signez la
  décision de diffusion uniquement après validation des deux phases.

## Commandes

```powershell
git rev-parse HEAD
node.exe --version
npm.cmd --version
git --version
gh --version
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw 'npm ci' }
npm.cmd run check
if ($LASTEXITCODE -ne 0) { throw 'check' }
$legacy = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$modern = Join-Path $env:ProgramFiles 'PowerShell/7/pwsh.exe'
foreach ($shell in @($legacy, $modern)) {
    if (-not (Test-Path -LiteralPath $shell)) { throw 'PowerShell missing' }
    & $shell -NoProfile -Command '$PSVersionTable.PSVersion.ToString()'
    foreach ($language in @('fr', 'en')) {
        & $shell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Preview -Language $language
        if ($LASTEXITCODE -ne 0) { throw 'Preview' }
        & $shell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Diagnose -Language $language
        if ($LASTEXITCODE -ne 0) { throw 'Diagnose' }
    }
}
npm.cmd run test -- tests/unit/scripts/windowsSetup.test.mjs --maxWorkers=1 --testTimeout=65000
if ($LASTEXITCODE -ne 0) { throw 'Windows installer checks' }
```

## English

**Blank test record.** Mock results do not qualify a fresh Cloudflare account
or native Windows. Copy this record per release and scenario. Mark only observed
outcomes. Use a Windows test machine, isolated fork, authorized new test account,
dedicated zone, unused hostname and fictional media and contact details.

| Record | Result |
| --- | --- |
| UTC date, operator, release and full commit SHA | |
| Windows, PowerShell 5.1 and 7, Node, npm, Git and gh versions | |
| Internal fork reference, branch, instance and face-search choice | |
| Private links to both runs, artifact digests and Worker versions | |
| Deviations, stop point, release decision and cleanup owner | |

Record permission names and outcomes only. Never include tokens, passwords,
verifiers, widget secrets, files from `.artifacts`, key screenshots or raw logs.
Keep account references and run links in a private copy.

### 1. Native Windows without publication

Run the [shared commands](#commandes) in the verified clone.
Dependency downloads precede offline testing.

- [ ] Both shells are present. All Windows tests pass without skips. Neither
  the previews nor diagnostics open a browser or change an account.
- [ ] Native tests cover owner-only NTFS access, DPAPI, file locks, interrupted
  setup, native exit codes and cleanup. GitHub resume repeats no secret or push.
- [ ] On a separate clean Windows image, verify winget/UAC and the official
  download fallback. Declining an installation must prevent publication.

### 2. Fresh test account

- [ ] Confirm the expected revision, quotas and R2 billing with the owner.
  Ensure the host has no website, matching web record, wildcard or other
  Worker. Keep the branch stable.
- [ ] In PowerShell 5.1, run `.\setup.ps1 -Language en` on the test fork.
  Create a Studio profile. Use a separate instance to repeat with `-FaceSearch`
  only after reviewing privacy requirements.
- [ ] Apply the first column of the [permissions table](deployment-advanced.md#cloudflare-permissions)
  with a short expiry. Revoke the separate Turnstile user token after its one read.
- [ ] Check the account, host, branch, diff including deletions, resources,
  charges and environment. Press Enter. The plan stays local. No push, GitHub
  secret, Worker, D1, bucket or index may be created by the assistant.
- [ ] Resume in PowerShell 7 with the same instance. Type the hostname.
  Interrupt monitoring after the push and resume it. Exactly one run must
  match the branch, commit and selected site.
- [ ] Compare the run summary, Git SHA, digest, sole active Worker version
  at 100% and HTTPS marker at `/cadrora-release.json`. Match `workers/tag`
  to that marker. Check that `workers/message` retains the complete instance,
  commit, run and attempt, including after resume. If the domain list omits
  `enabled`, check that the record with the same ID reports `enabled=true`
  for the intended zone, hostname and Worker. Both public R2 access
  paths must be closed. An installation without face search creates neither
  a model bucket nor an index.
- [ ] Sign in and upload and download a fictional image in a protected gallery.
  Change one owner setting to check persistence.

### 3. Maintenance with reduced access

- [ ] Create a second token following the attached-site column, without
  Workers Admin or Workers Routes Write. Synchronize the clone with the latest
  reviewed branch commit. Run `.\setup.ps1 -Language en -ReplaceToken`.
  Press Enter to verify the pause. Resume and type the exact hostname.
- [ ] A fresh targeted run publishes the current commit. Only the Cloudflare
  token timestamp changes among the four GitHub secrets. D1, R2, domain and
  optional index identities remain stable. Check the new version, gallery,
  download, password and changed setting.
- [ ] Revoke the initial token after success. Publish a visible reversible
  profile change using the normal workflow and verify it is served.
- [ ] On a separate disposable target, check a denied read and a GitHub
  environment restricted to `release`. Setup cannot add `main` or proceed
  with publication writes.

### 4. Stop and cleanup

**Stop at the first mismatch** in target, permissions, costs, version,
privacy or resource identity. Record the stage, time and error category.
Do not expand access or repeat an uncertain write. The owner must reconcile
actual state before resuming.

- [ ] Disable automated publication for the test fork and ensure no run is
  active. Revoke test tokens and remove only test environment secrets.
- [ ] With the owner's approval, purge test data and any vectors. Reconcile
  IDs before removing only test-created bindings, widget, Worker, D1, buckets
  and optional index. Preserve any resource with uncertain ownership.
- [ ] Check remaining costs and subscriptions. Dispose of local sensitive
  test files according to retention rules. Sign off only after both phases.
