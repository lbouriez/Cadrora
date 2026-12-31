import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { authContext } from '../../../src/server/middleware/authContext';
import { cacheHeaders } from '../../../src/server/middleware/cacheHeaders';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { ogMetadata } from '../../../src/server/middleware/ogMetadata';
import { requestId } from '../../../src/server/middleware/requestId';
import type { EventRow } from '../../../src/server/routes/public/data';
import { registerPublicRoutes } from '../../../src/server/routes/public';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery } from './galleryD1';

const protectedEvent: EventRow = {
  id: 'event-1',
  slug: 'private-wedding',
  title: 'Private wedding title',
  description: 'Private wedding description',
  starts_at: '2030-01-01T00:00:00.000Z',
  timezone: 'America/Toronto',
  cover_photo_id: null,
  visibility: 'published',
  access: 'protected',
  allow_downloads: 0,
  show_photo_metadata: 0,
  retouch_selection_enabled: 0,
  show_on_gallery_page: 1,
  face_search_enabled: 0,
  nearby_search_enabled: 0,
  keep_originals: 0,
  retention_days: null,
  offline_at: null,
  deleting_at: null,
  revision: 1,
  created_at: '2029-01-01T00:00:00.000Z',
  updated_at: '2029-01-01T00:00:00.000Z',
};

function databaseReturning(row: EventRow): D1Database {
  const statement = {
    bind: vi.fn(),
    first: vi.fn().mockResolvedValue(row),
  };
  statement.bind.mockReturnValue(statement);
  return { prepare: vi.fn().mockReturnValue(statement) } as unknown as D1Database;
}

function bindings(database: D1Database): CloudflareBindings {
  return {
    ADMIN_AUTH_MODE: 'password',
    ASSETS: { fetch: vi.fn() } as unknown as Fetcher,
    DB: database,
    MEDIA_BUCKET: {} as R2Bucket,
    MODELS_BUCKET: {} as R2Bucket,
    MAX_FACES_PER_EVENT: '10000',
    MAX_TOTAL_FACES: '39000',
    MAX_PHOTOS_PER_EVENT: '2000',
    MAX_STORAGE_BYTES: '9900000000',
    SESSION_TTL_H: '8',
    SITE_DEFAULT_LANG: 'fr',
    SITE_NAME: 'Cadrora',
    SITE_DESCRIPTION: 'Galeries photo.',
    SITE_HERO_IMAGE_URL: '/brand/demo-hero.webp',
  };
}

