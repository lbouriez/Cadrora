# Privacy and data handling

This document describes the current implementation. It is not legal advice, a privacy notice tailored to a jurisdiction, or a promise of regulatory compliance. An operator remains responsible for lawful basis, notices, retention choices, and data-subject handling.

## What the system processes

| Data category | Current handling |
| --- | --- |
| Public website profile | Studio name, email, telephone, address, service area, enabled services, map centre/radius, and optional GA4 ID are public D1 site settings with optional compiled `VITE_*` fallbacks. The official opt-in showcase seeds fictional contact values into D1; the client has no hardcoded contact coordinates. |
| Event metadata | D1 stores title, description, time, timezone, visibility, access settings, and publication state. |
| Gallery media | Derived variants are stored in private R2 and served only after Worker authorization. If an import opts to keep originals, the unchanged source file is also stored in private R2. |
| Local import recovery | The photographer’s browser temporarily keeps source files in IndexedDB, including any private metadata, even when remote original delivery is off. Each successful photo checkpoint removes its local source. Completion or confirmed cancellation clears the batch on this device. An interruption can leave unfinished sources until the owner resumes, cancels or clears the local recovery copy. |
| Source metadata | The browser retains a normalized capture instant from JPEG `DateTimeOriginal` and optional `OffsetTimeOriginal` as a D1 field. Pixel re-encoding strips EXIF/XMP, including GPS, serial, and comments, from derived variants. An opted-in original retains all source metadata and may be downloaded by visitors when the gallery allows downloads and originals. |
| Event passwords | D1 stores a domain-separated HMAC-SHA-256 verifier, never the clear password. Its key is the separate Worker-only `AUTH_PEPPER`; admin and event credentials use different domains. |
| Admin authentication | D1 stores password-session token hashes, session subject, expiry, and revocation time. It does not store the opaque raw token. |
| Event grants | A signed cookie contains only event ID and access version. It does not make an event public or survive a password-version change. |
| Facial-search data | A visitor image remains local. The Worker receives a 128-number embedding; D1 stores gallery-scoped face/vector references and optional expiry, while optional Vectorize stores vectors. |
| Guest choices | Hearts in public galleries stay in browser storage. In password-protected galleries, guests and the owner share hearts, retouch selections and notes. Submitted lists keep filenames and notes in gallery history, even after an individual photo is removed. Delete the gallery to remove its history. |
| Gallery activity | The Worker adds daily UTC totals in D1 for successful gallery metadata requests, attachments, originals and declared attachment bytes. Each row has a gallery ID and day. No visitor identifier, IP, filename, advertising cookie or third-party script is used for these counts. Admin requests, DNT and Global Privacy Control signals, explicit prefetch and cross-site requests are excluded. The owner can view and export up to 90 days. Older totals are removed by scheduled maintenance. Gallery deletion cascades to these totals. |
| [Lightroom Classic (beta)](lightroom.md) | The plug-in works locally on selected originals. Exported JPEGs use the regular import process. The folder manifest stays local. Selection files hold filename information and gallery context. Protect local copies and remove them when no longer needed. |
| Optional analytics | A GA4 script may run only on public marketing routes after explicit consent and a valid owner-configured D1 Measurement ID. Gallery, admin, media, and face-search routes are excluded. |
| Optional map | The Contact page creates an OpenStreetMap iframe only after the visitor clicks to display it; no key is required. If the operator supplies a restricted public Google Maps Embed API key, the same click instead creates a Google iframe. The chosen provider may receive the visitor IP address and set cookies. Without a click, Cadrora makes no map request. An outbound Google Maps link remains available. |

Withdrawing analytics consent sets Google's disable flag and removes the first-party `_ga` cookies available to the current hostname. It stops future collection from Cadrora; it does not claim to erase information already retained by Google.

## What the system does not do by design

