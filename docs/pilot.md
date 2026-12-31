# Observer cinq premières livraisons

[English protocol](#english) · [Guide Windows](demarrer-fr.md) · [Livraison privée](livraison-privee.md) · [Qualification du compte et de Windows](deployment-qualification.md)

Ce protocole sert à vérifier la compréhension de la vitrine, les ouvertures du guide et l’autonomie des studios après configuration. Le fichier de départ est vide. Les répétitions automatisées ne mesurent pas l’expérience de photographes.

## Matériel et protection des participants

Exécutez `npm run pilot:sheet` depuis la version à tester, puis ouvrez `.artifacts/pilot/Cadrora.html` dans le navigateur de l’observateur. Le document autonome est bilingue et fonctionne hors ligne. **Enregistrer le relevé** télécharge les cinq fiches sous forme de fichier JSON. **Reprendre un relevé** recharge ce fichier. Conservez-le dans un emplacement privé. **Imprimer le bilan** produit uniquement le récapitulatif. Fermer l’onglet sans enregistrer perd les réponses. La version 3 reprend les relevés des versions 1 et 2 et affiche l’aide globale d’origine. Les deux champs d’aide par étape restent vierges, car l’ancien relevé ne précisait pas le moment de l’intervention. Renseignez-les uniquement si les observations le permettent.

- Recrutez cinq studios volontaires qui livrent déjà des séances, dont des francophones et des anglophones, sans lien avec le développement du produit. Expliquez l’usage du relevé et la possibilité d’arrêter. Ne leur montrez ni la fiche ni les critères à l’avance.
- Prévoyez cinq espaces de test distincts A à E. Un espace dispose de ses propres identifiants de test, de sa base et de son stockage privés, sans client réel. Vérifiez séparément les branchements et un retour à l’état vide. Bloquez les outils de mesure et laissez la recherche par portrait désactivée. Utilisez cinq images fictives et trois sessions séparées par studio. Préparez une session propriétaire et deux sessions clientes.
- Avant la session, l’opérateur termine la configuration initiale. Notez séparément la version commune et les éventuels incidents de préparation. Ne recopiez aucune clé, donnée client, photo, adresse, réponse libre ou capture d’écran dans le relevé. N’enregistrez pas la session.
- Répartissez les formats 320 × 568, 320 × 667, 390 × 844, 1 280 × 720 et 1 366 × 768 sur les premières visites, ou documentez les appareils physiques disponibles. Un test à cette taille dans Chromium ne remplace pas une qualification sur appareil réel.

### Première visite sans publication

Pour les deux premières observations, vous pouvez utiliser la vitrine de cette version sur un poste avec écran. Après `npm ci` et `npm run test:e2e:install`, préparez la fenêtre **à l’abri du regard du participant**. Utilisez son code et sa langue.

```sh
npm run pilot:showcase -- --slot A --lang fr
```

Les fenêtres A à E correspondent dans l’ordre aux cinq formats ci-dessus. Une fois le site chargé, vérifiez que seul **Commencer** est visible. Montrez alors la fenêtre. Le premier clic dévoile l’accueil pendant cinq secondes. Posez la première question quand **Continuer** apparaît. Attendez la réponse avant de poursuivre. Un changement d’onglet ou de taille pendant ces cinq secondes interrompt l’observation. Laissez les trois réponses de compréhension vides. Les réponses à la démonstration et la livraison peuvent toujours être enregistrées.

**Continuer** donne accès à la vraie vitrine compilée, à ses galeries fictives et à son portfolio. Le navigateur d’essai affiche les guides du dépôt en texte brut pour observer leur ouverture. Les liens externes ne sont pas envoyés au réseau. La recherche par portrait ne dispose pas d’index dans cet essai. N’entrez aucune donnée personnelle. Après la deuxième observation, fermez la fenêtre ou appuyez sur Entrée dans le terminal avant de lancer le Studio pour la troisième. Les deux commandes utilisent le même dossier de compilation et créent des espaces de données séparés.

### Espace local supervisé pour la livraison

Après `npm ci` et `npm run test:e2e:install` sur un poste avec écran, lancez cette commande pour la première personne. Choisissez ensuite B, C, D et E dans l’ordre. Chaque lancement crée une nouvelle base et un stockage vides, même si la lettre a déjà servi.

```sh
npm run pilot:local -- --slot A --lang fr
```

Le terminal indique les dossiers de l’image d’accueil de 2 700 × 1 800 pixels (`01-Accueil`), des trois photos de livraison (`02-Galerie`) et de la quatrième (`03-Ajout`). Laissez-le ouvert. La première session Chromium est connectée à l’administration du Studio local. Deux sessions clientes indépendantes permettent de vérifier le partage sur ce poste. Utilisez `studio@example.test` et un mot de passe fictif. **Ne partagez pas le lien local à l’extérieur et n’utilisez aucun secret ou cliché personnel.** Appuyez sur Entrée dans le terminal pour tout fermer. Effacez séparément les téléchargements. Turnstile est simulé. Ce parcours mesure la livraison après connexion. Présentez la vitrine de la même version séparément et précisez que l’essai est local.

## Trois observations dans le même ordre

1. **Compréhension.** Dans une nouvelle session, affichez le premier écran de la vitrine chargé pendant cinq secondes, puis masquez-le. Demandez « Qu’est-ce que vous venez de voir et où cela fonctionne-t-il ? » N’indiquez aucun mot clé. Relevez séparément si la personne évoque le site de photographe, les galeries clients et son propre compte Cloudflare. Les trois éléments sont nécessaires.
2. **Démonstration.** Redonnez la main. Demandez « Montrez-moi ce qu’un client peut ouvrir, où vous retrouveriez sa demande de retouche et ce qu’il vous faudrait pour commencer. » Notez l’ouverture de la galerie, la vue du photographe et les prérequis identifiés. Relevez aussi l’ouverture spontanée du guide, sans pointer le lien ni instrumenter la vitrine. Une ouverture n’est pas une installation.
3. **Livraison.** Remettez l’espace préparé et les images de test. Dites « Personnalisez la photo et le titre d’accueil, ajoutez le contact de test puis livrez les trois photos de la galerie à une personne, avec mot de passe et hors annuaire. Montrez ce qu’elle voit. » Démarrez le chronomètre et laissez le studio agir.

**Fin du chronométrage.** Dans un autre navigateur sans session propriétaire, vérifiez la page d’accueil et le contact. La galerie est absente de l’annuaire. Le lien révèle uniquement l’aperçu prévu, un mauvais mot de passe laisse les images inaccessibles et le bon montre exactement trois photos. Contrôlez les droits de téléchargement. Relevez « Non » en cas d’abandon ou d’échec.

**Suite de l’essai.** Demandez un favori sur une photo et une retouche sur une autre. Faites retrouver les deux choix au studio. Demandez-lui d’ajouter la quatrième image puis de compter les clichés visibles. Donnez accès aux deux sessions clientes et repérez la même vignette et le téléchargement correspondant. Faites retirer la galerie et vérifiez par de nouvelles requêtes sans cache le lien, la vignette et le téléchargement dans les deux sessions. Le retrait bloque les nouvelles lectures. Il ne rappelle pas les copies déjà téléchargées.

**À la moindre erreur de confidentialité, arrêtez l’essai.** Si un tiers peut accéder à une photo, si la galerie apparaît dans l’annuaire contre la consigne ou si le retrait n’est pas effectif, cessez les manipulations du participant. Fermez immédiatement l’espace local avec Entrée. Pour un environnement distant, mettez la galerie hors ligne et vérifiez le retrait. Cochez l’erreur dans la fiche. Marquez « Non observé » pour les étapes non effectuées. Cet essai reste un échec même après correction.

**Mesures.** Temps actif en secondes, de la consigne au premier contrôle du lien privé ou à l’abandon, moins l’attente passive. Saisissez à part le temps d’attente des services, transferts et chargements. Comptez les erreurs, les demandes d’aide et les écarts entre ce que le studio pense avoir publié et ce que voit le client. Indiquez le premier obstacle et l’étape de l’arrêt éventuel. Une répétition neutre de la consigne est une précision. Indiquer un bouton, corriger une configuration ou intervenir sur la machine constitue une aide technique. Relevez le niveau d’aide le plus élevé pour chacune des deux phases. La première va de la consigne au contrôle du lien privé inclus. La seconde va des choix du client au retrait. Si la seconde phase n’a pas commencé, choisissez « Non observé » pour cette aide. Après chaque session, sauvegardez le relevé, mettez la galerie hors ligne, vérifiez le retrait, supprimez les données de test et clôturez les accès de l’espace concerné.

## Lire le résultat

- **V03** vise quatre studios sur cinq capables de citer spontanément les trois éléments. **M04** vise quatre livraisons vérifiées sur cinq sans aide technique après configuration. Ce sont deux résultats distincts. La feuille attend cinq observations valides pour chaque seuil. Une première impression interrompue laisse le seuil de compréhension en attente. Après cinq livraisons documentées, la feuille calcule l’autonomie et les deux temps médians, même si une impression a été interrompue. La démonstration a son propre décompte. Tout incident de confidentialité impose une révision immédiate. La première livraison exige la photo, le titre et le contact visibles, un lien privé vérifié et aucun abandon avant la fin de ce contrôle. Un arrêt à l’étape « Autre » ne confirme pas ce contrôle. Une aide technique ou un abandon pendant les choix, l’ajout ou le retrait empêche uniquement de compter le parcours complet autonome.
- **V02 et V05** suivent les ouvertures de la galerie, la compréhension de la vue photographe, les prérequis et les ouvertures du guide. Examinez le premier obstacle et les temps médians avec chaque échec. Une cohorte de cinq studios n’établit pas un taux de conversion commercial.
- Corrigez d’abord les causes de diffusion non souhaitée ou de blocage, puis les incompréhensions fréquentes. Pour un nouvel essai, recommencez avec un relevé vierge et une nouvelle cohorte. Gardez les observations d’une même version ensemble.

<a id="english"></a>
## English protocol

For the first two observations, run `npm ci` and `npm run test:e2e:install`, then `npm run pilot:showcase -- --slot A --lang en` on a desktop. Prepare the page out of sight. Slots A–E correspond to 320 × 568, 320 × 667, 390 × 844, 1280 × 720 and 1366 × 768. Show the window only once **Start** covers the loaded site. Click to reveal the page for five seconds. Collect the answer before **Continue**. A tab switch or resize interrupts the exposure. Discard that observation even if the participant continues to the demo.

The compiled site uses the repository’s sample galleries and portfolio. Links to the guides show local plain-text copies for the opening task. External requests are blocked and portrait search has no index here. Do not enter personal data. Close the window or press Enter in the terminal before running the delivery task. The two commands share the build directory and use separate disposable bindings.

Generate the blank offline worksheet with `npm run pilot:sheet` and open `.artifacts/pilot/Cadrora.html`. Select **EN**. Recruit five volunteer studios already delivering client work, across French and English. Explain the study, obtain agreement and allow them to stop. Use one already configured isolated workspace per studio, unique test credentials, five synthetic images and two separate guest sessions. No customer data, contact details, recording, analytics, passwords or client URLs belong in the record. Use the same release throughout.

Version 3 can resume version 1 and 2 checkpoints. It displays the earlier overall help rating and leaves both phase-specific fields blank. Fill them only when the original observations establish when help was given.

For an on-site delivery task, install dependencies and Chromium using `npm ci` and `npm run test:e2e:install`. In an interactive desktop terminal, run `npm run pilot:local -- --slot A --lang en`. Use B through E for the next four sessions. Each run creates fresh isolated storage, an authenticated owner window, two independent guest sessions and three folders with one 2,700 × 1,800 homepage image (`01-Home`), three gallery images (`02-Gallery`) and one extra photo (`03-Addition`). Use `studio@example.test` and a made-up password. Keep the link on this computer. Press Enter in the terminal to stop, then remove any separate downloads. This local session uses simulated Turnstile. It measures delivery after sign-in. Observe the project site separately on the same revision and label local results.

1. Show the loaded first screen for five seconds and hide it. Ask “What did you just see and where does it run?” Score the photographer's website, client galleries and their own Cloudflare account only when recalled without prompting.
2. Ask “Show me what a client can open, where you would see their retouch request, and what you need to get started.” Record gallery access, owner view, requirements and whether the guide was opened without prompting.
3. Hand over the configured workspace and test media. Ask “Change the homepage photo and title, add the test contact and deliver the three gallery photos privately to one person. Use a password and keep them out of the directory. Show me what the client sees.” Start timing. Check the homepage and contact in a separate browser. Verify absence from the directory, the locked preview, rejection of an incorrect password, three photos with the right password and the requested download rights. Stop timing at first verification or abandonment.

Ask for a favourite on one photo and a retouch request on another. Ask the studio to locate both, add a fourth photo and count the visible images. Unlock both independent guest sessions. Note the same thumbnail and download. After the studio withdraws the gallery, recheck the link, thumbnail and download in both sessions with new requests and no cache. Existing downloaded copies cannot be recalled.

**Stop on any privacy error**, including unintended listing or a photo accessible before unlocking or after withdrawal. Press Enter immediately to close the local workspace. For a remote trial take the gallery offline and confirm the withdrawal. Record a privacy stop. Mark unobserved stages accordingly. That trial remains unsuccessful even after correction, and any privacy error requires review regardless of other results.

Count errors, requests for help and any differences between what the studio believes is live and what the guest sees. Record the first obstacle and any stop point, and separate active seconds from passive waiting. Repeating the task is a clarification. Pointing to a specific control, fixing settings or operating the device counts as technical help. Save the anonymized JSON checkpoint privately after each session. Close access, remove test media and retire that workspace. If the five-second exposure is interrupted, leave all three recall fields blank. Recall, demo and delivery each use their own observations. Five documented deliveries are enough to compute both median times and the delivery result. Review independent thresholds of four out of five for unaided recall of all three elements and four out of five for verified delivery without technical help. First delivery requires a visible homepage photo, title and contact, a verified private link and no stop before that check is complete. An “Other” stop does not establish completion. Record the highest level of help through verification separately from help with choices, addition and withdrawal. Choose “Unobserved” if the second phase never started. Technical help or stopping in that later phase affects only the separate count of full independent workflows. Use median times and guide openings as diagnostics.

## Technical rehearsal

Run `npm run test:showcase` for the timed cover, gallery, sample photographer view, read-only portfolio and offline guide in both languages. Finish the showcase before building Studio.

Use `npm run pilot:local -- --slot A --lang fr --check` to publish the supplied homepage photo from the editor in a disposable workspace and verify the displayed image as a guest. The interactive trial always starts with empty storage.

Run `npm run test:pilot` with Chromium installed to verify the offline form, then five independent Studio databases and buckets, two languages, five viewport sizes, owner and guest sessions, the locked preview, an incorrect password, staged delivery, guest choices, download rights and withdrawal. It does not fill the human observation sheet, contact participants or deploy any site.
