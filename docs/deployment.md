# Install your photography website

[Guide de démarrage en français](demarrer-fr.md) · [First private delivery](after-deployment.md#private-delivery)

**The Windows wizard takes you from your own copy of Cadrora to your first sign-in.** Clone your copy, then double-click **Install Cadrora.cmd**. You can complete setup without typing commands.

## Before you start

- A **Windows computer** with internet access and permission to install software.
- A **[GitHub account](https://github.com/signup)** that can manage your repository, use GitHub Actions and create deployment environments. Check your plan and any organization policies.
- A **domain you own** and access to its settings. Choose an unused address such as `photos.your-domain.com`. Preserve your existing website, `www` and mail records. If you need to move DNS to Cloudflare, have your domain administrator check all copied records before changing nameservers. Wait for the zone to become active.
- Access to **[Cloudflare](https://dash.cloudflare.com/)**, which will host your site and photos. You can create an account during setup. Cloudflare may request billing details for R2 storage. Review the terms before accepting. [About costs](free-tier.md#budget-en).

## 1. Create your copy and get it onto your PC

1. Open **[Create a fork](https://github.com/lbouriez/Cadrora/fork)**, select your GitHub account as the owner, keep the name `Cadrora`, then click **Create fork**.
2. Check that the address starts with `github.com/YOUR-USERNAME/Cadrora`. This is your copy, called a **fork**.
3. Install **[GitHub Desktop](https://desktop.github.com/)** and sign in. Choose **File → Clone repository**, select **your** fork, and click **Clone**. Use **Repository → Show in Explorer** to open the folder.

The **clone** stays connected to your GitHub repository. **Download ZIP** will not work for this installation. Files you publish on GitHub may be public. Keep passwords, keys and client photos out of those files.

## 2. Open the wizard

1. In the cloned folder, double-click **Install Cadrora.cmd**. If Windows hides file extensions you may see **Install Cadrora**. Choose **English** in the window.
2. To check prerequisites without starting the installation, choose **Check this PC**. Return to the start screen after the check.
3. For your first site, keep the suggested settings and choose **Start or resume**.

**Face search is off by default.** To provision it, tick the box on the welcome screen before starting. This requires additional resources and suitable permission for each gallery. The visitor’s portrait stays on their device. A numerical representation goes to the server. [Review the privacy requirements](after-deployment.md#private-delivery).

## 3. Connect your accounts

- **Your studio**. Choose an installation name such as `luna`. Keep it for future use. The wizard offers to install missing tools.
- **GitHub profile**. If GitHub opens a window with a code, follow its instructions and authorize access in your browser using the account that owns your fork. Return to the wizard. GitHub stays signed in on this PC. Create a profile from **Studio** or choose an existing personal profile. This determines the starting design and content.
- **Cloudflare**. Verify the domain, create an API token, enable storage and obtain your Turnstile keys for sign-in protection. Only enter secrets in the designated fields. The first Worker requires **Workers Admin**. Set a short expiry and [reduce permissions](deployment-advanced.md#cloudflare-permissions) after publication. With an account-owned deployment token, Cloudflare also requires a temporary user token to verify Turnstile.

## 4. Review and publish

Check the full address, account, repository, branch, profile, environment and files. **A** means added, **M** modified and **D** deleted. Choose **Resume later** if you need to check anything.

To publish, type the exact hostname shown, for example `photos.your-domain.com`, without `https://` or a trailing slash. Choose **Publish on this domain**.

The wizard sets up the GitHub environment variables and secrets. It enables GitHub Actions **for the entire repository** if needed, enables the **Publication des sites** workflow (`publish-sites.yml`) and pushes the listed files. It follows deployment while the workflow prepares the database, storage and Worker, connects the domain and checks the HTTPS site.

## 5. Sign in and make it yours

Open **`https://your-website-address/admin/login`**. Choose **Open private file** in the wizard. For `luna` the file is `.artifacts/instances/luna/admin-credentials.env`. Save only the value after `ADMIN_PASSWORD=` in your password manager. Keep the file private. Sign in, then confirm with **I can see the dashboard**.

Add your name, services, photos and contact details. Follow the [launch checklist](after-deployment.md) before sharing a client link. [Prepare a backup](backup.md) and [plan your updates](upgrading.md).

The admin area saves changes directly to your Cloudflare account. Pushing code to the configured branch can publish **all** sites associated with it.

## Pause or resume

Choose **Resume later** at the next question. Changes you have already made with a provider, such as activating R2, stay in place. Closing the window does not cancel a publication already in progress.

Use the **same Windows account** to reopen **Install Cadrora.cmd** in the **same folder**. Choose **Start or resume** and enter the **same installation name**. Keep `.artifacts/instances/` private. Some values are encrypted for your Windows account and cannot be recovered by cloning again. If the branch changed, compare versions before continuing.

[Advanced Windows options](deployment-advanced.md#windows-console) · [Other operating systems](deployment-advanced.md)
