import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockAdmin } from '../../../src/server/auth/testContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { registerPortfolioRoutes } from '../../../src/server/routes/portfolio';
import { registerServiceRoutes } from '../../../src/server/routes/services';
import type { AppEnv } from '../../../src/server/types';
import { AdminPortfolioCollectionDetailSchema, AdminServiceCardsSchema, ServiceCardsSchema } from '../../../src/shared/schemas';
import { galleryDatabase } from './galleryD1';

const app = new Hono<AppEnv>();
app.use('*', requestId);
app.onError(errorBoundary);
app.use('*', mockAdmin());
registerPortfolioRoutes(app);
registerServiceRoutes(app);

const collection = '/api/v1/admin/portfolio/collections/coast';
const services = '/api/v1/admin/services';
const session = services + '/family';
const media = '/portfolio-media/one/small';
const bookingUrl = 'https://calendar.example.test/family';
const get = vi.fn(() => Promise.resolve({ body: 'test' }));
let data: ReturnType<typeof galleryDatabase>;

function request(path: string, payload?: unknown, method = payload ? 'PATCH' : 'GET') {
  return app.request(path, { method, headers: { 'Content-Type': 'application/json', 'X-Cadrora-Format': '2' },
    ...(payload ? { body: JSON.stringify(payload) } : {}) }, { DB: data.db, MEDIA_BUCKET: { get } });
}
const read = async () => AdminPortfolioCollectionDetailSchema.parse(await (await request(collection)).json());
const cards = async () => AdminServiceCardsSchema.parse(await (await request(services)).json());
const publicSessions = async () => ServiceCardsSchema.parse(await (await request('/api/v1/services')).json());

