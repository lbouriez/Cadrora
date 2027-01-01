# Première livraison privée

[Installation Windows](demarrer-fr.md) · [English](after-deployment.md#private-delivery) · [Sauvegarde](backup.md)

Préparez deux petites images sans personne identifiable pour la galerie et une photo d’au moins **2 560 px de large** pour l’accueil. Le portrait de la page À propos demande aussi cette largeur après orientation. Utilisez deux navigateurs indépendants. Gardez le premier pour l’administration. Sur le second, utilisez un autre profil ou un téléphone qui n’a jamais ouvert cette galerie. Dans votre session d’administration, Cadrora peut vous montrer des photos sans demander de mot de passe.

## Avant la première séance

Ces étapes décrivent le modèle Studio. Si l’accueil présente un diaporama, ouvrez **Réglages du site → Accueil → Modifier les séances**. Chaque séance à la une fournit sa photo, son texte et son cadrage. L’image de secours sert uniquement aux aperçus des liens partagés.

1. Dans **Réglages du site → Contact**, renseignez un courriel ou un téléphone professionnel. Cliquez sur **Enregistrer les réglages publics**. Vérifiez le lien depuis l’accueil et une séance. Dans **Séances**, vous pouvez ajouter un **Lien de réservation** HTTPS public, sans identifiant ni jeton privé. Videz ce champ pour rétablir le contact direct.
2. Dans **Réglages du site → Accueil → Introduction de l’accueil**, modifiez le titre sans l’enregistrer. Transférez la photo. **« Photo de l’introduction publiée »** concerne uniquement l’image. Tant que le texte est en attente, une autre fenêtre doit montrer l’ancien titre avec la nouvelle photo.
3. Ouvrez **Traductions** à côté des champs de l’introduction. Relisez les textes, la description accessible de la photo et les boutons en français et en anglais. Vérifiez le cadrage sur téléphone, puis choisissez **Enregistrer l’introduction**.
4. Dans **Site Web**, vérifiez le nom et les langues. Cliquez sur **Enregistrer les réglages publics**. Après une minute, rechargez l’accueil dans l’autre navigateur pour vérifier la photo, chaque traduction activée et le lien de contact.
5. Remplacez le portrait, les images, les tarifs et les textes d’exemple dans l’administration. Masquez les rubriques inachevées. Le logo, l’icône d’onglet et les images de secours font partie du [profil à republier](upgrading.md).

## Préparer un lien discret

Dans **Galeries**, créez une galerie. Donnez-lui un titre neutre, par exemple « Séance 24 ». Vérifiez la date de la séance. Le formulaire demande un seul titre et une seule description pour les deux langues. Évitez les noms de famille, les adresses et les informations personnelles dans le titre et la description.

| Choix | Conséquence pour un visiteur |
| --- | --- |
| **Protégée par mot de passe** | Le lien montre le titre, la date et la description avant déverrouillage. Les photos ne sont accessibles qu’après vérification. |
| **Non répertoriée** | Le lien fonctionne. La galerie ne figure pas dans les listes publiques. Toute personne qui reçoit un lien sans protection peut ouvrir les photos. |
| **Publiée** avec affichage dans l’annuaire | Si l’annuaire est actif, une carte peut y présenter les informations de la séance. Pour une galerie protégée, l’accès aux photos reste verrouillé. |
| **Brouillon**, **hors ligne** ou échéance passée | Le serveur refuse les nouvelles demandes. Une image déjà chargée ou téléchargée peut rester visible. |

Pour cet essai, gardez la protection par mot de passe, choisissez un mot de passe inédit et laissez l’affichage dans l’annuaire décoché. Les données de l’aperçu comprennent également l’identifiant, l’adresse courte, les éventuelles traductions, la catégorie de séance, la date de création et, si elle est définie, l’échéance. L’aperçu ne doit contenir aucun secret.

<a id="donnees"></a>
## Avant d’activer une option

- **Téléchargements et originaux.** Un original conserve ses octets et peut contenir les données EXIF, la date, le modèle d’appareil ou les coordonnées GPS. Masquer les métadonnées à l’écran ne nettoie pas le fichier. Retirez les informations indésirables avant import. Si vous autorisez les téléchargements, vérifiez le fichier réellement remis.
- **Reprise d’un import.** Gardez les originaux. Pour pouvoir reprendre un transfert, ouvrez une fenêtre normale dans un profil réservé au studio. Fermer une session de navigation privée peut effacer ses copies locales. Les fichiers de reprise disparaissent à mesure que les photos sont prêtes ou à l’annulation définitive. Après une interruption, reprenez le lot dans le même profil ou effacez les copies devenues inutiles depuis l’import. La suppression locale laisse les fichiers publiés en place.
- **Recherche par portrait.** Laissez-la inactive pour cette première livraison. Avant de l’activer, vérifiez les autorisations, la durée de conservation, les informations remises aux personnes concernées et la procédure d’effacement. Les images de la galerie sont analysées pour construire un index. Le portrait de recherche reste sur l’appareil de l’invité. Sa représentation numérique est transmise au serveur puis à Cloudflare Vectorize pour trouver des correspondances dans cette galerie. L’index est distinct des originaux. La mise hors ligne ne l’efface pas. [Fonctionnement et protection des données](face-search.md).

Si deux onglets modifient la galerie, changer le titre conserve la date de fin enregistrée dans l’autre onglet. En cas de conflit sur les mêmes réglages, choisissez **Utiliser les réglages récents** ou **Garder ma version**. Relisez le résultat, saisissez à nouveau le mot de passe si vous le changez, puis enregistrez.

## Publier et contrôler depuis le second navigateur

1. Dans la confirmation du brouillon, vérifiez le titre puis cliquez sur **Importer des photos**. Importez une photo. Quand elle est prête, suivez **Vérifier avant publication**. Le lien est encore inactif. Ouvrez **Réglages de la galerie** pour choisir la couverture et vérifier les téléchargements. Choisissez **Non répertoriée**, puis **Publier la galerie**. Relisez **Visible avant le mot de passe** avant de copier le lien.
2. Dans l’autre navigateur, vérifiez que la galerie est absente de l’annuaire s’il est activé. Ouvrez le lien dans chaque langue activée. Vérifiez le titre, la date, la description et l’absence de clichés. Un mauvais mot de passe doit laisser les photos verrouillées. Entrez le bon et contrôlez la première photo ainsi que l’absence ou le contenu du téléchargement.
3. Importez une deuxième photo depuis l’administration. **Publier la nouvelle photo** conserve le même accès. Vérifiez le compteur **Photos publiées**, puis rechargez le lien de l’invité. Il doit afficher deux photos distinctes. Vérifiez aussi l’affichage sur téléphone.
4. Après ces contrôles, transmettez le lien et le mot de passe par des canaux distincts. Toute personne qui possède les deux peut entrer. Les cœurs et les choix de retouche sont partagés entre les invités de cette galerie.

## Recevoir des choix pour Lightroom

Dans une galerie protégée, activez la sélection pour retouche puis ouvrez les sélections dans l’administration. Dans **Validation par vos clients**, indiquez un nombre exact de photos entre 1 et 200, par exemple 12 sur une série de 13. Sans quota, les choix restent libres. Le cœur reste indépendant.

Le quota doit inclure toutes les photos déjà cochées. Si les invités en ont choisi plus de 200 en mode libre, demandez-leur de décocher des photos pour revenir à 200 ou moins. Cliquez ensuite sur **Actualiser la sélection** pour pouvoir fixer le quota. Vous pouvez aussi conserver le choix libre.

Les invités utilisent la coche, puis **Relire les choix et ajouter des notes**. Chacun peut voir et modifier la liste commune et ses notes. En cas de modification concurrente, choisissez **Actualiser la sélection**, vérifiez les choix puis recommencez l’action. Si deux personnes ont modifié la même note, comparez la version reçue à votre brouillon. Choisissez **Garder la note reçue** ou **Remplacer par mon brouillon**. Enregistrez chaque note avant **Valider la sélection**. Une fois le nombre atteint et la remise confirmée, la liste est datée et bloquée.

Le studio peut **Copier pour Lightroom** pour filtrer les noms sans extension dans Lightroom Classic. Contrôlez le nombre de résultats. Le fichier TXT contient les noms exacts, le fichier JSON distingue les doublons et contient la date, les identifiants et les notes. **Rouvrir la sélection** permet une nouvelle remise et conserve la version précédente dans l’historique. Un nom et une note déjà remis peuvent y rester après retrait du cliché, jusqu’à la suppression de la galerie. Évitez toute information sensible.

## Utiliser le module Lightroom Classic

1. Dans l’import de la galerie, ouvrez **Importer depuis Lightroom Classic** et téléchargez le module. Décompressez le ZIP dans un emplacement permanent. Dans Lightroom Classic, ouvrez **Fichier → Gestionnaire de modules externes → Ajouter** et sélectionnez `Cadrora.lrplugin`.
2. Dans la bibliothèque, sélectionnez les originaux de la séance. Dans les modules externes, choisissez **Préparer des JPEG pour Cadrora**. Gardez ensemble les JPEG et `Cadrora.txt` dans le nouveau dossier. Choisissez ce dossier dans Cadrora. Vérifiez le nombre et la galerie avant l’envoi. Publiez séparément.
3. Après les choix des clients, ouvrez **Sélections** et exportez le fichier `.cadrora` de la version validée ou de la liste actuelle. Dans Lightroom Classic, sélectionnez les originaux de la séance puis lancez **Importer une sélection Cadrora**. Vérifiez le bilan et confirmez la création de la collection.

`IMG_42.jpg` peut retrouver `IMG_42.CR3`. Conservez les noms des fichiers et filtrez sur les RAW si vous avez aussi des JPEG. Le module ignore les copies virtuelles et écarte les correspondances ambiguës. Les RAW et les retouches restent sur votre ordinateur. Protégez les listes de noms comme vos autres fichiers clients.

## Suivre une livraison

Dans **Galeries**, cliquez sur **Statistiques**. Choisissez 7, 30 ou 90 jours et touchez **Ouvertures** ou **Téléchargements** pour changer le graphique. Ouvrez le détail quotidien pour exporter le CSV. Les jours suivent l’heure UTC. Les données commencent à la mise à jour du site.

Une actualisation peut produire une autre ouverture. Un ZIP de 12 photos peut compter 12 téléchargements. Le volume correspond aux fichiers servis, sans confirmation de l’enregistrement sur l’appareil. Les chiffres sont approximatifs. Le panneau **État actuel** affiche les choix à cet instant, quelle que soit la période du graphique. Les coups de cœur publics restent dans le navigateur.

## Arrêter la diffusion et choisir quoi conserver

- Une durée limitée correspond à la date et l’heure de la séance plus le nombre de jours de 24 heures. Pour une nouvelle date saisie, le point de départ est midi dans le fuseau utilisé à la saisie. **Vérifiez l’heure de fin affichée**, surtout pour une séance passée ou un changement d’heure. La durée commence à la séance, même si vous publiez plus tard. Sans limite, prévoyez un retrait manuel.
- Pour arrêter l’accès immédiatement, ouvrez les réglages de la galerie. Dans **Disponibilité pour les visiteurs**, choisissez **Hors ligne**. Cliquez sur **Mettre la galerie hors ligne** et confirmez. Rechargez le lien et une photo dans le navigateur invité déjà déverrouillé. Refaites le test dans une nouvelle fenêtre privée. Le retrait et l’échéance arrêtent les nouvelles lectures. Les copies déjà téléchargées restent chez leurs destinataires.
- Hors ligne, les fichiers conservés occupent toujours de l’espace. Pour retirer les données de recherche, demandez la purge de l’index. Pour effacer la galerie, vérifiez votre sauvegarde puis utilisez la suppression définitive et suivez les tâches de nettoyage dans l’administration. L’effacement est irréversible.
