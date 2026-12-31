import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { registerServiceRoutes } from '../../../src/server/routes/services';
import type { AppEnv } from '../../../src/server/types';
import { PreviousCard } from '../../../src/shared/schemas/previous';
import { AdminServiceCardSchema, ServiceCardsSchema, ServiceCardUpdateSchema, ServiceCopySchema, ServiceImageUploadHeadersSchema } from '../../../src/shared/schemas/services';

import { galleryDatabase, migrateGallery } from './galleryD1';

const headers = { 'Content-Type': 'application/json', 'X-Cadrora-Format': '2' };

function testApp(withAnonymousAuth = false, withOwnerAuth = false, access: 'manage' | 'read-only' = 'manage') {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.onError(errorBoundary);
  if (withAnonymousAuth) app.use('*', async (context, next) => { context.set('auth', {}); await next(); });
  if (withOwnerAuth) app.use('*', async (context, next) => {
    context.set('auth', { admin: {
      access, authMode: 'password', createdAt: '2026-09-27T00:00:00.000Z',
      expiresAt: '2026-09-28T00:00:00.000Z', id: 'owner', revokedAt: null, subject: 'owner',
    } });
    await next();
  });
  registerServiceRoutes(app);
  return app;
}

describe('service catalog routes', () => {
  it('resolves the first public Home session at its published revision and follows owner reordering', async () => {
    const row = { is_builtin: 1, enabled: 1, show_on_home: 1, copy_json: null,
      image_revision: 3, pending_image_revision: 4, photo_alignment: 'center', mobile_photo_alignment: null };
    const rows = [
      { ...row, id: 'wedding', sort_order: 0, show_on_home: 0 },
      { ...row, id: 'family', sort_order: 1, enabled: 0 },
      { ...row, id: 'portrait', sort_order: 2 },
    ];
    const variants = rows.flatMap(card => [3, 4].map(revision => ({ service_id: card.id, revision,
      variant: 'large', storage_key: `${card.id}/${revision}/large.webp`, content_type: 'image/webp',
      byte_size: 100, width: 2560, height: 1707, checksum_sha256: 'a'.repeat(64) })));
    const database = { prepare: vi.fn((query: string) => ({
      all: () => Promise.resolve({ results: query.includes('FROM site_services')
        ? [...rows].sort((a, b) => a.sort_order - b.sort_order) : variants }),
    })) } as unknown as D1Database;
    const request = () => testApp().request('/home-hero-image/large?source=first-session', undefined, { DB: database });
    const response = await request();
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/service-media/family/3/large');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    rows[0]!.sort_order = 3;
    rows[2]!.sort_order = 0;
    expect((await request()).headers.get('Location')).toBe('/service-media/portrait/3/large');
    rows[2]!.enabled = 0;
    rows[2]!.show_on_home = 0;
    expect((await request()).headers.get('Location')).toBe('/service-media/family/3/large');
  });

  it('retains the reserved Home image fallback for an empty Home and rejects invalid image selectors', async () => {
    const assetFetch = vi.fn().mockResolvedValue(new Response('fallback'));
    const database = { prepare: vi.fn(() => ({
      all: () => Promise.resolve({ results: [] }), bind: () => ({ first: () => Promise.resolve(null) }),
    })) } as unknown as D1Database;
    const response = await testApp().request('/home-hero-image/large?source=first-session', undefined, {
      DB: database, ASSETS: { fetch: assetFetch }, SITE_HERO_IMAGE_URL: '/brand/demo-hero.webp',
    });
    expect(response.status).toBe(200);
    for (const path of ['/home-hero-image/large?source=private', '/home-hero-image/original?source=first-session']) {
      expect((await testApp().request(path)).status).toBe(400);
    }
  });

  it('validates alignment choices while accepting edits without framing fields', () => {
    const input = { expectedRevision: 1, enabled: true, showOnHome: true, sortOrder: 0, copy: null };
    expect(ServiceCardUpdateSchema.parse(input)).toEqual(input);
    expect(ServiceCardUpdateSchema.safeParse({ ...input, photoAlignment: 'top', mobilePhotoAlignment: 'bottom' }).success).toBe(true);
    expect(ServiceCardUpdateSchema.safeParse({ ...input, mobilePhotoAlignment: 'javascript:bad' }).success).toBe(false);
  });

  it.each(['javascript:void(0)', 'data:text/plain,hello', '//example.org', 'http://example.org', 'https://',
    'https://example.org/private token', 'https://user:password@example.org', 'https://example.org/' + 'a'.repeat(2048),
  ])('rejects an invalid booking destination', async bookingUrl => {
    const response = await testApp(false, true).request('/api/v1/admin/services/maternity', {
      method: 'PATCH', headers,
      body: JSON.stringify({ expectedRevision: 1, enabled: true, showOnHome: true, sortOrder: 0, copy: null, bookingUrl }),
    });
    expect(response.status).toBe(400);
  });

  it('persists framing, preserves it on reorder, and clears only an explicitly removed phone override', async () => {
    const { db, sqlite } = galleryDatabase();
    try {
      const patch = (body: unknown) => testApp(false, true).request('/api/v1/admin/services/maternity', {
        method: 'PATCH', headers, body: JSON.stringify(body),
      }, { DB: db });
      const bookingUrl = 'https://book.example.test/maternity';
      const first = await patch({ expectedRevision: 1, enabled: true, bookingUrl, photoAlignment: 'left', mobilePhotoAlignment: 'right' });
      expect(await first.json()).toMatchObject({ revision: 2, photoAlignment: 'left', mobilePhotoAlignment: 'right' });
      expect(await (await patch({ expectedRevision: 2, sortOrder: 1 })).json())
        .toMatchObject({ revision: 3, photoAlignment: 'left', mobilePhotoAlignment: 'right' });
      const publicCards = await testApp().request('/api/v1/services', { headers }, { DB: db });
      expect(await publicCards.json()).toContainEqual(expect.objectContaining({ bookingUrl, photoAlignment: 'left', mobilePhotoAlignment: 'right' }));
      expect(await (await patch({ expectedRevision: 3, bookingUrl: null, mobilePhotoAlignment: null })).json())
        .toMatchObject({ revision: 4, bookingUrl: null, photoAlignment: 'left', mobilePhotoAlignment: null });
      expect((await patch({ expectedRevision: 4, photoAlignment: 'invalid' })).status).toBe(400);
      expect(sqlite.prepare("SELECT edit_revision FROM site_services WHERE id='maternity'").get()?.edit_revision).toBe(4);
    } finally { sqlite.close(); }
  });

  it.each(['anonymous', 'read-only'] as const)('rejects %s framing writes before touching D1', async (role) => {
    const prepare = vi.fn();
    const app = role === 'anonymous' ? testApp(true) : testApp(false, true, 'read-only');
    const response = await app.request('/api/v1/admin/services/maternity', {
      method: 'PATCH', headers,
      body: JSON.stringify({ expectedRevision: 1, enabled: true, showOnHome: true, sortOrder: 0, copy: null, photoAlignment: 'right' }),
    }, { DB: { prepare } as unknown as D1Database });
    expect(response.status).toBe(403);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('accepts the dimensions of a 2560 px wide portrait marketing image', () => {
    expect(ServiceImageUploadHeadersSchema.safeParse({
      byteSize: 3_000_000, checksumSha256: 'a'.repeat(64), contentType: 'image/webp',
      width: 2560, height: 4551,
    }).success).toBe(true);
  });

  it('restores a built-in card’s example copy and photo while preserving its visibility and revision counter', async () => {
    const copy = { fr: { title: 'Mariages', shortDescription: 'Court', description: 'Long', points: [] },
      en: { title: 'Weddings', shortDescription: 'Short', description: 'Long', points: [] } };
    const { db, sqlite } = galleryDatabase();
    try {
      sqlite.prepare(`UPDATE site_services SET sort_order=2, enabled=1, show_on_home=0, image_revision=3, pending_image_revision=4,
        photo_alignment='right', mobile_photo_alignment='left', booking_url='https://book.example.test/', copy_json=? WHERE id='wedding'`)
        .run(JSON.stringify(copy));
      for (const revision of [3, 4]) {
        sqlite.prepare(`INSERT INTO site_service_variants VALUES ('wedding', ?, 'preview', ?, 'image/webp', 100, 320, 213, 'sha', CURRENT_TIMESTAMP)`)
          .run(revision, `site/services/wedding/${revision}/preview.webp`);
      }
      const app = testApp(false, true);
      const reset = (expectedRevision: number) => app.request('/api/v1/admin/services/wedding/reset', {
        method: 'POST', headers, body: JSON.stringify({ expectedRevision }),
      }, { DB: db });
      const batch = db.batch.bind(db);
      db.batch = items => {
        sqlite.exec("UPDATE site_services SET booking_url='https://other.example.test/' WHERE id='wedding'");
        return batch(items);
      };
      expect((await reset(2)).status).toBe(409);
      expect(sqlite.prepare("SELECT * FROM maintenance_jobs WHERE kind='delete_service_media'").all()).toEqual([]);
      expect(sqlite.prepare("SELECT * FROM site_service_variants WHERE service_id='wedding'").all()).toHaveLength(2);
      db.batch = batch;
      const response = await reset(3);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        id: 'wedding', revision: 4, enabled: true, showOnHome: false, sortOrder: 2, copy: null, bookingUrl: null,
        imageRevision: null, imageSources: [], photoAlignment: 'center', mobilePhotoAlignment: null,
      });
      const jobs = sqlite.prepare("SELECT payload_json FROM maintenance_jobs WHERE kind='delete_service_media' ORDER BY idempotency_key").all();
      expect(jobs.map(job => JSON.parse(String(job.payload_json)) as unknown)).toEqual([3, 4].map(revision => ({
        serviceId: 'wedding', revision, storageKeys: [`site/services/wedding/${revision}/preview.webp`],
      })));
      expect(sqlite.prepare("SELECT * FROM site_service_variants WHERE service_id='wedding'").all()).toEqual([]);
      const nextUpload = await app.request('/api/v1/admin/services/wedding/image-revision', { method: 'POST' }, { DB: db });
      expect(await nextUpload.json()).toEqual({ revision: 5 });
    } finally { sqlite.close(); }
  });

  it('rejects example reset for a custom service', async () => {
    const batch = vi.fn();
    const database = { prepare: vi.fn(() => ({ bind: () => ({ first: () => Promise.resolve({ is_builtin: 0 }) }) })), batch } as unknown as D1Database;
    const response = await testApp(false, true).request('/api/v1/admin/services/custom/reset', { method: 'POST' }, { DB: database });
    expect(response.status).toBe(400);
    expect(batch).not.toHaveBeenCalled();
  });

  it('serves the compiled Home photo when D1 is unavailable', async () => {
    const assetFetch = vi.fn().mockResolvedValue(new Response('default-photo', { headers: { 'Content-Type': 'image/webp' } }));
    const database = { prepare: vi.fn(() => ({ bind: () => ({ first: () => Promise.reject(new Error('D1 unavailable')) }) })) } as unknown as D1Database;
    const response = await testApp().request('/home-hero-image/small', undefined, {
      ASSETS: { fetch: assetFetch }, DB: database, SITE_HERO_IMAGE_URL: '/brand/demo-hero.webp',
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('default-photo');
    expect(assetFetch).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://localhost/brand/responsive/demo-hero-640.webp' }));
  });

  it('streams only the currently published Home photo variant from private R2', async () => {
    const object = { body: new Response('owner-photo').body, size: 11, httpEtag: '"hero"' };
    const get = vi.fn().mockResolvedValue(object);
    const database = { prepare: vi.fn(() => ({ bind: () => ({ first: () => Promise.resolve({
      storage_key: 'site/services/home-hero/3/medium.webp', content_type: 'image/webp',
      byte_size: 11, checksum_sha256: 'a'.repeat(64), revision: 3,
    }) }) })) } as unknown as D1Database;
    const response = await testApp().request('/home-hero-image/medium', undefined, {
      DB: database, MEDIA_BUCKET: { get }, SITE_HERO_IMAGE_URL: '/brand/demo-hero.webp',
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('owner-photo');
    expect(get).toHaveBeenCalledWith('site/services/home-hero/3/medium.webp');
  });

  it('does not expose an uploaded About photo when the page is disabled', async () => {
    const prepare = vi.fn(() => ({ bind: () => ({ first: () => Promise.resolve(null) }) }));
    const database = { prepare } as unknown as D1Database;
    const get = vi.fn();
    const response = await testApp().request('/service-media/about-hero/3/large', undefined, {
      DB: database, MEDIA_BUCKET: { get },
    });
    expect(response.status).toBe(404);
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining('settings.about_enabled = 1'));
    expect(get).not.toHaveBeenCalled();
  });

  it('publishes complete cards visible on either page and emits versioned D1-derived image URLs', async () => {
    const rows = [
      { id: 'wedding', is_builtin: 1, sort_order: 0, enabled: 1, show_on_home: 1, copy_json: null, image_revision: 0 },
      { id: 'custom', is_builtin: 0, sort_order: 1, enabled: 0, show_on_home: 1,
        copy_json: JSON.stringify({ fr: { title: 'Studio', shortDescription: 'Court', description: 'Long', points: [] }, en: { title: 'Studio', shortDescription: 'Short', description: 'Long', points: [] } }),
        image_revision: 1 },
      { id: 'draft', is_builtin: 0, sort_order: 2, enabled: 1, show_on_home: 1,
        copy_json: JSON.stringify({ fr: { title: 'Brouillon', shortDescription: 'Court', description: 'Long', points: [] }, en: { title: 'Draft', shortDescription: 'Short', description: 'Long', points: [] } }),
        image_revision: 0 },
    ];
    rows.push({ ...rows[0]!, id: 'hidden', enabled: 0, show_on_home: 0 });
    const variants = ['preview', 'small', 'medium', 'large'].map((variant, index) => ({
      service_id: 'custom', revision: 1, variant, storage_key: `site/services/custom/1/${variant}.webp`,
      content_type: 'image/webp', byte_size: 100, width: [320, 640, 960, 1280][index], height: [213, 427, 640, 853][index],
      checksum_sha256: 'a'.repeat(64),
    }));
    const database = { prepare: vi.fn((sql: string) => ({
      all: vi.fn().mockResolvedValue({ results: sql.includes('FROM site_services') ? rows : variants }),
    })) } as unknown as D1Database;

    const response = await testApp().request('/api/v1/services', undefined, { DB: database });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=60');
    const cards = ServiceCardsSchema.parse(await response.json());
    expect(cards.map((card) => card.id)).toEqual(['wedding', 'custom']);
    expect(cards[1]?.imageSources.map((source) => source.url)).toEqual([
      '/service-media/custom/1/preview', '/service-media/custom/1/small',
      '/service-media/custom/1/medium', '/service-media/custom/1/large',
    ]);
  });

  it.each([true, false])('rejects incomplete custom publication with Sessions selected=%s and Home selected', async (enabled) => {
    const run = vi.fn();
    const row = { id: 'custom', edit_revision: 1, is_builtin: 0, image_revision: 0 };
    const database = { prepare: vi.fn(() => ({ bind: () => ({ first: () => Promise.resolve(row), run }) })) } as unknown as D1Database;
    const response = await testApp(false, true).request('/api/v1/admin/services/custom', {
      method: 'PATCH', headers,
      body: JSON.stringify({ expectedRevision: 1, enabled, showOnHome: true, sortOrder: 0, copy: null }),
    }, { DB: database });
    expect(response.status).toBe(409);
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects admin service writes without a verified owner before touching D1', async () => {
    const app = testApp(true);
    const prepare = vi.fn();
    const response = await app.request('/api/v1/admin/services', {
      method: 'POST', headers, body: '{}',
    }, { DB: { prepare } as unknown as D1Database });
    expect(response.status).toBe(403);
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe('package identities', () => {
  const current = { ...headers, 'X-Cadrora-Tariff-Ids': '1' };
  const copy = {
    fr: { title: 'Familles', shortDescription: 'Court', description: 'Long', points: [],
      tariffs: [{ name: 'Mini', price: '250', summary: 'Court' }, { name: 'Signature', price: '475', summary: 'Long' }] },
    en: { title: 'Family', shortDescription: 'Short', description: 'Long', points: [],
      tariffs: [{ name: 'Small', price: '250', summary: 'Short' }, { name: 'Original', price: '475', summary: 'Long' }] },
  };

  it('migrates existing packages, negotiates only compatible responses and keeps historical writes safe', async () => {
    const { db, sqlite } = galleryDatabase(66);
    const app = testApp(false, true);
    const read = (path: string, reader: HeadersInit) => app.request('/api/v1/' + path, { headers: reader }, { DB: db });
    const stored = () => sqlite.prepare("SELECT copy_json, edit_revision, tariff_ids FROM site_services WHERE id='family'").get();
    try {
      sqlite.prepare("UPDATE site_services SET copy_json=?, show_on_home=1 WHERE id='family'").run(JSON.stringify(copy));
      migrateGallery(sqlite, 66);
      expect(stored()?.copy_json).toEqual(JSON.stringify(copy));
      expect(stored()?.edit_revision).toBe(2);
      const original = stored()?.tariff_ids;
      for (const path of ['services', 'admin/services']) {
        const readFamily = async (reader: HeadersInit) => {
          const response = await read(path, reader);
          expect(response.headers.get('Vary')).toContain('X-Cadrora-Tariff-Ids');
          expect(response.headers.get('Vary')).toContain('X-Cadrora-Format');
          return (await response.json<{ id: string; copy: unknown }[]>()).find(item => item.id === 'family');
        };
        const withIds = await readFamily(current);
        const value = PreviousCard.parse(withIds);
        expect(value.copy).toEqual(copy);
        expect(value).not.toHaveProperty('revision');
        expect(value).not.toHaveProperty('bookingUrl');
        expect(value).not.toHaveProperty('mobilePhotoFocus');
        expect(withIds).toHaveProperty('copy.fr.tariffs.1.id');
        for (const older of [{}, headers, { 'X-Cadrora-Tariff-Ids': '1' }]) {
          const previous = await readFamily(older);
          expect(ServiceCopySchema.parse(previous?.copy)).toEqual(copy);
          if (!('X-Cadrora-Format' in older)) expect(previous).toEqual(value);
        }
      }
      // Simulate a post-rollback Worker with no knowledge of the added column.
      sqlite.exec("UPDATE site_services SET copy_json=json_set(copy_json, '$.fr.title', 'Nouveau') WHERE id='family'");
      expect(stored()?.tariff_ids).toBe(original);
      sqlite.exec("UPDATE site_services SET copy_json=json_set(copy_json, '$.fr.tariffs[1].name', 'Renommé') WHERE id='family'");
      expect(stored()?.tariff_ids).not.toBe(original);
      expect(stored()?.tariff_ids).not.toBeNull();
      sqlite.exec("UPDATE site_services SET copy_json=NULL WHERE id='family'");
      expect(stored()?.tariff_ids).toBeNull();
    } finally { sqlite.close(); }
  });

  it('keeps both translations attached through edits and reorder, then retires removed IDs', async () => {
    const { db, sqlite } = galleryDatabase();
    const app = testApp(false, true);
    const request = (path: string, body: unknown, method = 'PATCH') => app.request('/api/v1/admin/services' + path, {
      method, headers: current, body: JSON.stringify(body),
    }, { DB: db });
    try {
      const created = AdminServiceCardSchema.parse(await (await request('', copy, 'POST')).json());
      const patch = (expectedRevision: number, changes: unknown) => request('/' + created.id, { expectedRevision, copy: changes });
      const fr = created.copy!.fr.tariffs!;
      const en = created.copy!.en.tariffs!;
      const ids = fr.map(row => row.id);
      expect(ids).toHaveLength(2);
      expect(ids[0]).toMatch(/^[0-9a-f]{32}$/u);
      expect(ids[1]).not.toEqual(ids[0]);
      expect(en.map(row => row.id)).toEqual(ids);
      const reordered = { fr: { tariffs: [...fr].reverse() }, en: { tariffs: [...en].reverse() } };
      expect((await patch(1, { fr: reordered.fr })).status).toBe(400);
      expect((await patch(1, { fr: { tariffs: [fr[0], fr[0]] }, en: { tariffs: [en[0], en[0]] } })).status).toBe(400);
      const moved = AdminServiceCardSchema.parse(await (await patch(1, reordered)).json());
      expect(moved.copy?.fr.tariffs?.map(row => row.id)).toEqual([...ids].reverse());
      expect((await patch(1, reordered)).status).toBe(409);
      const renamed = AdminServiceCardSchema.parse(await (await patch(2, {
        en: { tariffs: [{ ...en[1], name: 'Editorial', price: '550' }, en[0]] },
      })).json());
      expect(renamed.copy?.en.tariffs?.[0]).toMatchObject({ id: ids[1], name: 'Editorial', price: '550' });
      expect(renamed.copy?.fr.tariffs?.[0]).toEqual(fr[1]);
      const raw = sqlite.prepare('SELECT copy_json FROM site_services WHERE id=?').get(created.id)?.copy_json;
      expect(ServiceCopySchema.parse(JSON.parse(String(raw)) as unknown).en.tariffs?.[0]?.name).toEqual('Editorial');
      const removed = AdminServiceCardSchema.parse(await (await patch(3, {
        fr: { tariffs: [fr[0]] }, en: { tariffs: [en[0]] },
      })).json());
      expect(removed.copy?.fr.tariffs).toEqual([fr[0]]);
      expect((await patch(4, reordered)).status).toBe(400);
      const recreated = AdminServiceCardSchema.parse(await (await patch(4, {
        fr: { tariffs: [fr[0], copy.fr.tariffs[1]] }, en: { tariffs: [en[0], copy.en.tariffs[1]] },
      })).json());
      expect(recreated.copy?.en.tariffs?.[1]?.id).not.toBe(ids[1]);
      expect(recreated.copy?.en.tariffs?.[0]?.id).toBe(ids[0]);
      const legacy = AdminServiceCardSchema.parse(await (await patch(5, {
        en: { tariffs: copy.en.tariffs },
      })).json());
      expect(legacy.copy?.en.tariffs?.[0]?.id).not.toBe(ids[0]);
    } finally { sqlite.close(); }
  });
});
