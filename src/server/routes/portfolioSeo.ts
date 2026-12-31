import type { Hono } from 'hono';

import startupCopy from '../../shared/i18n/publicStartup.json';
import { PortfolioCollectionTextSchema } from '../../shared/schemas/portfolio';
import { SlugSchema } from '../../shared/schemas/primitives';
import type { AppEnv } from '../types';
import { optionalRead } from '../http/optionalRead';
import { previewIdentity } from '../http/previewIdentity';
import { publicIdentityFromRow } from '../http/publicIdentity';
import { unavailableDocument } from '../http/unavailableDocument';

interface PortfolioSeoRow {
  id: string;
  copy_json: string;
  cover_photo_id: string | null;
}

interface SiteSeoRow {
  site_name: string;
  service_area: string | null;
  contact_address: string | null;
  default_language: string;
  updated_at: string;
  sessions_page_enabled: number;
  about_enabled: number;
}

async function siteSeoRow(env: CloudflareBindings): Promise<SiteSeoRow | null> {
  const row = await optionalRead(() => env.DB.prepare(`SELECT site_name, updated_at, service_area, contact_address,
    default_language, sessions_page_enabled, about_enabled FROM site_settings WHERE id = 1`).first<SiteSeoRow>());
  return previewIdentity(row, env);
}

