# Votre site / Your website

Ce dossier est votre point de départ. Il partage les composants, les galeries et
l'administration de Cadrora ; il ne contient aucune clé privée.

## Personnaliser / Customize

- **Administration → Réglages du site** : nom, coordonnées, textes FR/EN, photos,
  séances, tarifs et visibilité des pages. Ces valeurs restent prioritaires lors
  des prochaines publications. / These saved settings survive deployments.
- **`profile.json`** : identité et langue par défaut, description et icône.
- **`site.ts`** : textes de départ FR/EN, composition de l'accueil et choix des
  photos fournies. / Bilingual fallback copy and shared page composition.
- **`theme.css`** : couleurs et typographie à travers les tokens sémantiques.
- **`initial-settings.sql`** s’exécute après les migrations à chaque publication
  si le profil le déclare. Avant la première publication, vérifiez que le nom et
  la langue correspondent à `profile.json`. Gardez les conditions `WHERE` qui
  préservent les choix du propriétaire. / Each release runs the declared file
  after migrations. Match the name and language to `profile.json` before the
  first release and keep the `WHERE` clauses that protect owner settings.

Les images fournies sont des illustrations de départ : remplacez-les par vos
propres photos avant de partager votre site. Aucun contact, tarif, témoignage ou
lieu d'activité n'est inventé. / Replace the starter photos with your own work.

Enregistrez vos modifications puis poussez-les sur la branche choisie pendant
l'installation : l'action **Publication des sites** vérifie et publie le site.
Les changements effectués dans l'administration sont enregistrés directement,
sans commit Git. / Admin changes do not need a Git push.

La configuration publique de publication se trouve dans `.cadrora/deployments/`.
Les clés sont dans l'environnement GitHub de cette installation : jamais ici.

## Avant de partager

1. Dans Réglages du site, ajoutez un courriel public ou un numéro de téléphone et votre zone de déplacement. Sans moyen de contact, les visiteurs peuvent déjà explorer les séances. L’adresse de connexion de l’administration reste privée.
2. Remplacez la couverture, précisez ce que montre la photo dans les deux langues puis vérifiez le cadrage sur téléphone. Enregistrez l’introduction. Dans À propos, ajoutez votre portrait si vous le souhaitez. Sans portrait, la page reste textuelle.
3. Un nouveau Studio met à la une Mariages, Famille et Portraits. Modifiez **Inclure sur l’accueil** pour chaque séance et son ordre dans la liste. Vérifiez les prestations, la devise et les tarifs. Remplacez les illustrations ou masquez les offres sans rapport avec votre métier. Vous pouvez aussi configurer un lien de réservation HTTPS pour une séance.
4. Publiez votre première collection avec des photos. Elle apparaît avant les séances. L’annuaire des galeries clients n’apparaît dans le menu que lorsqu’il contient des galeries répertoriées. Envoyez directement les liens non répertoriés à leurs destinataires.
5. Prévisualisez le site dans les langues activées. Testez les actions d’une séance depuis un téléphone, sans envoyer la demande.

## Before sharing

1. Open Site settings and add a public email address or phone number and your service area. Visitors can browse sessions until a contact method is available. The admin sign-in address stays private.
2. Replace the cover, describe it in both languages, review the phone crop and save the Home introduction. Add your own portrait in About if you like. The page shows text alone until you add one.
3. A new Studio features Weddings, Family and Portraits. Change **Include on Home** on each session and reorder the list. Confirm the offer, currency and prices. Replace the sample photos or hide services you do not offer. Optionally add an HTTPS booking link to a session.
4. Publish a collection with photos. It appears before the sessions. The client gallery directory enters the menu when it has a listing. Send unlisted links directly to their recipients.
5. Preview each enabled language and test the session actions on a phone without sending an enquiry.

## Comparer une mise à jour / Review an upgrade

Pour une copie personnalisée, lancez `npm run profile:review -- mon-studio` avec votre identifiant. Le rapport local compare les rubriques et les deux langues. Gardez la présentation actuelle ou choisissez une des modifications proposées. [Guide de mise à jour](../../docs/upgrading.md#before-update).

For a custom copy, run `npm run profile:review -- my-studio` with your profile ID. The local report compares sections in both languages. Keep the current layout or select a proposed change. [Upgrade guide](../../docs/upgrading.md#before-update).
