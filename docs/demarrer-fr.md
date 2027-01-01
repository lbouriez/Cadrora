# Installer Cadrora sur Windows

[English](deployment.md) · [Lire le code de l’assistant](../setup.ps1) · [Première livraison privée](livraison-privee.md)

Prévoyez un ordinateur Windows sur lequel vous pouvez installer des logiciels, un compte [GitHub](https://github.com/signup), un domaine qui vous appartient et l’accès à son gestionnaire. Vous pouvez créer votre compte [Cloudflare](https://dash.cloudflare.com/) en cours de route. Les photos et le site seront hébergés sur ce compte.

**Choisissez une adresse libre**, par exemple `photos.exemple.fr`. Si votre site et vos courriels fonctionnent déjà, conservez le domaine principal, `www` et les enregistrements de messagerie. Si vous devez transférer la gestion DNS à Cloudflare, faites d’abord vérifier la copie de tous les enregistrements par la personne qui gère votre domaine. Attendez que la zone soit active. Un nom déjà utilisé, un doute sur les droits ou une réponse incomplète bloquent la publication.

Cadrora ne facture pas d’abonnement au logiciel. Le domaine, les dépassements des quotas de stockage ou d’opérations et certaines options peuvent être payants. L’activation du stockage R2 peut demander une carte. [Deux exemples de budget](free-tier.md#budget-fr).

## 1. Créer une copie personnelle sur GitHub

1. Cliquez sur **[Create a fork](https://github.com/lbouriez/Cadrora/fork)**. Sélectionnez votre compte dans **Owner**, gardez le nom Cadrora, puis validez **Create fork**.
2. Vérifiez que l’adresse commence par `github.com/VOTRE-COMPTE/Cadrora`. Vous devez pouvoir administrer ce dépôt, utiliser GitHub Actions et créer des environnements de déploiement. Leur disponibilité dépend du forfait et de la visibilité du dépôt. Les règles de votre organisation continuent de s’appliquer.
3. Installez [GitHub Desktop](https://desktop.github.com/) et connectez-vous. Choisissez **File → Clone repository**, sélectionnez **votre** copie, notez le dossier puis cliquez sur **Clone**.

Le **fork** est votre copie sur GitHub. Le **clone** est le dossier de travail relié à cette copie sur votre PC. **Download ZIP** et le téléchargement du seul fichier `setup.ps1` ne conservent pas cette liaison. Le profil et les fichiers publiés sur GitHub peuvent être publics. Gardez vos clés, mots de passe et photos de clients hors de ces fichiers.

## 2. Lancer l’assistant en français

Dans l’Explorateur de fichiers, ouvrez le dossier cloné et double-cliquez sur **Install Cadrora.cmd**. Choisissez **Français**. Vous pouvez d’abord cliquer sur **Vérifier ce PC** pour contrôler les prérequis sans lancer l’installation.

Cliquez sur **Commencer ou reprendre**. L’assistant affiche une question à la fois. Quand GitHub ou Cloudflare s’ouvre dans le navigateur, terminez l’étape puis revenez à l’assistant.

Pour utiliser la console, tapez `powershell` dans la barre d’adresse du dossier et appuyez sur Entrée. Examinez le [script](../setup.ps1) puis copiez cette commande dans la fenêtre.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Language fr
```

- L’assistant vérifie les outils, propose d’installer ceux qui manquent et vous guide pour la connexion à GitHub. La connexion de la ligne de commande reste active sur ce PC.
- Choisissez un nom d’installation durable, par exemple `luna`. Gardez-le pour toute reprise. Créez votre profil à partir de **Studio** ou choisissez votre profil personnel. Le profil regroupe le design et le contenu de départ.
- Suivez les écrans Cloudflare pour vérifier le domaine, créer un jeton API, activer R2 et préparer les clés de Turnstile, qui protège les formulaires. Saisissez les secrets uniquement aux invites prévues. La première création du Worker demande le droit **Workers Admin**. Limitez sa durée puis réduisez les droits après installation. La vérification Turnstile avec un jeton de compte demande aussi un jeton utilisateur temporaire. [Détail des autorisations](deployment-advanced.md#cloudflare-permissions).
- **La recherche par portrait est désactivée par défaut.** Elle s’active dans **Options de l’installation** avant de commencer (`-FaceSearch` en console). Prévoyez des ressources supplémentaires et un accord adapté par galerie. Le portrait de recherche reste sur l’appareil, sa représentation numérique est envoyée au serveur. [Lire les précautions avant activation](livraison-privee.md#donnees).

Vous pouvez visualiser les écrans fictifs hors ligne en ajoutant `-Preview` à la commande. **`-PublishFromPC` publie réellement sur Cloudflare** depuis ce PC. Gardez la commande ci-dessus pour la publication automatique depuis votre copie GitHub.

## 3. Vérifier le plan, suspendre ou publier

Relisez l’adresse complète, le compte, le dépôt, la branche, le profil, l’environnement et les fichiers. **A** signifie ajout, **M** modification, **D** suppression. En cas de doute sur un changement, suspendez le processus.

| À la confirmation finale | Effet |
| --- | --- |
| Cliquer sur **Reprendre plus tard** ou appuyer sur **Entrée** sans rien écrire en console | Le plan est sauvegardé localement et la publication est suspendue. Les actions que vous avez déjà effectuées chez les fournisseurs, par exemple l’activation de R2, restent en place. |
| Saisir exactement votre domaine, par exemple `photos.exemple.fr`, sans `https://`, puis cliquer sur **Publier sur ce domaine** ou valider en console | L’assistant configure les variables et secrets de l’environnement GitHub. Il active GitHub Actions **pour tout le dépôt** si nécessaire, active le workflow **Publication des sites** (`publish-sites.yml`) puis envoie les fichiers indiqués. Il suit la publication qui prépare la base, le stockage et le Worker, relie le domaine puis vérifie le site en HTTPS. |

**Pour reprendre**, revenez dans le même dossier avec le même compte Windows, rouvrez l’assistant et donnez le même nom d’installation. Gardez le dossier privé `.artifacts/instances/`. Certaines valeurs sont chiffrées pour votre identité Windows. Un nouveau clone ne suffit pas à les récupérer. Si la branche a changé, comparez les versions avant de continuer. Fermer l’assistant n’annule pas une publication GitHub déjà lancée.

## 4. Se connecter et livrer

Ouvrez votre propre adresse en HTTPS puis `/admin/login`. Le mot de passe d’administration se trouve dans `.artifacts/instances/luna/admin-credentials.env` pour l’exemple `luna`. Conservez-le dans un coffre privé. N’envoyez jamais ce fichier au support.

1. Configurez vos coordonnées, remplacez les photos de démonstration et relisez les textes en français et en anglais.
2. [Livrez une première galerie privée](livraison-privee.md). Ouvrez le lien dans un second navigateur avant de le donner à un client.
3. [Préparez et vérifiez une sauvegarde](backup.md). [Réduisez les droits de publication](deployment-advanced.md#cloudflare-permissions) et [préparez les mises à jour](upgrading.md).

Les modifications faites dans l’administration sont enregistrées sur votre compte Cloudflare. Envoyer du code sur la branche de publication de GitHub peut mettre à jour **tous** les sites associés à cette branche.

[Référence de l’assistant Windows](guided-windows-setup.md) · [Autres systèmes et installation avancée](deployment-advanced.md)
