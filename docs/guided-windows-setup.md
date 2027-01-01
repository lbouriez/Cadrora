# Windows installer reference

**Installing for the first time? Start with the short [installation guide](deployment.md).**
This page covers configuration, recovery and validation details for maintainers.

The unit suite always uses Cadrora branding, even inside a studio publication job;
the selected studio is verified by its own build and browser checks. Checkout
identity uses resolved filesystem paths so Windows short names and junction aliases
match the same repository. Windows secret-permission tests retain real ACL checks
with a 60-second budget for tests that start PowerShell processes.

The checked-in `.gitignore` protects `.artifacts/` in every fork, including saved
answers, encrypted keys, credentials, logs and backups. Local environment files
and copied credential files are also ignored. Keep these rules in your fork.
The public profile and `.cadrora/deployments/<instance>.json` are intentionally
versioned so GitHub can publish the selected site. Never force-add private files;
Git ignore rules do not remove a file that was already committed.

Fork Cadrora into your GitHub account, then **clone your fork** to this computer.
A ZIP download is not a Git checkout and cannot be used for automatic updates.
Double-click **Install Cadrora.cmd** in the clone for the bilingual Windows wizard. It starts `setup-ui.ps1` in STA mode. The **Check this PC** button runs diagnostics. The welcome screen has the face search checkbox. Expand **Installation options** for the switches to edit answers, replace the token or publish from this PC. The WPF window waits for the current operation to finish before allowing a pause. The next run uses the same installation name and Windows account. The installer still requires browser sign-in and explicit approval. Close the extra GitHub window only after authorization finishes.

