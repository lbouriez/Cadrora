import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mockAdmin } from '../../../src/server/auth/testContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { registerAdminEventRoutes } from '../../../src/server/routes/admin/galleries';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery } from './galleryD1';

let data: ReturnType<typeof galleryDatabase>;
beforeEach(() => { data = galleryDatabase(); });
afterEach(() => { data.sqlite.close(); });

function patch(payload: Record<string, unknown>) {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.onError(errorBoundary);
  app.use('*', mockAdmin());
  registerAdminEventRoutes(app);
  return app.request('/api/v1/admin/galleries/event-1', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }, { DB: data.db, AUTH_PEPPER: 'a'.repeat(32) });
}

describe('gallery edit revisions', () => {
  it('rejects an empty or stale edit and applies a fresh sparse edit without changing the access window', async () => {
    seedGallery(data.sqlite);
    expect((await patch({ expectedRevision: 0 })).status).toBe(400);
    expect((await patch({ expectedRevision: -1, title: 'Rejected' })).status).toBe(400);
    expect((await patch({ retentionDays: 7, showOnGalleryPage: false })).status).toBe(200);
    const conflict = await patch({ expectedRevision: 0, title: 'Rejected', retentionDays: null });
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toMatchObject({ code: 'GALLERY_REVISION_CONFLICT' });
    const edit = await patch({ expectedRevision: 1, title: 'My title' });
    expect(edit.status).toBe(200);
    await expect(edit.json()).resolves.toMatchObject({ title: 'My title', revision: 2, retentionDays: 7, showOnGalleryPage: false });
  });

  it.each(['protect', 'unprotect', 'rotate'] as const)('fences credentials and purges after the preflight read (%s)', async action => {
    const { db, sqlite } = data;
    seedGallery(sqlite, action === 'protect' ? 'public' : 'protected');
    const before = sqlite.prepare('SELECT * FROM event_credentials').all();
    const batch = db.batch.bind(db);
    db.batch = (items) => {
      sqlite.exec("UPDATE events SET title = 'Newer title', revision = revision + 1");
      return batch(items);
    };
    const payload = action === 'unprotect' ? { access: 'public' } : { access: 'protected', password: 'temporary-test-password' };
    const conflict = await patch({ ...payload, expectedRevision: 0 });
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toMatchObject({ code: 'GALLERY_REVISION_CONFLICT' });
    expect(sqlite.prepare('SELECT * FROM event_credentials').all()).toEqual(before);
    expect(sqlite.prepare("SELECT id FROM maintenance_jobs WHERE kind = 'purge_gallery_cache'").all()).toEqual([]);
    expect(sqlite.prepare('SELECT title, access, revision FROM events').get()).toEqual({
      title: 'Newer title', access: action === 'protect' ? 'public' : 'protected', revision: 1,
    });
  });

  it('commits the new credential and the purge together after a successful access change', async () => {
    const { sqlite } = data;
    seedGallery(sqlite, 'public');
    const result = await patch({ expectedRevision: 0, access: 'protected', password: 'temporary-test-password' });
    expect(result.status).toBe(200);
    expect(sqlite.prepare('SELECT access_version FROM event_credentials').get()?.access_version).toBe(1);
    expect(sqlite.prepare("SELECT id FROM maintenance_jobs WHERE kind = 'purge_gallery_cache'").all()).toHaveLength(1);
  });
});
