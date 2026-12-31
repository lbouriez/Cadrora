import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockAdmin } from '../../../src/server/auth/testContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { registerPortfolioRoutes } from '../../../src/server/routes/portfolio';
import { registerServiceRoutes } from '../../../src/server/routes/services';
import { runMaintenance } from '../../../src/server/maintenance/runner';
import { reconcileMediaUploads } from '../../../src/server/services/mediaCapacity';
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
  registerPortfolioRoutes(app);
  registerServiceRoutes(app);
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
    head: (key: string) => Promise.resolve(objects.get(key) ?? null),
    delete: vi.fn((keys: string | string[]) => {
      for (const key of [keys].flat()) objects.delete(key);
      return Promise.resolve();
    }),
  };
  const env = { DB: db, MEDIA_BUCKET: bucket, MAX_PHOTOS_PER_EVENT: '2', MAX_TOTAL_FACES: '10', MAX_STORAGE_BYTES: '100000' };
  const send = (url: string, body?: object, method = body ? 'POST' : 'GET') =>
    app.request('/api/v1/admin/' + url, {
      method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }, env);
  const create = (id: string, options = {}) => send('galleries/event-1/imports', { id, totalPhotos: 1, ...options });
  const declare = (id: string, ids: string[], chunkNumber = 0) =>
    send('imports/' + id + '/photos', { chunkNumber, photos: ids.map(photo) });
  const put = (path: string, data: Uint8Array<ArrayBuffer>) =>
    app.request('/api/v1/admin/' + path, {
      method: 'PUT', body: data,
      headers: { 'Content-Type': 'image/jpeg', 'X-Cadrora-Byte-Size': String(data.length),
        'X-Cadrora-Checksum-Sha256': hash(data), 'X-Cadrora-Width': '640', 'X-Cadrora-Height': '360' },
    }, env);
  const upload = (id: string, name: string, data = new Uint8Array([255, 216, 255, 0])) =>
    put('photos/' + id + '/variants/' + name, data);
  return { db, sqlite, create, declare, env, send, upload, put, objects, bucket };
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

function holdImportInsert(db: D1Database) {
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
  return gate;
}

