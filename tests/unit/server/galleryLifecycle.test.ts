import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { galleryDeadline, isGalleryAvailable, isGalleryExpired } from '../../../src/shared/galleryLifecycle';
import { UpdateEventRequestSchema } from '../../../src/shared/schemas/gallery';
import { galleryOpenSql } from '../../../src/server/repositories/galleryLifecycle';
import { eventGrantCookie } from '../../../src/server/auth/eventGrant';
import { cacheHeaders } from '../../../src/server/middleware/cacheHeaders';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { ogMetadata } from '../../../src/server/middleware/ogMetadata';
import { requestId } from '../../../src/server/middleware/requestId';
import { D1MediaRepository } from '../../../src/server/repositories/mediaRepository';
import { createAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { registerFaceSearchRoutes } from '../../../src/server/routes/faceSearch';
import { registerMediaRoutes } from '../../../src/server/routes/media';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery, startsAt } from './galleryD1';

// DST starts that weekend. A day is exactly 24 h, so noon becomes 13:00 in Toronto.
const end = '2030-03-10T17:00:00.123Z';
const cutoff = Date.parse(end);
let data: ReturnType<typeof galleryDatabase>;

beforeEach(() => {
  data = galleryDatabase();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(cutoff - 1);
});
afterEach(() => {
  data.sqlite.close();
  vi.useRealTimers();
});

async function scenario(access: 'public' | 'protected') {
  const app = new Hono<AppEnv>();
  const { db, sqlite } = data;
  seedGallery(sqlite, access);
  const bindings = { DB: db, AUTH_PEPPER: 'local-only-synthetic-test-secret-for-gallery-routes', FEATURE_PUBLIC_MEDIA_CACHE: 'true', SITE_NAME: 'Studio' };
  const cookie = (await eventGrantCookie({ eventId: 'event-1', accessVersion: 2 }, bindings.AUTH_PEPPER, '24')).split(';')[0]!;
  const get = vi.fn(() => Promise.resolve({
    body: new Response('x').body!, contentLength: 1, contentType: 'image/jpeg', etag: 'synthetic',
  }));
  const cache = vi.fn(() => Promise.resolve(new Response('x', { headers: { 'Cache-Control': 'public, max-age=300' } })));
  const vectors = vi.fn(() => ({ available: () => true, delete: vi.fn(), query: vi.fn(), upsert: vi.fn() }));
  const verify = vi.fn().mockResolvedValue(true);
  const issue = vi.fn();
  app.onError(errorBoundary);
  app.use('*', requestId);
  app.use('*', cacheHeaders);
  app.use('*', async (context, next) => {
    context.set('auth', { admin: {
      id: 'owner-session', subject: 'owner', access: 'manage', authMode: 'password', createdAt: startsAt, expiresAt: end, revokedAt: null,
    } });
    await next();
  });
  app.use('*', ogMetadata);
  app.route('/api/v1', createPublicEventRoutes({ verifyPassword: verify, issueEventGrant: issue }));
  app.route('/api/v1/admin', createAdminEventRoutes());
  registerMediaRoutes(app, {
    cache, repository: () => new D1MediaRepository(db), storage: () => ({ get, deleteMany: vi.fn() }),
  });
  registerFaceSearchRoutes(app, {
    vectors, now: () => new Date().toISOString(), repository: () => { throw new Error('blocked before vector lookup'); },
  });
  app.get('/e/*', (context) => context.text('SPA'));
  const request = (path: string, method = 'GET', body?: object, agent = 'Browser') =>
    app.request(path, {
      method, headers: { 'X-Cadrora-Format': '2', Cookie: cookie, Origin: 'http://localhost', 'User-Agent': agent },
      ...(body && { body: JSON.stringify(body) }),
    }, bindings);
  return { cache, get, request, verify, issue, vectors };
}

const path = '/api/v1/galleries/family';
const photo = path + '/photos/photo-1';
const media = '/media/event-1/photo-1/1/';
const admin = '/api/v1/admin/galleries/event-1';

