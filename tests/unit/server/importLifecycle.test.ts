import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mockAdmin } from '../../../src/server/auth/testContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { cancelImports, finalizeImportPhoto } from '../../../src/server/repositories/importLifecycle';
import { registerAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import { registerAdminImportRoutes } from '../../../src/server/routes/admin/imports';
import { registerPublicationRoutes } from '../../../src/server/routes/admin/publication';
import { ImportRecoveryResponseSchema } from '../../../src/shared/schemas';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery, startsAt } from './galleryD1';

let data: ReturnType<typeof galleryDatabase>;
beforeEach(() => {
  data = galleryDatabase();
  const { sqlite } = data;
  seedGallery(sqlite);
  sqlite.exec(`UPDATE events SET keep_originals = 0, retention_days = NULL, visibility = 'draft';
    UPDATE photos SET state = 'variants_ready';
    INSERT INTO imports (id, event_id, state, total_photos, completed_photos, keep_originals, created_at, updated_at)
      VALUES ('batch', 'event-1', 'processing', 2, 0, 1, '${startsAt}', '${startsAt}')`);
  for (const photoId of ['photo-2', 'photo-3']) {
    sqlite.prepare(`INSERT INTO photos
      (id, event_id, import_id, filename, content_type, width, height, sort_key, state, created_at, updated_at)
      VALUES (?, 'event-1', 'batch', 'photo.jpg', 'image/jpeg', 100, 100, ?, 'pending', ?, ?)`)
      .run(photoId, photoId, startsAt, startsAt);
  }
});
afterEach(() => data.sqlite.close());

function readStats() {
  return data.sqlite.prepare(`SELECT i.state, i.completed_photos, COUNT(*) AS total,
    COUNT(*) FILTER (WHERE p.state IN ('published', 'variants_ready')) AS ready,
    COUNT(*) FILTER (WHERE p.state = 'deleting') AS deleting,
    (SELECT COUNT(*) FROM maintenance_jobs WHERE kind = 'delete_photo_media') AS jobs
    FROM imports i JOIN photos p ON p.import_id = i.id WHERE i.id='batch' GROUP BY i.id`).get();
}

function recoveryApp() {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.use('/api/v1/admin/*', mockAdmin());
  app.onError(errorBoundary);
  registerAdminImportRoutes(app);
  registerPublicationRoutes(app);
  return (url: string, body?: object, method = body ? 'POST' : 'GET') =>
    app.request('/api/v1/admin/' + url, {
      method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }, { DB: data.db });
}

