import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, type ViteDevServer } from 'vite';
import { serveGuides } from './scripts/build/guides.mjs';
import { buildVersion } from './scripts/build/version.mjs';
import { prepareLocalProfile, previewProfile } from './scripts/sites/localProfile.mjs';

const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const showcaseDemo = process.env.CADRORA_SEED_DEMO?.trim().toLowerCase() === 'true';

export default defineConfig(async ({ command, isPreview }) => {
  const local = await previewProfile(process.env, isPreview);
  const { profile: site, metadata } = local;
  const siteId = site.id;
  // Preview serves the compiled identifier. Unversioned profiles can still
  // build from a local source archive without a Git checkout.
  const release = site.showFooterVersion && !isPreview ? buildVersion() : null;
  const publicVersion = release?.display ?? null;
  if (showcaseDemo && site.allowShowcase !== true) throw new Error('This site profile does not allow the showcase demo.');
  if (command === 'serve' && !process.env.CADRORA_E2E_STATE) await prepareLocalProfile(local);
  return {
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
      __CADRORA_PUBLIC_VERSION__: JSON.stringify(publicVersion),
      __CADRORA_SHOWCASE_DEMO__: JSON.stringify(showcaseDemo),
      __CADRORA_BUILD_METADATA__: JSON.stringify(metadata),
      __CADRORA_SITE_ID__: JSON.stringify(siteId),
      __CADRORA_SITE_DEFAULT_LANG__: JSON.stringify(site.defaultLanguage ?? 'fr'),
    },
    plugins: [
      react(),
      {
        name: 'cadrora-product-guides',
        configureServer(server: ViteDevServer) { server.middlewares.use(serveGuides()); },
      },
      {
        name: 'cadrora-site-document',
        async writeBundle() {
          if (this.environment.name !== 'client') return;
          // Vite cleans the client and Worker subdirectories only. Do not keep
          // another profile's diagnostic metadata when switching profiles.
          const path = 'dist/build-info.json';
          if (release) await writeFile(path, JSON.stringify(release, null, 2) + '\n');
          else await rm(path, { force: true });
        },
        transformIndexHtml: { order: 'pre', handler(html: string) {
          const icon = site.document.icon;
          const iconType = icon?.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
          const documentHtml = html
            .replace('<html lang="fr">', `<html lang="${site.defaultLanguage ?? 'fr'}" data-site="${siteId}">`)
            .replace('</head>', publicVersion ? `<meta name="generator" content="Cadrora ${publicVersion}">\n  </head>` : '</head>')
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
        ...(command === 'serve' ? { persistState: { path: local.path }, remoteBindings: false } : {}),
        config: worker => ({
          // Match the selected profile even when previewing a build outside the installer.
          vars: { ...worker.vars, ...local.vars, CADRORA_LOCAL_PREVIEW: 'true' },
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
  };
});
