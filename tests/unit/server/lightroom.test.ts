import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mockAdmin, mockEventGrant } from '../../../src/server/auth/testContext';
import { cacheHeaders } from '../../../src/server/middleware/cacheHeaders';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { registerAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery, startsAt } from './galleryD1';

const path = '/api/v1/admin/galleries/event-1/selections/lightroom?view=';
let data: ReturnType<typeof galleryDatabase>;
beforeEach(() => {
  data = galleryDatabase();
  seedGallery(data.sqlite);
});
afterEach(() => data.sqlite.close());

function request(view: string, access: 'manage' | 'read-only' | 'guest' = 'manage') {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.use('*', cacheHeaders);
  app.onError(errorBoundary);
  app.use('*', access === 'guest' ? mockEventGrant('event-1', 2) : mockAdmin({ access }));
  registerAdminEventRoutes(app);
  return app.request(path + view, {}, { DB: data.db });
}

function addPhotos(count: number) {
  data.sqlite.prepare(`WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i < ?)
    INSERT INTO photos (id, event_id, import_id, filename, content_type, width, height, sort_key,
      revision, state, face_state, created_at, updated_at, liked)
    SELECT printf('test-%05d', i), 'event-1', 'import-1', printf('%d.JPG', i), 'image/jpeg', 640, 360,
      'tied', 1, 'published', 'pending', ?, ?, 1 FROM ids`).run(count, startsAt, startsAt);
}

describe('Lightroom selection snapshot', () => {
  it('reads one ordered snapshot beyond 48 photos even after a same-size exchange', async () => {
    addPhotos(60);
    data.sqlite.exec("UPDATE photos SET selected_for_retouch=1, filename='Été.jpg' WHERE id='photo-1'");
    const names = Array.from({ length: 60 }, (_, i) => (i + 1) + '.JPG');
    const read = async () => {
      const before = data.bindingCounts.length;
      const response = await request('favorites');
      expect(data.bindingCounts.length - before).toBe(1);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      return response.json();
    };
    const expected = { eventId: 'event-1', slug: 'family', view: 'favorites', names };
    expect(await read()).toEqual(expected);
    data.sqlite.exec("UPDATE photos SET liked=1-liked WHERE id IN ('photo-1','test-00060')");
    expect(await read()).toEqual({ ...expected, names: ['Été.jpg', ...names.slice(0, -1)] });
    expect(await (await request('retouch')).json()).toEqual({ ...expected, view: 'retouch', names: ['Été.jpg'] });
  });

  it('requires owner access and an explicit view before reading private filenames', async () => {
    expect((await request('favorites', 'guest')).status).toBe(401);
    expect((await request('favorites', 'read-only')).status).toBe(403);
    expect((await request('Favorites')).status).toBe(400);
    expect((await request('retouch&offset=48')).status).toBe(400);
    expect(data.bindingCounts).toHaveLength(0);
    data.sqlite.exec("UPDATE photos SET liked=1; UPDATE events SET access='public'");
    expect((await request('favorites')).status).toBe(404);
    data.sqlite.exec("UPDATE events SET access='protected', deleting_at='2030-03-10T08:00:00Z'");
    expect((await request('favorites')).status).toBe(404);
  });

  it('refuses empty, malformed or oversized snapshots instead of truncating', async () => {
    expect((await request('favorites')).status).toBe(409);
    data.sqlite.exec("UPDATE photos SET liked=1, filename='bad/name.jpg'");
    expect((await request('favorites')).status).toBe(422);
    addPhotos(10_000);
    expect((await request('favorites')).status).toBe(413);
    data.sqlite.exec("UPDATE photos SET liked=0 WHERE id='photo-1'");
    expect((await request('favorites')).status).toBe(200);
    data.sqlite.prepare('UPDATE photos SET filename=?').run('é'.repeat(210));
    expect((await request('favorites')).status).toBe(413);
  });
});