describe('D1 import lifecycle', () => {
  it('offers an empty batch for cancellation only and refuses stale or misdirected confirmations', async () => {
    const send = recoveryApp();
    const api = 'galleries/event-1/import-recovery';
    const recovery = {
      id: 'empty', eventId: 'event-1', updatedAt: startsAt, totalPhotos: 2,
      completedPhotos: 0, declaredPhotos: 0, replacementPhotoId: null, variantCount: 0,
    };
    for (const id of ['empty', 'other']) {
      data.sqlite.prepare(`INSERT INTO imports (id, event_id, state, total_photos, created_at, updated_at)
        VALUES (?, 'event-1', 'pending', 2, ?, ?)`).run(id, startsAt, startsAt);
    }
    expect(await (await send(api)).json()).toEqual({ photos: [] });
    expect(await (await send(api + '?batches=1')).json()).toMatchObject({ batches: [{ id: 'batch' }] });
    const all = ImportRecoveryResponseSchema.parse(await (await send(api + '?batches=all')).json());
    expect(all.batches).toContainEqual({ ...recovery, firstFilename: null, replacementFilename: null });
    expect((await send('imports/empty/finish', recovery)).status).toBe(422);
    expect((await send('imports/other/cancel', { recovery })).status).toBe(409);
    expect((await send('imports/empty/cancel', { recovery: { ...recovery, eventId: 'other' } })).status).toBe(409);
    data.sqlite.exec("UPDATE photos SET import_id = 'other' WHERE id = 'photo-3'");
    expect((await send('imports/other/cancel', { recovery: { ...recovery, id: 'other' } })).status).toBe(409);
    for (let i = 0; i < 2; i++) {
      expect((await send('imports/empty/cancel', { recovery })).status).toBe(200);
    }
    expect(data.sqlite.prepare("SELECT id FROM imports WHERE state='cancelled'").all()).toEqual([{ id: 'empty' }]);
    expect(data.sqlite.prepare('SELECT COUNT(*) AS n FROM maintenance_jobs').get()?.n).toBe(0);
    expect(data.sqlite.prepare("SELECT state FROM photos WHERE id='photo-3'").get()?.state).toBe('pending');
  });

  it('guards unfinished replacements by target and received copies and releases only the staging slot', async () => {
    const send = recoveryApp();
    const api = 'galleries/event-1/import-recovery';
    const recovery = {
      id: 'edit', eventId: 'event-1', updatedAt: startsAt, totalPhotos: 1,
      completedPhotos: 0, declaredPhotos: 1, replacementPhotoId: 'photo-1', variantCount: 0,
    };
    const addReplacement = (id: string) => data.sqlite.prepare(`INSERT INTO imports
      (id, event_id, state, total_photos, replacement_photo_id, created_at, updated_at)
      VALUES (?, 'event-1', 'pending', 1, 'photo-1', ?, ?)`).run(id, startsAt, startsAt);
    addReplacement('edit');
    data.sqlite.exec(`UPDATE photos SET state='published', liked=1, selected_for_retouch=1 WHERE id='photo-1';
      UPDATE photos SET import_id='edit', filename='edited.jpg' WHERE id='photo-3';`);
    expect(await (await send(api)).json()).toEqual({ photos: [] });
    expect(await (await send(api + '?batches=1')).json()).toMatchObject({ batches: [{ id: 'batch' }] });
    const readAll = async () => ImportRecoveryResponseSchema.parse(await (await send(api + '?batches=all')).json());
    expect((await readAll()).batches).toContainEqual({ ...recovery, firstFilename: 'edited.jpg', replacementFilename: 'photo.jpg' });
    const ordinary = { eventId: 'event-1', completedPhotos: 0, totalPhotos: 1, declaredPhotos: 1, updatedAt: startsAt };
    expect((await send('imports/edit/finish', ordinary)).status).toBe(409);
    expect((await send('imports/edit/cancel', { recovery: ordinary })).status).toBe(409);
    for (const target of [null, 'photo-2']) {
      expect((await send('imports/edit/cancel', { recovery: { ...recovery, replacementPhotoId: target } })).status).toBe(409);
    }
    // A second device can upload a variant without advancing the import timestamp or photo counts.
    data.sqlite.exec(`INSERT INTO photo_variants
      (photo_id, variant, storage_key, content_type, byte_size, width, height, checksum_sha256, created_at)
      SELECT 'photo-3', variant, 'media/edit.jpg', content_type, byte_size, width, height, checksum_sha256, created_at
      FROM photo_variants WHERE photo_id = 'photo-1' AND variant = 'thumb'`);
    expect((await send('imports/edit/cancel', { recovery })).status).toBe(409);
    expect(readStats()).toMatchObject({ jobs: 0 });
    const fresh = { ...recovery, variantCount: 1 };
    expect((await readAll()).batches).toContainEqual({ ...fresh, firstFilename: 'edited.jpg', replacementFilename: 'photo.jpg' });
    for (let i = 0; i < 2; i++) {
      expect((await send('imports/edit/cancel', { recovery: fresh })).status).toBe(200);
    }
    expect(data.sqlite.prepare("SELECT state FROM photos WHERE id='photo-3'").get()?.state).toBe('deleting');
    expect(data.sqlite.prepare("SELECT state, liked, selected_for_retouch FROM photos WHERE id='photo-1'").get())
      .toEqual({ state: 'published', liked: 1, selected_for_retouch: 1 });
    expect(data.sqlite.prepare("SELECT idempotency_key FROM maintenance_jobs").all()).toEqual([{ idempotency_key: 'delete-photo:photo-3' }]);
    expect(readStats()).toMatchObject({ state: 'processing', deleting: 0 });
    addReplacement('next');
    const empty = { ...recovery, id: 'next', declaredPhotos: 0 };
    expect((await readAll()).batches).toContainEqual({ ...empty, firstFilename: null, replacementFilename: 'photo.jpg' });
    expect((await send('imports/next/cancel', { recovery: empty })).status).toBe(200);
    expect(readStats()).toMatchObject({ jobs: 1 });
  });

  it('leaves a completed edit available for the existing replacement workflow', async () => {
    const send = recoveryApp();
    data.sqlite.exec(`UPDATE photos SET import_id = 'import-1' WHERE id = 'photo-2';
      UPDATE imports SET replacement_photo_id = 'photo-1', total_photos = 1 WHERE id = 'batch'`);
    const recovery = {
      id: 'batch', eventId: 'event-1', updatedAt: startsAt, totalPhotos: 1,
      completedPhotos: 0, declaredPhotos: 1, replacementPhotoId: 'photo-1', variantCount: 0,
    };
    await finalizeImportPhoto(data.db, 'photo-3', 'batch', startsAt);
    expect((await send('imports/batch/cancel', { recovery })).status).toBe(409);
    expect(await (await send('galleries/event-1/import-recovery?batches=all')).json()).toEqual({ photos: [], batches: [] });
    expect(readStats()).toMatchObject({ state: 'completed', ready: 1, deleting: 0, jobs: 0 });
  });

  it.each(['originals', 'cancel'])('cleans up pending and ready children via %s and allows the other batch to be published', async (path) => {
    const app = new Hono<AppEnv>();
    app.use('*', requestId);
    app.use('/api/v1/admin/*', mockAdmin());
    app.onError(errorBoundary);
    registerAdminEventRoutes(app);
    registerAdminImportRoutes(app);
    registerPublicationRoutes(app);
    const send = (url: string, body?: object) => app.request('/api/v1/admin/' + url, {
      method: body ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    }, { DB: data.db });
    await finalizeImportPhoto(data.db, 'photo-2', 'batch', startsAt);
    const action = path === 'originals' ? 'galleries/event-1/originals/abandon-imports' : 'imports/batch/cancel';
    for (let i = 0; i < 2; i++) {
      const result = await send(action);
      expect(result.status).toBe(200);
      if (path === 'originals') expect(await result.json()).toMatchObject({ cancelledImportIds: i ? [] : ['batch'] });
      expect(readStats()).toMatchObject({ state: 'cancelled', ready: 0, deleting: 2, jobs: 2 });
    }
    await finalizeImportPhoto(data.db, 'photo-3', 'batch', startsAt);
    expect(readStats()).toMatchObject({ state: 'cancelled', ready: 0, deleting: 2, jobs: 2 });
    expect((await send('galleries/event-1/publication', { state: 'published' })).status).toBe(200);
    expect(data.sqlite.prepare("SELECT state FROM photos WHERE id='photo-1'").get()?.state).toBe('published');
  });

  it('recovers lost original-cancellation receipts on owner reads without exposing them to demos', async () => {
    const { db, sqlite } = data;
    sqlite.exec(`INSERT INTO imports (id, event_id, state, total_photos, keep_originals, created_at, updated_at)
      SELECT 'ordinary', event_id, 'cancelled', 1, 0, created_at, updated_at FROM imports WHERE id = 'batch';`);
    await cancelImports(db, { originalEventId: 'event-1' }, startsAt);
    // A replay affects no new imports, so the original response cannot be reconstructed from changes().
    expect(await cancelImports(db, { originalEventId: 'event-1' }, startsAt)).toEqual([]);
    async function status(access: 'manage' | 'read-only') {
      const app = new Hono<AppEnv>();
      app.use('*', mockAdmin({ access }));
      registerAdminEventRoutes(app);
      const result = await app.request('/api/v1/admin/galleries/event-1/originals', {}, { DB: db });
      expect(result.status).toBe(200);
      return result.json<unknown>();
    }
    expect(await status('manage')).toMatchObject({ activeImports: 0, cancelledImportIds: ['batch'] });
    expect(await status('read-only')).not.toHaveProperty('cancelledImportIds');
    expect(readStats()).toMatchObject({ state: 'cancelled', deleting: 2, jobs: 2 });
  });

  it('offers the 50 ready photos of a 51-photo batch after loss of its journal and waits for confirmation', async () => {
    const send = recoveryApp();
    data.sqlite.exec(`UPDATE imports SET total_photos = 51, completed_photos = 50, keep_originals = 0 WHERE id = 'batch';
      UPDATE photos SET state = 'variants_ready' WHERE import_id = 'batch';`);
    for (let i = 4; i <= 51; i++) {
      data.sqlite.prepare(`INSERT INTO photos
        (id, event_id, import_id, filename, content_type, width, height, sort_key, state, created_at, updated_at)
        VALUES (?, 'event-1', 'batch', 'photo.jpg', 'image/jpeg', 100, 100, ?, 'variants_ready', ?, ?)`)
        .run('photo-' + i, String(i), startsAt, startsAt);
    }
    const before = await send('galleries/event-1/import-recovery');
    expect(await before.json()).toEqual({ photos: [] });
    const rows = await send('galleries/event-1/import-recovery?batches=1');
    const listed = ImportRecoveryResponseSchema.parse(await rows.json());
    const snapshot = { eventId: 'event-1', completedPhotos: 50, totalPhotos: 51, declaredPhotos: 50, updatedAt: startsAt };
    expect(listed).toEqual({ photos: [], batches: [{ ...snapshot, id: 'batch', firstFilename: 'photo.jpg' }] });
    const publish = () => send('galleries/event-1/publication', { state: 'unlisted' }, 'PUT');
    expect((await publish()).status).toBe(409);
    for (let i = 0; i < 2; i++) {
      const closed = await send('imports/batch/finish', snapshot);
      expect(closed.status).toBe(200);
      expect(await closed.json()).toMatchObject({ import: { state: 'completed', totalPhotos: 50, completedPhotos: 50 } });
    }
    const oldDevice = await send('galleries/event-1/imports', { id: 'batch', totalPhotos: 51 });
    expect(await oldDevice.json()).toMatchObject({ import: { state: 'completed', totalPhotos: 50 } });
    expect((await send('imports/batch/cancel', { recovery: snapshot })).status).toBe(409);
    expect(readStats()).toMatchObject({ state: 'completed', deleting: 0, jobs: 0, ready: 50 });
    expect(await (await publish()).json()).toMatchObject({ visibility: 'unlisted', publishedPhotos: 51 });
  });

  it('refuses to close a pending photo or cancel a changed batch, then applies a fresh cancellation once', async () => {
    const send = recoveryApp();
    const snapshot = { eventId: 'event-1', completedPhotos: 0, totalPhotos: 3, declaredPhotos: 2, updatedAt: startsAt };
    data.sqlite.exec("UPDATE imports SET total_photos = 3 WHERE id = 'batch'");
    expect((await send('imports/batch/finish', snapshot)).status).toBe(409);
    await finalizeImportPhoto(data.db, 'photo-2', 'batch', startsAt);
    expect((await send('imports/batch/cancel', { recovery: snapshot })).status).toBe(409);
    expect(readStats()).toMatchObject({ state: 'processing', deleting: 0, jobs: 0 });
    const recovery = { ...snapshot, completedPhotos: 1 };
    expect((await send('imports/batch/finish', recovery)).status).toBe(409);
    for (let i = 0; i < 2; i++) {
      expect((await send('imports/batch/cancel', { recovery })).status).toBe(200);
      expect(readStats()).toMatchObject({ state: 'cancelled', deleting: 2, jobs: 2 });
    }
  });

  it('counts both initially pending photos when their first finalizations arrive together', async () => {
    expect(readStats()).toMatchObject({ state: 'processing', completed_photos: 0, ready: 0, total: 2 });
    await Promise.all(['photo-2', 'photo-3'].map((id) => finalizeImportPhoto(data.db, id, 'batch', startsAt)));
    expect(readStats()).toMatchObject({ state: 'completed', completed_photos: 2, ready: 2, total: 2 });
  });

  it('counts each first transition only once and ignores late cancellations after completion', async () => {
    const finalize = (id: string) => finalizeImportPhoto(data.db, id, 'batch', startsAt);
    await Promise.all([finalize('photo-2'), finalize('photo-2')]);
    expect(readStats()).toMatchObject({ state: 'processing', completed_photos: 1, ready: 1 });
    await Promise.all([finalize('photo-2'), finalize('photo-3')]);
    await cancelImports(data.db, { importId: 'batch' }, startsAt);
    expect(readStats()).toMatchObject({ state: 'completed', completed_photos: 2, ready: 2, jobs: 0 });
  });

  it('repairs legacy drift and cancelled children idempotently on migration', () => {
    const sql = readFileSync('migrations/057_reconcile_imports.sql', 'utf8');
    data.sqlite.exec("UPDATE photos SET state='variants_ready' WHERE id='photo-2'");
    data.sqlite.exec(sql);
    expect(readStats()).toMatchObject({ completed_photos: 1, ready: 1 });
    data.sqlite.exec("UPDATE imports SET state='cancelled' WHERE id='batch'");
    data.sqlite.exec(sql);
    data.sqlite.exec(sql);
    expect(readStats()).toMatchObject({ state: 'cancelled', ready: 0, deleting: 2, jobs: 2 });
  });
});
