import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GalleryStatisticsSchema } from '../../../src/shared/schemas';
import { mockAdmin, mockEventGrant } from '../../../src/server/auth/testContext';
import { cacheHeaders } from '../../../src/server/middleware/cacheHeaders';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { D1MediaRepository } from '../../../src/server/repositories/mediaRepository';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import { registerAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { registerMediaRoutes } from '../../../src/server/routes/media';
import { purgeAppHistory } from '../../../src/server/services/appLog';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery, startsAt } from './galleryD1';

let data: ReturnType<typeof galleryDatabase>;
const gallery = '/api/v1/galleries/family';
const endpoint = '/api/v1/admin/galleries/event-1/statistics';
const media = '/media/event-1/photo-1/1/';
beforeEach(() => {
  data = galleryDatabase();
  seedGallery(data.sqlite);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(startsAt) + 500);
});
afterEach(() => { data.sqlite.close(); vi.useRealTimers(); vi.restoreAllMocks(); });

function client(role: 'guest' | 'anonymous' | 'owner' | 'demo', missing = false) {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.use('*', cacheHeaders);
  app.onError(errorBoundary);
  app.use('*', async (c, next) => { c.set('auth', {}); await next(); });
  if (role === 'guest' || role === 'owner') app.use('*', mockEventGrant('event-1', 2));
  if (role === 'owner' || role === 'demo') app.use('*', mockAdmin({ access: role === 'demo' ? 'read-only' : 'manage' }));
  app.route('/api/v1', createPublicEventRoutes({}));
  registerAdminEventRoutes(app);
  registerMediaRoutes(app, {
    repository: () => new D1MediaRepository(data.db),
    storage: () => ({
      deleteMany: () => Promise.resolve(),
      get: () => Promise.resolve(missing ? null : {
        body: new Response('image').body!, contentLength: 5, contentType: 'image/jpeg', etag: 'etag',
      }),
    }),
  });
  return (path: string, init?: RequestInit) => app.request(path, init, { DB: data.db });
}

async function read() {
  const result = await client('owner')(endpoint);
  expect(result.status).toBe(200);
  expect(result.headers.get('Cache-Control')).toBe('no-store');
  return GalleryStatisticsSchema.parse(await result.json());
}

describe('daily gallery activity', () => {
  it('counts authorized detail and issued files, separately from selection state', async () => {
    const get = client('guest');
    expect((await get(gallery)).status).toBe(200);
    expect((await get(gallery + '/photos')).status).toBe(200);
    for (const variant of ['medium', 'original', 'download']) expect((await get(media + variant)).status).toBe(200);
    data.sqlite.exec('UPDATE photos SET liked=1, selected_for_retouch=1; UPDATE events SET selection_quota=2');
    expect(await read()).toMatchObject({
      published: 1, selection: { favorites: 1, retouch: 1, quota: 2 },
      days: [{ day: '2030-03-09', opens: 1, downloads: 2, originals: 1, bytes: 10 }],
    });
    vi.setSystemTime(Date.parse('2030-03-10T00:00:00Z'));
    await Promise.all([get(gallery), get(gallery)]);
    expect((await read()).days[1]?.opens).toBe(2);
    expect(data.sqlite.prepare('SELECT * FROM gallery_activity LIMIT 1').get()).toEqual({
      event_id: 'event-1', day: '2030-03-09', opens: 1, downloads: 2, originals: 1, bytes_served: 10,
    });
  });

  it('protects the report and excludes denials, missing storage, HEAD, previews, prefetch and privacy signals', async () => {
    expect((await client('anonymous')(endpoint)).status).toBe(401);
    expect((await client('guest')(endpoint)).status).toBe(401);
    expect((await client('demo')(endpoint)).status).toBe(403);
    expect((await client('owner')(endpoint.replace('event-1','family'))).status).toBe(404);
    await client('anonymous')(gallery);
    await client('anonymous')(media + 'download');
    expect((await client('guest', true)(media + 'download')).status).toBe(404);
    await client('owner')(gallery);
    await client('owner')(media + 'download');
    for (const path of [gallery, media + 'original']) {
      await client('guest')(path, { method: 'HEAD' });
      for (const [name, value] of Object.entries({ DNT: '0, 1', 'Sec-GPC': '1, 1', Purpose: 'Prefetch', 'Sec-Purpose': 'Prefetch;prerender' })) {
        await client('guest')(path, { headers: { [name]: value } });
      }
      for (const [name, value] of Object.entries({ DNT: '1', 'Sec-GPC': '1', 'Sec-Purpose': 'prefetch', 'Sec-Fetch-Site': 'cross-site' })) {
        await client('guest')(path, { headers: { [name]: value } });
      }
    }
    data.sqlite.exec('UPDATE events SET allow_downloads=0');
    expect((await client('guest')(media + 'download')).status).toBe(403);
    expect((await read()).days).toEqual([]);
    data.sqlite.exec("UPDATE events SET deleting_at='2030-03-10T08:00:00Z'");
    expect((await client('owner')(endpoint)).status).toBe(404);
  });

  it('never reports public hearts and immediately hides old counters before scheduled cleanup', async () => {
    data.sqlite.exec("UPDATE events SET access='public', retention_days=NULL; UPDATE photos SET liked=1;");
    expect((await client('anonymous')(gallery)).status).toBe(200);
    vi.setSystemTime(Date.parse(startsAt) + 89 * 86_400_000);
    expect(await read()).toMatchObject({ selection: null, days: [{ opens: 1 }] });
    vi.setSystemTime(Date.parse(startsAt) + 90 * 86_400_000);
    expect((await read()).days).toEqual([]);
    await purgeAppHistory(data.db);
    expect(data.sqlite.prepare('SELECT * FROM gallery_activity').get()).toBeUndefined();
  });

  it('bounds maintenance, hides future rows and cascades on permanent deletion', async () => {
    data.sqlite.exec(`WITH RECURSIVE dates(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM dates WHERE n < 1001)
      INSERT INTO gallery_activity(event_id,day,opens)
      SELECT 'event-1', date('2020-01-01', '+' || n || ' days'), 1 FROM dates;
      INSERT INTO gallery_activity(event_id,day,opens) VALUES ('event-1','2030-03-10',4);`);
    await client('guest')(gallery);
    const remaining = () => data.sqlite.prepare('SELECT count(*) AS n FROM gallery_activity').get()?.n;
    await purgeAppHistory(data.db);
    expect(remaining()).toBe(3);
    expect((await read()).days).toEqual([{ day: '2030-03-09', opens: 1, downloads: 0, originals: 0, bytes: 0 }]);
    await purgeAppHistory(data.db);
    expect(remaining()).toBe(2);
    data.sqlite.exec('DELETE FROM event_credentials; DELETE FROM photo_variants; DELETE FROM photos; DELETE FROM imports; DELETE FROM events');
    expect(remaining()).toBe(0);
  });

  it('never blocks viewing or downloading when activity storage fails', async () => {
    data.sqlite.exec('DROP TABLE gallery_activity');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await client('guest')(gallery)).status).toBe(200);
    expect(await (await client('guest')(media + 'download')).text()).toBe('image');
    expect(warning).toHaveBeenCalledWith('gallery_statistics_unavailable');
  });
});