beforeEach(() => {
  data = galleryDatabase();
  get.mockClear();
  const { sqlite } = data;
  const copy = { fr: { title: 'La côte', description: '' }, en: { title: 'Coast', description: '' } };
  sqlite.prepare(`INSERT INTO portfolio_collections (id, slug, category_id, copy_json, sort_order, published, cover_photo_id, created_at, updated_at)
    VALUES ('coast', 'coast', 'family', ?, 0, 1, 'one', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(JSON.stringify(copy));
  for (const id of ['one', 'two']) {
    sqlite.prepare(`INSERT INTO portfolio_photos VALUES (?, 'coast', '{"en":"Photo","fr":"Photo"}', 0, 'published', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(id);
    sqlite.prepare(`INSERT INTO portfolio_variants VALUES (?, 'small', ?, 'image/webp', 4, 640, 480, 'sha', CURRENT_TIMESTAMP)`).run(id, id + '/small.webp');
  }
  const sessionCopy = {
    fr: { title: 'Familles', description: 'Texte', shortDescription: 'Court', points: ['Une photo'] },
    en: { title: 'Families', description: 'Text', shortDescription: 'Short', points: ['One photo'] },
  };
  sqlite.prepare("UPDATE site_services SET copy_json=?, enabled=1, show_on_home=1 WHERE id='family'").run(JSON.stringify(sessionCopy));
});
afterEach(() => data.sqlite.close());

describe('catalog edit revisions', () => {
  it('rejects legacy form snapshots, revision-only writes and empty translations', async () => {
    const { slug, categoryId, copy, sortOrder, published, coverPhotoId } = await read();
    const old = await request(collection, { slug, categoryId, copy, sortOrder, published, coverPhotoId });
    expect(old.status).toBe(409);
    expect(await old.json()).toMatchObject({ code: 'CATALOG_REVISION_REQUIRED' });
    const legacy = await request(session, { enabled: true, showOnHome: true, sortOrder: 1, bookingUrl: null, copy: null });
    expect(legacy.status).toBe(409);
    expect(await legacy.json()).toMatchObject({ code: 'CATALOG_REVISION_REQUIRED' });
    for (const path of [collection, session]) {
      for (const input of [{}, { copy: {} }, { copy: { fr: {} } }, { copy: { en: { unexpected: true } } }]) {
        expect((await request(path, { expectedRevision: 1, ...input })).status).toBe(400);
      }
    }
    expect((await read()).revision).toBe(1);
    expect((await cards()).find(card => card.id === 'family')?.revision).toBe(2);
  });

  it('preserves withdrawal, cover and the other translation at a fresh revision and denies public media', async () => {
    expect((await request(media)).status).toBe(200);
    const original = await read();
    const removed = await request(collection, { expectedRevision: original.revision, published: false, coverPhotoId: 'two',
      copy: { en: { description: 'New translation' }, fr: { title: 'Nouvelle côte' } } });
    expect(removed.status).toBe(200);
    const edit = { copy: { fr: { description: 'Brouillon français' } } };
    const stale = await request(collection, { ...edit, expectedRevision: original.revision });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'CATALOG_REVISION_CONFLICT' });
    const accepted = await request(collection, { ...edit, expectedRevision: (await read()).revision });
    expect(accepted.status).toBe(200);
    expect(await read()).toMatchObject({ revision: 3, published: false, coverPhotoId: 'two',
      copy: { fr: { title: 'Nouvelle côte', description: 'Brouillon français' }, en: { title: 'Coast', description: 'New translation' } } });
    expect(await (await request('/api/v1/portfolio')).json()).toEqual([]);
    expect((await request('/api/v1/portfolio/coast')).status).toBe(404);
    expect((await request(media)).status).toBe(404);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('rejects a collection race after preflight and covers removed during publication', async () => {
    const { db, sqlite } = data;
    const prepare = db.prepare.bind(db);
    db.prepare = sql => {
      if (sql.startsWith('UPDATE portfolio_collections SET updated_at')) {
        sqlite.exec("UPDATE portfolio_collections SET published=0, cover_photo_id='two' WHERE id='coast'");
      }
      return prepare(sql);
    };
    expect((await request(collection, { expectedRevision: 1, published: true, slug: 'overwritten' })).status).toBe(409);
    expect(await read()).toMatchObject({ published: false, slug: 'coast', revision: 2, coverPhotoId: 'two' });
    db.prepare = sql => {
      if (sql.startsWith('UPDATE portfolio_collections SET updated_at')) {
        sqlite.exec("DELETE FROM portfolio_photos WHERE id='one'");
      }
      return prepare(sql);
    };
    expect((await request(collection, { expectedRevision: 2, published: true, coverPhotoId: 'one' })).status).toBe(409);
    expect(await read()).toMatchObject({ published: false, revision: 2, coverPhotoId: 'two' });
  });

  it('never revives a hidden session or replaces a newer booking destination during a copy edit', async () => {
    expect((await publicSessions()).some(card => card.id === 'family')).toBe(true);
    const url = { bookingUrl, copy: { en: { title: 'Groups' } } };
    expect((await request(session, { ...url, expectedRevision: 2, enabled: false, showOnHome: false })).status).toBe(200);
    const edit = { copy: { fr: { description: 'Nouveau texte' } } };
    const stale = await request(session, { ...edit, expectedRevision: 2 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'CATALOG_REVISION_CONFLICT' });
    const saved = await request(session, { ...edit, expectedRevision: 3 });
    expect(await saved.json()).toMatchObject({ revision: 4, bookingUrl, enabled: false, showOnHome: false,
      copy: { fr: { title: 'Familles', description: 'Nouveau texte' }, en: { title: 'Groups', description: 'Text' } } });
    expect((await publicSessions()).some(card => card.id === 'family')).toBe(false);
    expect((await request(session, { expectedRevision: 4, enabled: true })).status).toBe(200);
    expect((await publicSessions()).find(card => card.id === 'family')).toMatchObject({ bookingUrl, showOnHome: false });
  });

  it('swaps both positions atomically and fences legacy synchronization when the second row changes', async () => {
    const { db, sqlite } = data;
    const before = await cards();
    const first = before.find(card => card.id === 'family')!;
    const second = before.find(card => card.id === 'wedding')!;
    const swap = { expectedRevision: first.revision, swapWith: { id: second.id, expectedRevision: second.revision } };
    const batch = db.batch.bind(db);
    db.batch = items => {
      sqlite.prepare("UPDATE site_services SET enabled=0, show_on_home=0, booking_url=? WHERE id='wedding'").run(bookingUrl);
      return batch(items);
    };
    const legacy = () => sqlite.prepare('SELECT enabled_services FROM site_settings').get();
    const initial = legacy();
    expect((await request(session, swap)).status).toBe(409);
    expect(legacy()).toEqual(initial);
    expect((await cards()).find(card => card.id === first.id)).toEqual(first);
    db.batch = batch;
    swap.swapWith.expectedRevision += 1;
    expect((await request(session, swap)).status).toBe(200);
    const after = await cards();
    expect(after.find(card => card.id === second.id)).toMatchObject({ bookingUrl, enabled: false, sortOrder: first.sortOrder });
    expect(after.find(card => card.id === first.id)).toEqual({ ...first, sortOrder: second.sortOrder, revision: first.revision + 1 });
    expect(JSON.parse(String(legacy()?.enabled_services)) as unknown).not.toContain('wedding');
  });

  it('fences a session edit after the preflight read without resetting the booking URL', async () => {
    const { db, sqlite } = data;
    const batch = db.batch.bind(db);
    db.batch = items => {
      sqlite.prepare("UPDATE site_services SET enabled=0, show_on_home=0, booking_url=? WHERE id='family'").run(bookingUrl);
      return batch(items);
    };
    expect((await request(session, { expectedRevision: 2, enabled: true, bookingUrl: null })).status).toBe(409);
    expect((await cards()).find(card => card.id === 'family')).toMatchObject({ bookingUrl, enabled: false, showOnHome: false });
  });
});
