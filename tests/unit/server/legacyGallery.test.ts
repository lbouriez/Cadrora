import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockAdmin } from '../../../src/server/auth/testContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { D1MediaRepository } from '../../../src/server/repositories/mediaRepository';
import { createAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { registerAdminImportRoutes } from '../../../src/server/routes/admin/imports';
import { registerPublicationRoutes } from '../../../src/server/routes/admin/publication';
import { registerFaceSearchRoutes } from '../../../src/server/routes/faceSearch';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import type { AppEnv } from '../../../src/server/types';
import { FACE_MODEL_ID } from '../../../src/shared/schemas/face';
import { galleryDatabase, migrateGallery, seedGallery } from './galleryD1';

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

function application() {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.use('/api/v1/admin/*', mockAdmin());
  app.onError(errorBoundary);
  app.route('/api/v1/admin', createAdminEventRoutes());
  app.route('/api/v1', createPublicEventRoutes());
  registerAdminImportRoutes(app);
  registerPublicationRoutes(app);
  registerFaceSearchRoutes(app);
  const env = {
    DB: data.db, TURNSTILE_SECRET_KEY: 'synthetic', MEDIA_BUCKET: { get: vi.fn(() => Promise.resolve({ body: new Response('photo').body })) },
    MODELS_BUCKET: { head: () => Promise.resolve({ size: 100 }) },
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
    const index = async () => (await request(gallery + '/face-index')).json();
    expect(await index()).toMatchObject({ total: 50, scanned: 0, candidates: expect.arrayContaining([{ id: 'photo-1', revision: 1 }]) });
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
});
