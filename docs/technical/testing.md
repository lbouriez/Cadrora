# Testing and validation

Vitest owns deterministic unit and integration coverage. Playwright owns the browser-level desktop/mobile journeys described in [`e2e-testing.md`](e2e-testing.md). Tests must not require production credentials or mutate remote Cloudflare resources.

## Commands

```powershell
npm run check
npm run test
npm run build
npm run setup -- --diagnose
```

`npm run setup` may be used to validate the local D1 migration. It must remain idempotent and preserve existing local data.

## Test ownership

- `tests/unit/server/`: schemas, middleware, services, and repositories with mocked boundaries.
- `tests/unit/app/`: reusable UI behavior and accessibility.
- `tests/e2e/`: browser journeys against a dedicated test environment.
- `tests/fixtures/`: deliberately non-private sample images and EXIF cases.

The integration tests use fresh, isolated Miniflare storage. Vectorize uses controlled test doubles. Check provider behavior in an authorized, isolated Cloudflare environment before release.

Prefer behavior assertions over internal implementation details. Cursor, idempotency, auth, cache, metadata stripping, and deletion tests are contract tests and should fail loudly when a contract drifts.

The shared controls have focused rendered tests for labels, error associations, keyboard tabs, modal-like Escape behavior, and confirmation actions. Keep component tests independent of feature translations by passing translated labels as props, as production screens do.

Before handoff, run `git diff --check` and inspect `git status --short`. Never describe an in-progress, skipped, or unrelated CI result as validation of the current commit.

## Local product demonstration

`npm run test:showcase` builds Cadrora with the demonstration enabled. Fresh local D1 and R2 bindings use the repository's published samples and portfolio. The check matches every variant with its byte count and checksum, then follows the first click to a gallery, the sample choices, the read-only dashboard and a portfolio collection, and opens both local guides. It also runs the neutral five-second cover used by [the pilot](../pilot.md). The browser serves a fixed allowlist of public documents as local text. Other external requests are blocked. The check uses no portrait models or vectors. Rebuild Studio before the delivery checks below.

## Local Studio delivery and recovery

Use Node and dependencies from the release, then install Chromium with `npm run test:e2e:install`. These checks build the Studio Worker without deploying it. They use fresh Miniflare bindings on loopback, synthetic images, browser contexts and a local Turnstile stub. Run them sequentially because the build outputs are shared. Set `CADRORA_TEST_CHROMIUM` only for a compatible managed Chromium executable.

| Command | Exercise |
| --- | --- |
| `npm run test:studio` | Public and unlisted deliveries, adding photos and retrying, expiry with prior access and retained objects |
| `npm run test:artifact` | Wrangler dry runs on two temporary copies of the Studio build, with and without the portrait bindings, literal test credentials and byte comparison of the Worker |
| `npm run test:recovery` | Session interruption, import recovery, local source cleanup, interrupted acknowledgements and cancellation |
| `npm run test:owner` | Cover and unsaved title, a second tab setting the deadline, two real ZIP downloads with 100 and 1 entries, cancellation, replacement retry after a 503 |
| `npm run test:selection` | Two guests, conflicting writes, open and fixed-size selection, notes, prior receipts and downloads, changes in gallery size before submission |
| `npm run test:backup` | Independent photo and public settings saves with both introduction translations still unsaved, portfolio draft and photo, session booking link restored and removed, portable archive, separate restart, new grants, media equality, excluded data, corruption detection |
| `npm run pilot:local -- --slot A --lang fr --check` | Headless readiness check for a supervised workspace, with one owner, two guest sessions and five decodable test images. Publishes the supplied homepage image and checks it in a guest browser on a disposable instance |
| `npm run test:pilot` | Offline worksheet and the [five technical rehearsals](../pilot.md) |
| `npm run test:volume` | 50, 200 and 2,000 generated 640 × 480 images, reads bounded by declaration count, zero idle polling, completion, publication, sampled page JS heap and final SQL cost |

The delivery and selection exercises also support Firefox and WebKit. After the Studio build, run `npx playwright install --with-deps firefox webkit`, then `npm run test:studio -- --built --browser=webkit` and `npm run test:selection -- --built --browser=webkit`. Repeat with `--browser=firefox`. The Studio browser workflow includes the WebKit runs. Its temporary browser context accepts Miniflare’s self-signed HTTPS certificate on loopback. Requests to other origins remain blocked and session cookies remain Secure. These tests exercise real browser storage, including the byte representation when WebKit refuses File records. The development test `tests/e2e/import-journal-storage.spec.ts` also forces this storage error in Chromium, reloads the page and verifies integrity, rollback and cleanup.

Volume timings use the browser clock from the file input's change event, after generating the synthetic photos. They end when the upload controls report the whole batch ready and when publication returns, respectively. Heap sampling includes generation and covers page JavaScript only. Network conditions, camera originals, decoded pixel buffers and Worker memory are outside these measurements.

Only use `-- --built` after building this exact Studio revision with the integration profile. The optional `--largest-only` switch repeats just the 2,000-image rehearsal. These checks exercise the local implementation. They do not represent measurements of human comprehension, real visitor conversion, phone memory or Cloudflare throughput. The page heap excludes image, GPU, Worker and Node process memory.

## Showcase, activity and host integrations

- The showcase browser check opens photo 121 directly in Chromium on desktop and mobile. It holds the fourth page to verify that intermediate grids stay unmounted, then checks the title and compact counter out of 500 and confirms that only four pages were requested.
- `npm run test:parks` creates a local media bucket and a 500-photo gallery. It checks paginated delivery, viewer access and initial image loading on desktop and mobile. It also measures and captures photos 19 and 3 on phone, rotated phone, unfolded foldable, tablet in both orientations and laptop. Allow a few minutes for encoding. For a prebuilt showcase use `npm run test:parks -- --built`.
- `npm run test -- tests/unit/app/galleryStatistics.test.tsx tests/unit/server/galleryActivity.test.ts --maxWorkers=1` checks activity without a browser build. It covers privacy signals, the UTC window, bounded cleanup, chart peaks, refresh failures and the exact daily CSV fields.
- `npm run test:photographer` uses the Studio profile. It checks a simulated Lightroom folder import, malformed folders, module packaging, visitor activity, private selection totals, owner access, mobile layout and CSV. Use `-- --built` only after building Studio. `npm run test:selection` also checks the versioned Lightroom receipt.
- Run `lua tests/lightroom/selection.lua` and `lua tests/lightroom/export.lua` with Lua 5.1. These use a simulated SDK. In Lightroom Classic, also test an edited RAW, a JPEG with the same stem and a virtual copy. Verify the JPEG render, an ambiguous match warning and the collection after filtering to just the RAW.
- The Windows job exercises `tests/scripts/windowsDesktop.ps1` on STA threads in both Windows PowerShell 5.1 and PowerShell 7. It loads the actual XAML, changes languages, runs diagnostics, starts and pauses at the first input, and checks that private input is masked. The bridge test exercises prompt conversion offline. A real publication requires a separate approved target.
