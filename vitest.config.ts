import { configDefaults, defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import { buildMetadata, loadSiteProfile } from './scripts/sites/loadProfile.mjs';

export default defineConfig({
  resolve: { alias: {
    '@site-definition': resolve('sites', 'cadrora', 'site.ts'),
    'cloudflare:workers': resolve('tests', 'stubs', 'cloudflareWorkers.ts'),
  } },
  define: {
    __CADRORA_PUBLIC_VERSION__: JSON.stringify('27.01.1-12250'),
    __CADRORA_SHOWCASE_DEMO__: false,
    __CADRORA_BUILD_METADATA__: JSON.stringify(buildMetadata(loadSiteProfile('cadrora'))),
    __CADRORA_SITE_ID__: JSON.stringify('cadrora'),
    __CADRORA_SITE_DEFAULT_LANG__: JSON.stringify('fr'),
  },
  test: {
    // Unit fixtures use the Cadrora profile above, even in a studio deploy job.
    env: { VITE_APP_NAME: 'Cadrora' },
    exclude: [...configDefaults.exclude, 'tests/e2e/**', '.artifacts/**'],
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    coverage: {
      reporter: ['text', 'html'],
    },
  },
});