For the console, open the cloned folder in PowerShell and run the following command.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Language fr
```

Use `-Language en` for English. Review the checked-out script before running it.
The assistant guides you through creating the Cloudflare API token and Turnstile keys.

## What the assistant does

1. Checks Node.js and offers a new profile copied from `studio`, or an existing personal profile.
   The upstream `cadrora` and `atelier-giulia` examples are not adopted as customer
   targets. New profiles have bilingual copy, a shared editorial layout, semantic
   theme tokens, a guarded settings seed and a customization README. The assistant
   accepts up to 80 characters when creating a profile. For a hand-edited
   `profile.json`, keep `name` on one line and within the 120-character limit
   for site settings. The installer checks this before writing to GitHub. Once you enter the hostname,
   the assistant checks your profile, installation name and exact hostname
   against the pinned profiles in this checkout before signing in to GitHub.
2. Checks Git and GitHub CLI. Installs missing tools, or opens the official
   download guidance when winget is unavailable. GitHub CLI handles browser login.
   This leaves a signed-in CLI session. Only the assistant's own GitHub Git
   operations use its credential helper. Global Git helpers remain unchanged.
3. Verifies that this is your fork, that the checked-out branch is selected, and
   that your GitHub account can administer its variables, secrets and environments.
4. Opens the Cloudflare account/domain, API-token, R2 and Turnstile pages with
   instructions. It checks the active zone, permissions and widget before continuing.
   Use the [Cloudflare permissions table](deployment-advanced.md#cloudflare-permissions).
   Turnstile requires a temporary user token when using an account-owned
   publication token. The assistant never saves that temporary value.
   Before configuring GitHub, the installer checks DNS, Worker Routes and Custom
   Domains. Unknown or occupied names stop publication. On an existing Worker,
   setup also checks the D1 schema and migration history using read-only SQL.
   If migration 021 is missing or inconsistent, follow the
   [staged upgrade guidance](upgrading.md) before resuming.
5. Shows the fork, branch, profile, hostname, GitHub environment and exact files
   to commit. Check A for additions, M for modifications and D for deletions.
   A rename shows both paths. Local changes outside this scope or a different
   remote commit stop setup before any GitHub write. Check the resources, domain
   status, costs and persistent permissions. **Type the exact hostname without
   https:// to approve. Enter saves your progress and pauses publication.**
6. Configures `<instance>-production` in GitHub, uploads private values through
   stdin to `gh secret set`, and checks the resulting variable values/secret names.
   If needed, it enables GitHub Actions **for the entire repository**.
7. Enables the **Publication des sites** workflow (`publish-sites.yml`) and
   pushes only the selected profile and `.cadrora/deployments/<instance>.json`.
   GitHub Actions performs the first publication, exactly as for later pushes.
8. Follows the matching commit/run, verifies that the selected environment really
   published, checks Cloudflare's enabled Custom Domain and HTTPS pages, then guides
   your first sign-in. The assistant never assumes that sign-in succeeded.

GitHub environment availability depends on repository visibility and account plan.
Repository administrator access is required. Organization restrictions, protected
branches and required environment approvals remain in force. Setup adds an
exact branch rule only when creating a new environment. An existing custom
allow-list must explicitly include the selected branch. A tag alone or an
unverified pattern does not authorize publication. The assistant stops
with guidance instead of removing those protections or force-pushing.

## Configuration and future updates

The public descriptor identifies the repository, branch, environment, profile,
instance and hostname. It contains no secrets. The generic workflow uses the
environment variables and checks that they agree with this descriptor.

| GitHub location | Names |
| --- | --- |
| Repository variable | `CADRORA_DEPLOY_ENABLED=true` |
| Environment variables | `CADRORA_SITE`, `CADRORA_INSTANCE`, `CADRORA_HOSTNAME`, `CADRORA_FACE_SEARCH` for new installations, `CLOUDFLARE_ACCOUNT_ID`, `VITE_TURNSTILE_SITE_KEY` |
| Environment secrets | `CLOUDFLARE_API_TOKEN`, `ADMIN_SECRET_HASH`, `AUTH_PEPPER`, `TURNSTILE_SECRET_KEY` |

`ADMIN_PASSWORD` stays in the private local credential artifact; it is not sent to
GitHub. The verifier and pepper remain stable across deployments. An existing
environment with unrelated secrets is not overwritten. Missing local administrator
credentials for an already-configured environment must be restored from backup.

`.github/workflows/publish-sites.yml` selects configurations belonging to this exact
repository and branch. `.github/workflows/publish-site.yml` owns the shared checks,
builds, browser smoke tests, deployment and HTTPS verification. There is no separate
generated workflow copy per customer. The assistant's installation commit carries
a `Cadrora-Setup` trailer and publishes only the confirmed studio. An ordinary
branch push publishes all sites configured for that branch. A manual dispatch
can select one environment. Only branch pushes and
explicit dispatch can publish, not pull requests or tag pushes. Concurrent releases
for the same environment are serialized, and outdated commits are refused.

The selected profile is built once, before publication credentials are available.
A SHA-256 digest covers the Vite Worker, its preview config and the static site.
The publication step verifies the checked artifact and uses its compiled Worker
directly. Open the GitHub run summary to find the instance, commit, digest,
Cloudflare version and deployment IDs. PowerShell checks the active version
against the commit, run and attempt. HTTPS verification also checks an opaque
release identifier at `/cadrora-release.json` so an old site returning 200
cannot pass. The marker contains no account or commit information.

To update your site, commit and push your profile/code changes to the configured
branch. To receive upstream improvements, synchronize your fork first. Changes made
in the site's administration are stored directly in D1 and do not need a Git push.
These owner settings remain authoritative across later releases.

## Optional face search

Without `-FaceSearch`, a new site needs no Vectorize index, model download or
model bucket. If you have reviewed the privacy and retention requirements,
append `-FaceSearch` to the first setup command to provision this capability.
The wizard saves the choice in the public descriptor and the
`CADRORA_FACE_SEARCH` environment variable. Each gallery still needs its own
authorization. Existing installations retain their original bindings. Always
review stored biometric data and pending purges before changing the deployment.

If an older descriptor has no `faceSearch` field and setup stopped **before
creating a Worker**, resume the assistant and approve the same hostname.
The assistant sets `CADRORA_FACE_SEARCH=false` on this environment. For a
manually managed recovery, set that environment variable to `false` and retry
the current commit for that studio. The provisioner rejects an in-place switch
on an active Worker with existing face-search resources.

## Stop, resume and diagnostics

Run the same command and choose the same installation name. Progress lives in
`.artifacts/instances/<instance>/progress.json`; GitHub reconciliation checkpoints
are in `github-state.json`. Saved answers include the repository, branch, selected
profile and environment. Private Cloudflare/Turnstile inputs are stored using
Windows DPAPI for this Windows identity. Keep the private installation folder.

The assistant checks actual state on every resume. Profile creation does not
overwrite owner edits. It detects an already-created commit or pushed commit and
follows the existing run instead of submitting another publication. A failed run
offers: check again, open GitHub, explicitly retry, or stop. Ctrl+C stops the local
assistant without cancelling a GitHub run. After a successful run, resume goes
straight to remote/site verification and sign-in, not another push.

The assistant [checks the proposed commit](decisions/ADR-076-instance-publication-evidence.md) in a temporary Git index before
configuring GitHub. It checks that the deployment descriptor, profile,
theme, site definition, declared seed, images and fonts will be included. Review
local and global Git excludes if a required file is missing. The original
index stays untouched during this check. Only approval of the same contents
allows publication. A custom profile can omit `document.pages` for the
Studio defaults. When supplying pages, give each of the six pages a French
and English title and description even when GitHub supplies the hostname.

The profile's `document.themeColor` accepts CSS hexadecimal colours with 3,
4, 6 or 8 digits. Set `document.icon` to a local PNG or SVG, or omit it.
Keep the WebP Home photo and static share images in `public/brand`.
Use URLs starting with `/brand/`. Commit these public files separately
before running setup, since the installation commit covers only the profile
and descriptor. The installer also accepts the Worker share routes
`/home-hero-image/large` and `/home-hero-image/large?source=first-session`.
The assistant reads the proposed `site.ts` as text. In the template's exported
object it checks literal image paths for the logo, cover, map, sessions,
enabled featured sites and `additionalImages`. For images selected by code
or imported from another file, list the paths as strings in `additionalImages`
to include them in this check. The assistant does not run profile code.
The build verifies the selected site's compiled images, responsive files
and font preloads. Browser checks request the icon, Home variants and share
image from a local preview of the candidate before publication.

The assistant refuses unrelated working-tree changes, unexpected local commits,
changed targets and remote branch movement. It never resets your checkout or force
pushes. Save or set aside unrelated changes before starting. Changes pushed outside
the wizard after an interrupted setup may require reviewing the saved checkpoint;
the assistant will not guess which commit should replace another.

Instruction cards have wrapped text, visible Enter defaults and status colours.
Native tool details go to UTF-8 logs under `logs/`, with known secret values redacted.
GitHub CLI helper errors distinguish authentication, permissions, rate limits,
network failures, provider outages and Git conflicts. A localized message links to
the private `logs/github-errors.log` diagnostic, with secret values redacted and
without command arguments, input bodies or standard output. Remote build details
remain available at the GitHub run URL. Review any
diagnostic file before sharing it.

```powershell
# Read-only local tool diagnostic; no account calls or installations.
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Diagnose -Language fr
# Fictional layout preview; no saved credentials, browser or network access.
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Preview -Language fr
```

Browser confirmations accept Enter; URL/private-key prompts still require a value.
`-ReplaceToken` replaces only the saved Cloudflare API token. Target changes after a
publication has started are fenced. Once the GitHub descriptor is prepared, its
target is also fixed; use a new installation name for another target. Protected
progress writes use atomic replacement with bounded Windows file-lock retries and
a backup; ambiguous replacement failures
stop without overwriting the saved document. The checkout-wide setup lock prevents
two assistants from sharing build/dependency files simultaneously.

For a Cloudflare token replacement, synchronize the checked-out branch with
GitHub, then run the wizard with `-ReplaceToken`. Keep the original private
setup files under the same Windows identity. For older installations, the
wizard compares the saved keys with their original combined fingerprint,
the GitHub secret update times and the public Turnstile key **before** asking
for a replacement. This read-only GitHub check also works if the saved API
token has expired. If the files are incomplete or any value has changed,
restore the original files from your private backup and review the remote
configuration before continuing.
After the current run finishes, the assistant checks each local key separately
against its saved fingerprint and each GitHub timestamp against its receipt.
A token change sends only that token. It cannot turn GitHub Actions or
`CADRORA_DEPLOY_ENABLED` back on. A concurrent change, missing secret,
unconfirmed write or administrator credential change needs an owner review.

The assistant also reads the public `VITE_TURNSTILE_SITE_KEY` variable before
changing any credentials. If this key was removed or changed in GitHub,
review the site's environment and restore the last confirmed public key.
To change widgets, enter the matching public and private keys together
during Turnstile recovery. After Cloudflare verifies the widget, review the
update and confirm the hostname. If the public key write was interrupted,
the assistant checks the saved request against the current value and
continues from the first unconfirmed change.

Each successful write gets its own checkpoint. An approved update starts a
fresh workflow for the selected environment at the current synchronized
commit. This also works after the original run expires. Keep the branch still
during publication. Every request has a unique identifier so two studios
publishing the same commit can be tracked independently.

A refused GitHub rerun remains retryable. After an ambiguous network/server failure,
the assistant checks for the next run attempt for up to two minutes before offering
an explicit retry. It never silently repeats an uncertain rerun request. Publication
proof includes the run attempt, so an approved rerun can record its new deployment.
Profile commits include tracked deletions and renames as well as additions; unrelated
changes, private files and symbolic links remain rejected.

## Existing local and maintained installations

Previously published local wizard installations retain their original recovery
path. `-PublishFromPC` publishes a **live Cloudflare site** from the checkout
without configuring GitHub. The wizard remembers this choice as soon as setup
records it, even if you pause before publication. A saved GitHub profile or
repository cannot be switched to PC publication on resume. The old `-Local` alias selects the same remote
operation and requires explicit hostname confirmation. To try a local site
on this computer only, use `npm run setup:local`.

Atelier Giulia's existing workflow is now a compatibility caller of the same shared
workflow. Its repository gate `ATELIER_GIULIA_DEPLOY_ENABLED`, environment
`atelier-giulia-production`, secret names, target and additional browser/HTTPS
checks remain intact. No live variables or credentials need to change for this
compatibility path. New forks use the generic descriptors and environment variables.

After installation, follow [the launch checklist](after-deployment.md). Replace
starter photos and review every visible text, session and price before sharing the
site. A successful build is not a real client upload/download or biometric QA test.

The suite includes simulated GitHub and provider boundaries, isolated Git
commits and Windows-only state, ACL and DPAPI checks for both shells. Fresh-account authentication,
winget/UAC, GitHub account policies and an actual fork push/publication still require
manual QA; the test suite never writes to live GitHub or Cloudflare accounts.

`windows-setup.yml` runs checks and the offline test suite on Windows for pull
requests and pushes, independently of deployment gates. It requires both Windows
PowerShell 5.1 and PowerShell 7, and has no production environment or secrets.

## Manual QA on your fork

Use the [blank French and English release worksheet](deployment-qualification.md)
to record native Windows 5.1 and 7, new-account provisioning, restricted
maintenance, stop criteria and cleanup. No real account is contacted by
the automated tests.

Use a fork containing this change and an unused hostname. The upstream checkout
is deliberately rejected by the new path.

1. Start `setup.ps1 -Language fr`, create a personal profile and verify its saved
   folder/name/language. Repeat in English or select an existing personal profile.
2. Stop at the publication summary. Restart with the same installation name:
   answers and profile edits should be preserved, with current Cloudflare checks.
3. Press Enter and verify no publication starts. Resume and type the full
   hostname. Confirm the GitHub environment has the six
   variables/four secrets listed above, and that the commit contains only the
   selected profile and deployment descriptor.
4. Stop the local assistant while GitHub runs, then resume. It must follow the
   same commit/run and keep the same administrator credentials.
5. Confirm HTTPS and sign in yourself using the local administrator credential
   file. Replace the illustration photos and fill in your contact information.
6. Commit and push a visible profile change. Confirm automatic publication targets
   this environment and preserves settings already edited in the administration.
   Synchronizing upstream workflow improvements uses the same publication path.
7. Replace a saved Cloudflare/Turnstile key, resume, and choose STOP at the refresh
   summary. Resume and type the hostname. Confirm a new targeted run and
   unchanged administrator password. Do not revoke the old key until ready to test.
8. Before the initial publication of another test installation, delete or rename
   a tracked file in the selected profile. Verify the scoped commit includes that
   change. An unrelated modified file must still prevent the commit.
9. If GitHub refuses a retry or the connection fails, verify the message identifies
   the problem, provides the diagnostic path, and permits a later explicit retry.
