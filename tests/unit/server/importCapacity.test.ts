import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockAdmin } from '../../../src/server/auth/testContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { registerAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { registerAdminImportRoutes } from '../../../src/server/routes/admin/imports';
import { registerPublicationRoutes } from '../../../src/server/routes/admin/publication';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery } from './galleryD1';

function barrier() {
  let release!: () => void;
  let signal!: () => void;
  const waiting = new Promise<void>(resolve => { signal = resolve; });
  const resumed = new Promise<void>(resolve => { release = resolve; });
  return { release, waiting, block: () => { signal(); return resumed; } };
}

const hash = (input: string | Uint8Array) => createHash('sha256').update(input).digest('hex');
const photo = (id: string) => ({
  id, filename: id + '.jpg', sourceSha256: hash(id), width: 640, height: 360, contentType: 'image/jpeg', sortKey: id,
});

function fixture() {
  const { db, sqlite } = galleryDatabase();
  seedGallery(sqlite);
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.use('/api/v1/admin/*', mockAdmin());
  app.onError(errorBoundary);
  registerAdminImportRoutes(app);
  registerAdminEventRoutes(app);
  registerPublicationRoutes(app);
  const objects = new Map<string, { size: number; customMetadata: Record<string, string> | undefined; httpMetadata: R2HTTPMetadata }>();
  const bucket = {
    put: vi.fn(async (key: string, stream: ReadableStream, opts: R2PutOptions) => {
      const data = new Uint8Array(await new Response(stream).arrayBuffer());
      expect(opts.sha256).toBe(hash(data));
      if (opts.onlyIf && objects.has(key)) return null;
      const entry = { size: data.length, customMetadata: opts.customMetadata, httpMetadata: opts.httpMetadata as R2HTTPMetadata };
      objects.set(key, entry);
      return entry;
    }),
    head: async (key: string) => objects.get(key) ?? null,
    delete: vi.fn(async (key: string) => { objects.delete(key); }),
  };
  const env = { DB: db, MEDIA_BUCKET: bucket, MAX_PHOTOS_PER_EVENT: '2', MAX_TOTAL_FACES: '10', MAX_STORAGE_BYTES: '100000' };
  const send = (url: string, body?: object, method = body ? 'POST' : 'GET') =>
    app.request('/api/v1/admin/' + url, {
      method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }, env);
  const create = (id: string, options = {}) => send('galleries/event-1/imports', { id, totalPhotos: 1, ...options });
  const declare = (id: string, ids: string[], chunkNumber = 0) =>
    send('imports/' + id + '/photos', { chunkNumber, photos: ids.map(photo) });
  const upload = (id: string, name: string, data = new Uint8Array([255, 216, 255, 0])) =>
    app.request('/api/v1/admin/photos/' + id + '/variants/' + name, {
      method: 'PUT', body: data,
      headers: { 'Content-Type': 'image/jpeg', 'X-Cadrora-Byte-Size': String(data.length),
        'X-Cadrora-Checksum-Sha256': hash(data), 'X-Cadrora-Width': '640', 'X-Cadrora-Height': '360' },
    }, env);
  return { db, sqlite, create, declare, env, send, upload, objects, bucket };
}

let f: ReturnType<typeof fixture>;
beforeEach(() => {
  vi.stubGlobal('FixedLengthStream', class extends TransformStream { constructor() { super(); } });
  f = fixture();
});
afterEach(() => {
  f.sqlite.close();
  vi.unstubAllGlobals();
});

