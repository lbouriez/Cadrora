# Tests end-to-end Playwright

Préparation locale révisée le 31 décembre 2026.

## Objectif

La suite `tests/e2e/` valide les parcours visibles qui peuvent rester deterministes sur un poste de developpement sans compte Cloudflare. Elle demarre le serveur Vite/Worker local sur `127.0.0.1:4178` et execute Chromium avec deux projets : bureau (1440 x 900) et mobile Pixel 7 pour le site vitrine.

## Préparer et lancer la suite

Dans un checkout neuf, exécuter ces commandes depuis la racine du dépôt avec la version de Node.js indiquée dans le [guide de contribution](../../CONTRIBUTING.md).

```powershell
npm ci
npm run test:e2e:install
npm run test:e2e
```

Avant chaque lancement du serveur, [le script de préparation](../../tests/e2e/prepare-data.mjs) applique les migrations manquantes dans une base D1 locale isolée sous `.artifacts/browser-<profil>-<port>`. Il prépare aussi les données du profil, dont la collection de démonstration pour Cadrora. Le [workflow de tests](../../.github/workflows/browser-tests.yml) utilise la même préparation. Il n’est pas nécessaire de modifier la base de développement.

Pour Séances et À propos, le Worker lit dans D1 l’état de la page avant de servir son HTML ou de rediriger une ancienne URL. Une page désactivée renvoie 404. Sur une base sans schéma, le Worker renvoie 503 même si Playwright simule les réponses de `/api/v1/site` et de `/api/v1/services`. Voir [ADR-085](../decisions/ADR-085-public-page-availability.md).

`npm run test:e2e:headed` ouvre Chromium pour une inspection locale. En cas d’échec, Playwright conserve une capture et une trace sous `test-results/`. Il conserve aussi la vidéo de l’échec en local. Dans la CI, seule la première nouvelle tentative enregistre une vidéo. Les deux processus de test évitent ainsi d’encoder toutes les visites réussies. Ces dossiers ne sont pas versionnés.

Dans une même copie, lancer les profils l’un après l’autre. Vite verrouille le serveur du projet et les compilations partagent `dist/`. Playwright laisse le serveur libérer le verrou à l’arrêt sur les systèmes compatibles. Pour valider deux profils en parallèle, utiliser des copies distinctes et définir `CADRORA_E2E_PORT` sur un port libre différent pour chacune. Laisser Playwright démarrer le serveur avec les variables du profil attendu.

Vite ignore `.artifacts/`, `test-results*/` et `playwright-report/` pour éviter tout rechargement déclenché par une trace HTML. Pour un autre dossier de résultats, utiliser `--output` hors du dépôt.

La suite `compact-header-site-profile.spec.ts` couvre le header compact sur les slides et les pages ordinaires, le retour en haut, le paysage, les textes longs agrandis, le defilement tactile/clavier et la reprise apres un chargement bloque. Les attentes de placement des séances suivent ADR-047. La suite `photo-viewer.spec.ts` vérifie le cadrage intégral, les commandes, la rotation, le zoom et les gestes tactiles selon [ADR-094](../decisions/ADR-094-immersive-photo-viewer.md).

## Couverture actuelle

### Vitrine et galeries

