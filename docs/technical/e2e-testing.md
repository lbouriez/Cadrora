# Tests end-to-end Playwright

Last reviewed: 2026-09-21.

## Objectif

La suite `tests/e2e/` valide les parcours visibles qui peuvent rester deterministes sur un poste de developpement sans compte Cloudflare. Elle demarre le serveur Vite/Worker local sur `127.0.0.1:4178` et execute Chromium avec deux projets : bureau (1440 x 900) et mobile Pixel 7 pour le site vitrine.

## Préparer et lancer la suite

Dans un checkout neuf, exécuter ces commandes depuis la racine du dépôt avec la version de Node.js indiquée dans le [guide de contribution](../../CONTRIBUTING.md).

```powershell
npm ci
npm run test:e2e:install
npx wrangler d1 migrations apply cadrora --local
npm run test:e2e
```

Les serveurs de développement et d’aperçu du build utilisent la base D1 locale du checkout. Réappliquer les migrations après une mise à jour du schéma. Le [workflow de publication](../../.github/workflows/publish-site.yml) prépare cette même base locale avant les tests navigateur.

Pour `/services`, `/fr/services` et `/en/services`, le Worker lit l’état de la page Séances dans D1 avant de servir le HTML. Sur une base sans schéma, il renvoie une page HTTP 503 même si Playwright simule les réponses de `/api/v1/site` et de `/api/v1/services`. Voir [ADR-046](../decisions/ADR-046-optional-sessions-page.md).

`npm run test:e2e:headed` ouvre Chromium pour une inspection locale. En cas d'echec, Playwright conserve une capture, une trace et une video sous `test-results/`; le rapport HTML est produit en CI sous `playwright-report/`. Ces dossiers ne sont pas versionnes.

Pour executer plusieurs validations locales en parallele, definir `CADRORA_E2E_PORT` sur un port libre et laisser Playwright lancer un serveur avec les variables du profil attendu. Ne pas reutiliser un serveur manuel dont les variables `VITE_*` different. Vite ignore `.artifacts/`, `test-results*/` et `playwright-report/` : les instantanes HTML des traces ne doivent jamais provoquer de rechargement pendant un autre scenario. Pour un autre dossier d'artefacts, utiliser `--output` hors du depot. Executer les builds de profils sequentiellement : ils partagent `dist/` et les documents generes.

La suite `compact-header-site-profile.spec.ts` couvre le header compact sur les slides et les pages ordinaires, le retour en haut, le paysage, les textes longs agrandis, le defilement tactile/clavier et la reprise apres un chargement bloque. Les attentes de placement des seances suivent ADR-047 ; la visionneuse telephone conserve le ratio de la photo suivant ADR-042.

## Couverture actuelle

### Premier rendu du build de production

Le serveur de developpement ne contient pas le HTML localise genere apres le build. La suite ciblee `startup-build.spec.ts` utilise donc `vite preview` pour verifier le premier affichage : JavaScript retarde puis libere, couleurs du profil, FR/EN, bureau/mobile, API indisponible et navigation au clavier sans JavaScript.

Appliquer les migrations D1 locales selon les commandes ci-dessus avant de lancer l’aperçu du build.

Sur Atelier Giulia, elle retarde separement le JavaScript et le CSS du slider, les parametres, la grande photo et la police. Des mesures a chaque frame verifient que la photo conserve le meme noeud DOM et que sa premiere apparition comprend le texte et les points de navigation. Elle couvre aussi les echecs de photos et de chargement du slider. Les seuls etats finaux et captures apres stabilisation ne suffisent pas a detecter un remontage du premier slide.

```powershell
$env:CADRORA_SITE = 'atelier-giulia'
$env:VITE_APP_NAME = 'Atelier Giulia'
$env:CADRORA_SEED_DEMO = 'false'
npm run build
$env:CADRORA_E2E_BUILD = 'true'
npx playwright test startup-build.spec.ts --workers=2
Remove-Item Env:CADRORA_E2E_BUILD, Env:CADRORA_SEED_DEMO
```

