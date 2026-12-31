import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { buildMetadata, loadSiteProfile } from './scripts/sites/loadProfile.mjs';

const siteId = process.env.CADRORA_SITE?.trim() || 'cadrora';
const site = loadSiteProfile(siteId);
const metadata = buildMetadata(site, process.env.CADRORA_HOSTNAME);
const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const showcaseDemo = process.env.CADRORA_SEED_DEMO?.trim().toLowerCase() === 'true';
if (showcaseDemo && site.allowShowcase !== true) throw new Error('This site profile does not allow the showcase demo.');

export default defineConfig(({ command, isPreview }) => ({
  build: { sourcemap: true },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              // Keep the shared React, router and validation code cacheable across owner and site changes.
              groups: [{
                name: 'web-runtime',
                test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler|react-router|zod|@tanstack[\\/](?:query-core|react-query))[\\/]/u,
              }],
            },
          },
        },
      },
    },
  },
  resolve: {
    alias: {
      '@site-definition': resolve('sites', siteId, 'site.ts'),
      '@site-theme': resolve('sites', siteId, 'theme.css'),
    },
  },
  define: {
    __CADRORA_SHOWCASE_DEMO__: JSON.stringify(showcaseDemo),
    __CADRORA_BUILD_METADATA__: JSON.stringify(metadata),
    __CADRORA_SITE_ID__: JSON.stringify(siteId),
    __CADRORA_SITE_DEFAULT_LANG__: JSON.stringify(site.defaultLanguage ?? 'fr'),
  },
  plugins: [
    react(),
    {
      name: 'cadrora-site-document',
      transformIndexHtml: { order: 'pre', handler(html: string) {
        const icon = site.document.icon;
        const iconType = icon?.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
        const documentHtml = html
          .replace('<html lang="fr">', `<html lang="${site.defaultLanguage ?? 'fr'}" data-site="${siteId}">`)
          .replace(/<title>[^<]*<\/title>/u, () => `<title>${escapeHtml(site.name)}</title>`)
          .replace(/(<meta\s+name="description"\s+content=")[^"]*("\s*\/>)/u, (_, start: string, end: string) => start + escapeHtml(site.document.description) + end)
          .replace(/(<meta name="theme-color" content=")[^"]*(" \/>)/u, `$1${site.document.themeColor}$2`)
          .replace(/\s*<link rel="(?:icon|apple-touch-icon)"[^>]*\/>/gu, '')
          .replace('  </head>', `${icon ? `    <link rel="icon" href="${icon}" type="${iconType}" />\n${iconType === 'image/png' ? `    <link rel="apple-touch-icon" href="${icon}" />\n` : ''}` : ''}  </head>`);
        return { html: documentHtml, tags: (site.document.fonts ?? []).map((href: string) => ({
          tag: 'link', attrs: { rel: 'preload', href, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' as const,
        })) };
      } },
    },
    cloudflare({
      ...(command === 'serve' && process.env.CADRORA_E2E_STATE
        ? { persistState: { path: process.env.CADRORA_E2E_STATE }, remoteBindings: false } : {}),
      config: worker => ({
        // Match the selected profile even when previewing a build outside the installer.
        vars: { ...worker.vars, SITE_HERO_IMAGE_URL: site.heroImageUrl },
        // Localized documents and 404 files are generated only after a build.
        ...(command === 'serve' && !isPreview ? { assets: { not_found_handling: 'single-page-application' as const } } : {}),
      }),
    }),
  ],
  server: {
    cors: false,
    // Playwright traces contain HTML snapshots. Watching them reloads the app
    // in the middle of another test (or a developer's manual browser session).
    watch: { ignored: ['**/.artifacts/**', '**/test-results*/**', '**/playwright-report/**'] },
  },
}));
