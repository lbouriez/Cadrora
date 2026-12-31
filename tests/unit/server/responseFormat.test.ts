import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cacheHeaders } from '../../../src/server/middleware/cacheHeaders';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { createAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { createAdminSiteRoutes } from '../../../src/server/routes/admin/site';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import { createPublicSiteRoutes } from '../../../src/server/routes/public/site';
import { registerPortfolioRoutes } from '../../../src/server/routes/portfolio';
import { registerServiceRoutes } from '../../../src/server/routes/services';
import type { AppEnv } from '../../../src/server/types';
import { ProtectedGalleryPreviewSchema, PublicEventListSchema } from '../../../src/shared/schemas/gallery';
import { galleryDatabase, seedGallery, startsAt } from './galleryD1';

const modern = { 'X-Cadrora-Format': '2' };
const app = new Hono<AppEnv>();
app.onError(errorBoundary);
app.use('*', cacheHeaders);
app.use('*', async (context, next) => {
  if (context.req.path.startsWith('/api/v1/admin/')) {
    context.set('auth', { admin: {
      id: 'owner-session', subject: 'owner', access: 'manage', authMode: 'password', createdAt: startsAt,
      expiresAt: '2030-03-10T17:00:00Z', revokedAt: null,
    } });
  } else context.set('auth', context.req.header('X-Test-Grant') === 'current'
    ? { eventGrant: { eventId: 'event-1', accessVersion: 2 } } : {});
  await next();
});
app.route('/api/v1', createPublicEventRoutes());
app.route('/api/v1', createPublicSiteRoutes());
app.route('/api/v1/admin', createAdminEventRoutes());
app.route('/api/v1/admin', createAdminSiteRoutes());
registerServiceRoutes(app);
registerPortfolioRoutes(app);
let data: ReturnType<typeof galleryDatabase>;
const request = (path: string, init?: RequestInit) => app.request('/api/v1/' + path, init, {
  DB: data.db, MAX_TOTAL_FACES: '39000', MAX_FACES_PER_EVENT: '10000', MAX_STORAGE_BYTES: '9900000000',
});

async function pair(path: string) {
  const original = await request(path);
  const current = await request(path, { headers: modern });
  for (const response of [original, current]) {
    expect(response.status).toBe(200);
    expect(response.headers.get('Vary')).toContain('X-Cadrora-Format');
  }
  expect(original.headers.get('X-Cadrora-Format')).toBe('1');
  expect(current.headers.get('X-Cadrora-Format')).toBe('2');
  expect(current.headers.get('Cache-Control')).toBe(original.headers.get('Cache-Control'));
  return { original: await original.json<unknown>(), current: await current.json<unknown>() };
}

describe('compatible reads during a release', () => {
  beforeEach(() => {
    data = galleryDatabase();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(startsAt));
    seedGallery(data.sqlite);
  });
  afterEach(() => {
    data.sqlite.close();
    vi.useRealTimers();
  });

  it('preserves the actual service list and phone crop for old and new tabs', async () => {
    data.sqlite.exec("UPDATE site_services SET enabled=0, show_on_home=0");
    data.sqlite.exec(`UPDATE site_services SET booking_url='https://book.example.test/family', mobile_photo_alignment='right',
      show_on_home=1 WHERE id='family'`);
    for (const path of ['services', 'admin/services']) {
      const { original, current } = await pair(path);
      expect(original).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'family', mobilePhotoAlignment: 'right' })]));
      expect(JSON.stringify(original)).not.toContain('bookingUrl');
      expect(JSON.stringify(original)).not.toContain('"revision"');
      expect(current).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'family', bookingUrl: 'https://book.example.test/family' })]));
      if (path === 'services') {
        expect(original).toHaveLength(1);
        expect(current).toHaveLength(1);
      }
    }
  });

  it('fences fine adjustments, preserves them across edits and clears them when a preset is selected', async () => {
    data.sqlite.exec("UPDATE site_services SET show_on_home=1, mobile_photo_alignment='left' WHERE id='family'");
    const current = async () => {
      const cards = await (await request('admin/services', { headers: modern })).json<{ id: string; revision: number }[]>();
      return cards.find(card => card.id === 'family')?.revision;
    };
    const revision = await current();
    const patch = (body: unknown) => request('admin/services/family', { method: 'PATCH', headers: modern, body: JSON.stringify(body) });
    const focus = { x: 61, y: 48 };
    for (const invalid of [{ x: 1 }, { ...focus, y: -1 }, { ...focus, x: 101 }, { ...focus, y: 45.1 }]) {
      expect((await patch({ expectedRevision: revision, mobilePhotoFocus: invalid })).status).toBe(400);
    }
    expect((await patch({ expectedRevision: revision, mobilePhotoFocus: focus, mobilePhotoAlignment: 'top' })).status).toBe(400);
    expect((await patch({ expectedRevision: revision, mobilePhotoFocus: focus })).status).toBe(200);
    expect((await patch({ expectedRevision: revision, mobilePhotoFocus: null })).status).toBe(409);
    expect((await patch({ expectedRevision: await current(), photoAlignment: 'bottom' })).status).toBe(200);
    const { current: modernCards, original } = await pair('services');
    expect(modernCards).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'family',
      mobilePhotoFocus: focus, mobilePhotoAlignment: null, photoAlignment: 'bottom' })]));
    expect(JSON.stringify(original)).not.toContain('mobilePhotoFocus');
    const preset = await patch({ expectedRevision: await current(), mobilePhotoAlignment: 'right' });
    const card = await preset.json<unknown>();
    expect(card).toHaveProperty('mobilePhotoAlignment', 'right');
    expect(card).not.toHaveProperty('mobilePhotoFocus');
  });

  it('returns revisions only to updated portfolio editors', async () => {
    const copy = { fr: { title: 'La côte', description: '' }, en: { title: 'Coast', description: '' } };
    data.sqlite.prepare(`INSERT INTO portfolio_collections (id, slug, category_id, copy_json, sort_order, published, created_at, updated_at)
      VALUES ('coast', 'coast', 'family', ?, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(JSON.stringify(copy));
    const list = await pair('admin/portfolio/collections');
    expect(list.original).not.toHaveProperty('0.revision');
    expect(list.current).toHaveProperty('0.revision', 1);
    const detail = await pair('admin/portfolio/collections/coast');
    expect(detail.original).not.toHaveProperty('revision');
    expect(detail.current).toHaveProperty('revision', 1);
  });

  it.each(['Téléphone disponible en 2027', '+33 (0)6 12 34 56 78', '+1 514 555 0130 poste 34'])(
    'preserves the original phone field in both response formats for %s', async contactPhone => {
      data.sqlite.prepare('UPDATE site_settings SET contact_phone=? WHERE id=1').run(contactPhone);
      for (const path of ['site', 'admin/site']) {
        const { original, current } = await pair(path);
        expect(original).toMatchObject({ contactPhone });
        expect(current).toMatchObject({ contactPhone });
      }
    },
  );

  it('keeps contact wording editable and preserves both translations for an older settings form', async () => {
    const settings = {
      analyticsMeasurementId: null, siteName: 'Studio', contactEmail: 'hello@example.test',
      contactPhone: null, contactAddress: null, serviceArea: null, enabledServices: ['family'],
      map: { centerLatitude: null, centerLongitude: null, radiusKm: null }, themeMode: 'system',
      quotas: { faceLimit: 100, storageLimitBytes: 1000000 }, defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
      homeGalleries: { enabled: false, limit: 4 }, galleryDirectoryEnabled: true,
    };
    const patch = (extra: object) => request('admin/site', {
      method: 'PATCH', headers: modern, body: JSON.stringify({ ...settings, ...extra }),
    });
    const contactCopy = {
      fr: { introduction: 'Votre date ?', emailAction: 'Écrire', notice: 'Préparation' },
      en: { introduction: 'Your date?', emailAction: 'Write', notice: 'Coming soon' },
    };
    expect((await patch({ contactCopy })).status).toBe(200);
    expect((await patch({ contactCopy: { ...contactCopy, en: { ...contactCopy.en, emailAction: 'x'.repeat(61) } } })).status).toBe(400);
    expect((await patch({})).status).toBe(200);
    for (const path of ['site', 'admin/site']) {
      const { current, original } = await pair(path);
      expect(current).toMatchObject({ contactCopy });
      expect(original).not.toHaveProperty('contactCopy');
    }
    expect((await patch({ contactCopy: null })).status).toBe(200);
    expect((await pair('site')).current).not.toHaveProperty('contactCopy');
  });

  it('advances the settings version on legacy service sync and on independent editor saves', async () => {
    data.sqlite.exec("UPDATE site_settings SET updated_at = '2099-01-01T00:00:00.000Z'");
    const readTime = () => data.sqlite.prepare('SELECT updated_at FROM site_settings WHERE id = 1').get()?.updated_at;
    const patch = (path: string, payload: object) => request(path, {
      method: 'PATCH', headers: modern, body: JSON.stringify(payload),
    });
    const revision = data.sqlite.prepare("SELECT edit_revision AS n FROM site_services WHERE id = 'family'").get()?.n;
    expect((await patch('admin/services/family', { enabled: false, expectedRevision: revision })).status).toBe(200);
    expect(readTime()).toBe('2099-01-01T00:00:00.001Z');
    const text = { title: 'Studio', body: 'Portraits', imageAlt: 'Portrait' };
    expect((await patch('admin/site/about', { enabled: false, copy: { fr: text, en: text } })).status).toBe(200);
    expect(readTime()).toBe('2099-01-01T00:00:00.002Z');
    const hero = { label: 'Studio', title: 'Family', description: 'Story', imageAlt: 'Photo', caption: '' };
    expect((await patch('admin/site/home-hero', { fr: hero, en: hero, buttons: [] })).status).toBe(200);
    expect(readTime()).toBe('2099-01-01T00:00:00.003Z');
  });

  it('converts the introduction for the old reader and keeps the new controls on reload', async () => {
    const language = { label: 'Studio', title: 'Famille', description: 'Petits gestes', imageAlt: 'Photo', caption: '' };
    const button = { labels: { fr: 'Photos', en: 'Gallery' }, variant: 'primary', href: '#demo-gallery' };
    const copy = { fr: language, en: language, buttons: [button], mobilePhotoAlignment: 'center' };
    const response = await request('admin/site/home-hero', { method: 'PATCH', headers: modern, body: JSON.stringify(copy) });
    expect(response.status).toBe(200);
    for (const path of ['site', 'admin/site']) {
      const { current, original } = await pair(path);
      expect(current).toMatchObject({ homeHeroCopy: copy });
      expect(original).toMatchObject({ homeHeroCopy: { fr: language, en: language, buttons: [{ ...button, href: '#demo' }] } });
      expect(original).not.toHaveProperty('homeHeroCopy.mobilePhotoAlignment');
    }
    const labels = { fr: 'Échantillon', en: 'Sample' };
    const older = { fr: language, en: language, buttons: [{ ...button, labels, href: '#demo' }] };
    const save = (value: object, headers = {}) => request('admin/site/home-hero', {
      method: 'PATCH', headers, body: JSON.stringify(value),
    });
    expect((await save(older)).status).toBe(200);
    expect((await pair('site')).current).toMatchObject({ homeHeroCopy: { ...copy, buttons: [{ ...button, labels }] } });
    expect((await save({ ...older, buttons: [] })).status).toBe(200);
    expect((await save(older)).status).toBe(200);
    expect((await pair('site')).current).toMatchObject({ homeHeroCopy: { ...older, mobilePhotoAlignment: 'center' } });
    expect((await save(older, modern)).status).toBe(200);
    expect((await pair('site')).current).toHaveProperty('homeHeroCopy', older);
  });

  it('never offers an unsupported individual toggle in a gallery using shared selection', async () => {
    const grant = { 'X-Test-Grant': 'current' };
    const detail = (headers: Record<string, string>) => request('galleries/family', { headers });
    const legacyFree = await detail(grant);
    expect(await legacyFree.json<unknown>()).toHaveProperty('retouchSelectionEnabled', true);
    data.sqlite.exec("UPDATE events SET selection_quota=3 WHERE id='event-1'");
    const legacy = await detail(grant);
    const current = await detail({ ...grant, ...modern });
    expect(legacy.headers.get('ETag')).not.toBe(current.headers.get('ETag'));
    const visible = await legacy.json<unknown>();
    expect(visible).toHaveProperty('retouchSelectionEnabled', false);
    expect(visible).not.toHaveProperty('selectionQuota');
    expect(await current.json<unknown>()).toMatchObject({ selectionQuota: 3, retouchSelectionEnabled: true });
    expect((await detail(modern)).status).toBe(401);
  });

  it.each([1, null])('limits the protected civil date to format 2 with retention %s', async (days) => {
    const instant = '2030-03-10T04:30:00.000Z'; // March 9 in Toronto.
    data.sqlite.prepare('UPDATE events SET starts_at = ?, retention_days = ?').run(instant, days);
    const detail = await pair('galleries/family/preview');
    const list = await pair('galleries');
    const previous = ProtectedGalleryPreviewSchema.omit({ sessionDate: true, accessEndsAt: true }).strict();
    previous.parse(detail.original);
    PublicEventListSchema.extend({ protectedGalleries: previous.array() }).parse(list.original);
    const preview = ProtectedGalleryPreviewSchema.parse(detail.current);
    expect(PublicEventListSchema.parse(list.current).protectedGalleries).toEqual([preview]);
    expect(preview).toMatchObject({ startsAt: instant, sessionDate: '2030-03-09' });
    expect(preview.accessEndsAt).toBe(days ? '2030-03-11T04:30:00.000Z' : undefined);
    expect(preview).not.toHaveProperty('timezone');
    expect(preview).not.toHaveProperty('coverPhotoId');
    expect(ProtectedGalleryPreviewSchema.safeParse({ ...preview, sessionDate: '2030-02-29' }).success).toBe(false);

    data.sqlite.exec("UPDATE events SET timezone = 'Canada/Toronto'");
    const historical = await pair('galleries/family/preview');
    expect(historical.current).toMatchObject({ startsAt: instant, sessionDate: '2030-03-10' });
    expect(historical.current).not.toHaveProperty('timezone');
  });

  it('negotiates directory and owner metadata without relaxing visitor access or the deadline', async () => {
    const admin = await pair('admin/galleries');
    expect(admin.current).toHaveProperty('faceSearchAvailable');
    expect(admin.original).not.toHaveProperty('faceSearchAvailable');
    const list = await pair('galleries');
    expect(list.original).toMatchObject({ protectedGalleries: [{ title: 'Family day' }] });
    expect(list.original).not.toHaveProperty('protectedGalleries.0.accessEndsAt');
    expect(list.current).toHaveProperty('protectedGalleries.0.accessEndsAt');
    const preview = await pair('galleries/family/preview');
    expect(preview.original).not.toHaveProperty('accessEndsAt');
    expect(preview.current).toHaveProperty('accessEndsAt');
    for (const headers of [{}, modern]) expect((await request('galleries/family', { headers })).status).toBe(401);
    vi.setSystemTime(Date.parse(startsAt) + 86_400_000);
    for (const headers of [{}, modern]) expect((await request('galleries/family/preview', { headers })).status).toBe(404);
  });
});
