# Third-party notices

This notice records the direct packages and model artifacts present in the checked-in dependency/manifest snapshot on 2026-12-31. It is not a substitute for the complete transitive-license inventory in `package-lock.json` and installed package manifests. Operators distributing a modified build should regenerate and review that inventory.

## Direct runtime dependencies

| Component | Version | Declared license |
| --- | ---: | --- |
| `@tanstack/react-query` | 5.103.1 | MIT |
| `@zip.js/zip.js` | 2.17.0 | BSD-3-Clause |
| `embla-carousel-react` | 8.6.0 | MIT |
| `hono` | 4.13.28 | MIT |
| `i18next` | 26.4.2 | MIT |
| `onnxruntime-web` | 1.30.0 | MIT |
| `react` | 19.3.0 | MIT |
| `react-dom` | 19.3.0 | MIT |
| `react-i18next` | 17.0.14 | MIT |
| `react-router-dom` | 7.18.8 | MIT |
| `swiper` | 14.3.0 | MIT |
| `zod` | 4.6.7 | MIT |

## Direct build and test dependencies

| Component | Version | Declared license |
| --- | ---: | --- |
| `@cloudflare/vite-plugin` | 1.72.4 | MIT |
| `@cloudflare/workers-types` | 5.20261019.1 | MIT OR Apache-2.0 |
| `@eslint/js` | 10.0.1 | MIT |
| `@playwright/test` | 1.63.0 | Apache-2.0 |
| `@testing-library/jest-dom` | 7.0.1 | MIT |
| `@testing-library/react` | 16.3.3 | MIT |
| `@types/node` | 24.10.0 | MIT |
| `@types/react` | 19.3.0 | MIT |
| `@types/react-dom` | 19.3.0 | MIT |
| `@vitejs/plugin-react` | 6.1.1 | MIT |
| `eslint` | 10.17.0 | MIT |
| `eslint-plugin-react-hooks` | 7.1.1 | MIT |
| `eslint-plugin-react-refresh` | 0.5.7 | MIT |
| `globals` | 17.12.0 | MIT |
| `jsdom` | 28.1.0 | MIT |
| `miniflare` | 5.20261217.0 | MIT |
| `sharp` | 0.35.5 | Apache-2.0 |
| `typescript` | 6.0.2 | Apache-2.0 |
| `typescript-eslint` | 8.79.0 | MIT |
| `vite` | 8.4.6 | MIT |
| `vitest` | 5.1.2 | MIT |
| `wrangler` | 4.176.1 | MIT OR Apache-2.0 |

## Model artifacts

The optional facial-search model manifest pins these upstream artifacts. They are not bundled by default; they are downloaded and verified before an operator-authorized upload.

| Model | Version | Declared license | Source |
| --- | --- | --- | --- |
| YuNet face detection | 2023mar | MIT | OpenCV Zoo URL in `scripts/models/manifest.json` |
| SFace recognition embedding | 2021dec | Apache-2.0 | OpenCV Zoo URL in `scripts/models/manifest.json` |

Respect the full license texts, notices, source terms, and any distribution obligations in each upstream package/artifact. This file does not grant additional rights or replace upstream notices.
