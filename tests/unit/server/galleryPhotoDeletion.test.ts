import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MaintenanceRunner } from '../../../src/server/maintenance/runner';
import { demoReadOnly } from '../../../src/server/middleware/demoReadOnly';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { D1MaintenanceRepository } from '../../../src/server/repositories/maintenanceRepository';
import { D1MediaRepository } from '../../../src/server/repositories/mediaRepository';
import { createAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { registerPublicationRoutes } from '../../../src/server/routes/admin/publication';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery, startsAt } from './galleryD1';

let data: ReturnType<typeof galleryDatabase>;
const gallery = '/api/v1/admin/galleries/event-1';
const remove = '/api/v1/admin/photos/photo-1';

beforeEach(() => {
  data = galleryDatabase();
  seedGallery(data.sqlite, 'public');
  data.sqlite.exec('UPDATE events SET retention_days = NULL');
});

afterEach(() => data.sqlite.close());

function application(access: 'manage' | 'read-only' = 'manage') {
  const app = new Hono<AppEnv>();
  app.onError(errorBoundary);
  app.use('*', requestId);
  app.use('*', async (context, next) => {
    context.set('auth', { admin: {
      access, id: 'demo-session', subject: 'owner', authMode: 'password', createdAt: startsAt, expiresAt: startsAt, revokedAt: null,
    } });
    await next();
  });
  app.use('/api/v1/admin/*', demoReadOnly);
  app.route('/api/v1/admin', createAdminEventRoutes());
  app.route('/api/v1', createPublicEventRoutes());
  registerPublicationRoutes(app);
  return (path: string, method = 'GET', body?: object) => app.request(path, {
    method, ...(body ? { body: JSON.stringify(body) } : {}),
  }, { DB: data.db });
}

describe('deleting one gallery photo', () => {
  it('revokes a public cover before queued R2 and vector cleanup and tracks the result', async () => {
    const request = application();
    const { sqlite, db } = data;
    sqlite.exec(`INSERT INTO face_partitions VALUES ('partition', 'event-1', 0, 0, 1, '2030-01-01T00:00:00Z');
      INSERT INTO faces VALUES ('face', 'event-1', 'photo-1', 0, 'partition', 'synthetic-id', 'test', NULL, '2030-01-01T00:00:00Z');`);
    expect((await request(gallery, 'PATCH', { coverPhotoId: 'photo-1' })).status).toBe(200);
    const publicPath = '/api/v1/galleries/family';
    expect(await (await request(publicPath)).json()).toMatchObject({ coverPhotoId: 'photo-1' });
    expect((await request(remove, 'DELETE')).status).toBe(204);
    expect((await request(remove, 'DELETE')).status).toBe(404);
    expect(await (await request(publicPath)).json()).toMatchObject({ coverPhotoId: null, revision: 2 });
    expect(await (await request(publicPath + '/photos')).json()).toMatchObject({ photos: [] });
    expect(await new D1MediaRepository(db).findPublishedVariant({
      eventId: 'event-1', photoId: 'photo-1', revision: 1, variant: 'original',
    })).toBeNull();
    const progress = async () => (await request(gallery + '/cover-photos')).json();
    expect(await progress()).toMatchObject({ photos: [], cleanup: { pending: 1, failed: 0, completed: 0 } });
    expect(sqlite.prepare('SELECT count(*) AS n FROM photo_variants').get()?.n).toBe(4);
    sqlite.exec("UPDATE maintenance_jobs SET state = 'failed'");
    expect(await progress()).toMatchObject({ cleanup: { failed: 1 } });
    sqlite.exec("UPDATE maintenance_jobs SET state = 'pending'");
    const deleteMany = vi.fn().mockResolvedValue(undefined);
    const vectors = vi.fn().mockResolvedValue(undefined);
    const runner = new MaintenanceRunner({
      now: () => new Date(Date.now() + 1_000), repository: new D1MaintenanceRepository(db),
      storage: { deleteMany, get: vi.fn() }, vectors: { deleteMany: vectors },
    });
    expect(await runner.run()).toBe(1);
    expect(deleteMany).toHaveBeenCalledWith(expect.arrayContaining(['media/thumb.jpg', 'media/original.jpg']));
    expect(vectors).toHaveBeenCalledWith(['synthetic-id']);
    expect(sqlite.prepare('SELECT count(*) AS n FROM photo_variants').get()?.n).toBe(0);
    expect(sqlite.prepare('SELECT count(*) AS n FROM faces').get()?.n).toBe(0);
    expect(await progress()).toMatchObject({ cleanup: { pending: 0, failed: 0, completed: 1 } });
  });

  it('leaves active transfers, replacement targets and demo data intact', async () => {
    expect((await application('read-only')(remove, 'DELETE')).status).toBe(403);
    const request = application();
    data.sqlite.exec("UPDATE imports SET state = 'processing'");
    expect((await request(remove, 'DELETE')).status).toBe(404);
    data.sqlite.exec("UPDATE imports SET state = 'completed'");
    data.sqlite.prepare(`INSERT INTO imports (id, event_id, state, total_photos, completed_photos, replacement_photo_id, created_at, updated_at)
      VALUES ('replacement', 'event-1', 'completed', 1, 1, 'photo-1', ?, ?)`).run(startsAt, startsAt);
    expect((await request(remove, 'DELETE')).status).toBe(404);
    expect(data.sqlite.prepare('SELECT state FROM photos').get()?.state).toBe('published');
    expect(data.sqlite.prepare('SELECT count(*) AS n FROM maintenance_jobs').get()?.n).toBe(0);
  });
});
