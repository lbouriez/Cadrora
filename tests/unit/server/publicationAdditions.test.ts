import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mockAdmin } from '../../../src/server/auth/testContext';
import { authContext } from '../../../src/server/middleware/authContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { D1PublicationRepository } from '../../../src/server/repositories/publicationRepository';
import { registerPublicationRoutes } from '../../../src/server/routes/admin/publication';
import type { AppEnv } from '../../../src/server/types';

// Execute the same SQL and batch boundaries as a D1 request, including the
// guard on the immediately preceding update. Inject an intervening write only
// before a batch starts.
function binding(sqlite: DatabaseSync, beforeBatch: () => void) {
  const prepare = (sql: string) => {
    const query = sqlite.prepare(sql);
    let values: Record<string, SQLInputValue> = {};
    const stmt = {
      bind: (...input: SQLInputValue[]) => {
        values = Object.fromEntries(input.map((value, i) => [`?${i + 1}`, value]));
        return stmt;
      },
      first: () => Promise.resolve(query.get(values) ?? null),
      run: () => ({ success: true, meta: { changes: Number(query.run(values).changes) } }),
    };
    return stmt;
  };
  return {
    prepare,
    batch: (statements: ReturnType<typeof prepare>[]) => {
      beforeBatch();
      sqlite.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.run());
        sqlite.exec('COMMIT');
        return Promise.resolve(result);
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;
}

const now = '2030-02-01T00:00:00.000Z';
const additions = { publishedPhotos: 1, totalPhotos: 2 };
let db: DatabaseSync;
let repository: D1PublicationRepository;
let beforeBatch: (() => void) | undefined;

function addPhoto(id: string, replacement: string | null = null) {
  db.prepare(`INSERT INTO imports (id, event_id, state, total_photos, completed_photos, replacement_photo_id, created_at, updated_at)
    VALUES (?, 'gallery', 'completed', 1, 1, ?, ?, ?)`).run(id, replacement, now, now);
  db.prepare(`INSERT INTO photos
    (id, event_id, import_id, filename, content_type, width, height, sort_key, state, created_at, updated_at)
    VALUES (?, 'gallery', ?, 'test.jpg', 'image/jpeg', 100, 100, ?, 'variants_ready', ?, ?)`).run(id, id, id, now, now);
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  for (const file of readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(`migrations/${file}`, 'utf8'));
  }
  db.prepare(`INSERT INTO events (id, slug, title, starts_at, timezone, access, visibility, created_at, updated_at, show_on_gallery_page)
    VALUES ('gallery', 'test', 'Test', ?, 'UTC', 'protected', 'draft', ?, ?, 0)`).run(now, now, now);
  db.prepare("INSERT INTO event_credentials(event_id, password_hash, access_version, updated_at) VALUES ('gallery', 'fixture', 7, ?)").run(now);
  addPhoto('first');
  beforeBatch = undefined;
  repository = new D1PublicationRepository(binding(db, () => beforeBatch?.()));
});
afterEach(() => db.close());