describe('protected gallery metadata', () => {
  it('shows public presentation details by direct link even when the gallery is hidden from lists', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', requestId);
    app.onError(errorBoundary);
    app.use('*', authContext);
    app.use('*', cacheHeaders);
    registerPublicRoutes(app);

    const response = await app.request(
      '/api/v1/galleries/private-wedding/preview',
      undefined,
      bindings(databaseReturning({ ...protectedEvent, show_on_gallery_page: 0 })),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({
      id: protectedEvent.id,
      slug: protectedEvent.slug,
      title: protectedEvent.title,
      description: protectedEvent.description,
      localizedCopy: null,
      service: null,
      startsAt: protectedEvent.starts_at,
      createdAt: protectedEvent.created_at,
    });
  });

  it('returns not found for an offline gallery even when its underlying visibility is published', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', requestId);
    app.onError(errorBoundary);
    app.use('*', authContext);
    registerPublicRoutes(app);

    const response = await app.request(
      '/api/v1/galleries/private-wedding',
      undefined,
      bindings(databaseReturning({ ...protectedEvent, offline_at: '2030-01-02T00:00:00.000Z' })),
    );

    expect(response.status).toBe(404);
  });

  it('refuses event metadata before a current grant', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', requestId);
    app.onError(errorBoundary);
    app.use('*', authContext);
    app.use('*', cacheHeaders);
    registerPublicRoutes(app);

    const response = await app.request(
      '/api/v1/galleries/private-wedding',
      undefined,
      bindings(databaseReturning(protectedEvent)),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).not.toContain(protectedEvent.title);
  });

  it('distinguishes a rejected gallery cookie without exposing its value', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', requestId);
    app.onError(errorBoundary);
    app.use('*', authContext);
    app.use('*', cacheHeaders);
    registerPublicRoutes(app);

    const response = await app.request(
      '/api/v1/galleries/private-wedding',
      { headers: { Cookie: '__Host-cadrora-event-grant=invalid.signature' } },
      {
        ...bindings(databaseReturning(protectedEvent)),
        AUTH_PEPPER: 'configured-signing-secret',
      },
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: 'EVENT_GRANT_INVALID' });
  });

  it('redacts protected metadata from crawler shells', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', requestId);
    app.onError(errorBoundary);
    app.use('*', ogMetadata);

    const response = await app.request(
      '/e/private-wedding',
      { headers: { 'User-Agent': 'ExampleBot/1.0' } },
      bindings(databaseReturning(protectedEvent)),
    );
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(html).not.toContain(protectedEvent.title);
    expect(html).not.toContain(protectedEvent.description);
  });

  it.each(['fr', 'en'])('shares only the escaped studio identity for private and missing galleries in %s', async (language) => {
    const { sqlite, db } = galleryDatabase();
    const app = new Hono<AppEnv>();
    app.use('*', ogMetadata);
    try {
      seedGallery(sqlite);
      sqlite.prepare("UPDATE site_settings SET site_name='Studio & <photo>', default_language=?").run(language);
      sqlite.exec("UPDATE events SET description='Private details', cover_photo_id='photo-1', retention_days=NULL");
      for (const path of ['/e/family', '/e/family/photo/photo-1', '/e/missing']) {
        const response = await app.request(path, { headers: { 'User-Agent': 'ExampleBot' } }, bindings(db));
        expect(response.status).toBe(path === '/e/missing' ? 404 : 200);
        expect(response.headers.get('Content-Language')).toBe(language);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
        const html = await response.text();
        expect(html).toContain(`<html lang="${language}">`);
        expect(html).toContain('<title>Studio &amp; &lt;photo&gt;</title>');
        expect(html).toContain('property="og:title" content="Studio &amp; &lt;photo&gt;"');
        expect(html).not.toMatch(/Cadrora|family|Private details|photo-1|description|og:image|og:url|canonical|\/media\//iu);
      }
    } finally { sqlite.close(); }
  });

  it('only shares a translated cover and description when a public gallery is listed', async () => {
    const { sqlite, db } = galleryDatabase();
    const app = new Hono<AppEnv>();
    app.use('*', ogMetadata);
    try {
      seedGallery(sqlite, 'public');
      sqlite.exec("UPDATE site_settings SET site_name='Owner', default_language='en'");
      sqlite.prepare("UPDATE events SET visibility='unlisted', cover_photo_id='photo-1', retention_days=NULL, localized_copy=?")
        .run(JSON.stringify({
          fr: { title: 'Portraits de famille', description: 'Une journée' },
          en: { title: 'Family portraits', description: 'An afternoon' },
        }));
      const preview = () => app.request('/e/family', { headers: { 'User-Agent': 'ExampleBot' } }, bindings(db));
      const unlisted = await (await preview()).text();
      expect(unlisted).toContain('<title>Owner</title>');
      expect(unlisted).not.toMatch(/family|afternoon|photo-1|description|og:image|canonical/iu);
      sqlite.exec("UPDATE events SET visibility='published'");
      const published = await (await preview()).text();
      expect(published).toContain('<html lang="en">');
      expect(published).toContain('<title>Family portraits</title>');
      expect(published).toContain('property="og:description" content="An afternoon"');
      expect(published).toContain('/media/event-1/photo-1/1/large');
    } finally { sqlite.close(); }
  });

  it('uses a neutral localized name if the identity read fails', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', ogMetadata);
    const response = await app.request('/e/private-wedding', { headers: { 'User-Agent': 'ExampleBot' } },
      { ...bindings(databaseReturning(protectedEvent)), SITE_DEFAULT_LANG: 'en' });
    expect(await response.text()).toContain('<title>Galleries</title>');
  });

  it('keeps a public gallery share preview while preventing search indexing', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', requestId);
    app.onError(errorBoundary);
    app.use('*', ogMetadata);
    const publicGallery: EventRow = { ...protectedEvent, slug: 'public-wedding', title: 'Public wedding title', access: 'public' };
    const response = await app.request('/e/public-wedding', { headers: { 'User-Agent': 'ExampleBot/1.0' } },
      { ...bindings(databaseReturning(publicGallery)), SITE_ORIGIN: 'https://cadrora.com' });
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
    expect(html).toContain('Public wedding title');
    expect(html).toContain('<meta property="og:url" content="https://cadrora.com/e/public-wedding">');
  });
});
