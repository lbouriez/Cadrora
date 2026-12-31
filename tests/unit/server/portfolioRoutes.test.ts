import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { registerPortfolioRoutes } from '../../../src/server/routes/portfolio';
import { registerPortfolioSeoRoutes } from '../../../src/server/routes/portfolioSeo';
import { registerSearchIndexRoutes } from '../../../src/server/routes/searchIndex';
import type { AppEnv } from '../../../src/server/types';
import { ApiErrorSchema } from '../../../src/shared/schemas';
import { AdminPortfolioCollectionDetailSchema, PortfolioCategoriesSchema, PortfolioCollectionDetailSchema, PortfolioCollectionsSchema } from '../../../src/shared/schemas/portfolio';
import { galleryDatabase } from './galleryD1';

function portfolioApp() {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.onError(errorBoundary);
  app.use('*', async (context, next) => {
    context.set('auth', { admin: {
      access: 'manage', authMode: 'password', createdAt: '2026-09-27T00:00:00.000Z',
      expiresAt: '2026-09-28T00:00:00.000Z', id: 'owner', revokedAt: null, subject: 'owner',
    } });
    await next();
  });
  registerPortfolioRoutes(app);
  return app;
}

describe('portfolio publication and media', () => {
  it('keeps the category list and both categories and collections slugs accessible', async () => {
    const { db, sqlite } = galleryDatabase();
    try {
      for (const slug of ['categories', 'collections']) {
        const copy = { fr: { title: slug, description: '' }, en: { title: slug, description: '' } };
        sqlite.prepare(`INSERT INTO portfolio_collections (id,slug,category_id,copy_json,sort_order,published,created_at,updated_at)
          VALUES (?, ?, 'family', ?, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(slug, slug, JSON.stringify(copy));
        sqlite.prepare(`INSERT INTO portfolio_photos (id,collection_id,alt_json,sort_order,state,created_at,updated_at)
          VALUES (?, ?, '{"en":"Photo","fr":"Photo"}', 0, 'published', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(slug + '-photo', slug);
      }
      const app = portfolioApp();
      const read = async (path: string) => (await app.request('/api/v1/portfolio/' + path, undefined, { DB: db })).json();
      expect(PortfolioCategoriesSchema.parse(await read('categories')).map(category => category.id)).toContain('family');
      expect(PortfolioCollectionDetailSchema.parse(await read('collections/categories')))
        .toMatchObject({ slug: 'categories', photos: [{ id: 'categories-photo' }] });
      expect(PortfolioCollectionDetailSchema.parse(await read('collections')))
        .toEqual(PortfolioCollectionDetailSchema.parse(await read('collections/collections')));
    } finally { sqlite.close(); }
  });

  it.each(['last photo deleted', 'legacy empty collection'])('requires explicit republication after %s', async scenario => {
    const { db, sqlite } = galleryDatabase();
    try {
      const app = portfolioApp();
      registerPortfolioSeoRoutes(app);
      registerSearchIndexRoutes(app);
      const env = { DB: db, SITE_DEFAULT_LANG: 'fr', SITE_NAME: 'Studio',
        ASSETS: { fetch: () => Promise.resolve(new Response('<html><head></head><body></body></html>',
          { headers: { 'Content-Type': 'text/html' } })) },
        MEDIA_BUCKET: { head: () => Promise.resolve({ size: 100, customMetadata: { checksumSha256: 'sha' } }) },
      };
      const request = (path: string, method = 'GET', body?: unknown) => app.request(path,
        { method, headers: { 'X-Cadrora-Format': '2' }, ...(body ? { body: JSON.stringify(body) } : {}) }, env);
      const copy = { fr: { title: 'Familles', description: 'Portraits.' }, en: { title: 'Families', description: 'Portraits.' } };
      for (const id of ['other', 'family']) {
        sqlite.prepare(`INSERT INTO portfolio_collections (id,slug,category_id,copy_json,sort_order,published,created_at,updated_at)
          VALUES (?, ?, 'family', ?, 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(id, id, JSON.stringify(copy));
      }
      const add = sqlite.prepare(`INSERT INTO portfolio_photos (id,collection_id,alt_json,sort_order,state,created_at,updated_at)
        VALUES (?, ?, '{"en":"Photo","fr":"Photo"}', 0, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`);
      add.run('other-photo', 'other', 'published');
      add.run('replacement', 'family', 'pending');
      const admin = '/api/v1/admin/portfolio';
      const read = async () => AdminPortfolioCollectionDetailSchema.parse(await (await request(admin + '/collections/family')).json());
      const list = async () => PortfolioCollectionsSchema.parse(await (await request('/api/v1/portfolio')).json()).map(card => card.id);
      if (scenario === 'last photo deleted') {
        add.run('a', 'family', 'published');
        add.run('b', 'family', 'published');
        sqlite.exec("UPDATE portfolio_collections SET cover_photo_id = 'a' WHERE id = 'family'");
        expect((await request(admin + '/a', 'DELETE')).status).toBe(200);
        expect(await read()).toMatchObject({ published: true, coverPhotoId: null });
        expect((await request(admin + '/b', 'DELETE')).status).toBe(200);
        expect(sqlite.prepare("SELECT published FROM portfolio_collections WHERE id = 'family'").get()?.published).toBe(0);
      }
      expect(await read()).toMatchObject({ published: false, photoCount: 1 });
      expect(await list()).toEqual(['other']);
      expect((await request('/api/v1/portfolio/family')).status).toBe(404);
      expect((await request('/api/v1/portfolio/collections/family')).status).toBe(404);
      expect((await request('/fr/portfolio/family/')).status).toBe(404);
      const sitemap = await (await request('/sitemap.xml')).text();
      expect(sitemap).not.toContain('/portfolio/family/');
      expect(sitemap).toContain('/portfolio/other/');
      for (const variant of ['preview', 'small', 'medium', 'large']) {
        sqlite.prepare(`INSERT INTO portfolio_variants (photo_id,variant,storage_key,content_type,byte_size,width,height,checksum_sha256,created_at)
          VALUES ('replacement', ?, ?, 'image/webp', 100, 640, 427, 'sha', CURRENT_TIMESTAMP)`).run(variant, 'test/' + variant);
      }
      expect((await request(admin + '/replacement/publish', 'POST')).status).toBe(200);
      expect((await read()).published).toBe(false);
      expect(await list()).toEqual(['other']);
      expect((await request('/portfolio-media/replacement/small')).status).toBe(404);
      const saved = await request(admin + '/collections/family', 'PATCH',
        { expectedRevision: (await read()).revision, published: true });
      expect(saved.status).toBe(200);
      expect(await list()).toEqual(['family', 'other']);
      expect((await request('/api/v1/portfolio/family')).status).toBe(200);
      expect((await request('/en/portfolio/family/')).status).toBe(200);
    } finally { sqlite.close(); }
  });

  it('serves a collection card and its photos through separate public routes', async () => {
    const collection = {
      id: 'collection-1', slug: 'mariages', category_id: 'wedding',
      copy_json: JSON.stringify({ fr: { title: 'Mariages', description: 'Une histoire.' },
        en: { title: 'Weddings', description: 'A story.' } }),
      sort_order: 0, published: 1, cover_photo_id: 'photo-1',
    };
    const photo = { id: 'photo-1', collection_id: 'collection-1',
      alt_json: '{"fr":"Un couple","en":"A couple"}', sort_order: 0, state: 'published' };
    const variant = { photo_id: 'photo-1', variant: 'small', storage_key: 'site/portfolio/photo-1/small.webp',
      content_type: 'image/webp', byte_size: 100, width: 640, height: 427, checksum_sha256: 'sha' };
    const resultsFor = (query: string) => Promise.resolve({ results: query.includes('FROM portfolio_collections') ? [collection]
      : query.includes('FROM portfolio_photos') ? [photo]
        : query.includes('FROM portfolio_variants') ? [variant] : [] });
    const queries: string[] = [];
    const database = { prepare: vi.fn((query: string) => {
      queries.push(query);
      return { all: () => resultsFor(query), bind: () => ({ all: () => resultsFor(query),
        first: () => Promise.resolve(query.includes('FROM portfolio_collections') ? collection : null) }) };
    }) } as unknown as D1Database;
    const app = portfolioApp();
    const cards = await app.request('/api/v1/portfolio', undefined, { DB: database });
    expect(cards.status).toBe(200);
    const listed = PortfolioCollectionsSchema.parse(await cards.json());
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ slug: 'mariages', photoCount: 1 });
    expect(listed[0]?.coverSources).toHaveLength(1);
    const detail = await app.request('/api/v1/portfolio/mariages', undefined, { DB: database });
    expect(detail.status).toBe(200);
    expect(PortfolioCollectionDetailSchema.parse(await detail.json()).photos).toHaveLength(1);
    expect(queries.some((query) => query.includes('c.published = 1'))).toBe(true);
    expect(queries.some((query) => query.includes('WHERE slug = ? AND published = 1'))).toBe(true);
    expect(queries.some((query) => query.includes('WHERE collection_id = ? AND'))).toBe(true);
    expect(queries.some((query) => query.includes('FROM portfolio_variants WHERE photo_id IN'))).toBe(true);
    expect(queries.some((query) => query.includes('site_services'))).toBe(false);
  });

  it('does not publish a photo missing a required image variant', async () => {
    const publish = vi.fn();
    const database = { prepare: vi.fn((query: string) => ({
      bind: () => ({
        first: () => Promise.resolve(query.includes('FROM portfolio_photos WHERE id')
          ? { id: 'photo-1', alt_json: '{"fr":"Couple","en":"Couple"}', sort_order: 0, state: 'pending' }
          : null),
        all: () => Promise.resolve({ results: [
          { photo_id: 'photo-1', variant: 'preview', storage_key: 'site/portfolio/photo-1/preview.webp', width: 64, height: 64, byte_size: 100, checksum_sha256: 'a' },
          { photo_id: 'photo-1', variant: 'small', storage_key: 'site/portfolio/photo-1/small.webp', width: 640, height: 640, byte_size: 100, checksum_sha256: 'a' },
        ] }),
        run: publish,
      }),
    })) } as unknown as D1Database;
    const head = vi.fn();
    const bucket = { head } as unknown as R2Bucket;
    const response = await portfolioApp().request('/api/v1/admin/portfolio/photo-1/publish', { method: 'POST' }, {
      DB: database, MEDIA_BUCKET: bucket,
    });
    expect(response.status).toBe(409);
    expect(ApiErrorSchema.parse(await response.json()).code).toBe('VARIANTS_INCOMPLETE');
    expect(head).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('reloads an edited item by its id and reads only its variants', async () => {
    const photo = { id: 'photo-1', collection_id: 'collection-1',
      alt_json: '{"fr":"Un couple","en":"A couple"}', sort_order: 2, state: 'published' };
    const queries: string[] = [];
    const database = { prepare: vi.fn((query: string) => {
      queries.push(query);
      return { bind: (...values: unknown[]) => ({
        first: () => Promise.resolve(query.includes('FROM portfolio_photos WHERE id = ?') && values[0] === 'photo-1' ? photo : null),
        all: () => Promise.resolve({ results: [] }),
        run: () => Promise.resolve({ success: true }),
      }) };
    }) } as unknown as D1Database;
    const response = await portfolioApp().request('/api/v1/admin/portfolio/photo-1', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alt: { fr: 'Un couple', en: 'A couple' }, sortOrder: 2 }),
    }, { DB: database });
    expect(response.status).toBe(200);
    expect(queries.some((query) => query.includes('FROM portfolio_photos WHERE id = ?'))).toBe(true);
    expect(queries.some((query) => query.includes('FROM portfolio_variants WHERE photo_id IN (?)'))).toBe(true);
    expect(queries.some((query) => query.includes('JOIN portfolio_collections'))).toBe(false);
  });

  it('serves media only after the D1 published-photo and collection checks', async () => {
    let visible = false;
    const database = { prepare: vi.fn((query: string) => ({
      bind: () => ({ first: () => {
        expect(query).toContain("p.state = 'published'");
        expect(query).toContain('c.published = 1');
        return Promise.resolve(visible ? { storage_key: 'site/portfolio/photo-1/small.webp', content_type: 'image/webp', byte_size: 4 } : null);
      } }),
    })) } as unknown as D1Database;
    const get = vi.fn().mockResolvedValue({ body: new Blob(['test']).stream(), size: 4, httpEtag: '"test"' });
    const bucket = { get } as unknown as R2Bucket;
    const app = portfolioApp();
    const hidden = await app.request('/portfolio-media/photo-1/small', undefined, { DB: database, MEDIA_BUCKET: bucket });
    expect(hidden.status).toBe(404);
    expect(get).not.toHaveBeenCalled();
    visible = true;
    const published = await app.request('/portfolio-media/photo-1/small', undefined, { DB: database, MEDIA_BUCKET: bucket });
    expect(published.status).toBe(200);
    expect(published.headers.get('Content-Type')).toBe('image/webp');
    expect(await published.text()).toBe('test');
  });
});
