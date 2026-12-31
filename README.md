# Cadrora

**[Installer Cadrora sur Windows en français](docs/demarrer-fr.md)** · [Première livraison privée](docs/livraison-privee.md) · [Coûts et limites](docs/free-tier.md#budget-fr)

Présentez votre travail et livrez vos photos en français et en anglais, sur votre domaine et votre compte Cloudflare. Créez votre propre copie sur GitHub, clonez-la sur votre PC puis ouvrez PowerShell dans ce dossier.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Language fr
```

À la confirmation finale, **Entrée enregistre le plan et suspend la publication**. Saisissez le nom d’hôte complet pour publier. Après confirmation, l’assistant active GitHub Actions pour tout le dépôt si nécessaire et active le workflow **Publication des sites**. Le [guide français](docs/demarrer-fr.md) explique les droits, les frais éventuels et la reprise.

---

**Your photography website and client galleries, on your own account.**

Show your work, present your services and share photos through public or password-protected galleries. Manage your content from your browser, in **English or French**.

[Explore the demo](https://cadrora.com/) · [Install your site](docs/deployment.md) · [Review the installer source](setup.ps1)

## Install on Windows

You need a **Windows computer**, a **GitHub account** and a **domain you own**. Have access to your Cloudflare account, or create one when the assistant asks. No programming knowledge is needed for the guided setup.

1. **[Create your fork](https://github.com/lbouriez/Cadrora/fork)** — your own copy of this project on GitHub.
2. **Clone your fork to your computer** using Git or GitHub Desktop. The [installation guide](docs/deployment.md) explains how; downloading a ZIP is not enough.
3. **Open PowerShell in that folder** and run [setup.ps1](setup.ps1):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Language en
```

[Guide d’installation en français](docs/demarrer-fr.md)

The assistant installs missing tools, creates your studio profile or lists your existing profiles, and guides you through creating the Cloudflare API token and Turnstile keys. Review the files, hostname and GitHub branch. **Press Enter to save and pause, or type the exact hostname to approve publication.** After approval, the assistant enables GitHub Actions for the entire repository if needed and enables the **Publication des sites** workflow. It configures your GitHub environment and pushes the listed files to publish on Cloudflare.

**Need to stop?** Run the same command later and use the same installation name to resume. Keep the project folder and its saved installation files.

## What you get

- A website for your portfolio, services and contact details.
- Galleries with separate choices for listing, password protection and downloads. Anyone with an unlisted link can still see the title, date and description. [Test your first private delivery](docs/after-deployment.md#private-delivery).
- An administration area to manage your photos and site content.
- Optional face search is off by default. The reference photo stays in the browser. A numerical representation of the face is sent to the server for matching. [Data and retention](docs/privacy.md).

Your site runs on **your Cloudflare account**. Hosting and your domain may cost money. See [costs and usage limits](docs/free-tier.md). The demo's sample photos and text should be replaced before sharing your site.

## Useful guides

- [Install on Windows](docs/deployment.md) · [Advanced installation for macOS or Linux](docs/deployment-advanced.md)
- [Personalize it and prepare to launch](docs/after-deployment.md)
- [Manage galleries and settings](docs/admin-guide.md)
- [Update an existing site](docs/upgrading.md)
- [Back up and rehearse a recovery](docs/backup.md)
- [Features](docs/features.md) · [Privacy](docs/privacy.md)
- [Contribute](CONTRIBUTING.md) · [Technical documentation](docs/technical/README.md)

## License

Cadrora uses the [PolyForm Perimeter License 1.0.1](LICENSE.md). You may fork and customize it for your own photography website and business. The license does not permit competing products or services, such as a hosted gallery platform. The license text governs these permissions and restrictions. See also [third-party notices](THIRD_PARTY_NOTICES.md).
