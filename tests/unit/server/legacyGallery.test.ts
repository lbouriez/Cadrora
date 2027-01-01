import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockAdmin, mockEventGrant } from '../../../src/server/auth/testContext';
import { runMaintenance } from '../../../src/server/maintenance/runner';
import { cancelImports, reconcileCancelledImports } from '../../../src/server/repositories/importLifecycle';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { D1MediaRepository } from '../../../src/server/repositories/mediaRepository';
import { createAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { registerAdminImportRoutes } from '../../../src/server/routes/admin/imports';
import { registerPublicationRoutes } from '../../../src/server/routes/admin/publication';
import { registerFaceSearchRoutes } from '../../../src/server/routes/faceSearch';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import type { AppEnv } from '../../../src/server/types';
import { PublicPhotoPageSchema } from '../../../src/shared/schemas/gallery';
import { AdminFaceIndexSchema, FACE_MODEL_ID } from '../../../src/shared/schemas/face';
import { galleryDatabase, migrateGallery, modelHead, seedGallery } from './galleryD1';

let data: ReturnType<typeof galleryDatabase>;
const gallery = '/api/v1/admin/galleries/event-1';
const photos = '/api/v1/admin/photos/';
const batch = '/api/v1/admin/imports/import-1';

beforeEach(() => {
  data = galleryDatabase(49);
  seedGallery(data.sqlite);
  data.sqlite.exec(`UPDATE events SET retention_days = NULL;
    UPDATE photos SET liked = 1, selected_for_retouch = 1;
    UPDATE photo_variants SET storage_key = 'events/event-1/photos/photo-1/1/' || variant || '.jpg'`);
});
afterEach(() => data.sqlite.close());

// SQLite triggers timestamp new queue entries using their own wall clock.
// A same-tick Node clock on Windows can still precede available_at. Exercise
// the next scheduled run, including jobs repaired by the runner itself.
async function nextMaintenanceTick(env: CloudflareBindings) {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
  try {
    return await runMaintenance(env);
  } finally {
    vi.useRealTimers();
  }
}

function application(access: 'manage' | 'read-only' = 'manage', grant = true) {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.use('*', mockAdmin({ access }));
  if (grant) app.use('*', mockEventGrant('event-1', 2));
  app.onError(errorBoundary);
  app.route('/api/v1/admin', createAdminEventRoutes());
  app.route('/api/v1', createPublicEventRoutes());
  registerAdminImportRoutes(app);
  registerPublicationRoutes(app);
  registerFaceSearchRoutes(app);
  const env = {
    DB: data.db, TURNSTILE_SECRET_KEY: 'synthetic', MEDIA_BUCKET: { get: vi.fn(() => Promise.resolve({ body: new Response('photo').body })) },
    MODELS_BUCKET: { head: modelHead },
    FACE_INDEX: { describe: () => Promise.resolve({ dimensions: 128, vectorCount: 0 }) },
    MAX_TOTAL_FACES: '1000', MAX_STORAGE_BYTES: '9900000000', MAX_FACES_PER_EVENT: '1000',
  };
  return (path: string, method = 'GET', body?: object) =>
    app.request(path, { method, ...(body && { body: JSON.stringify(body) }) }, env);
}

function copyPhoto(id: string, importId: string, state: string) {
  const { sqlite } = data;
  sqlite.prepare(`INSERT INTO photos
    (id,event_id,import_id,filename,content_type,width,height,sort_key,revision,state,face_state,created_at,updated_at)
    SELECT ?,event_id,?,?,content_type,width,height,?,1,?,face_state,created_at,updated_at
    FROM photos WHERE id = 'photo-1'`).run(id, importId, id + '.jpg', id, state);
  sqlite.prepare(`INSERT INTO photo_variants
    SELECT ?, variant, replace(storage_key, 'photo-1', ?), content_type, byte_size, width, height, checksum_sha256, created_at
    FROM photo_variants WHERE photo_id = 'photo-1'`).run(id, id);
}

describe('upgrading galleries delivered on schema 049', () => {
  it('keeps all 50 published photos manageable after cancelling the undeclared final chunk', async () => {
    const { db, sqlite } = data;
    sqlite.exec("UPDATE imports SET state = 'processing', total_photos = 51, completed_photos = 50");
    for (let n = 2; n <= 50; n++) copyPhoto('photo-' + n, 'import-1', 'published');
    sqlite.exec("UPDATE imports SET state = 'cancelled'");
    migrateGallery(sqlite, 49);
    const request = application();
    expect(await (await request(gallery + '/publication')).json()).toMatchObject({ totalPhotos: 50, publishedPhotos: 50 });
    expect(await (await request(gallery + '/import-recovery?batches=all')).json()).toEqual({ batches: [], photos: [] });
    expect((await request(batch + '/photos', 'POST', { chunkNumber: 1, photos: [
      { id: 'last', filename: 'last.jpg', contentType: 'image/jpeg', width: 10, height: 10, sortKey: '51' },
    ] })).status).toBe(409);
    expect((await request(photos + 'photo-1/finalize', 'POST', {})).status).toBe(409);
    expect(sqlite.prepare('SELECT state, total_photos, completed_photos FROM imports').get())
      .toEqual({ state: 'cancelled', total_photos: 51, completed_photos: 50 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM photo_variants WHERE variant='original'").get()?.n).toBe(50);
    expect(sqlite.prepare("SELECT liked, selected_for_retouch FROM photos WHERE id='photo-1'").get())
      .toEqual({ liked: 1, selected_for_retouch: 1 });
    const original = () => new D1MediaRepository(db).findPublishedVariant({
      eventId: 'event-1', photoId: 'photo-1', revision: 1, variant: 'original',
    });
    expect(await original()).toMatchObject({ access: 'protected', keepOriginals: true });
    const index = async () => AdminFaceIndexSchema.parse(await (await request(gallery + '/face-index')).json());
    const initial = await index();
    expect(initial).toMatchObject({ total: 50, scanned: 0 });
    expect(initial.candidates).toContainEqual({ id: 'photo-1', revision: 1 });
    expect((await request(gallery + '/face-index/photos/photo-1')).status).toBe(200);
    expect((await request(photos + 'photo-1/faces', 'POST', {
      modelId: FACE_MODEL_ID, revision: 1, generation: 1, faces: [], expiresAt: '2099-01-01T00:00:00.000Z',
    })).status).toBe(200);
    expect(await index()).toMatchObject({ total: 50, scanned: 1 });
    for (let n = 1; n <= 50; n++) expect((await request(photos + 'photo-' + n, 'DELETE')).status).toBe(204);
    expect(await original()).toBeNull();
    expect(await index()).toMatchObject({ total: 0 });
    expect(await (await request(gallery + '/cover-photos')).json()).toMatchObject({ cleanup: { pending: 50 } });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM maintenance_jobs WHERE kind='delete_photo_media'").get()?.n).toBe(50);
  });

  it.each(['old', 'between', 'settings', 'direct', 'alternative'] as const)(
    'clears only an abandoned cover, including a cancellation after migration (%s)', async (when) => {
      const { db, sqlite } = data;
      const request = application();
      if (when !== 'old') migrateGallery(sqlite, 49);
      sqlite.exec(`UPDATE events SET keep_originals = 0;
        INSERT INTO imports (id,event_id,state,total_photos,completed_photos,keep_originals,created_at,updated_at)
        SELECT 'partial',event_id,'processing',3,1,1,created_at,updated_at FROM imports`);
      copyPhoto('abandoned', 'partial', 'variants_ready');
      copyPhoto('unfinished', 'partial', 'pending');
      const alternative = when === 'alternative';
      const id = alternative ? 'photo-1' : 'abandoned';
      const thumbnail = gallery + '/cover-photos/';
      expect((await request(thumbnail + id)).status).toBe(200);
      expect((await request(gallery, 'PATCH', { coverPhotoId: id })).status).toBe(200);
      const cover = () => sqlite.prepare('SELECT revision,cover_photo_id FROM events').get();
      expect(cover()).toEqual({ revision: 1, cover_photo_id: id });
      if (when === 'old' || when === 'between') {
        // This was the entire settings operation in 049, even during a failed rollout.
        sqlite.exec("UPDATE imports SET state='cancelled' WHERE keep_originals=1 AND state!='completed'");
        if (when === 'old') migrateGallery(sqlite, 49);
      } else {
        const url = when === 'direct' ? '/api/v1/admin/imports/partial/cancel' : gallery + '/originals/abandon-imports';
        for (let i = 0; i < 2; i++) expect((await request(url, 'POST')).status).toBe(200);
      }
      const expected = alternative ? { revision: 1, cover_photo_id: 'photo-1' } : { revision: 2, cover_photo_id: null };
      expect(cover()).toEqual(expected);
      expect((await request(thumbnail + 'abandoned')).status).toBe(404);
      expect(() => sqlite.exec("UPDATE events SET cover_photo_id='abandoned'")).toThrow(/INVALID_COVER_PHOTO/u);
      expect((await request(thumbnail + 'photo-1')).status).toBe(200);
      expect(() => copyPhoto('late', 'partial', 'pending')).toThrow(/IMPORT_NOT_WRITABLE/u);
      expect(sqlite.prepare('SELECT idempotency_key FROM maintenance_jobs ORDER BY 1').all()).toEqual([
        { idempotency_key: 'delete-photo:abandoned' }, { idempotency_key: 'delete-photo:unfinished' },
      ]);
      // Simulate a missing outbox row and an interrupted cleanup before cron restarts.
      sqlite.exec("DELETE FROM maintenance_jobs WHERE idempotency_key = 'delete-photo:unfinished'");
      const remove = vi.fn().mockResolvedValue(undefined);
      const env = { DB: db, MEDIA_BUCKET: { delete: remove } } as unknown as CloudflareBindings;
      expect(await nextMaintenanceTick(env)).toBe(2);
      expect(await nextMaintenanceTick(env)).toBe(0);
      expect(remove).toHaveBeenCalledTimes(2);
      expect(cover()).toEqual(expected);
      expect(sqlite.prepare("SELECT DISTINCT photo_id FROM photo_variants").all()).toEqual([{ photo_id: 'photo-1' }]);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM maintenance_jobs WHERE state='completed'").get()?.n).toBe(2);
      expect(await (await request(gallery + '/publication')).json()).toMatchObject({ totalPhotos: 1, publishedPhotos: 1 });
    },
  );

  it('repairs an already cleaned or late 058 cancellation without counting the cover twice', async () => {
    const { sqlite } = data;
    migrateGallery(sqlite, 49, 58);
    sqlite.exec(`UPDATE imports SET state = 'cancelled', total_photos = 4;
      UPDATE events SET cover_photo_id = 'old-cover'`);
    copyPhoto('old-cover', 'import-1', 'deleted');
    sqlite.exec("DELETE FROM photo_variants WHERE photo_id = 'old-cover'");
    copyPhoto('left-behind', 'import-1', 'pending');
    migrateGallery(sqlite, 58);
    await reconcileCancelledImports(data.db);
    expect(sqlite.prepare('SELECT revision, cover_photo_id FROM events').get()).toEqual({ revision: 1, cover_photo_id: null });
    expect(sqlite.prepare('SELECT idempotency_key FROM maintenance_jobs').all()).toEqual([{ idempotency_key: 'delete-photo:left-behind' }]);
    expect(sqlite.prepare("SELECT id FROM photos WHERE state='published'").all()).toEqual([{ id: 'photo-1' }]);
  });

  it('keeps whole-gallery deletion on its single delayed job', async () => {
    const { sqlite } = data;
    migrateGallery(sqlite, 49);
    sqlite.exec("UPDATE imports SET state='processing', total_photos=2");
    copyPhoto('child', 'import-1', 'pending');
    expect((await application()(gallery, 'DELETE', { confirmation: 'Family day' })).status).toBe(202);
    await cancelImports(data.db, { importId: 'import-1' }, new Date().toISOString());
    await reconcileCancelledImports(data.db);
    expect(sqlite.prepare('SELECT kind FROM maintenance_jobs').all()).toEqual([{ kind: 'delete_gallery' }]);
  });

  it.each(['apply', 'discard'] as const)('privately restores a mistaken retouch publication until the owner chooses to %s', async (action) => {
    const { db, sqlite } = data;
    sqlite.exec(`INSERT INTO imports(id,event_id,state,total_photos,completed_photos,replacement_photo_id,created_at,updated_at)
      SELECT 'edit', event_id, 'completed', 1, 1, 'photo-1', created_at, updated_at FROM imports`);
    copyPhoto('copy', 'edit', 'variants_ready');
    sqlite.exec(`UPDATE photos SET state='published' WHERE state='variants_ready';
      UPDATE events SET cover_photo_id='copy';
      INSERT INTO face_partitions VALUES ('partition', 'event-1', 1, 0, 1, CURRENT_TIMESTAMP);
      INSERT INTO faces VALUES ('face','event-1','copy',0,'partition','synthetic-id','test',NULL,CURRENT_TIMESTAMP)`);
    const inventory = () => sqlite.prepare('SELECT photo_id, storage_key FROM photo_variants ORDER BY storage_key').all();
    const before = inventory();
    migrateGallery(sqlite, 49);
    const request = application();
    const guestList = '/api/v1/galleries/family/photos';
    const reviewPath = gallery + '/photos/photo-1/replace';
    const cover = gallery + '/cover-photos';
    const edit = { importId: 'edit', review: { expectedRevision: 1, stagedPhotoId: 'copy', action } };
    const visible = async () => PublicPhotoPageSchema.parse(await (await request(guestList)).json()).photos;
    const staged = () => sqlite.prepare("SELECT state FROM photos WHERE id='copy'").get()?.state;
    expect(staged()).toBe('variants_ready');
    expect(sqlite.prepare('SELECT revision, cover_photo_id FROM events').get()).toEqual({ revision: 1, cover_photo_id: null });
    // Visibility updates from an older Worker during an interrupted rollout.
    sqlite.exec("UPDATE photos SET state='published' WHERE state='variants_ready'");
    expect(staged()).toBe('variants_ready');
    expect((await application('manage', false)(guestList)).status).toBe(401);
    expect(await visible()).toMatchObject([{ id: 'photo-1', liked: true, selectedForRetouch: true }]);
    expect(await new D1MediaRepository(db).findPublishedVariant({
      eventId: 'event-1', photoId: 'copy', revision: 1, variant: 'original',
    })).toBeNull();
    expect((await request(cover + '/copy')).status).toBe(200);
    expect((await application('read-only')(cover + '/copy')).status).toBe(404);
    expect((await application('read-only')(reviewPath, 'POST', edit)).status).toBe(403);
    expect((await request(gallery, 'PATCH', { coverPhotoId: 'copy' })).status).toBe(400);
    const metadata = { importId: 'edit', expectedRevision: 1, stagedPhotoId: 'copy', filename: 'copy.jpg', canApply: true };
    expect(await (await request(cover)).json()).toMatchObject({ photos: [{ id: 'photo-1', pendingReplacement: metadata }] });
    expect(await (await request(gallery + '/selections')).json()).toMatchObject({
      photos: [{ id: 'photo-1', pendingImportId: 'edit', pendingReplacement: metadata }],
    });
    for (let n = 1; n <= 2; n++) {
      const id = 'extra-' + n;
      sqlite.prepare(`INSERT INTO imports(id,event_id,state,total_photos,completed_photos,created_at,updated_at)
        SELECT ?, event_id, 'completed', 1, 1, created_at, updated_at FROM imports WHERE id='import-1'`).run(id);
      copyPhoto(id, id, 'variants_ready');
      const delivery = await request(gallery + '/publication', 'PUT', { state: 'published' });
      expect(await delivery.json()).toMatchObject({ totalPhotos: n + 1, publishedPhotos: n + 1 });
      expect(await (await request(gallery)).json()).toMatchObject({ photoCount: n + 1 });
      expect(await visible()).toHaveLength(n + 1);
      expect(staged()).toBe('variants_ready');
    }
    for (const wrong of [{ expectedRevision: 0 }, { stagedPhotoId: 'extra-1' }]) {
      expect((await request(reviewPath, 'POST', { importId: 'edit', review: { ...edit.review, ...wrong } })).status).toBe(409);
    }
    for (const id of ['photo-1', 'copy']) expect((await request(photos + id, 'DELETE')).status).toBe(404);
    sqlite.prepare("UPDATE photos SET face_state = 'indexing', updated_at = ? WHERE id = 'copy'").run(new Date().toISOString());
    expect((await request(reviewPath, 'POST', edit)).status).toBe(409);
    // A crashed legacy indexer can no longer hold the hidden copy forever.
    sqlite.exec("UPDATE photos SET updated_at = '2000-01-01T00:00:00.000Z' WHERE id = 'copy'");
    expect(inventory()).toEqual(expect.arrayContaining(before));
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM maintenance_jobs').get()?.n).toBe(0);
    expect((await request(reviewPath, 'POST', edit)).status).toBe(200);
    const filename = action === 'apply' ? 'copy.jpg' : 'photo.jpg';
    const revision = action === 'apply' ? 2 : 1;
    expect((await visible()).find(item => item.id === 'photo-1')).toMatchObject({ filename, revision, liked: true, selectedForRetouch: true });
    expect(await (await request(gallery + '/selections')).json()).toMatchObject({
      photos: [{ id: 'photo-1', pendingImportId: null, thumbnailUrl: cover + '/photo-1?revision=' + revision }],
    });
    expect(sqlite.prepare('SELECT photo_id FROM faces').all()).toEqual([{ photo_id: 'copy' }]);
    expect(staged()).toBe('deleting');
    expect((await request(cover + '/copy')).status).toBe(404);
    expect((await request(reviewPath, 'POST', { importId: 'edit', review: {
      ...edit.review, action: action === 'apply' ? 'discard' : 'apply',
    } })).status).toBe(409);
    const deleteByIds = vi.fn().mockResolvedValue(undefined);
    const remove = vi.fn().mockResolvedValue(undefined);
    const env = { DB: db, MEDIA_BUCKET: { delete: remove }, FACE_INDEX: { deleteByIds } } as unknown as CloudflareBindings;
    sqlite.exec('UPDATE maintenance_jobs SET available_at = created_at');
    expect(await nextMaintenanceTick(env)).toBe(action === 'apply' ? 2 : 1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(expect.arrayContaining([
      'events/event-1/photos/' + (action === 'apply' ? 'photo-1' : 'copy') + '/1/original.jpg',
    ]));
    expect(deleteByIds).toHaveBeenCalledWith(['synthetic-id']);
    expect((await request(photos + 'photo-1', 'DELETE')).status).toBe(204);
  });
});
