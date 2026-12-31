import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MaintenanceRunner } from '../../../src/server/maintenance/runner';
import { cacheHeaders } from '../../../src/server/middleware/cacheHeaders';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { D1FaceSearchRepository } from '../../../src/server/repositories/faceSearchRepository';
import { D1MaintenanceRepository } from '../../../src/server/repositories/maintenanceRepository';
import { D1PublicationRepository } from '../../../src/server/repositories/publicationRepository';
import { D1SharedSelection } from '../../../src/server/repositories/sharedSelection';
import { createAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { registerFaceModelRoutes } from '../../../src/server/routes/faceModels';
import { enqueueExpiredFacePurges, registerFaceSearchRoutes } from '../../../src/server/routes/faceSearch';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import { CloudflareFaceVectorService } from '../../../src/server/services/faceVectorSearch';
import type { AppEnv } from '../../../src/server/types';
import { AdminFaceIndexSchema, FACE_MODEL_ID } from '../../../src/shared/schemas/face';
import { galleryDatabase, modelHead, seedGallery, startsAt } from './galleryD1';

const gallery = '/api/v1/galleries/family';
const owner = '/api/v1/admin/galleries/event-1';
const progress = owner + '/face-index';
const save = '/api/v1/admin/photos/photo-1/faces';
const now = '2030-03-09T17:00:01.000Z';
const expiresAt = '2030-03-10T13:00:00.000Z';
const embedding = Array.from({ length: 128 }, (_, index) => Number(index === 0));
const payload = { modelId: FACE_MODEL_ID, generation: 1, revision: 1, expiresAt, faces: [{ faceNumber: 0, embedding }] };
let data: ReturnType<typeof galleryDatabase>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  data = galleryDatabase();
  seedGallery(data.sqlite, 'public');
});
afterEach(() => { data.sqlite.close(); vi.useRealTimers(); });

function application(enabled = true, access: 'read-only' | 'manage' = 'manage', grant = false) {
  const app = new Hono<AppEnv>();
  const ids = new Set<string>();
  const get = vi.fn().mockImplementation(() => Promise.resolve({ body: new Response('prepared').body }));
  const head = vi.fn(modelHead);
  const persist = (items: { id: string }[]) => {
    for (const item of items) ids.add(item.id);
    return Promise.resolve({ mutationId: 'synthetic' });
  };
  const upsert = vi.fn(persist);
  const deleteMany = vi.fn((values: string[]) => { values.forEach((id) => ids.delete(id)); return Promise.resolve(); });
  const delayNextWrite = () => {
    let signal!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { signal = resolve; });
    const delayed = new Promise<void>((resolve) => { release = resolve; });
    upsert.mockImplementationOnce((items) => {
      signal();
      return delayed.then(() => persist(items));
    });
    return { started, release };
  };
  const query = vi.fn(() => Promise.resolve({ count: ids.size, matches: [...ids].map((id) => ({ id, score: 0.9 })) }));
  const bindings = {
    DB: data.db, TURNSTILE_SECRET_KEY: 'synthetic', MEDIA_BUCKET: { get },
    MAX_TOTAL_FACES: '1000', MAX_FACES_PER_EVENT: '1000', MAX_STORAGE_BYTES: '9900000000',
    ...(enabled ? {
      MODELS_BUCKET: { head },
      FACE_INDEX: { describe: () => Promise.resolve({ dimensions: 128, vectorCount: ids.size }), upsert, query, deleteByIds: deleteMany },
    } : {}),
  };
  app.onError(errorBoundary);
  app.use('*', requestId);
  app.use('*', cacheHeaders);
  app.use('*', async (context, next) => {
    context.set('auth', { ...(grant && { eventGrant: { eventId: 'event-1', accessVersion: 2 } }), admin: {
      access, id: 'demo-session', subject: 'owner', authMode: 'password', createdAt: startsAt, expiresAt, revokedAt: null,
    } });
    await next();
  });
  app.route('/api/v1', createPublicEventRoutes());
  app.route('/api/v1/admin', createAdminEventRoutes());
  registerFaceSearchRoutes(app);
  registerFaceModelRoutes(app);
  const request = (path: string, body?: object) =>
    app.request(path, body ? { method: path === owner ? 'PATCH' : 'POST', body: JSON.stringify(body) } : { headers: { 'X-Cadrora-Format': '2' } }, bindings);
  const details = async () => (await request(gallery)).json();
  const choose = (path: string, body: object) => app.request(gallery + path, {
    method: 'PUT', headers: { Origin: 'http://localhost' }, body: JSON.stringify(body),
  }, bindings);
  const status = async () => AdminFaceIndexSchema.parse(await (await request(progress)).json());
  const runner = new MaintenanceRunner({
    now: () => new Date(), repository: new D1MaintenanceRepository(data.db),
    storage: { deleteMany: vi.fn(), get: vi.fn() }, vectors: { deleteMany },
  });
  return { ids, upsert, query, request, choose, status, details, get, head, runner, deleteMany, delayNextWrite };
}

