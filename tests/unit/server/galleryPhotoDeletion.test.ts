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

  it('rechecks failed photo jobs after the delay and acknowledges only the claimed keys', async () => {
    const { sqlite, db } = data;
    expect((await application()(remove, 'DELETE')).status).toBe(204);
    const repository = new D1MaintenanceRepository(db);
    const due = '2030-01-01T00:00:00.000Z';
    sqlite.prepare("UPDATE maintenance_jobs SET state='failed', attempts=5, available_at = ?").run(due);
    expect(await repository.claimNext('2029-12-31T23:59:59.999Z')).toBeNull();
    const first = await repository.claimNext(due);
    if (!first) throw new Error('Missing retry');
    expect(first.attempts).toBe(6);
    const cleanup = await repository.photoCleanupData('photo-1', 'event-1');
    const next = '2030-01-01T00:15:00.000Z';
    const current = await repository.claimNext(next);
    if (!current) throw new Error('Missing lease recovery');
    await expect(repository.completePhotoDeletion(first, cleanup, next)).rejects.toThrow(/changed/u);
    await repository.retryJob(first, 'late failure', next, next);
    expect(sqlite.prepare('SELECT state, attempts FROM maintenance_jobs').get()).toEqual({ state: 'running', attempts: 7 });
    expect(sqlite.prepare('SELECT count(*) AS n FROM photo_variants').get()?.n).toBe(4);

    sqlite.exec(`INSERT INTO photo_variants SELECT photo_id, 'small', 'media/late.jpg', content_type, byte_size,
      width, height, checksum_sha256, created_at FROM photo_variants WHERE variant = 'thumb'`);
    await expect(repository.completePhotoDeletion(current, cleanup, next)).rejects.toThrow(/changed/u);
    expect(sqlite.prepare('SELECT state FROM photos').get()?.state).toBe('deleting');
    await repository.retryJob(current, 'changed', next, next);
    const deleteMany = vi.fn().mockResolvedValue(undefined);
    const runner = new MaintenanceRunner({
      now: () => new Date(next), repository, storage: { deleteMany, get: vi.fn() }, vectors: { deleteMany: vi.fn() },
    });
    expect(await runner.run()).toBe(1);
    expect(deleteMany).toHaveBeenCalledWith(['media/late.jpg']);
    expect(sqlite.prepare('SELECT state FROM photos').get()?.state).toBe('deleted');
    expect(sqlite.prepare('SELECT state, attempts FROM maintenance_jobs').get()).toEqual({ state: 'completed', attempts: 8 });
  });

  it('keeps unproven and independently owned cleanup jobs blocked', async () => {
    const { sqlite, db } = data;
    const insert = sqlite.prepare(`INSERT INTO maintenance_jobs
      (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
      VALUES (?, ?, 'failed', ?, ?, 5, ?, ?, ?)`);
    const now = '2030-01-01T00:00:00.000Z';
    for (const [id, eventId, kind] of [
      ['photo-1', 'event-1', 'delete_photo_media'], // still published
      ['missing', 'unknown', 'delete_photo_media'], // no parent receipt
      ['unverified', 'removed', 'delete_photo_media'], // wrong parent payload
      ['other', 'gone', 'delete_replaced_media'], // owns independent keys
    ] as const) {
      insert.run(id, kind, JSON.stringify({ eventId, photoId: id }), 'delete-photo:' + id, now, now, now);
    }
    for (const id of ['removed', 'gone']) {
      insert.run(id, 'delete_gallery', '{"eventId":"gone"}', 'delete-gallery:' + id, now, now, now);
    }
    sqlite.exec("UPDATE maintenance_jobs SET state='completed' WHERE kind='delete_gallery'");
    const deleteMany = vi.fn();
    const runner = new MaintenanceRunner({
      now: () => new Date(now), repository: new D1MaintenanceRepository(db),
      storage: { deleteMany, get: vi.fn() }, vectors: { deleteMany: vi.fn() },
    });
    expect(await runner.run()).toBe(0);
    expect(deleteMany).not.toHaveBeenCalled();
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM maintenance_jobs WHERE state='failed'").get()?.n).toBe(4);
    expect(sqlite.prepare('SELECT count(*) AS n FROM photo_variants').get()?.n).toBe(4);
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
