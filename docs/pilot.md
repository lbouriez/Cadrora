# Observer cinq premières livraisons

[English protocol](#english) · [Guide Windows](demarrer-fr.md) · [Livraison privée](livraison-privee.md) · [Qualification du compte et de Windows](deployment-qualification.md)

Ce protocole sert à vérifier la compréhension de la vitrine, les ouvertures du guide et l’autonomie des studios après configuration. Le fichier de départ est vide. Les répétitions automatisées ne mesurent pas l’expérience de photographes.

## Matériel et protection des participants

Exécutez `npm run pilot:sheet` depuis la version à tester, puis ouvrez `.artifacts/pilot/Cadrora.html` dans le navigateur de l’observateur. Le document autonome est bilingue et fonctionne hors ligne. **Enregistrer le relevé** télécharge les cinq fiches sous forme de fichier JSON. **Reprendre un relevé** recharge ce fichier. Conservez-le dans un emplacement privé. **Imprimer le bilan** produit uniquement le récapitulatif. Fermer l’onglet sans enregistrer perd les réponses.

- Recrutez cinq studios volontaires, dont des francophones et des anglophones, sans lien avec le développement du produit. Expliquez l’usage du relevé et la possibilité d’arrêter. Ne leur montrez ni la fiche ni les critères à l’avance.
- Prévoyez cinq espaces de test distincts A à E. Un espace dispose de ses propres identifiants de test, de sa base et de son stockage privés, sans client réel. Vérifiez séparément les branchements et un retour à l’état vide. Bloquez les outils de mesure et laissez la recherche par portrait désactivée. Utilisez deux photos de test sans données personnelles et deux navigateurs séparés par studio.
- Avant la session, l’opérateur termine la configuration initiale. Notez séparément la version commune et les éventuels incidents de préparation. Ne recopiez aucune clé, donnée client, photo, adresse, réponse libre ou capture d’écran dans le relevé. N’enregistrez pas la session.
- Répartissez les formats 320 × 568, 320 × 667, 390 × 844, 1 280 × 720 et 1 366 × 768 sur les premières visites, ou documentez les appareils physiques disponibles. Un test à cette taille dans Chromium ne remplace pas une qualification sur appareil réel.

### Espace local supervisé pour la livraison

Après `npm ci` et `npm run test:e2e:install` sur un poste avec écran, lancez cette commande pour la première personne. Choisissez ensuite B, C, D et E dans l’ordre. Chaque lancement crée une nouvelle base et un stockage vides, même si la lettre a déjà servi.

```sh
npm run pilot:local -- --slot A --lang fr
```

Le terminal indique le dossier des deux images d’exemple. Laissez-le ouvert. La première fenêtre Chromium est connectée à l’administration du Studio local. La seconde est une session visiteur indépendante sur le même poste. Le participant peut y vérifier son lien avec un mot de passe fictif. **Ne partagez pas le lien local à l’extérieur et n’utilisez aucun secret ou cliché personnel.** La touche Entrée dans le terminal ferme les fenêtres et libère l’espace après l’entretien. Effacez séparément les éventuels téléchargements. Le simulateur remplace Turnstile et coupe les requêtes externes de ces pages. Il sert à l’observation de la livraison après connexion. Mesurez la découverte de la vitrine séparément sur la même version et consignez le mode local. L’hébergement, les droits du fournisseur et les appareils physiques demandent leurs propres essais.

## Trois observations dans le même ordre

1. **Compréhension.** Dans une nouvelle session, affichez le premier écran de la vitrine chargé pendant cinq secondes, puis masquez-le. Demandez « Qu’est-ce que vous venez de voir et où cela fonctionne-t-il ? » N’indiquez aucun mot clé. Relevez séparément si la personne évoque le site de photographe, les galeries clients et son propre compte Cloudflare. Les trois éléments sont nécessaires.
2. **Démonstration.** Redonnez la main. Demandez « Montrez-moi ce qu’un client peut ouvrir, où vous retrouveriez sa demande de retouche et ce qu’il vous faudrait pour commencer. » Notez l’ouverture de la galerie, la vue du photographe et les prérequis identifiés. Relevez aussi l’ouverture spontanée du guide, sans pointer le lien ni instrumenter la vitrine. Une ouverture n’est pas une installation.
3. **Livraison.** Remettez uniquement l’adresse de l’espace A à E déjà configuré, ses accès de test et les deux images. Dites « Livrez ces deux photos à une personne qui seule doit avoir accès au lien et aux images. Montrez ce qu’elle voit. » Chronométrez dès la remise de la consigne. Ne faites aucune manipulation. Si le studio réclame une aide, consignez le niveau le plus élevé et le premier obstacle rencontré.

**Critère de fin.** Dans un second navigateur sans session d’administration, la galerie est absente de l’annuaire, le lien révèle uniquement l’aperçu, un mauvais mot de passe laisse les images inaccessibles et le bon montre exactement deux photos. Vérifiez les options de téléchargement demandées. Enregistrez « Non » si la personne abandonne ou si un critère manque. Comptez une erreur à chaque action rejetée ou choix à corriger. Ne déduisez pas une erreur du seul temps passé.

**Mesures.** Temps actif en secondes, de la consigne au contrôle final ou à l’abandon, moins l’attente passive. Saisissez à part le temps d’attente des services, transferts et chargements. Une répétition neutre de la consigne est une précision. Indiquer un bouton, corriger une configuration ou intervenir sur la machine constitue une aide technique. Après chaque session, sauvegardez le relevé, mettez la galerie hors ligne, vérifiez le retrait, supprimez les données de test et clôturez les accès de l’espace concerné.

## Lire le résultat

- **V03** vise quatre studios sur cinq capables de citer spontanément les trois éléments. **M04** vise quatre livraisons vérifiées sur cinq sans aide technique après configuration. Ce sont deux résultats distincts. La feuille n’émet aucune décision avant cinq fiches complètes.
- **V02 et V05** suivent les ouvertures de la galerie, la compréhension de la vue photographe, les prérequis et les ouvertures du guide. Examinez le premier obstacle et les temps médians avec chaque échec. Une cohorte de cinq studios n’établit pas un taux de conversion commercial.
- Corrigez d’abord les causes de diffusion non souhaitée ou de blocage, puis les incompréhensions fréquentes. Pour un nouvel essai, recommencez avec un relevé vierge et une nouvelle cohorte. Gardez les observations d’une même version ensemble.

<a id="english"></a>
## English protocol

Generate the blank offline worksheet with `npm run pilot:sheet` and open `.artifacts/pilot/Cadrora.html`. Select **EN**. Recruit five volunteer studios across French and English. Explain the study, obtain agreement and allow them to stop. Use one already configured isolated workspace per studio, unique test credentials, two fictional images and a separate visitor browser. No customer data, contact details, recording, analytics, passwords or client URLs belong in the record. Use the same release throughout.

For an on-site delivery task, install dependencies and Chromium using `npm ci` and `npm run test:e2e:install`. In an interactive desktop terminal, run `npm run pilot:local -- --slot A --lang en`. Use B through E for the next four sessions. Each run creates fresh isolated storage, an authenticated owner window, a separate guest window and a folder with two fictional photos. Use a made-up password. Keep the link on this computer. Press Enter in the terminal to stop, then remove any separate downloads. This local session uses simulated Turnstile. It measures delivery after sign-in. Observe the project site separately on the same revision and label local results.

1. Show the loaded first screen for five seconds and hide it. Ask “What did you just see and where does it run?” Score the photographer's website, client galleries and their own Cloudflare account only when recalled without prompting.
2. Ask “Show me what a client can open, where you would see their retouch request, and what you need to get started.” Record gallery access, owner view, requirements and whether the guide was opened without prompting.
3. Hand over the configured workspace and two images. Ask “Deliver these two pictures privately to one person. Show me what they can see.” Start timing. Verify absence from the directory, the locked preview, rejected wrong password, both photos after successful unlock and intended download policy from a second browser. A stop or missed condition counts as an unsuccessful attempt.

Count corrections, record the first obstacle, and separate active seconds from passive waiting. Repeating the task is a clarification. Pointing to a specific control, fixing settings or operating the device counts as technical help. Save the anonymized JSON checkpoint privately after each session. Close access, remove test media and retire that workspace. Review independent thresholds of four out of five for unaided recall of all three elements and four out of five for verified delivery without technical help. Use median times and guide openings as diagnostics.

## Technical rehearsal

Run `npm run test:pilot` with Chromium installed to verify the offline form, then five independent Studio databases and buckets, two languages, five viewport sizes, owner and visitor sessions, the locked preview, an incorrect password, two photos, download rights and offline withdrawal. It does not fill the human observation sheet, contact participants or deploy any site.