Pour vérifier les guides de la vitrine, lancez `npm run test:showcase`. Le contrôle ouvre la page d’accueil dans un nouveau contexte pour chaque langue. Il suit le bouton de la section Installation puis le lien de première livraison dans l’onglet du guide. Les réponses HTML proviennent du site compilé. Le test exige un statut HTTP 200 et les bons titres. Il ne consulte aucun dépôt distant. Les [contrôles de publication](public-website.md#publishing-the-guides) restent nécessaires pour les domaines publics.

Les tests du menu compact partent du bouton ouvert avec Entrée. Ils vérifient Tab, Maj+Tab, Échap et le retour à une largeur de bureau. Les tests Studio retardent aussi le portfolio pendant la navigation vers Contact ou Séances. Ils comparent la cible du lien qui a le focus et la position du titre après une réponse tardive ou une erreur.

Sur Studio et Cadrora, le scénario `masthead-site-profile` retarde les réglages sur Contact et Séances. Il garde le menu ouvert pendant leur arrivée et vérifie le focus, la position du titre et les boutons à 320 et 1 366 px. Les deux langues sont testées avec un nom court, avec un avis et avec un nom long accompagné d’un avis.

Chaque entrée directe dans une page possède son propre contexte de navigation. Le scénario du portfolio garde ensemble l’ouverture de la collection, le rechargement du document créé à partir de D1, le changement de langue et la consultation de la photo. Il ne dépend donc pas d’une visite préalable de la page Séances. Pour Studio, les visites directes des pages À propos, Contact et Confidentialité couvrent les liens disponibles avant ou après configuration. Le parcours depuis une séance reste vérifié de bout en bout jusqu’au lien de courriel personnalisé.

Les vérifications du bandeau agrandi à 320 et 390 px utilisent deux contextes indépendants. Les textes par défaut et les boutons personnalisés ont chacun leur première visite. Les tests partent du lien visible et attendent la réponse de la galerie ou de son aperçu avant de vérifier le contenu. Dans le scénario protégé, les requêtes de détail et de photos avant saisie du mot de passe renvoient toutes deux le refus attendu. Seul l’aperçu contient les informations publiques de cette galerie.

### Séances et disponibilité de Contact

Le [contrôle Studio](../../.github/workflows/browser-tests.yml) et la [vérification étendue avant publication](../../.github/workflows/publish-site.yml) exécutent les quatre mêmes suites sur ordinateur et téléphone émulé. Pour les rejouer localement, sélectionner `studio`, puis `atelier-giulia`, dans `CADRORA_SITE`. Utiliser la commande suivante pour chaque profil.

```sh
npx playwright test service-photo-site-profile session-pricing-site-profile session-details-site-profile contact-site-profile --project=desktop-chromium --project=mobile-chromium --workers=1
```

La suite Contact tourne aussi sur Cadrora. Le serveur de démonstration fournit des coordonnées compilées en cas de panne. Un réglage enregistré vide les masque dès sa lecture.

Le contrôle de cadrage cible l’éditeur de séance et vérifie les deux réglages après rechargement. Une séance sélectionnée pour l’accueil seulement reste absente du catalogue Séances. Le test vérifie le sujet du courriel lorsque le studio est joignable et l’absence de toute invitation dans le cas contraire. Les contrôles de Contact distinguent une lecture en cours, une erreur suivie d’un nouvel essai, des coordonnées vides et une visite avec les réglages en cache. Ils vérifient les liens sans envoyer de message, composer de numéro ni ouvrir de service de réservation.

### Accueil d’Atelier Giulia

Le profil suit [ADR-055](../decisions/ADR-055-atelier-direction-a.md). Dans `showcase-copy-site-profile.spec.ts`, une séance publiée avec une photo affiche son titre et son bouton dans la langue choisie, sans paragraphe d’introduction. Sa fiche reste consultable sans invitation à écrire si le studio n’a pas de coordonnées. En cas de panne du catalogue, l’accueil indique que les séances sont indisponibles. Il ne présente aucune offre de remplacement. Les deux scénarios sont vérifiés en français et en anglais.

`site-profile.spec.ts` vérifie qu’une impulsion de molette suivie de trois impulsions résiduelles avance d’une seule séance. Elles sont envoyées ensemble pour que la latence du pilote ne les transforme pas en gestes distincts. Sur téléphone, un glissement de plus de 300 ms avance ou recule lorsque la distance retenue par Swiper atteint 10 % de la hauteur de la diapositive. Une petite dérive du doigt durant un appui doit laisser la séance en place. Le test vérifie les deux distances et la navigation avec réduction des animations.

### Premier rendu du build de production

Le serveur de developpement ne contient pas le HTML localise genere apres le build. La suite ciblee `startup-build.spec.ts` utilise donc `vite preview` pour verifier le premier affichage : JavaScript retarde puis libere, couleurs du profil, FR/EN, bureau/mobile, API indisponible et navigation au clavier sans JavaScript.

La préparation de D1 s’applique aussi à l’aperçu après compilation.

La suite `home-preload-build.spec.ts` vérifie les cinq adresses de l’accueil et le profil compilé. Cadrora active le préchargement de la photo et fournit les réglages dans le document. Studio demande les réglages à l’API avant de choisir sa photo. Les deux parcours vérifient le choix de la variante du propriétaire à quatre largeurs et deux densités de pixels, sans charger l’image par défaut. Le diaporama d’Atelier Giulia suit son propre parcours.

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