describe('one visitor deadline for a gallery and all its media', () => {
  it('fails closed for malformed windows and distinguishes offline from expired', () => {
    const gallery = { startsAt, retentionDays: 1, visibility: 'unlisted', offlineAt: null, deletingAt: null } as const;
    expect(galleryDeadline(gallery)).toBe(cutoff);
    expect(isGalleryExpired(gallery)).toBe(false);
    expect(isGalleryAvailable(gallery)).toBe(true);
    expect(isGalleryAvailable({ ...gallery, deletingAt: startsAt })).toBe(false);
    expect(isGalleryAvailable({ ...gallery, offlineAt: startsAt })).toBe(false);
    expect(isGalleryAvailable({ ...gallery, startsAt: 'bad' })).toBe(false);
    expect(isGalleryAvailable({ ...gallery, retentionDays: 0 })).toBe(false);
    expect(isGalleryAvailable({ ...gallery, retentionDays: null }, cutoff + 1)).toBe(true);
  });

  it.each(['public', 'protected'] as const)('blocks %s access at the first expired millisecond, before storage or cache', async (access) => {
    const { cache, get, request, verify, issue, vectors } = await scenario(access);
    const routes = [path, path + '/photos', media + 'thumb', media + 'download', media + 'original'];
    if (access === 'protected') routes.push(path + '/preview');
    const listed = await request('/api/v1/galleries');
    expect(listed.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await listed.json()).toMatchObject({ [access === 'public' ? 'events' : 'protectedGalleries']: [{ accessEndsAt: end }] });
    for (const route of routes) {
      const response = await request(route);
      expect(response.status, route).toBe(200);
      expect(response.headers.get('Cache-Control'), route).toBe('private, no-store');
    }
    if (access === 'public') expect(cache).toHaveBeenCalledOnce();
    else {
      expect((await request(photo + '/favorite', 'PUT', { liked: true })).status).toBe(200);
      expect((await request(photo + '/retouch-selection', 'PUT', { selected: true })).status).toBe(200);
    }
    cache.mockClear();
    get.mockClear();
    for (const offset of [0, 1]) {
      vi.setSystemTime(cutoff + offset);
      expect(await (await request('/api/v1/galleries')).json()).toEqual({ events: [], protectedGalleries: [], nextCursor: null });
      for (const route of [...routes, '/e/family', '/e/family/photo/photo-1', '/e/family/find', photo + '/related']) {
        expect((await request(route)).status, route).toBe(404);
      }
      const crawler = await request('/e/family', 'GET', undefined, 'Crawler');
      expect(crawler.status).toBe(404);
      expect(await crawler.text()).not.toContain('Family day');
      expect((await request(admin + '/view', 'POST')).status).toBe(404);
      expect((await request(path + '/unlock', 'POST', { password: 'unused', turnstileToken: 'test' })).status).toBe(404);
      expect((await request(path + '/face-search', 'POST', { embedding: Array(128).fill(0) })).status).toBe(404);
      expect((await request(photo + '/favorite', 'PUT', { liked: false })).status).toBe(404);
      expect((await request(photo + '/retouch-selection', 'PUT', { selected: false })).status).toBe(404);
    }
    for (const service of [get, cache, verify, issue, vectors]) expect(service).not.toHaveBeenCalled();
    expect(data.sqlite.prepare('SELECT count(*) AS n FROM photo_variants').get()?.n).toBe(4);
    expect(data.sqlite.prepare('SELECT count(*) AS n FROM maintenance_jobs').get()?.n).toBe(0);
    if (access === 'protected') expect(data.sqlite.prepare('SELECT liked, selected_for_retouch FROM photos').get())
      .toMatchObject({ liked: 1, selected_for_retouch: 1 });
    expect((await request(admin)).status).toBe(200);
  });

  it('supports unlisted links and intentional reopening, with no implicit deletion', async () => {
    const { request } = await scenario('protected');
    data.sqlite.exec("UPDATE events SET visibility = 'unlisted'");
    expect((await request(path)).status).toBe(200);
    expect(await (await request('/api/v1/galleries')).json()).toMatchObject({ protectedGalleries: [] });
    vi.setSystemTime(cutoff);
    expect((await request(path)).status).toBe(404);
    expect((await request(admin, 'PATCH', { retentionDays: null })).status).toBe(200);
    expect((await request(path)).status).toBe(200);
    expect((await request(media + 'original')).status).toBe(200);
  });

  it('uses the same exclusive deadline for every stored offset and the normalized write', () => {
    const query = data.sqlite.prepare(`SELECT CASE WHEN ${galleryOpenSql('e', '?2')} THEN 1 ELSE 0 END AS open
      FROM (SELECT ?1 AS starts_at, 1 AS retention_days, 'published' AS visibility,
        NULL AS offline_at, NULL AS deleting_at) e`);
    const open = (start: string, now: number) => query.get({ '?1': start, '?2': now })?.open === 1;
    const failures: string[] = [];
    for (const sign of ['+', '-']) {
      for (let minutes = 0; minutes < 24 * 60; minutes++) {
        const offset = sign + String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
        const raw = '2030-01-01T10:00:00.9998' + offset;
        const normalized = UpdateEventRequestSchema.parse({ startsAt: raw }).startsAt!;
        const state = { visibility: 'published', offlineAt: null, deletingAt: null, retentionDays: 1 } as const;
        const limit = Date.parse(raw) + 86_400_000;
        for (const start of [raw, normalized]) {
          for (const delta of [-1, 0, 1]) {
            const ts = isGalleryAvailable({ ...state, startsAt: start }, limit + delta);
            if (ts !== (delta < 0) || ts !== open(start, limit + delta)) failures.push(start + ' at ' + delta);
          }
        }
      }
    }
    expect(failures).toEqual([]);
    for (const invalid of ['bad', '2030-01-01T10:00:00+24:00', '2030-01-01T10:00:00.999junkZ']) {
      expect(UpdateEventRequestSchema.safeParse({ startsAt: invalid }).success).toBe(false);
      expect(open(invalid, 0)).toBe(false);
    }
  });

  it('normalizes explicit starts on create and update and rejects unsupported time zones', async () => {
    const { request } = await scenario('protected');
    const galleries = '/api/v1/admin/galleries';
    const input = { title: 'Dates', password: 'temporary-password', timezone: 'Canada/Toronto',
      startsAt: '2030-01-01T10:00:00+15:00', retentionDays: 1 };
    expect((await request(galleries, 'POST', input)).status).toBe(400);
    expect((await request(admin, 'PATCH', { timezone: input.timezone })).status).toBe(400);
    const created = await request(galleries, 'POST', { ...input, timezone: 'America/Toronto' });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ startsAt: '2029-12-31T19:00:00.000Z', timezone: 'America/Toronto' });
    const changed = await request(admin, 'PATCH', { startsAt: '2030-03-09T01:00:00.1239-16:00', timezone: 'UTC' });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({ startsAt: '2030-03-09T17:00:00.123Z', timezone: 'UTC' });
    expect((await request(media + 'thumb')).status).toBe(200);
    vi.setSystemTime(cutoff);
    expect((await request(media + 'thumb')).status).toBe(404);
  });

  it('truncates sub-millisecond input equally in D1 and JavaScript', async () => {
    const { request } = await scenario('public');
    data.sqlite.prepare('UPDATE events SET starts_at = ?').run(startsAt.replace('.123', '.123999'));
    expect((await request(media + 'thumb')).status).toBe(200);
    vi.setSystemTime(cutoff);
    expect((await request(path)).status).toBe(404);
    expect((await request(media + 'thumb')).status).toBe(404);
  });

  it('removes expired events before applying the directory page limit', async () => {
    const { request } = await scenario('public');
    data.sqlite.exec(`INSERT INTO events (id, slug, title, starts_at, timezone, visibility, access,
      show_on_gallery_page, retention_days, created_at, updated_at)
      SELECT 'older', 'older', 'Earlier gallery', '2025-01-01T00:00:00Z', timezone, visibility, access,
        1, NULL, created_at, updated_at FROM events`);
    vi.setSystemTime(cutoff);
    expect(await (await request('/api/v1/galleries?limit=1')).json()).toMatchObject({ events: [{ id: 'older' }], nextCursor: null });
  });

  it('omits a new protected gallery from anonymous listings until opted in', async () => {
    const { request } = await scenario('public');
    const created = await request('/api/v1/admin/galleries', 'POST', {
      title: 'Delivery', startsAt, timezone: 'UTC', password: 'temporary-password', visibility: 'published',
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ slug: 'delivery', access: 'protected', showOnGalleryPage: false });
    expect(await (await request('/api/v1/galleries')).json()).toMatchObject({ protectedGalleries: [] });
    expect(await (await request('/api/v1/galleries/delivery/preview')).json()).toMatchObject({ title: 'Delivery' });
    expect((await request('/api/v1/galleries/delivery')).status).toBe(401);
    expect((await request('/api/v1/admin/galleries/delivery', 'PATCH', { showOnGalleryPage: true })).status).toBe(200);
    expect(await (await request('/api/v1/galleries')).json()).toMatchObject({ protectedGalleries: [{ title: 'Delivery' }] });
  });
});
