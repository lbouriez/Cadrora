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

describe('D1 import lifecycle', () => {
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
      expect((await send(action)).status).toBe(200);
      expect(readStats()).toMatchObject({ state: 'cancelled', ready: 0, deleting: 2, jobs: 2 });
    }
    await finalizeImportPhoto(data.db, 'photo-3', 'batch', startsAt);
    expect(readStats()).toMatchObject({ state: 'cancelled', ready: 0, deleting: 2, jobs: 2 });
    expect((await send('galleries/event-1/publication', { state: 'published' })).status).toBe(200);
    expect(data.sqlite.prepare("SELECT state FROM photos WHERE id='photo-1'").get()?.state).toBe('published');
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