- It does not upload a visitor selfie for facial search.
- It does not expose embeddings, face coordinates, or vector IDs in public API responses.
- It does not create cross-event biometric profiles or claim to identify a person.
- It does not put event photos into build assets or a shared public cache when access is protected.
- `/contact` has direct contact details and no contact form, remote font, or third-party contact service. The OpenStreetMap or optional Google map is click-to-load only; contact details remain available without it.
- It does not load Google Analytics before consent or send gallery slugs, event titles, admin paths, media paths, or face-search paths to Google.

## Access and retention

Use the import page to review the local file count and size before clearing a recovery copy. Clearing it leaves server uploads in place. Keep your own source files. Closing a private browser session can remove local copies. The browser may store a source as a File or as its exact bytes with its name, type and modification time. Both can contain private image metadata. On shared devices, check each browser that handled an interrupted import. A cancellation on another device cannot directly clear this browser’s storage.

The owner may choose an access deadline per gallery. From the gallery start instant plus the chosen number of 24-hour days, new visitor requests for its link, metadata, choices, photos and searches stop, including requests with an existing password grant. A blank duration leaves access open until the owner acts. The owner can extend access or withdraw the gallery manually. Files remain in storage until explicitly deleted. The deadline cannot recall prior copies or stop a transfer already authorized.

Protected event access needs a current event grant and the current access version. Rotating an event password increments that version. Admin state-changing routes require both Worker authentication and a same-origin `Origin` header.

Public-gallery originals can be downloaded by anyone with access to that gallery. Original and prepared-download responses use `private, no-store` to reduce retained browser/proxy copies after settings change, but Cadrora cannot recall a file a visitor has already saved. Turning off original delivery or downloads prevents further original access immediately. Previously stored originals remain until the owner explicitly requests background cleanup from the gallery settings, or deletes the photo or gallery. Cleanup removes only originals; prepared copies remain.

Indexing requires a separate owner action after upload. The owner browser analyses a prepared copy and sends one 128-number biometric pattern for each detected face, with an expiry, to the Worker. The Worker writes it to Cloudflare Vectorize and retains references in D1. The visitor browser processes a selfie locally and sends a pattern to the Worker and Vectorize only to perform the requested search. Cadrora does not store that query pattern. Result links can stay in the browser tab until the visitor withdraws consent or closes the tab. Offer a way to request removal. Use **Portrait index → Purge portrait index** to disable search and request deletion of the gallery index. The fictional demo uses separately seeded data.

Ordinary gallery embeddings require an expiry. With a configured gallery retention period, the server rejects an expiry later than the allowed gallery window. D1 excludes expired matches from every response even if Vectorize returns one during the short interval before provider cleanup. A 15-minute Worker Cron Trigger enqueues cutoff-scoped expired-face purges and runs maintenance, but a queued cleanup must not be represented as immediate physical deletion; verify the specific job completed.

## Operator responsibilities and gaps

The repository includes [backup and recovery instructions](backup.md). Operators still need a privacy-request workflow, a consent record policy, procedures for account deletion, a backup schedule, a legal notice and a gallery deletion schedule. Before collecting gallery or biometric data in production, establish those operator processes outside this source tree and confirm the deployed data locations, subcontractors, and retention practices.

The shared public privacy page uses the configured site name. It offers a Contact link for privacy requests only when the site has a public email address or phone number. The demonstration omits this invitation because its contact details are fictional. Each operator must publish the responsible person's required title and contact information, keep the site's real retention and provider details accurate, and review the notice for the jurisdictions where it operates. See the [Commission d’accès à l’information du Québec's guide for private enterprises](https://www.cai.gouv.qc.ca/uploads/pdfs/CAI_GU_POL_Confidentialite.pdf) for the information expected in a clear privacy policy.

For an incident, avoid copying passwords, raw vectors, cookies, selfies, or private EXIF into tickets. Preserve request IDs and non-sensitive error codes, restrict access to the affected Cloudflare account, and follow [`SECURITY.md`](../SECURITY.md).