describe('owner-triggered gallery index', () => {
  it('withholds additions when a shorter access window precedes the index expiry until the owner purges it', async () => {
    const { request, status, details, runner, upsert, ids } = application();
    expect((await request(save, payload)).status).toBe(200);
    data.sqlite.exec(`INSERT INTO photos (id,event_id,import_id,filename,content_type,width,height,sort_key,revision,state,face_state,created_at,updated_at)
      SELECT 'photo-2',event_id,import_id,'next.jpg',content_type,width,height,'2',1,'published','disabled',created_at,updated_at FROM photos;`);
    const next = '/api/v1/admin/photos/photo-2/faces';
    const earlier = '2030-03-10T12:00:00.000Z';
    expect((await request(owner, { startsAt: '2030-03-09T12:00:00.000Z' })).status).toBe(200);
    expect(await details()).toMatchObject({ faceSearchEnabled: true, accessEndsAt: earlier, faceSearchExpiresAt: expiresAt });
    expect(await status()).toMatchObject({ state: 'pending', expiresAt, candidates: [], scanned: 1, total: 2 });
    expect((await request(next, payload)).status).toBe(400);
    expect(upsert).toHaveBeenCalledOnce();
    expect((await request(owner + '/purge-faces', {})).status).toBe(202);
    expect(await runner.run()).toBe(1);
    expect(ids.size).toBe(0);
    expect((await request(owner, { faceSearchEnabled: true })).status).toBe(200);
    expect(await status()).toMatchObject({ expiresAt: null, scanned: 0, total: 2,
      candidates: [{ id: 'photo-1' }, { id: 'photo-2' }] });
    const { generation } = await status();
    expect(generation).toBe(2);
    for (const path of [save, next]) expect((await request(path, { ...payload, generation, expiresAt: earlier })).status).toBe(200);
    expect(await status()).toMatchObject({ state: 'ready', expiresAt: earlier, scanned: 2 });
    vi.setSystemTime(new Date(earlier));
    expect((await request(gallery)).status).toBe(404);
    expect((await request(gallery + '/face-search', { embedding })).status).toBe(404);
  });

  it('keeps the first index live and the new photo lease intact across publication and guest choices', async () => {
    const { sqlite, db } = data;
    sqlite.exec(`UPDATE events SET access = 'protected';
      INSERT INTO event_credentials VALUES ('event-1', 'synthetic', 2, '2030-03-09T00:00:00Z');`);
    const { request, choose, status, details, ids, delayNextWrite, deleteMany } = application(true, 'manage', true);
    expect((await request(save, payload)).status).toBe(200);
    sqlite.exec(`INSERT INTO imports (id, event_id, state, total_photos, completed_photos, created_at, updated_at)
      SELECT 'import-2', event_id, 'completed', 1, 1, created_at, updated_at FROM imports;
      INSERT INTO photos (id,event_id,import_id,filename,content_type,width,height,sort_key,revision,state,face_state,created_at,updated_at)
      SELECT 'photo-2',event_id,'import-2','second.jpg',content_type,width,height,'2',0,'variants_ready','disabled',created_at,updated_at FROM photos;`);
    expect(await status()).toMatchObject({ state: 'pending', scanned: 1, total: 2, expiresAt,
      candidates: [{ id: 'photo-2', revision: 0 }] });
    const { started, release } = delayNextWrite();
    const saving = request('/api/v1/admin/photos/photo-2/faces', { ...payload, revision: 0 });
    await started;
    vi.setSystemTime(Date.now() + 1000);
    const publication = new D1PublicationRepository(db);
    expect(await publication.updatePublication('event-1', 'published', new Date().toISOString(),
      { totalPhotos: 2, publishedPhotos: 1 })).toMatchObject({ status: 'updated', summary: { publishedPhotos: 2 } });
    expect(await details()).toMatchObject({ faceSearchEnabled: true, faceSearchExpiresAt: expiresAt });
    expect((await choose('/photos/photo-2/favorite', { liked: true })).status).toBe(200);
    expect((await choose('/photos/photo-2/retouch-selection', { selected: true })).status).toBe(200);
    const selection = new D1SharedSelection(db);
    const before = await selection.read('event-1');
    const board = await selection.ownerUpdate('event-1', {
      action: 'configure', quota: 1, eventRevision: before.eventRevision, revision: before.revision,
    });
    await selection.guestUpdate('event-1', 2, { action: 'note', photoId: 'photo-2', note: 'Crop',
      eventRevision: board.eventRevision, revision: board.revision });
    expect(sqlite.prepare("SELECT liked, selected_for_retouch, selection_note, face_state, updated_at FROM photos WHERE id = 'photo-2'").get())
      .toMatchObject({ liked: 1, selected_for_retouch: 1, selection_note: 'Crop', face_state: 'indexing', updated_at: now });
    expect(await publication.deletePhoto('photo-2', new Date().toISOString())).toBe(false);
    release();
    expect((await saving).status).toBe(200);
    expect(await status()).toMatchObject({ state: 'ready', scanned: 2, publishedFaces: 2, expiresAt });
    expect(ids.size).toBe(2);
    expect(deleteMany).not.toHaveBeenCalled();
    expect((await choose('/photos/photo-2/favorite', { liked: false })).status).toBe(200);
    expect(sqlite.prepare("SELECT updated_at FROM photos WHERE id = 'photo-2'").get()?.updated_at).toBe(new Date().toISOString());
  });

  it('compensates a late provider write after a full purge wins the lease', async () => {
    const { request, details, status, ids, runner, deleteMany, delayNextWrite } = application();
    const { started, release } = delayNextWrite();
    const saving = request(save, payload);
    await started;
    vi.setSystemTime(Date.now() + 1000);
    expect((await request(owner + '/purge-faces', {})).status).toBe(202);
    expect((await request(owner, { faceSearchEnabled: true })).status).toBe(409);
    expect(await runner.run()).toBe(1);
    release();
    expect((await saving).status).toBe(409);
    expect(deleteMany).toHaveBeenCalledTimes(2);
    expect(ids.size).toBe(0);
    expect(await status()).toMatchObject({ state: 'disabled', storedFaces: 0, purge: 'completed' });
    expect(await details()).toMatchObject({ faceSearchEnabled: false });
  });

  it.each([
    { first: 'old', other: false, deferred: false },
    { first: 'fresh', other: false, deferred: false },
    { first: 'old', other: true, deferred: true },
    { first: 'fresh', other: true, deferred: true },
  ])('keeps the replacement index with the same deadline and clock tick ($first response first, other gallery $other, deferred $deferred)',
    async ({ first, other, deferred }) => {
      const { sqlite } = data;
      const { request, status, details, runner, deleteMany, delayNextWrite, ids } = application();
      const capped = { ...payload, expiresAt: new Date(Date.parse(startsAt) + 86_400_000).toISOString() };
      if (other) {
        sqlite.exec(`INSERT INTO events (id,slug,title,starts_at,timezone,visibility,access,face_search_enabled,created_at,updated_at)
            SELECT 'elsewhere','elsewhere','other',starts_at,timezone,visibility,access,1,created_at,updated_at FROM events;
          INSERT INTO imports (id,event_id,state,total_photos,completed_photos,created_at,updated_at)
            SELECT 'other','elsewhere','completed',1,1,created_at,updated_at FROM imports;
          INSERT INTO photos (id,event_id,import_id,filename,content_type,width,height,sort_key,revision,state,created_at,updated_at)
            SELECT 'other','elsewhere','other','other.jpg',content_type,width,height,'1',1,'published',created_at,updated_at FROM photos`);
        expect((await request('/api/v1/admin/photos/other/faces', capped)).status).toBe(200);
      }
      const foreign = [...ids];
      const currentId = () => String(sqlite.prepare("SELECT vector_id FROM faces WHERE event_id='event-1'").get()?.vector_id);
      const old = delayNextWrite();
      const original = request(save, capped);
      await old.started;
      const oldId = currentId();
      expect((await request(owner + '/purge-faces', {})).status).toBe(202);
      expect(await runner.run()).toBe(1);
      expect((await request(owner, { faceSearchEnabled: true })).status).toBe(200);
      const { generation } = await status();
      expect(generation).toBe(2);
      for (const stale of [capped, { ...capped, faces: [] }]) {
        const refused = await request(save, stale);
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ code: 'FACE_GENERATION_CONFLICT' });
      }
      const fresh = delayNextWrite();
      const replacement = request(save, { ...capped, generation });
      await fresh.started;
      const id = currentId();
      expect(id).not.toBe(oldId);
      expect(await details()).toMatchObject({ faceSearchEnabled: false });
      if (deferred) deleteMany.mockRejectedValueOnce(new Error('retry'));
      if (first === 'fresh') {
        fresh.release();
        expect((await replacement).status).toBe(200);
      }
      old.release();
      expect((await original).status).toBe(409);
      if (first === 'old') {
        expect(await status()).toMatchObject({ state: 'indexing', scanned: 0 });
        fresh.release();
        expect((await replacement).status).toBe(200);
      }
      expect(ids.has(oldId)).toBe(deferred);
      expect(await runner.run()).toBe(Number(deferred));
      expect(ids).toEqual(new Set([...foreign, id]));
      // A stale runner that lost its lease must not enumerate or clear this new index.
      const job = String(sqlite.prepare("SELECT id FROM maintenance_jobs WHERE kind='purge_event_faces'").get()?.id);
      const cleanup = new D1MaintenanceRepository(data.db);
      expect(await cleanup.eventFaceVectorIds('event-1', job)).toEqual([]);
      await cleanup.completeEventFacePurge(job, 'event-1', now);
      expect(await status()).toMatchObject({ state: 'ready', generation, scanned: 1, storedFaces: 1, expiresAt: capped.expiresAt });
      expect(await details()).toMatchObject({ faceSearchEnabled: true, faceSearchExpiresAt: capped.expiresAt });
      expect(await (await request(gallery + '/face-search', { embedding })).json()).toMatchObject({
        matches: [{ photoId: 'photo-1' }],
      });
      expect(sqlite.prepare('SELECT SUM(face_count) AS n FROM face_partitions').get()?.n).toBe(1 + Number(other));
    });

  it('protects IDs reused by a reclaimed lease from immediate and queued compensation', async () => {
    const { request, status, runner, delayNextWrite, deleteMany, ids } = application();
    const stale = delayNextWrite();
    const saving = request(save, payload);
    await stale.started;
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect((await request(save, payload)).status).toBe(200);
    const [vectorId] = ids;
    expect(vectorId).toBeDefined();
    stale.release();
    expect((await saving).status).toBe(409);
    data.sqlite.prepare(`INSERT INTO maintenance_jobs (id, kind, state, payload_json, idempotency_key, available_at, created_at, updated_at)
      VALUES ('orphan','delete_face_vector','pending',?,'orphan',?,?,?)`).run(JSON.stringify({ vectorId }), now, now, now);
    expect(await runner.run()).toBe(1);
    expect(deleteMany).not.toHaveBeenCalled();
    expect(ids).toEqual(new Set([vectorId]));
    expect(await status()).toMatchObject({ state: 'ready', generation: 1, purge: 'idle' });
  });

  it('requires new owner action to reindex an isolated restored protected gallery', async () => {
    data.sqlite.exec(`UPDATE events SET access = 'protected', face_search_enabled = 0, nearby_search_enabled = 0;
      UPDATE photos SET face_state = 'disabled';
      INSERT INTO event_credentials VALUES ('event-1', 'synthetic', 2, '2030-03-09T00:00:00Z');`);
    const isolated = application(false, 'manage', true);
    expect(await isolated.details()).toMatchObject({ access: 'protected', faceSearchEnabled: false });
    expect((await isolated.request(owner, { faceSearchEnabled: true })).status).toBe(503);
    expect((await isolated.request(gallery + '/photos')).status).toBe(200);
    expect(await isolated.status()).toMatchObject({ state: 'disabled', storedFaces: 0 });
    const restored = application(true, 'manage', true);
    expect((await restored.request(owner, { faceSearchEnabled: true })).status).toBe(200);
    expect(await restored.status()).toMatchObject({ state: 'pending', scanned: 0, total: 1 });
    expect(await restored.details()).toMatchObject({ faceSearchEnabled: false });
    expect((await restored.request(save, payload)).status).toBe(200);
    expect(await restored.details()).toMatchObject({ faceSearchEnabled: true });
    expect((await application().request(gallery)).status).toBe(401);
    expect((await restored.request(gallery + '/face-search', { embedding })).status).toBe(200);
  });

  it('degrades to ordinary galleries without models or vectors and denies demo indexing', async () => {
    const disabled = application(false);
    expect(await disabled.details()).toMatchObject({ faceSearchEnabled: false, nearbySearchEnabled: false });
    expect(await disabled.status()).toMatchObject({ state: 'unavailable', candidates: [] });
    expect((await disabled.request(progress + '/photos/photo-1')).status).toBe(404);
    expect((await disabled.request(save, payload)).status).toBe(503);
    expect((await disabled.request('/models/v1/face_detection_yunet_2023mar.onnx')).status).toBe(404);
    const demo = application(true, 'read-only');
    expect((await demo.request(progress)).status).toBe(403);
    expect((await demo.request(save, payload)).status).toBe(403);
    expect((await demo.request(owner + '/purge-faces', {})).status).toBe(403);
    expect(demo.upsert).not.toHaveBeenCalled();
  });

  it('distinguishes an empty scan from a usable, published, non-expired index', async () => {
    const { request, status, details, query, upsert, get, head, deleteMany, runner, ids } = application();
    expect(await details()).toMatchObject({ faceSearchEnabled: false, nearbySearchEnabled: false });
    expect(await status()).toMatchObject({ state: 'pending', source: 'import', total: 1, scanned: 0,
      candidates: [{ id: 'photo-1', revision: 1 }] });
    const image = await request(progress + '/photos/photo-1');
    expect(image.headers.get('Cache-Control')).toBe('no-store');
    expect(await image.text()).toBe('prepared');
    expect(get).toHaveBeenCalledWith('media/medium.jpg');
    data.sqlite.prepare("UPDATE photos SET face_state = 'indexing', updated_at = ?").run(now);
    expect((await request(save, { ...payload, faces: [] })).status).toBe(409);
    data.sqlite.prepare('UPDATE photos SET updated_at = ?').run('2030-03-09T16:35:00.000Z');
    expect(await status()).toMatchObject({ state: 'pending' });
    expect((await request(save, { ...payload, faces: [] })).status).toBe(200);
    expect(upsert).not.toHaveBeenCalled();
    expect(await status()).toMatchObject({ state: 'empty', scanned: 1, storedFaces: 0, candidates: [] });
    expect(await details()).toMatchObject({ faceSearchEnabled: false });
    expect((await request(save, { ...payload, revision: 0 })).status).toBe(409);
    expect((await request(save, payload)).status).toBe(200);
    expect((await request(save, payload)).status).toBe(200);
    expect(ids.size).toBe(1);
    expect(upsert.mock.calls[0]?.[0][0]?.id).toMatch(/^[0-9a-f]{32}$/u);
    expect(await status()).toMatchObject({ state: 'ready', scanned: 1, publishedFaces: 1, storedFaces: 1, expiresAt });
    expect(await details()).toMatchObject({ faceSearchEnabled: true, nearbySearchEnabled: true, faceSearchExpiresAt: expiresAt });
    head.mockResolvedValueOnce(null);
    expect(await details()).toMatchObject({ faceSearchEnabled: false });
    data.sqlite.exec("UPDATE photos SET state = 'variants_ready'");
    expect(await status()).toMatchObject({ state: 'unpublished' });
    expect(await details()).toMatchObject({ faceSearchEnabled: false });
    data.sqlite.exec("UPDATE photos SET state = 'published', face_state = 'failed'");
    expect(await details()).toMatchObject({ faceSearchEnabled: false });
    data.sqlite.exec("UPDATE photos SET face_state = 'ready'");
    expect((await request(gallery + '/face-search', { embedding })).status).toBe(200);
    vi.setSystemTime(new Date(expiresAt));
    expect(await details()).toMatchObject({ faceSearchEnabled: false });
    expect(await status()).toMatchObject({ state: 'expired', publishedFaces: 0 });
    expect((await request(gallery + '/face-search', { embedding })).status).toBe(410);
    expect((await request(gallery + '/photos/photo-1/related')).status).toBe(410);
    expect(query).toHaveBeenCalledOnce();
    expect(await enqueueExpiredFacePurges(data.db, expiresAt)).toBe(1);
    expect(await runner.run()).toBe(1);
    expect(deleteMany).toHaveBeenCalledOnce();
    expect(ids.size).toBe(0);
    expect(await status()).toMatchObject({ state: 'pending', storedFaces: 0, total: 1 });
  });

  it('retries stale reservations and allows a second purge after reindexing', async () => {
    const { request, details, status, runner, ids, upsert } = application();
    for (let attempt = 0; attempt < 2; attempt++) {
      data.sqlite.exec("UPDATE events SET face_search_enabled = 1");
      const { generation } = await status();
      expect(generation).toBe(attempt + 1);
      expect((await request(save, { ...payload, generation })).status).toBe(200);
      if (!attempt) {
        data.sqlite.prepare('UPDATE faces SET vector_id = ?').run('x'.repeat(71));
        expect((await request(save, payload)).status).toBe(200);
        expect(upsert.mock.calls[1]?.[0][0]?.id).toBe(upsert.mock.calls[0]?.[0][0]?.id);
      }
      expect((await request(owner + '/purge-faces', {})).status).toBe(202);
      expect((await request(owner + '/purge-faces', {})).status).toBe(202);
      expect(await details()).toMatchObject({ faceSearchEnabled: false });
      expect(await status()).toMatchObject({ purge: 'pending' });
      expect(await runner.run()).toBe(1);
      expect(ids.size).toBe(0);
      expect(await status()).toMatchObject({ purge: 'completed', storedFaces: 0 });
    }
    expect(data.sqlite.prepare('SELECT count(*) AS n FROM photo_variants').get()?.n).toBe(4);
  });

  it('reserves 100 faces in a single photo without one provider or D1 call per face', async () => {
    const { request, status, runner, ids, upsert } = application();
    const faces = Array.from({ length: 100 }, (_, faceNumber) => ({ faceNumber, embedding }));
    upsert.mockRejectedValueOnce(new Error('synthetic interruption'));
    expect((await request(save, { ...payload, faces })).status).toBe(500);
    expect(data.bindingCounts.length).toBeLessThan(20);
    expect(await status()).toMatchObject({ storedFaces: 100, publishedFaces: 0, scanned: 0, state: 'pending' });
    expect((await request(save, { ...payload, faces })).status).toBe(200);
    expect(await status()).toMatchObject({ storedFaces: 100, publishedFaces: 100, scanned: 1, state: 'ready' });
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls[0]?.[0]).toHaveLength(100);
    expect(upsert.mock.calls[0]?.[0]).toEqual(upsert.mock.calls[1]?.[0]);
    expect(ids.size).toBe(100);
    expect(data.sqlite.prepare('SELECT SUM(face_count) AS n FROM face_partitions').get()?.n).toBe(100);
    expect((await request(owner + '/purge-faces', {})).status).toBe(202);
    expect(await runner.run()).toBe(1);
    expect(ids.size).toBe(0);
    expect(await status()).toMatchObject({ storedFaces: 0, publishedFaces: 0, scanned: 0 });
  });

  it('expires only due references, preserving unrelated failed scans and in-flight leases', async () => {
    const { request, runner } = application();
    expect((await request(save, payload)).status).toBe(200);
    data.sqlite.exec(`UPDATE faces SET expires_at = '2030-03-10T15:00:00+02:00';
      INSERT INTO photos (id,event_id,import_id,filename,content_type,width,height,sort_key,revision,state,face_state,created_at,updated_at)
        SELECT 'busy',event_id,import_id,'busy.jpg',content_type,width,height,'2',revision,state,'indexing',created_at,updated_at FROM photos WHERE id = 'photo-1';
      INSERT INTO photos (id,event_id,import_id,filename,content_type,width,height,sort_key,revision,state,face_state,created_at,updated_at)
        SELECT 'failed',event_id,import_id,'failed.jpg',content_type,width,height,'3',revision,state,'failed',created_at,updated_at FROM photos WHERE id = 'photo-1';
      INSERT INTO faces SELECT 'f',event_id,'failed',0,partition_id,'v',model_id,'2030-03-10T15:00:00Z',created_at FROM faces;
      UPDATE face_partitions SET face_count = 2;`);
    vi.setSystemTime(new Date(expiresAt));
    expect(await enqueueExpiredFacePurges(data.db, expiresAt)).toBe(1);
    expect(await runner.run()).toBe(1);
    expect(data.sqlite.prepare('SELECT id,face_state,updated_at FROM photos ORDER BY id').all()).toEqual([
      { id: 'busy', face_state: 'indexing', updated_at: now },
      { id: 'failed', face_state: 'failed', updated_at: now },
      { id: 'photo-1', face_state: 'expired', updated_at: expiresAt },
    ]);
  });

  it.each([98, 99, 100])('resolves %i matches below D1 limits and merges best scores across batches', async (count) => {
    const { sqlite, bindingCounts, db } = data;
    sqlite.exec("UPDATE photos SET face_state = 'ready'");
    sqlite.prepare('INSERT INTO face_partitions VALUES (?, ?, ?, ?, ?, ?)').run('part', 'event-1', 1, 0, count, now);
    const matches = Array.from({ length: count }, (_, number) => {
      sqlite.prepare('INSERT INTO faces VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        'face-' + number, 'event-1', 'photo-1', number, 'part', 'vector-' + number, FACE_MODEL_ID, expiresAt, now,
      );
      return { vectorId: 'vector-' + number, score: (number + 1) / count };
    });
    const repository = new D1FaceSearchRepository(db);
    expect(await repository.resultsForMatches('event-1', matches, now)).toMatchObject([{ photoId: 'photo-1', score: 1 }]);
    expect(bindingCounts).toEqual(count === 98 ? [100] : [100, count - 96]);
  });

  it('keeps provider identifiers and long namespaces within 64 UTF-8 bytes', async () => {
    const upsert = vi.fn().mockResolvedValue(undefined);
    const query = vi.fn().mockResolvedValue({ matches: [] });
    const vectors = new CloudflareFaceVectorService({ upsert, query } as unknown as VectorizeIndex);
    const metadata = { eventId: 'é'.repeat(128), faceId: 'face', photoId: 'photo', partitionId: 'part', generation: 1 };
    await expect(vectors.upsert('é'.repeat(33), embedding, metadata)).rejects.toThrow('INVALID_FACE_VECTOR_ID');
    await vectors.upsert('v1', embedding, metadata);
    await vectors.query(embedding, metadata.eventId, 1);
    const namespace = (query.mock.calls[0]?.[1] as { namespace: string }).namespace;
    expect(namespace).toMatch(/^[0-9a-f]{64}$/u);
    expect(upsert).toHaveBeenCalledWith([expect.objectContaining({ namespace })]);
  });
});
