import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';

import { registerPortfolioSeoRoutes } from '../../../src/server/routes/portfolioSeo';
import type { AppEnv } from '../../../src/server/types';
import { registerSearchIndexRoutes } from '../../../src/server/routes/searchIndex';
import { galleryDatabase } from './galleryD1';

const template = `<!doctype html><html lang="fr"><head>
<title>Portfolio | Cadrora</title><meta
  name="description"
  content="Generic portfolio"
  />
<link rel="canonical" href="https://cadrora.com/fr/portfolio/">
<link rel="alternate" hreflang="fr" href="https://cadrora.com/fr/portfolio/">
<link rel="alternate" hreflang="en" href="https://cadrora.com/en/portfolio/">
<meta property="og:title" content="Portfolio"><meta property="og:description" content="Generic portfolio">
<meta property="og:url" content="https://cadrora.com/fr/portfolio/">
<meta property="og:image" content="https://cadrora.com/home-hero-image/large">
<meta name="twitter:card" content="summary_large_image">
</head><body><div id="root"><main><h1>Portfolio</h1></main></div></body></html>`;

function app() {
  const server = new Hono<AppEnv>();
  registerPortfolioSeoRoutes(server);
  registerSearchIndexRoutes(server);
  return server;
}

function bindings(published = true) {
  return {
    SITE_DEFAULT_LANG: 'fr', SITE_ORIGIN: 'https://cadrora.com', SITE_NAME: 'Cadrora',
    SITE_DESCRIPTION: 'Cadrora photography',
    ASSETS: { fetch: () => Promise.resolve(new Response(template, { headers: { 'Content-Type': 'text/html' } })) },
    DB: { prepare: (sql: string) => ({
      first: () => Promise.resolve({ site_name: 'Cadrora', service_area: 'Montréal', contact_address: null, default_language: 'fr' }),
      bind: () => ({ first: () => Promise.resolve(sql.includes('FROM portfolio_collections')
      ? published ? { id: 'brands', copy_json: JSON.stringify({
        fr: { title: 'Portraits de marque', description: 'Portraits français.' },
        en: { title: 'Brand portraits', description: 'English portraits.' },
      }), cover_photo_id: 'cover-1' } : null
      : { id: 'cover-1' }) }),
    }) },
  } as unknown as CloudflareBindings;
}

