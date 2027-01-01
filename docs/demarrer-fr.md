# Installer Cadrora sur Windows

[English](deployment.md) · [Première livraison privée](livraison-privee.md)

**L’installation se fait dans une fenêtre, sans commande à copier.** Créez votre copie du projet sur GitHub, ouvrez-la sur votre PC, puis double-cliquez sur **Install Cadrora.cmd**. L’assistant vous accompagne jusqu’à votre première connexion.

## Avant de commencer

- Prévoyez un PC Windows avec le droit d’installer des logiciels, un compte [GitHub](https://github.com/signup), un domaine à vous et l’accès à son gestionnaire. Vous pouvez créer votre compte [Cloudflare](https://dash.cloudflare.com/) en cours de route. Il hébergera votre site et vos photos.
- **Choisissez une adresse libre**, par exemple `photos.exemple.fr`. Conservez votre site existant, `www` et les enregistrements de messagerie. Si vous devez transférer la gestion DNS à Cloudflare, faites d’abord vérifier la copie de tous les enregistrements par la personne qui gère votre domaine. Attendez que la zone soit active.
- Cadrora ne facture pas d’abonnement au logiciel. Le domaine, les dépassements des quotas de stockage ou d’opérations et certaines options peuvent être payants. Cloudflare peut demander une carte pour activer le stockage R2. [Voir deux exemples de budget](free-tier.md#budget-fr).

## 1. Créer votre copie et la mettre sur votre PC

1. Ouvrez **[Create a fork](https://github.com/lbouriez/Cadrora/fork)**. Sélectionnez votre compte dans **Owner**, gardez le nom Cadrora, puis cliquez sur **Create fork**.
2. Vérifiez que l’adresse commence par `github.com/VOTRE-COMPTE/Cadrora`. Vous devez pouvoir administrer ce dépôt, utiliser GitHub Actions et créer des environnements de déploiement. Leur disponibilité dépend du forfait et des règles de votre organisation.
3. Installez [GitHub Desktop](https://desktop.github.com/) et connectez-vous. Choisissez **File → Clone repository**, sélectionnez **votre** copie, puis cliquez sur **Clone**. Ouvrez le dossier avec **Repository → Show in Explorer**.

Le **fork** est votre copie sur GitHub. Le **clone** est le dossier relié à cette copie sur votre PC. **Download ZIP** ne conserve pas cette liaison. Les fichiers publiés sur GitHub peuvent être publics. Gardez vos clés, mots de passe et photos de clients hors de ces fichiers.

## 2. Ouvrir l’assistant

1. Dans le dossier cloné, double-cliquez sur **Install Cadrora.cmd**. Windows peut masquer l’extension et afficher **Install Cadrora**. Choisissez **Français** dans la fenêtre.
2. Cliquez sur **Vérifier ce PC** si vous souhaitez contrôler les prérequis sans lancer l’installation. Revenez à l’accueil après le diagnostic.
3. Pour une première installation, gardez les réglages proposés et cliquez sur **Commencer ou reprendre**.

La **recherche par visage** est désactivée par défaut. Pour la prévoir dès la création du site, cochez la case sur l’écran d’accueil avant de commencer. Elle nécessite des ressources supplémentaires et un accord adapté par galerie. Le portrait de recherche reste sur l’appareil. Sa représentation numérique est envoyée au serveur. [Lire les précautions avant activation](livraison-privee.md#donnees).

## 3. Relier vos comptes

- **Votre studio**. Choisissez un nom d’installation durable, par exemple `luna`. Gardez-le pour toute reprise. L’assistant propose d’installer les outils manquants.
- **Profil GitHub**. Si GitHub ouvre une fenêtre avec un code, suivez ses instructions et autorisez la connexion dans le navigateur avec le compte propriétaire de votre copie. Revenez à l’assistant. Cette connexion reste active sur ce PC. Créez votre profil à partir de **Studio** ou choisissez votre profil personnel. Le profil regroupe le design et le contenu de départ.
- **Cloudflare**. Suivez les écrans pour vérifier votre domaine, créer un jeton API, activer R2 et préparer les clés de Turnstile qui protègent les connexions. Saisissez les secrets uniquement dans les champs prévus. La création du premier Worker demande le droit **Workers Admin**. Limitez sa durée puis réduisez les droits après installation. La vérification Turnstile avec un jeton de compte demande aussi un jeton utilisateur temporaire. [Détail des autorisations](deployment-advanced.md#cloudflare-permissions).

## 4. Vérifier le plan et publier

Relisez l’adresse complète, le compte, le dépôt, la branche, le profil, l’environnement et les fichiers. **A** signifie ajout, **M** modification, **D** suppression. En cas de doute, choisissez **Reprendre plus tard**.

Pour publier, saisissez exactement l’adresse affichée, par exemple `photos.exemple.fr`, sans `https://` ni barre finale. Cliquez sur **Publier sur ce domaine**.

L’assistant configure les variables et secrets de l’environnement GitHub. Il active GitHub Actions **pour tout le dépôt** si nécessaire, active le workflow **Publication des sites** (`publish-sites.yml`) puis envoie les fichiers indiqués. Il suit la publication qui prépare la base, le stockage et le Worker, relie le domaine puis vérifie le site en HTTPS.

## 5. Se connecter et livrer

Ouvrez votre adresse en HTTPS puis `/admin/login`. Dans l’assistant, choisissez **Ouvrir le fichier privé**. Copiez uniquement la valeur après `ADMIN_PASSWORD=` dans votre gestionnaire de mots de passe. Pour l’exemple `luna`, le fichier est `.artifacts/instances/luna/admin-credentials.env`. Gardez-le privé. Connectez-vous puis confirmez dans l’assistant avec **Je vois le tableau de bord**.

1. Configurez vos coordonnées, remplacez les photos de démonstration et relisez les textes en français et en anglais.
2. [Livrez une première galerie privée](livraison-privee.md). Vérifiez le lien dans un autre navigateur avant de le donner à un client.
3. [Préparez une sauvegarde](backup.md), [réduisez les droits de publication](deployment-advanced.md#cloudflare-permissions) et [préparez les mises à jour](upgrading.md).

L’administration enregistre les modifications sur votre compte Cloudflare. Envoyer du code sur la branche de publication de GitHub peut mettre à jour **tous** les sites associés à cette branche.

## Faire une pause ou reprendre

À la prochaine question, cliquez sur **Reprendre plus tard**. Les actions déjà effectuées chez les fournisseurs, par exemple l’activation de R2, restent en place. Fermer l’assistant n’annule pas une publication déjà lancée.

Avec le même compte Windows, rouvrez **Install Cadrora.cmd** dans le même dossier. Choisissez **Commencer ou reprendre** et indiquez le même nom d’installation. Gardez le dossier privé `.artifacts/instances/`. Certaines valeurs sont chiffrées pour votre compte Windows. Un nouveau clone ne suffit pas à les récupérer. Si la branche a changé, comparez les versions avant de continuer.

[Options avancées sous Windows](deployment-advanced.md#windows-console) · [Autres systèmes](deployment-advanced.md)