function defaultLanguage(row: SiteSeoRow | null, fallback: string): 'fr' | 'en' {
  return (row?.default_language ?? fallback) === 'en' ? 'en' : 'fr';
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function collectionDocument(template: string, options: {
  language: 'fr' | 'en'; slug: string; origin: string; defaultLanguage: 'fr' | 'en';
  siteName: string; title: string; description: string; image: string; organizationImage: string; areaServed: string | null;
}): string {
  const { language, slug, origin, defaultLanguage, siteName } = options;
  const title = escapeHtml(`${options.title} | ${siteName}`);
  const description = escapeHtml(options.description);
  const image = escapeHtml(options.image);
  const localized = (locale: 'fr' | 'en') => `${origin}/${locale}/portfolio/${slug}/`;
  const url = escapeHtml(localized(language));
  const alternates = (['fr', 'en', 'x-default'] as const).map((locale) =>
    `<link rel="alternate" hreflang="${locale}" href="${escapeHtml(localized(locale === 'x-default' ? defaultLanguage : locale))}">`).join('\n');
  const metadata = `<link rel="canonical" href="${url}">
${alternates}
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
<meta property="og:url" content="${url}"><meta property="og:image" content="${image}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${image}">
<script id="site-organization" type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org', '@type': 'Organization', name: siteName, url: origin,
  image: options.organizationImage, ...(options.areaServed ? { areaServed: options.areaServed } : {}),
}).replaceAll('<', '\\u003c')}</script>`;
  const fallback = `<main class="site-startup">
    <section class="site-startup__identity" aria-label="${escapeHtml(startupCopy[language].loading)}">
      <p class="site-startup__brand">${escapeHtml(siteName)}</p>
      <span class="site-startup__rule" aria-hidden="true"></span>
    </section>
    <details class="site-startup__fallback">
      <summary>${escapeHtml(startupCopy[language].navigation)}</summary>
      <section class="site-startup__content"><h1>${escapeHtml(options.title)}</h1><p>${description}</p><a href="/${language}/portfolio/">Portfolio</a></section>
    </details>
  </main>`;
  return template
    .replace(/<title>[^<]*<\/title>/u, `<title>${title}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?\s*>/u, `<meta name="description" content="${description}">`)
    .replace(/<link rel="canonical"[^>]*>/gu, '')
    .replace(/<link rel="alternate" hreflang="[^"]+"[^>]*>/gu, '')
    .replace(/<meta (?:property="og:(?:title|description|url|image)"|name="twitter:(?:card|title|description|image)") content="[^"]*"\s*\/?\s*>/gu, '')
    .replace(/<script id="site-organization"[^>]*>[\s\S]*?<\/script>/u, '')
    .replace('</head>', `${metadata}</head>`)
    .replace(/<div id="root">[\s\S]*?<\/div>/u, `<div id="root">${fallback}</div>`);
}

/** Collection HTML is the only indexable marketing page whose copy is created after build time. */
export function registerPortfolioSeoRoutes(app: Hono<AppEnv>): void {
  for (const path of ['/portfolio', '/contact', '/privacy']) {
    for (const legacy of [path, `${path}/`]) {
      app.get(legacy, async (context) => {
        const language = defaultLanguage(await siteSeoRow(context.env), context.env.SITE_DEFAULT_LANG);
        const query = new URL(context.req.url).search;
        return context.redirect(`/${language}${path}/${query}`, 302);
      });
    }
  }
  // Only serve optional documents after a positive visibility check, including legacy aliases.
  for (const page of ['services', 'about'] as const) {
    for (const prefix of ['', '/fr', '/en']) {
      for (const path of [`${prefix}/${page}`, `${prefix}/${page}/`]) {
        app.get(path, async (context) => {
          const row = await siteSeoRow(context.env);
          const enabled = page === 'services' ? row?.sessions_page_enabled : row?.about_enabled;
          if (enabled !== 1) {
            return unavailableDocument(context, enabled === 0 ? 404 : 503, publicIdentityFromRow(row, context.env));
          }
          if (!prefix) {
            context.header('Cache-Control', 'no-store, no-transform');
            const language = defaultLanguage(row, context.env.SITE_DEFAULT_LANG);
            return context.redirect(`/${language}/${page}/${new URL(context.req.url).search}`, 302);
          }
          // The assets binding returns its own headers, independent of Hono's context.
          const asset = await context.env.ASSETS.fetch(context.req.raw);
          const headers = new Headers(asset.headers);
          headers.set('Cache-Control', 'no-store, no-transform');
          return new Response(asset.body, { status: asset.status, headers });
        });
      }
    }
  }
  for (const legacy of ['/portfolio/:slug', '/portfolio/:slug/']) {
    app.get(legacy, async (context) => {
      const slug = SlugSchema.safeParse(context.req.param('slug'));
      if (!slug.success) return unavailableDocument(context, 404);
      const language = defaultLanguage(await siteSeoRow(context.env), context.env.SITE_DEFAULT_LANG);
      const query = new URL(context.req.url).search;
      return context.redirect(`/${language}/portfolio/${slug.data}/${query}`, 302);
    });
  }
  for (const language of ['fr', 'en'] as const) {
    for (const path of [`/${language}/portfolio/:slug`, `/${language}/portfolio/:slug/`]) {
      app.get(path, async (context) => {
        const slug = SlugSchema.safeParse(context.req.param('slug'));
        if (!slug.success) return unavailableDocument(context, 404);
        const assetUrl = new URL(`/${language}/portfolio/`, context.req.url);
        const asset = await context.env.ASSETS.fetch(new Request(assetUrl));
        if (!asset.ok || !asset.headers.get('Content-Type')?.includes('text/html')) return unavailableDocument(context, 503);
        const template = await asset.text();
        let row: PortfolioSeoRow | null;
        try {
          row = await context.env.DB.prepare(`SELECT id, copy_json, cover_photo_id FROM portfolio_collections c
            WHERE slug = ? AND published = 1 AND EXISTS (
              SELECT 1 FROM portfolio_photos WHERE collection_id = c.id AND state = 'published')`)
            .bind(slug.data).first<PortfolioSeoRow>();
        } catch {
          return unavailableDocument(context, 503);
        }
        if (!row) {
          return unavailableDocument(context, 404);
        }
        const copy = PortfolioCollectionTextSchema.parse(JSON.parse(row.copy_json) as unknown)[language];
        const settings = await siteSeoRow(context.env);
        const areaServed = settings?.service_area?.trim() || settings?.contact_address?.trim() || null;
        const description = copy.description || context.env.SITE_DESCRIPTION;
        const summary = `${description}${areaServed ? ` ${language === 'fr' ? 'Région desservie :' : 'Service area:'} ${areaServed}.` : ''}`;
        const origin = context.env.SITE_ORIGIN || new URL(context.req.url).origin;
        const fallbackImage = /<meta property="og:image" content="([^"]+)">/u.exec(template)?.[1]
          ?? `${origin}/home-hero-image/large`;
        let image = fallbackImage;
        try {
          const cover = await context.env.DB.prepare(`SELECT p.id FROM portfolio_photos p
            JOIN portfolio_variants v ON v.photo_id = p.id AND v.variant = 'large'
            WHERE p.collection_id = ? AND p.state = 'published'
            ORDER BY CASE WHEN p.id = ? THEN 0 ELSE 1 END, p.sort_order, p.id LIMIT 1`)
            .bind(row.id, row.cover_photo_id).first<{ id: string }>();
          if (cover) image = `${origin}/portfolio-media/${encodeURIComponent(cover.id)}/large`;
        } catch { /* The published site image remains a valid share fallback. */ }
        context.header('Cache-Control', 'public, max-age=60, no-transform');
        return context.html(collectionDocument(template, {
          language, slug: slug.data, origin, defaultLanguage: defaultLanguage(settings, context.env.SITE_DEFAULT_LANG),
          siteName: settings?.site_name?.trim() || context.env.SITE_NAME, title: copy.title,
          description: summary, image, organizationImage: fallbackImage, areaServed,
        }));
      });
    }
  }
}
