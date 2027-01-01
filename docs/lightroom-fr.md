# Lightroom Classic avec Cadrora (bêta)

[English](lightroom.md) · [Première livraison privée](livraison-privee.md)

Préparez une galerie à partir de vos photos retouchées. Après la sélection de vos clients, retrouvez les originaux correspondants dans une nouvelle collection Lightroom Classic.

> **Version bêta.** Le module reste à valider dans l’application Adobe. Essayez les deux sens dans un catalogue de test avec trois photos sans données sensibles avant de l’utiliser pour une livraison client.

Le module fonctionne avec **Lightroom Classic sur ordinateur**. Il travaille localement, sans identifiants Adobe ou Cadrora. Vous confirmez chaque envoi dans votre navigateur. Il ne synchronise pas Lightroom sur mobile ni dans le nuage.

## 1. Installer le module

1. Connectez-vous à l’administration avec le compte propriétaire. Pour cet essai, [créez une galerie protégée et non répertoriée](livraison-privee.md#préparer-un-lien-discret). Seules les galeries protégées partagent les coups de cœur avec le studio.
2. Dans **Galeries**, ouvrez l’import de cette galerie puis **Importer depuis Lightroom Classic (BÊTA)**. Cliquez sur **Télécharger le module BÊTA (.zip)**. Le même ZIP est disponible dans les sélections de la galerie.
3. Décompressez le ZIP dans un dossier permanent. Gardez le dossier `Cadrora.lrplugin` intact. Sur Mac, il peut ressembler à un seul fichier.
4. Dans Lightroom Classic, ouvrez **Fichier → Gestionnaire de modules externes → Ajouter** et sélectionnez `Cadrora.lrplugin`. Vérifiez que **Cadrora (BÊTA)** est activé. Les deux commandes apparaissent dans **Bibliothèque → Module externe - Extras**.

## 2. Préparer les JPEG dans Lightroom Classic

Dans la bibliothèque, sélectionnez les originaux de la séance. Pour votre premier essai, choisissez trois fichiers aux noms distincts, par exemple `IMG_41.CR3`, `IMG_42.CR3` et `IMG_43.CR3`. Écartez les vidéos et les copies virtuelles. Si vous avez des paires RAW et JPEG, filtrez d’abord sur les RAW.

Lancez **Préparer des JPEG pour Cadrora (BÊTA)…** et choisissez un dossier parent. Lightroom crée un nouveau sous-dossier pour les JPEG retouchés en sRVB, jusqu’à 3 840 pixels sur le grand côté. Attendez la confirmation et la création du reçu `Cadrora.txt`. Laissez les fichiers ensemble, sans les renommer. Vos RAW restent sur votre ordinateur.

## 3. Vérifier, envoyer et publier

1. Dans l’import Cadrora, ouvrez **Importer depuis Lightroom Classic (BÊTA)** puis **Choisir le dossier Lightroom**. Sélectionnez le sous-dossier contenant les JPEG et le reçu.
2. Cadrora vérifie le dossier sur votre appareil. Contrôlez le nom de la galerie et le nombre de JPEG, puis cliquez sur **Envoyer les photos**. Le reçu reste local.
3. Vérifiez les images et les options de téléchargement. Si vous conservez et proposez les originaux, les invités peuvent recevoir les JPEG exportés avec les métadonnées qu’ils contiennent. **Publiez la galerie séparément.** Ouvrez son lien dans un second navigateur sans session d’administration et saisissez le mot de passe de la galerie.

## 4. Retrouver les choix sur les originaux

1. Dans le second navigateur, ajoutez un cœur sur la photo issue de `IMG_42.CR3`. Dans l’administration, ouvrez **Sélections** pour cette galerie protégée, puis les coups de cœur. Dépliez **Lightroom Classic (BÊTA)** et choisissez **Exporter la liste .cadrora**.
2. Pour une livraison, préférez la **sélection validée** avec son numéro de version. Les choix de retouche actuels et les coups de cœur sont aussi disponibles. Ils peuvent évoluer après l’export.
3. Dans Lightroom Classic, sélectionnez les trois originaux de cette séance. Lancez **Bibliothèque → Module externe - Extras → Importer une sélection Cadrora (BÊTA)…**. Ouvrez le fichier `.cadrora`, vérifiez le bilan et confirmez la création de la collection.
4. Dans cet exemple, la collection doit contenir uniquement **`IMG_42.CR3`**. Contrôlez le nom du fichier en plus du nombre de correspondances. Les retouches, les étoiles et les libellés de couleur restent inchangés.

Le fichier `.cadrora` contient les noms de fichiers et les références de la liste, sans les photos, les notes ni les mots de passe. Traitez-le comme une donnée client. Le reçu `Cadrora.txt` sert uniquement à l’envoi des JPEG.

## En cas de problème

- **Dossier refusé** — Choisissez le sous-dossier créé par le module. Des fichiers ajoutés, manquants, renommés ou dans un sous-dossier empêchent la vérification. Après une annulation, recommencez l’export dans un nouveau dossier.
- **Aucun sélecteur de dossier** — Déposez uniquement les JPEG dans l’import classique. Vérifiez vous-même que le lot est complet.
- **Nom manquant ou ambigu** — Le module compare les noms sans extension. Il ignore la casse des lettres de A à Z. Tous les autres caractères doivent correspondre. Deux fichiers `IMG_42` dans des séances différentes peuvent être confondus. Limitez la sélection aux originaux de la bonne séance. Le module écarte les correspondances ambiguës.
- **Liste trop grande** — Le module accepte jusqu’à 10 000 photos et 4 Mio par liste. Les limites de votre galerie et de votre stockage continuent de s’appliquer.
- **Sans module** — Utilisez le filtre **Copier pour Lightroom** ou le fichier TXT d’une sélection validée. Vérifiez les noms un à un. Le JSON permet de retrouver les identifiants et les notes.