describe('gallery import admission', () => {
  it.each([true, false])('does not admit late originals when creation commits first = %s', async (createFirst) => {
    const { db, sqlite, create, declare, send, upload, bucket } = f;
    sqlite.exec("UPDATE events SET retention_days = NULL, visibility = 'draft'; UPDATE photos SET state='variants_ready'");
    const gate = barrier();
    const prepare = db.prepare.bind(db);
    vi.spyOn(db, 'prepare').mockImplementation(sql => {
      const statement = prepare(sql);
      if (/INSERT INTO imports/u.test(sql)) {
        const run = statement.run.bind(statement);
        statement.run = async () => { await gate.block(); return run(); };
      }
      return statement;
    });
    const inFlight = create('late', { keepOriginals: true });
    await gate.waiting;
    if (createFirst) {
      gate.release();
      expect((await inFlight).status).toBe(200);
    }
    expect((await send('galleries/event-1', { keepOriginals: false }, 'PATCH')).status).toBe(200);
    const abandon = await send('galleries/event-1/originals/abandon-imports', {});
    expect(await abandon.json()).toMatchObject({ activeImports: 0, cancelledImportIds: createFirst ? ['late'] : [] });
    gate.release();
    if (!createFirst) expect((await inFlight).status).toBe(409);
    expect((await declare('late', ['source'])).status).toBe(createFirst ? 409 : 404);
    expect((await upload('source', 'original')).status).toBe(404);
    expect(await (await send('galleries/event-1/originals')).json()).toMatchObject({ activeImports: 0 });
    expect(sqlite.prepare("SELECT id FROM photos WHERE state='pending'").all()).toEqual([]);
    expect(bucket.put).not.toHaveBeenCalled();
    expect((await send('galleries/event-1/publication', { state: 'published' }, 'PUT')).status).toBe(200);
  });

  it.each([1, 2])('rejects an entire chunk of %i when another batch takes the last slot', async size => {
    const { db, sqlite, create, declare, env } = f;
    env.MAX_PHOTOS_PER_EVENT = String(1 + size);
    expect((await create('delayed', { totalPhotos: size })).status).toBe(200);
    expect((await create('fast')).status).toBe(200);
    const gate = barrier();
    const batch = db.batch.bind(db);
    vi.spyOn(db, 'batch').mockImplementationOnce(async items => {
      await gate.block();
      return batch(items);
    });
    const blocked = declare('delayed', ['second', 'third'].slice(0, size));
    await gate.waiting;
    expect((await declare('fast', ['first'])).status).toBe(200);
    gate.release();
    const refusal = await blocked;
    expect(refusal.status).toBe(413);
    expect(await refusal.json()).toMatchObject({ code: 'PHOTO_QUOTA_EXCEEDED' });
    expect(sqlite.prepare("SELECT id FROM photos WHERE state = 'pending'").all()).toEqual([{ id: 'first' }]);
    expect(sqlite.prepare('SELECT import_id FROM import_chunks').all()).toEqual([{ import_id: 'fast' }]);
    expect(sqlite.prepare("SELECT state FROM imports WHERE id = 'delayed'").get()?.state).toBe('pending');
    expect((await declare('fast', ['first'])).status).toBe(200);
  });

  it('permits a single replacement at capacity and replays concurrent identical declarations once', async () => {
    const { create, declare, env, sqlite } = f;
    env.MAX_PHOTOS_PER_EVENT = '1';
    sqlite.exec(`UPDATE photos SET selected_for_retouch=1;
      UPDATE photo_variants SET storage_key='events/event-1/photos/photo-1/1/' || variant || '.jpg';`);
    expect((await create('replacement', { replacementPhotoId: 'photo-1' })).status).toBe(200);
    const statuses = await Promise.all([declare('replacement', ['edited']), declare('replacement', ['edited'])]);
    expect(statuses.map(r => r.status)).toEqual([200, 200]);
    expect((await declare('replacement', ['edited'])).status).toBe(200);
    expect((await create('regular')).status).toBe(413);
    expect(sqlite.prepare("SELECT id, source_sha256 FROM photos WHERE import_id='replacement'").all())
      .toEqual([{ id: 'edited', source_sha256: null }]);
  });
});

describe('resuming declared work at the exact storage quota', () => {
  it.each([4, 5])('replays %i variants for free, charges a genuinely missing one', async count => {
    const { sqlite, create, declare, upload, bucket, send, env } = f;
    const data = new Uint8Array(1_168);
    data.set([255, 216, 255]);
    sqlite.exec('DELETE FROM photo_variants');
    env.MAX_STORAGE_BYTES = String(data.length * count);
    expect((await create('existing')).status).toBe(200);
    expect((await declare('existing', ['added'])).status).toBe(200);
    const variants = ['thumb', 'small', 'medium', 'large', 'download'];
    for (const variant of variants.slice(0, count)) {
      expect((await upload('added', variant, data)).status).toBe(200);
    }
    expect((await create('existing')).status).toBe(200);
    expect((await declare('existing', ['added'])).status).toBe(200);
    expect((await upload('added', 'thumb', data)).status).toBe(200);
    if (count === 4) {
      const missing = await upload('added', 'download', data);
      expect(missing.status).toBe(413);
      expect(await missing.json()).toMatchObject({ code: 'STORAGE_QUOTA_EXCEEDED' });
    }
    expect(bucket.put).toHaveBeenCalledTimes(count);
    expect((await send('photos/added/finalize', {})).status).toBe(count === 5 ? 200 : 409);
    expect(sqlite.prepare("SELECT value FROM usage_counters WHERE key='storage_bytes'").get()?.value)
      .toBe(data.length * count);
  });
});