describe('publishing additional photos', () => {
  it('blocks first publication and additions at expiry but permits manual withdrawal', async () => {
    db.exec('UPDATE events SET retention_days = 1');
    const end = '2030-02-02T00:00:00.000Z';
    expect(await repository.updatePublication('gallery', 'published', end)).toEqual({ status: 'expired' });
    expect(await repository.updatePublication('gallery', 'published', now)).toMatchObject({
      status: 'updated', summary: { accessEndsAt: end },
    });
    addPhoto('second');
    expect(await repository.updatePublication('gallery', 'published', end, additions)).toEqual({ status: 'expired' });
    expect(await repository.publicationSummary('gallery')).toMatchObject({ publishedPhotos: 1 });
    expect(await repository.updatePublication('gallery', 'offline', end)).toMatchObject({ status: 'updated' });
  });

  it.each(['published', 'unlisted'] as const)('keeps %s, grant version and directory inclusion after concurrent retries', async visibility => {
    const publish = () => repository.updatePublication('gallery', visibility, now);
    expect(await publish()).toMatchObject({ status: 'updated', summary: { publishedPhotos: 1, visibility } });
    addPhoto('second');
    addPhoto('staged', 'first');
    expect(await repository.publicationSummary('gallery')).toMatchObject({ ...additions, readyPhotos: 2, visibility });
    const confirm = () => repository.updatePublication('gallery', visibility, now, additions);
    for (const result of await Promise.all([confirm(), confirm()])) {
      expect(result).toMatchObject({ status: 'updated', summary: { totalPhotos: 2, publishedPhotos: 2, visibility } });
    }
    expect(await confirm()).toMatchObject({ status: 'updated', summary: { publishedPhotos: 2 } });
    expect(db.prepare("SELECT revision, access, visibility, show_on_gallery_page, offline_at FROM events WHERE id='gallery'").get())
      .toEqual({ revision: 2, access: 'protected', visibility, show_on_gallery_page: 0, offline_at: null });
    expect(db.prepare("SELECT access_version FROM event_credentials WHERE event_id='gallery'").get()?.access_version).toBe(7);
    expect(db.prepare("SELECT state FROM photos WHERE id='staged'").get()?.state).toBe('variants_ready');
    addPhoto('third');
    expect(await confirm()).toEqual({ status: 'stale' });
    // Existing callers without the optional guard also publish same-state additions.
    expect(await publish()).toMatchObject({ status: 'updated', summary: { publishedPhotos: 3, visibility } });
    expect(db.prepare("SELECT id FROM photos WHERE state='published' ORDER BY id").all())
      .toEqual([{ id: 'first' }, { id: 'second' }, { id: 'third' }]);
  });

  it('leaves partial ordinary imports and staged replacements private when visibility changes', async () => {
    addPhoto('staged', 'first');
    db.exec("UPDATE imports SET state = 'processing' WHERE id = 'first'");
    expect(await repository.updatePublication('gallery', 'published', now)).toEqual({ status: 'not-ready' });
    db.exec("UPDATE imports SET state = 'completed' WHERE id = 'first'");
    expect(await repository.updatePublication('gallery', 'unlisted', now)).toMatchObject({
      status: 'updated', summary: { publishedPhotos: 1, readyPhotos: 1, totalPhotos: 1 },
    });
    expect(db.prepare("SELECT state FROM photos WHERE id='staged'").get()?.state).toBe('variants_ready');
  });

  it.each([
    "UPDATE events SET offline_at = '2030-03-01T00:00:00.000Z'",
    "UPDATE events SET visibility = 'unlisted'",
    "UPDATE photos SET state = 'pending' WHERE id = 'second'",
    "UPDATE events SET revision = revision + 1, show_on_gallery_page = 1",
  ])('rejects a concurrent edit at transaction entry (%s)', async sql => {
    db.exec("UPDATE events SET access = 'public'");
    await repository.updatePublication('gallery', 'published', now);
    addPhoto('second');
    beforeBatch = () => db.exec(sql);
    expect(await repository.updatePublication('gallery', 'published', now, additions)).toEqual({ status: 'stale' });
    expect(db.prepare("SELECT state FROM photos WHERE id='second'").get()?.state).not.toBe('published');
    expect(db.prepare("SELECT revision FROM events WHERE id='gallery'").get()?.revision)
      .toBe(sql.includes('revision + 1') ? 2 : 1);
  });

  it('cannot publish an unlisted public gallery when the directory is disabled concurrently', async () => {
    db.exec("UPDATE events SET access = 'public'");
    await repository.updatePublication('gallery', 'unlisted', now);
    addPhoto('second');
    db.exec("INSERT OR IGNORE INTO site_settings (id, site_name, default_language, updated_at) VALUES (1,'Test','fr','2030-02-01T00:00:00.000Z')");
    beforeBatch = () => db.exec('UPDATE site_settings SET gallery_directory_enabled = 0');
    expect(await repository.updatePublication('gallery', 'published', now)).toEqual({ status: 'stale' });
    expect(await repository.publicationSummary('gallery')).toMatchObject({ publishedPhotos: 1, visibility: 'unlisted' });
  });

  it('publishes every ready ordinary addition, with one revision and one transaction', async () => {
    await repository.updatePublication('gallery', 'published', now);
    addPhoto('second');
    addPhoto('third');
    const expected = { ...additions, totalPhotos: 3 };
    expect(await repository.updatePublication('gallery', 'published', now, { ...expected, revision: 0 })).toEqual({ status: 'stale' });
    expect(await repository.updatePublication('gallery', 'published', now, { ...expected, revision: 1 }))
      .toMatchObject({ summary: { publishedPhotos: 3, revision: 2 } });
  });

  it('rejects stale additions from a previous browser without exposing an unlisted gallery', async () => {
    await repository.updatePublication('gallery', 'unlisted', now);
    addPhoto('second');
    const app = new Hono<AppEnv>();
    app.use('*', requestId);
    app.onError(errorBoundary);
    app.use('*', authContext);
    app.use('*', mockAdmin());
    registerPublicationRoutes(app, { now: () => now, repository: () => repository });
    const put = async (body: unknown) => app.request('/api/v1/admin/galleries/gallery/publication', {
      method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
    });
    const stale = await put({ state: 'published', additions });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'PUBLICATION_CHANGED' });
    expect((await put({ state: 'offline', additions })).status).toBe(400);
    expect((await put({ state: 'unlisted', additions: { totalPhotos: 1, publishedPhotos: 2 } })).status).toBe(400);
    expect(await repository.publicationSummary('gallery')).toMatchObject({ visibility: 'unlisted', publishedPhotos: 1 });
    expect((await put({ state: 'unlisted', additions })).status).toBe(200);
    expect(await repository.publicationSummary('gallery')).toMatchObject({ visibility: 'unlisted', publishedPhotos: 2 });
  });
});