describe('gallery import admission', () => {
  it.each([true, false])('does not admit late originals when creation commits first = %s', async (createFirst) => {
    const { db, sqlite, create, declare, send, upload, bucket } = f;
    sqlite.exec("UPDATE events SET retention_days = NULL, visibility = 'draft'; UPDATE photos SET state='variants_ready'");
    const gate = holdImportInsert(db);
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

  function selectTargetAtCapacity() {
    f.env.MAX_PHOTOS_PER_EVENT = '1';
    f.sqlite.exec(`UPDATE photos SET selected_for_retouch=1;
      UPDATE photo_variants SET storage_key='events/event-1/photos/photo-1/1/' || variant || '.jpg';`);
  }

  it.each([true, false])('keeps a replacement and target withdrawal mutually exclusive when creation commits first = %s', async createFirst => {
    const { db, sqlite, create, declare, send, bucket } = f;
    selectTargetAtCapacity();
    const gate = holdImportInsert(db);
    const creation = create('replacement', { replacementPhotoId: 'photo-1' });
    const withdraw = () => send('photos/photo-1', undefined, 'DELETE');
    await gate.waiting;
    if (createFirst) {
      gate.release();
      expect((await creation).status).toBe(200);
      expect((await withdraw()).status).toBe(404);
      expect((await declare('replacement', ['edited'])).status).toBe(200);
      expect((await send('imports/replacement/cancel', {})).status).toBe(200);
      expect((await withdraw()).status).toBe(204);
    } else {
      expect((await withdraw()).status).toBe(204);
      gate.release();
      expect((await creation).status).toBe(409);
      expect((await declare('replacement', ['edited'])).status).toBe(404);
      expect(sqlite.prepare("SELECT id FROM imports WHERE id='replacement'").get()).toBeUndefined();
    }
    expect(bucket.put).not.toHaveBeenCalled();
    expect((await create('regular')).status).toBe(200);
    expect((await declare('regular', ['new'])).status).toBe(200);
  });

  it.each([
    ['deselected', 'UPDATE photos SET selected_for_retouch=0'],
    ['replaced', 'UPDATE photos SET revision=revision+1'],
    ['made public', "UPDATE events SET access='public'"],
  ])('rejects a late replacement when the target was %s', async (_, update) => {
    const { db, sqlite, create } = f;
    selectTargetAtCapacity();
    const gate = holdImportInsert(db);
    const creation = create('replacement', { replacementPhotoId: 'photo-1' });
    await gate.waiting;
    sqlite.exec(update);
    gate.release();
    expect((await creation).status).toBe(409);
    expect(sqlite.prepare("SELECT id FROM imports WHERE id='replacement'").get()).toBeUndefined();
  });

  it('lets the owner discard a completed replacement after a later deselection', async () => {
    const { create, declare, send, sqlite, upload } = f;
    selectTargetAtCapacity();
    expect((await create('replacement', { replacementPhotoId: 'photo-1' })).status).toBe(200);
    expect((await declare('replacement', ['edited'])).status).toBe(200);
    sqlite.exec('UPDATE photos SET selected_for_retouch=0');
    for (const variant of ['thumb', 'small', 'medium', 'large', 'download']) {
      expect((await upload('edited', variant)).status).toBe(200);
    }
    expect((await send('photos/edited/finalize', {})).status).toBe(200);
    expect(await (await send('galleries/event-1/cover-photos')).json()).toMatchObject({
      photos: [{ id: 'photo-1', pendingReplacement: { stagedPhotoId: 'edited', canApply: false } }],
    });
    const path = 'galleries/event-1/photos/photo-1/replace';
    const decision = { importId: 'replacement', review: { stagedPhotoId: 'edited', expectedRevision: 1, action: 'discard' } };
    expect((await send(path, decision)).status).toBe(200);
    expect((await send('photos/photo-1', undefined, 'DELETE')).status).toBe(204);
    expect((await create('regular')).status).toBe(200);
  });

  it('permits a single replacement at capacity and replays concurrent identical declarations once', async () => {
    const { create, declare, sqlite } = f;
    selectTargetAtCapacity();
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

describe('shared upload reservations', () => {
  const data = new Uint8Array(1_168);
  data.set([255, 216, 255]);
  const gallery = 'photos/photo-1/variants/small';
  const thumb = 'photos/photo-1/variants/thumb';
  const portfolio = 'portfolio/item/image/small';
  const service = 'services/wedding/image/1/small';
  const used = () => f.sqlite.prepare("SELECT value FROM usage_counters WHERE key='storage_bytes'").get()?.value;
  const reservations = () => f.sqlite.prepare('SELECT byte_size, writers, cleaning FROM media_upload_reservations').all();
  const sweep = () => reconcileMediaUploads(f.env as unknown as CloudflareBindings);
  function holdPut() {
    const gate = barrier();
    const put = f.bucket.put.getMockImplementation()!;
    f.bucket.put.mockImplementationOnce(async (...args) => { await gate.block(); return put(...args); });
    return gate;
  }

  beforeEach(() => {
    f.sqlite.exec(`DELETE FROM photo_variants;
      UPDATE photos SET state='pending';
      UPDATE imports SET state='processing', completed_photos=0;
      UPDATE site_settings SET owner_storage_limit_bytes=1169;
      UPDATE site_services SET pending_image_revision=1 WHERE id='wedding';
      INSERT INTO portfolio_collections (id, slug, category_id, copy_json, sort_order, created_at, updated_at)
        VALUES ('collection','album','wedding','{}',0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
      INSERT INTO portfolio_photos (id,collection_id,alt_json,sort_order,state,created_at,updated_at)
        VALUES ('item','collection','{}',0,'pending',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);`);
  });

  it.each([[gallery, thumb], [gallery, portfolio], [service, gallery], [portfolio, service]])(
    'reserves the remaining bytes for %s before %s reaches R2', async (first, second) => {
      const { put, bucket, objects } = f;
      const gate = holdPut();
      const writing = put(first, data);
      await gate.waiting;
      expect(used()).toBe(0);
      expect(reservations()).toEqual([{ byte_size: 1168, writers: 1, cleaning: 0 }]);
      const denied = await put(second, data);
      expect(denied.status).toBe(413);
      expect(await denied.json()).toMatchObject({ code: 'STORAGE_QUOTA_EXCEEDED' });
      gate.release();
      expect((await writing).status).toBe(200);
      expect((await put(first, data)).status).toBe(200);
      expect(used()).toBe(1168);
      expect(bucket.put).toHaveBeenCalledOnce();
      expect(objects.size).toBe(1);
      expect(reservations()).toEqual([]);
    },
  );

  it.each([gallery, portfolio, service])('shares a retry of %s at the exact ceiling and keeps the winner', async path => {
    f.env.MAX_STORAGE_BYTES = String(data.length);
    const gate = holdPut();
    const delayed = f.put(path, data);
    await gate.waiting;
    expect((await f.put(path, data)).status).toBe(200);
    gate.release();
    expect((await delayed).status).toBe(200);
    expect(used()).toBe(1168);
    expect(f.objects.size).toBe(1);
    expect(f.bucket.delete).not.toHaveBeenCalled();
    expect(reservations()).toEqual([]);
  });

  it('fences a cancelled original in flight and retries provider cleanup through a durable claim', async () => {
    f.sqlite.exec('UPDATE imports SET keep_originals=1');
    const gate = holdPut();
    const ongoing = f.upload('photo-1', 'original', data);
    await gate.waiting;
    f.sqlite.exec('UPDATE events SET keep_originals=0');
    expect((await f.send('galleries/event-1/originals/abandon-imports', {})).status).toBe(200);
    f.bucket.delete.mockRejectedValueOnce(new Error('temporary R2 outage'));
    gate.release();
    expect((await ongoing).status).toBe(409);
    expect(used()).toBe(0);
    expect(reservations()).toEqual([{ byte_size: 0, writers: 0, cleaning: 1 }]);
    f.sqlite.exec('UPDATE media_upload_reservations SET expires_at=0');
    await sweep();
    expect(f.objects.size).toBe(1);
    expect(f.sqlite.prepare("SELECT state FROM maintenance_jobs WHERE kind='delete_replaced_media'").get()?.state).toBe('pending');
    await runMaintenance(f.env as unknown as CloudflareBindings);
    expect(f.sqlite.prepare("SELECT state FROM maintenance_jobs WHERE kind='delete_replaced_media'").get()?.state).toBe('completed');
    expect(f.objects.size).toBe(0);
    expect(reservations()).toEqual([]);
  });

  it('checks a reduced owner limit again at commit and removes the unreferenced object', async () => {
    const gate = holdPut();
    const ongoing = f.put(gallery, data);
    await gate.waiting;
    f.sqlite.exec('UPDATE site_settings SET owner_storage_limit_bytes=100');
    gate.release();
    expect((await ongoing).status).toBe(413);
    expect(used()).toBe(0);
    expect(f.objects.size).toBe(0);
    expect(reservations()).toEqual([]);
  });

  it('reclaims expired bytes without letting the late writer commit over the limit', async () => {
    const gate = holdPut();
    const late = f.put(gallery, data);
    await gate.waiting;
    f.sqlite.exec('UPDATE media_upload_reservations SET expires_at=0');
    expect((await f.put(thumb, data)).status).toBe(200);
    await sweep();
    gate.release();
    expect((await late).status).toBe(413);
    expect(used()).toBe(1168);
    expect([...f.objects.keys()]).toEqual(['events/event-1/photos/photo-1/1/thumb.jpg']);
    expect(reservations()).toEqual([]);
  });

  it('reconciles a lost provider acknowledgement and never removes a referenced key on a later sweep', async () => {
    const original = f.bucket.put.getMockImplementation()!;
    f.bucket.put.mockImplementationOnce(async (...args) => {
      await original(...args);
      throw new Error('lost response');
    });
    expect((await f.put(gallery, data)).status).toBe(500);
    expect(used()).toBe(0);
    expect(f.objects.size).toBe(1);
    expect((await f.put(gallery, data)).status).toBe(200);
    f.sqlite.exec(`INSERT INTO media_upload_reservations
      SELECT storage_key, 'expired', byte_size, 1, 0, 0 FROM photo_variants`);
    await sweep();
    expect(used()).toBe(1168);
    expect(f.objects.size).toBe(1);
    expect(reservations()).toEqual([]);
    expect(f.bucket.delete).not.toHaveBeenCalled();
  });
});