Pour Cadrora, activer la démo avant le build. Le scénario du premier affichage vérifie la présence de la section démo compilée.

```powershell
$env:CADRORA_SITE = 'cadrora'
$env:VITE_APP_NAME = 'Cadrora'
$env:CADRORA_SEED_DEMO = 'true'
npm run build
$env:CADRORA_E2E_BUILD = 'true'
npx playwright test startup-build.spec.ts --workers=2
Remove-Item Env:CADRORA_E2E_BUILD, Env:CADRORA_SEED_DEMO
```

Le profil choisi doit correspondre au build sur disque. Ces tests d’aperçu local sont ignorés en mode développement.

### Parcours applicatifs

- site vitrine en bureau et mobile, y compris la panne de l'API des galeries;
- navigation canonique `/galleries` et vocabulaire galerie;
- contact configure par variables publiques, sans formulaire et sans requete vers un domaine externe;
- redirection Worker de `/admin` vers `/admin/login` sans session;
- demo admin en lecture seule avec multi-selection des langues, theme, options IA, publication et suppression visibles mais sans ecriture;
- galerie publique, ouverture/fermeture de la visionneuse et galerie protegee avec echange de mot de passe;
- selection de plusieurs photos, Maj+clic, Ctrl+A, explication des photos non telechargeables, creation du ZIP, enregistrement direct dans le dossier choisi simule et protection des noms existants, refus d'un dossier sensible puis repli ZIP, et style commun des liens retour (galerie, recherche, contact);
- mosaique et visionneuse sur ordinateur et largeur telephone, cartes entieres cliquables, couverture privee generique, et choix de retouche distinct du coeur dans une galerie protegee;
- reprise observable d'un journal IndexedDB de 200 entrees decoupe en quatre lots de 50 : les deux premiers lots sont finalises, l'UI affiche `100/200` et la prochaine declaration reprend au lot 2 avec 50 photos;
- rejet d'un fichier non image;
- consentement face-search, selection locale d'une image et absence de requete face-search avant l'analyse.

Les donnees de galerie et les reponses des APIs admin sont simulees au niveau reseau du navigateur. Le stub Turnstile est strictement local et fournit un jeton fictif. Le scenario de reprise utilise le vrai IndexedDB du navigateur, mais interrompt volontairement le prochain appel de declaration avant l'encodage en masse. Ces tests verifient donc le contrat et l'integration UI, mais **pas** D1, R2, Vectorize, la validation Cloudflare Turnstile reelle, l'encodage complet de 200 vraies photos, les modeles ONNX ou un deploiement Cloudflare.

Le test unitaire `tests/unit/app/importPipeline.test.ts` complete cette couverture avec le vrai orchestrateur : 200 fichiers synthetiques, quatre lots de 50, interruption apres 100 finalisations, puis reprise des seuls deux lots restants au moyen d'un nouveau pipeline et du meme journal en memoire. Les encodeurs et APIs y sont des fakes deterministes; un environnement de preproduction avec de vrais bindings et des photos representatives reste requis avant une release.

## Regles d'ecriture

- garder les reponses simulees conformes aux schemas Zod partages;
- ne jamais contourner l'interface pour les assertions fonctionnelles, sauf pour amorcer IndexedDB ou une navigation SPA explicitement documentee;
- verifier les resultats visibles, pas seulement les appels reseau;
- ne pas inclure de secret, de portrait reel ou de donnee biometrique dans les fixtures;
- ajouter un projet ou un test cible plutot que ralentir toute la matrice pour une seule capacite optionnelle.

Pendant une panne simulée des paramètres, les liens vers les pages facultatives restent masqués. Rétablir une réponse qui les active avant de tester la navigation dans le menu.

The Sessions route and shared public shell disable automatic retry-on-mount for a failed settings query. Mounting the compiled fallback must not restart the same failed query and cycle back to the loading shell; explicit query invalidation still permits a refresh. The profile outage test covers this fallback on desktop and phone.
