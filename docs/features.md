# Cadrora features

This catalogue groups product features by area. Many site and gallery settings live in D1; deployment feature flags are Worker environment variables. Follow the linked guides for detailed behavior.

## Site

| Feature | Description |
| --- | --- |
| Photographer website | Home, Sessions, About, Portfolio, Galleries, Contact and Privacy. Studio promotes published work with photos and offers contact links once a public email or phone number is available. Sessions can link to an external booking page. [Public website guide](technical/public-website.md) |
| Languages and appearance | French and English content, site profile, theme, and contact details. [Admin guide](admin-guide.md) |
| Search indexing | The sitemap includes marketing pages and up to 100 published portfolio collections. It excludes the gallery directory and individual galleries. [Public website guide](technical/public-website.md) |
| Optional integrations | Analytics requires consent; maps load on demand when configured. [Public website guide](technical/public-website.md) |

## Galleries

| Feature | Description |
| --- | --- |
| Publication and access | Choose directory listing and password protection separately. Even an unlisted link can reveal a locked preview with the title, date and description. Taking a gallery offline or reaching its deadline stops new reads while retaining the files. [Public gallery guide](technical/public-gallery.md) |
| Gallery activity | Owners can review daily opens and downloads in UTC, download a CSV and check current shared choices. [Read the counters](after-deployment.md#review-gallery-activity). |
| Admin gallery access | An admin can open a published, online protected gallery without entering its visitor password. [Admin guide](admin-guide.md) |
| Gallery viewing | Responsive photo grid and viewer with progressive image loading. [Public gallery guide](technical/public-gallery.md) |
| Visitor actions | Configurable downloads and ZIP delivery. Public hearts stay in the browser. Private galleries share hearts, retouch choices and optional notes. A guest can confirm a fixed-size list for the owner to export. [Public gallery guide](technical/public-gallery.md) |
| Discovery and details | Nearby photos and photo metadata. Portrait search needs an owner-built index. The selfie stays in the visitor’s browser, which sends a numerical representation to the server for comparison. [Public gallery guide](technical/public-gallery.md) |
| Public media edge cache | Deployment feature flag, **enabled by default** in this revision. See [Public media edge cache](#public-media-edge-cache). |

## Photos and import

| Feature | Description |
| --- | --- |
| [Lightroom Classic (beta)](lightroom.md) | Prepare edited JPEGs locally, review the folder before upload, and turn choices from a protected gallery into a collection of originals. Test in a disposable catalog first. |
| Browser import | The browser strips EXIF and GPS metadata from prepared copies. Original files can remain in browser storage for interrupted transfers. Quota checks guard new imports. [Browser import guide](technical/browser-import.md) |
| Responsive variants | Multiple sizes support progressive display on the website, gallery cards, grid, and viewer. [Public gallery guide](technical/public-gallery.md) |
| Originals and replacement | Optional originals retain the source metadata, including any GPS coordinates. The owner can replace a photo while preserving its gallery record. [Admin guide](admin-guide.md) |

## Admin and operations

| Feature | Description |
| --- | --- |
| Gallery management | Configure visibility, access, visitor options, retention, and publication from the admin area. [Admin guide](admin-guide.md) |
| Storage usage and quota | Usage is shown in the admin area and checked during import. [Admin guide](admin-guide.md) |
| Backup and recovery | [Check a studio backup and rehearse a local recovery](backup.md) before an upgrade. |
| Retryable cleanup | D1 records the authoritative state; maintenance jobs retry cross-service cleanup after access is fenced. [Architecture](architecture.md) |

## Public media edge cache

`FEATURE_PUBLIC_MEDIA_CACHE` controls the typed `publicMediaCache` deployment feature flag. Its value must be exactly `true` to enable the cache; unset or `false` disables it. The checked-in deployment workflow now defaults to **enabled**; an explicit environment variable of `false` still overrides it.

When enabled, display variants for **published, online public galleries** can be cached at Cloudflare's edge. This includes unlisted galleries opened by direct link when their access mode is public. The first request for a variant fills the cache; later requests for it can avoid an R2 read and arrive faster. Existing eligible galleries are covered as soon as the enabled Worker is deployed: no re-import or migration is needed. There is **no retroactive prewarming**; each variant starts cold until requested. Originals and downloads, protected galleries, drafts, and offline galleries do not use this cache.

The potential benefit is lower repeat-view latency and fewer R2 reads for popular public photos. Each media request still performs its D1 access check, and the cache adds a Worker invocation. Therefore lower total cost and a better Lighthouse score are not guaranteed. Measure representative traffic before keeping the flag enabled. See [Cloudflare Workers Cache pricing](https://developers.cloudflare.com/workers/cache/#pricing) and [R2 pricing](https://developers.cloudflare.com/r2/pricing/) for billing units.

The cache becomes active after deploying this revision unless the target environment explicitly sets `FEATURE_PUBLIC_MEDIA_CACHE=false`. For Atelier Giulia, check the GitHub Environment variable in `atelier-giulia-production`; an existing `false` value takes precedence. To disable it, set that variable to `false` and redeploy. See [deployment feature flags](deployment-advanced.md#deployment-feature-flags) for the procedure and [ADR-021](decisions/ADR-021-public-gallery-media-cache.md) for the design.

Changing a public gallery to protected, taking it offline, or deleting it blocks access through D1 first, then requests an immediate edge purge and schedules a retryable delayed purge. Purging remains active when the feature flag is off, so older entries can still be cleaned. Cloudflare does not provide an inventory of every edge copy; the short edge lifetime is an additional bound. Browser-cached copies cannot be remotely purged.