describe('localized portfolio documents', () => {
  it('redirects legacy marketing and collection URLs to the default language', async () => {
    const server = app();
    const collection = await server.request('https://cadrora.com/portfolio/marques?photo=one', undefined, bindings());
    expect(collection.status).toBe(302);
    expect(collection.headers.get('Location')).toBe('/fr/portfolio/marques/?photo=one');
    const contact = await server.request('https://cadrora.com/contact?session=family', undefined, bindings());
    expect(contact.headers.get('Location')).toBe('/fr/contact/?session=family');
  });

  const optionalPaths = ['services', 'about'].flatMap(page =>
    ['', '/fr', '/en'].flatMap(prefix => [`${prefix}/${page}`, `${prefix}/${page}/`]));

  it.each(optionalPaths)('returns an unindexable 404 for a disabled page at %s', async (path) => {
    const env = bindings();
    let reads = 0;
    env.DB = { prepare: () => ({ first: () => {
      reads++;
      return Promise.resolve({ site_name: 'Owner', sessions_page_enabled: 0, about_enabled: 0, default_language: 'fr' });
    } }) } as unknown as D1Database;
    const response = await app().request(`https://cadrora.com${path}`, undefined, env);
    expect(response.status).toBe(404);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain(`<html lang="${path.startsWith('/en') ? 'en' : 'fr'}"`);
    expect(html).toContain(path.startsWith('/en') ? '<h1>Page not found</h1>' : '<h1>Page introuvable</h1>');
    expect(reads).toBe(1);
    expect(html).toContain('class="site-startup__brand">Owner');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('/portfolio/');
    expect(html).toContain(path.startsWith('/en') ? 'href="/en/">Home</a>' : 'href="/fr/">Accueil</a>');
  });

  it('applies the independent owner switches to aliases and both indexes without rebuilding', async () => {
    const { db, sqlite } = galleryDatabase();
    const env = { ...bindings(), DB: db };
    const server = app();
    try {
      for (const enabled of ['about', 'services']) {
        sqlite.prepare("UPDATE site_settings SET default_language='en', about_enabled = ?, sessions_page_enabled = ?")
          .run(Number(enabled === 'about'), Number(enabled === 'services'));
        for (const path of optionalPaths) {
          const legacy = path.startsWith('/' + enabled);
          const response = await server.request(path + '?key=one', undefined, env);
          expect(response.headers.get('Cache-Control')).toContain('no-store');
          if (!path.includes(enabled)) expect(response.status).toBe(404);
          else if (legacy) expect(response.headers.get('Location')).toBe(`/en/${enabled}/?key=one`);
          else expect(response.status).toBe(200);
        }
        for (const index of ['/sitemap.xml', '/llms.txt']) {
          const body = await (await server.request(index, undefined, env)).text();
          expect(body).toContain(`/en/${enabled}/`);
          expect(body).not.toContain(enabled === 'about' ? '/services/' : '/about/');
        }
      }
    } finally { sqlite.close(); }
  });

  it.each(['services', 'about'])('keeps %s unavailable when the flag cannot be read', async (page) => {
    for (const first of [() => Promise.resolve(null), () => Promise.resolve({}), () => Promise.reject(new Error('Unavailable'))]) {
      const env = bindings();
      env.DB = { prepare: () => ({ first }) } as unknown as D1Database;
      const response = await app().request(`/fr/${page}/`, undefined, env);
      expect(response.status).toBe(503);
      expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(await response.text()).toContain('<h1>Le chargement a été interrompu.</h1>');
      const contact = await app().request('/contact', undefined, env);
      expect(contact.headers.get('Location')).toBe('/fr/contact/');
    }
  });

  it('serves bilingual collection metadata, reciprocal alternates, and its cover', async () => {
    const server = app();
    const response = await server.request('https://preview.example.test/en/portfolio/marques/', undefined, bindings());
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<title>Brand portraits | Cadrora</title>');
    expect(html).toContain('<meta name="description" content="English portraits. Service area: Montréal.">');
    expect(html).toContain('<link rel="canonical" href="https://cadrora.com/en/portfolio/marques/">');
    expect(html).toContain('hreflang="fr" href="https://cadrora.com/fr/portfolio/marques/"');
    expect(html).toContain('property="og:image" content="https://cadrora.com/portfolio-media/cover-1/large"');
    expect(html).toContain('<h1>Brand portraits</h1>');
    expect(html).toContain('<main class="site-startup">');
    expect(html).toContain('<details class="site-startup__fallback">');
    expect(html).toContain('<summary>Browse pages</summary>');
    expect(html).toContain('"areaServed":"Montréal"');
    expect(html).toContain('"image":"https://cadrora.com/home-hero-image/large"');
    expect(html).not.toContain('rel="canonical" href="https://cadrora.com/fr/portfolio/"');
  });

  it('does not index an unpublished collection', async () => {
    const response = await app().request('https://cadrora.com/fr/portfolio/marques/', undefined, bindings(false));
    expect(response.status).toBe(404);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(await response.text()).toContain('href="/fr/portfolio/">Portfolio</a>');
  });

  it('returns a retryable page when collection metadata cannot be read', async () => {
    const env = bindings();
    env.DB = { prepare: () => { throw new Error('D1 unavailable'); } } as unknown as D1Database;
    const response = await app().request('https://cadrora.com/en/portfolio/marques/', undefined, env);
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('href="/en/portfolio/marques/">Try again</a>');
    expect(html).toContain('href="/en/">Home</a>');
    expect(html).not.toContain('<script');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('uses escaped owner branding and preserves a safe same-page retry query without scripts', async () => {
    const env = bindings(false);
    env.DB = { prepare: (sql: string) => ({
      first: () => Promise.resolve({ site_name: 'Owner <studio> $&', default_language: 'en' }),
      bind: () => ({ first: () => sql.includes('portfolio_collections') ? Promise.reject(new Error('offline')) : Promise.resolve(null) }),
    }) } as unknown as D1Database;
    const response = await app().request('https://cadrora.com/en/portfolio/marques/?next=%22%3E', undefined, env);
    const html = await response.text();
    expect(html).toContain('Owner &lt;studio&gt; $&amp;');
    expect(html).toContain('href="/en/portfolio/marques/?next=%22%3E"');
    expect(html).not.toContain('onclick');
  });
});
