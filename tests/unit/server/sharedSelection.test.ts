import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_SELECTION, SharedSelectionSchema, type SharedSelection } from '../../../src/shared/schemas/selection';
import { mockAdmin, mockEventGrant } from '../../../src/server/auth/testContext';
import { cacheHeaders } from '../../../src/server/middleware/cacheHeaders';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { D1PublicationRepository } from '../../../src/server/repositories/publicationRepository';
import { D1SharedSelection } from '../../../src/server/repositories/sharedSelection';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import { registerSharedSelectionRoutes } from '../../../src/server/routes/sharedSelection';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery, startsAt } from './galleryD1';

let data: ReturnType<typeof galleryDatabase>;

beforeEach(() => {
  data = galleryDatabase();
  const { sqlite } = data;
  seedGallery(sqlite);
  for (let index = 2; index <= 13; index++) {
    sqlite.prepare(`INSERT INTO photos
      (id, event_id, import_id, filename, content_type, width, height, sort_key, state, created_at, updated_at)
      VALUES (?, 'event-1', 'import-1', ?, 'image/jpeg', 100, 100, ?, 'published', ?, ?)`)
      .run('photo-' + index, 'Été ' + index + '.JPG', String(index).padStart(3, '0'), startsAt, startsAt);
  }
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(startsAt) + 500);
});
afterEach(() => { data.sqlite.close(); vi.useRealTimers(); });

function caller(role: 'guest' | 'owner' | 'demo' | 'none' | 'stale', current = true) {
  const app = new Hono<AppEnv>();
  app.use('*', requestId);
  app.use('*', cacheHeaders);
  app.onError(errorBoundary);
  app.use('*', async (context, next) => { context.set('auth', {}); await next(); });
  if (role === 'guest' || role === 'stale') app.use('*', mockEventGrant('event-1', role === 'guest' ? 2 : 1));
  if (role === 'owner' || role === 'demo') app.use('*', mockAdmin({ access: role === 'demo' ? 'read-only' : 'manage' }));
  registerSharedSelectionRoutes(app);
  app.route('/api/v1', createPublicEventRoutes({}));
  const root = role === 'guest' ? '/api/v1/galleries/family' : '/api/v1/admin/galleries/event-1';
  const headers: Record<string, string> = current ? { 'X-Cadrora-Format': '2' } : {};
  const send = (path: string, body?: object, origin = 'https://studio.example.org') =>
    app.request('https://studio.example.org' + path, body ? {
      method: 'PUT', headers: { ...headers, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : { headers }, { DB: data.db });
  const request = (body?: object, suffix = '') => send(root + '/selection' + suffix, body);
  const board = async (body?: object, suffix = '') => {
    const response = await request(body, suffix);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    return SharedSelectionSchema.parse(await response.json());
  };
  return { send, request, board };
}

function fence({ eventRevision, revision }: SharedSelection) {
  return { eventRevision, revision };
}

describe('protected retouch list hand-off', () => {
  it('bounds the reported capacity at the largest supported quota even for a multi-page gallery', async () => {
    data.sqlite.prepare(`WITH RECURSIVE extra(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM extra WHERE n < ?)
      INSERT INTO photos (id, event_id, import_id, filename, content_type, width, height, sort_key, state, created_at, updated_at)
      SELECT 'extra-' || n, 'event-1', 'import-1', 'Extra.jpg', 'image/jpeg', 100, 100, n, 'published',
        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM extra`).run(MAX_SELECTION);
    const owner = caller('owner');
    const initial = await owner.board();
    expect(initial.capacity).toBe(MAX_SELECTION);
    const configured = await owner.board({ action: 'configure', quota: MAX_SELECTION, ...fence(initial) });
    expect((await caller('guest').board()).capacity).toBe(MAX_SELECTION);
    expect(configured.photos).toEqual([]);
  });

  it('allows planning ahead but requires the exact count and negotiates capacity for both readers and writers', async () => {
    const owner = caller('owner');
    const guest = caller('guest');
    const oldOwner = caller('owner', false);
    const oldGuest = caller('guest', false);
    data.sqlite.exec("UPDATE photos SET state='variants_ready' WHERE id NOT IN ('photo-1','photo-2','photo-3')");
    const initial = await owner.board();
    expect(initial.capacity).toBe(3);
    expect(await oldOwner.board()).not.toHaveProperty('capacity');
    const oldReply = await oldOwner.board({ action: 'configure', quota: 12, ...fence(initial) });
    expect(oldReply).not.toHaveProperty('capacity');
    const oldRead = await oldGuest.request();
    expect(oldRead.headers.get('Vary')).toContain('X-Cadrora-Format');
    expect(oldRead.headers.get('X-Cadrora-Format')).toBe('1');
    expect(await oldRead.json()).toEqual(oldReply);
    let state = await oldGuest.board({ action: 'choose', photoId: 'photo-1', selected: true, ...fence(oldReply) });
    expect(state).not.toHaveProperty('capacity');
    for (const photoId of ['photo-2', 'photo-3']) {
      state = await guest.board({ action: 'choose', photoId, selected: true, ...fence(state) });
    }
    expect(state).toMatchObject({ capacity: 3, quota: 12 });
    expect((await guest.request({ action: 'submit', ...fence(state) })).status).toBe(409);
    expect(await guest.board()).toEqual(state);
    const ready = await owner.board({ action: 'configure', quota: 3, ...fence(state) });
    expect(ready.capacity).toBe(3);
    const submitted = await guest.board({ action: 'submit', ...fence(ready) });
    expect(submitted.photos).toEqual(state.photos);
    expect(submitted).not.toHaveProperty('capacity');
    expect(await owner.board(undefined, '?version=1')).not.toHaveProperty('capacity');
  });

  it('counts only published ordinary photos after additions and removals without rewriting dated choices', async () => {
    const owner = caller('owner');
    const guest = caller('guest');
    const publication = new D1PublicationRepository(data.db);
    const now = new Date().toISOString();
    data.sqlite.exec(`UPDATE photos SET state='variants_ready';
      INSERT INTO imports (id, event_id, state, total_photos, completed_photos, replacement_photo_id, created_at, updated_at)
        VALUES ('staging', 'event-1', 'completed', 1, 1, 'photo-1', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
      UPDATE photos SET import_id='staging' WHERE id='photo-13'`);
    expect((await owner.board()).capacity).toBe(0);
    let state = await owner.board({ action: 'configure', quota: 12, ...fence(await owner.board()) });
    expect((await publication.updatePublication('event-1', 'published', now)).status).toBe('updated');
    expect((await guest.request({ action: 'choose', selected: true, photoId: 'photo-2', ...fence(state) })).status).toBe(409);
    state = await guest.board();
    expect(state.capacity).toBe(12);
    for (let index = 1; index <= 12; index++) {
      state = await guest.board({ action: 'choose', photoId: 'photo-' + index, selected: true, ...fence(state) });
    }
    expect(await publication.deletePhoto('photo-2', now)).toBe(true);
    expect((await guest.request({ action: 'submit', ...fence(state) })).status).toBe(409);
    const remaining = await guest.board();
    expect(remaining.capacity).toBe(11);
    expect(remaining.photos).toHaveLength(11);
    expect((await guest.request({ action: 'submit', ...fence(remaining) })).status).toBe(409);
    state = await owner.board({ action: 'configure', quota: 11, ...fence(remaining) });
    const receipt = await guest.board({ action: 'submit', ...fence(state) });
    expect(await publication.deletePhoto('photo-3', now)).toBe(true);
    expect((await guest.board()).photos).toEqual(receipt.photos);
    state = await owner.board({ action: 'reopen', ...fence(await owner.board()) });
    expect(state.capacity).toBe(10);
    expect(state.photos).toHaveLength(10);
    expect((await owner.board(undefined, '?version=1')).photos).toEqual(receipt.photos);
  });

  it('clears a withdrawn choice in open mode and keeps the original notes only on the original receipt', async () => {
    const owner = caller('owner');
    const guest = caller('guest');
    const toggle = (photoId: string, selected: boolean) =>
      guest.send('/api/v1/galleries/family/photos/' + photoId + '/retouch-selection', { selected });
    let state = await owner.board({ action: 'configure', quota: 3, ...fence(await owner.board()) });
    for (const photoId of ['photo-1', 'photo-2', 'photo-3']) {
      state = await guest.board({ action: 'choose', selected: true, photoId, ...fence(state) });
    }
    const note = 'Recadrer en carré pour le tirage.';
    state = await guest.board({ action: 'note', photoId: 'photo-1', note, ...fence(state) });
    state = await guest.board({ action: 'note', photoId: 'photo-2', note: 'Garder', ...fence(state) });
    const first = await guest.board({ action: 'submit', ...fence(state) });
    expect((await toggle('photo-1', false)).status).toBe(409);
    const opened = await owner.board({ action: 'reopen', ...fence(first) });
    const free = await owner.board({ action: 'configure', quota: null, ...fence(opened) });
    expect((await toggle('photo-1', false)).status).toBe(200);
    expect((await toggle('photo-2', true)).status).toBe(200); // Replay, still selected.
    expect(data.sqlite.prepare("SELECT selection_note FROM photos WHERE id='photo-1'").get()?.selection_note).toBe('');
    state = await owner.board({ action: 'configure', quota: 3, ...fence(free) });
    expect(state.photos.map(photo => photo.id)).not.toContain('photo-1');
    expect((await guest.request({ action: 'submit', ...fence(state) })).status).toBe(409);
    state = await guest.board({ action: 'choose', selected: true, photoId: 'photo-1', ...fence(state) });
    expect(state.photos.find(photo => photo.id === 'photo-1')?.note).toBe('');
    expect(state.photos.find(photo => photo.id === 'photo-2')?.note).toBe('Garder');
    const second = await guest.board({ action: 'submit', ...fence(state) });
    state = await owner.board({ action: 'reopen', ...fence(second) });
    state = await guest.board({ action: 'note', photoId: 'photo-2', note: '', ...fence(state) });
    const third = await guest.board({ action: 'submit', ...fence(state) });
    expect(third.photos.every(photo => !photo.note)).toBe(true);
    for (const receipt of [first, second, third]) {
      const archived = await owner.board(undefined, '?version=' + receipt.version);
      expect(archived).toMatchObject({ version: receipt.version, photos: receipt.photos });
      expect(archived.photos.find(photo => photo.id === 'photo-1')?.note).toBe(receipt.version === 1 ? note : '');
    }
  });

  it('discards orphaned notes from older releases when choosing again in either mode', async () => {
    const owner = caller('owner');
    const guest = caller('guest');
    data.sqlite.exec("UPDATE photos SET selection_note='Orphaned' WHERE id IN ('photo-1', 'photo-2')");
    expect((await guest.send('/api/v1/galleries/family/photos/photo-1/retouch-selection', { selected: true })).status).toBe(200);
    let state = await owner.board({ action: 'configure', quota: 2, ...fence(await owner.board()) });
    state = await guest.board({ action: 'choose', selected: true, photoId: 'photo-2', ...fence(state) });
    expect(state.photos.map(photo => photo.note)).toEqual(['', '']);
    state = await guest.board({ action: 'note', photoId: 'photo-1', note: 'Draft', ...fence(state) });
    state = await guest.board({ action: 'choose', selected: false, photoId: 'photo-1', ...fence(state) });
    state = await guest.board({ action: 'choose', selected: true, photoId: 'photo-1', ...fence(state) });
    expect(state.photos.map(photo => photo.note)).toEqual(['', '']);
  });

  it('shares twelve choices, detects conflicts, freezes names, and preserves both dated submissions', async () => {
    const owner = caller('owner');
    const guest = caller('guest');
    const second = caller('guest');
    let state = await owner.board({ action: 'configure', quota: 12, ...fence(await owner.board()) });
    const edited = await guest.board({ ...fence(state), action: 'choose', selected: true, photoId: 'photo-1' });
    expect((await second.request({ ...fence(state), action: 'choose', selected: true, photoId: 'photo-2' })).status).toBe(409);
    expect((await guest.request({ ...fence(edited), action: 'submit' })).status).toBe(409);
    state = await second.board({ ...fence(edited), action: 'note', photoId: 'photo-1', note: '  Recadrage carré  ' });
    for (let n = 2; n <= 12; n++) {
      state = await (n % 2 ? guest : second).board({ ...fence(state), action: 'choose', photoId: 'photo-' + n, selected: true });
    }
    expect(state.photos).toHaveLength(12);
    expect((await owner.request({ ...fence(state), action: 'configure', quota: 11 })).status).toBe(409);
    expect((await second.request({ ...fence(state), action: 'choose', selected: true, photoId: 'photo-13' })).status).toBe(409);
    const submitted = await guest.board({ ...fence(state), action: 'submit' });
    expect(submitted).toMatchObject({ submittedAt: new Date().toISOString(), version: 1 });
    expect((await second.request({ ...fence(submitted), action: 'choose', selected: false, photoId: 'photo-1' })).status).toBe(409);
    expect((await second.request({ ...fence(submitted), action: 'note', note: 'Changed', photoId: 'photo-1' })).status).toBe(409);
    expect((await second.send('/api/v1/galleries/family/photos/photo-1/retouch-selection', { selected: false })).status).toBe(409);
    expect((await owner.board()).photos).toEqual(submitted.photos);
    expect(submitted.photos.find(({ id }) => id === 'photo-1')?.note).toBe('Recadrage carré');
    data.sqlite.exec("UPDATE photos SET filename='Edited.jpg', revision = revision + 1 WHERE id='photo-2'");
    expect((await owner.board()).photos).toContainEqual(expect.objectContaining({ filename: 'Été 2.JPG' }));
    vi.setSystemTime(Date.now() + 60_000);
    const reopened = await owner.board({ ...fence(submitted), action: 'reopen' });
    expect(reopened).toMatchObject({ version: 1, submittedAt: null, reopenedAt: new Date().toISOString() });
    expect(reopened.photos).toContainEqual(expect.objectContaining({ filename: 'Edited.jpg' }));
    const latest = await second.board({ ...fence(reopened), action: 'submit' });
    expect(latest.version).toBe(2);
    expect((await owner.board(undefined, '?version=1')).photos).toEqual(submitted.photos);
    expect((await owner.board(undefined, '?version=2')).photos).toEqual(latest.photos);
    expect(data.sqlite.prepare('SELECT COUNT(*) AS n FROM selection_submissions').get()?.n).toBe(2);
    data.sqlite.exec("DELETE FROM event_credentials; DELETE FROM photo_variants; DELETE FROM photos; DELETE FROM imports; DELETE FROM events");
    expect(data.sqlite.prepare('SELECT COUNT(*) AS n FROM selection_submissions').get()?.n).toBe(0);
  });

  it('rejects public, ungranted, stale, cross-origin, demo and closed mutations', async () => {
    const guest = caller('guest');
    const owner = caller('owner');
    const path = '/api/v1/galleries/family/selection';
    for (const role of ['none', 'stale', 'owner'] as const) expect((await caller(role).send(path)).status).toBe(401);
    expect((await caller('none').request()).status).toBe(401);
    expect((await caller('demo').request()).status).toBe(403);
    const config = { action: 'configure', ...fence(await owner.board()) };
    expect((await owner.request({ ...config, quota: 201 })).status).toBe(400);
    const state = await owner.board({ ...config, quota: 1 });
    const choose = { ...fence(state), action: 'choose' as const, selected: true, photoId: 'photo-1' };
    expect((await guest.send(path, choose, 'https://other.example.org')).status).toBe(403);
    expect((await guest.request({ ...choose, photoId: 'missing' })).status).toBe(409);
    expect((await guest.request({ ...choose, action: 'note', note: 'x'.repeat(301) })).status).toBe(400);
    expect((await guest.request({ ...choose, action: 'reopen' })).status).toBe(400);
    const repository = new D1SharedSelection(data.db);
    data.sqlite.exec("UPDATE event_credentials SET access_version=3");
    await expect(repository.guestUpdate('event-1', 2, choose)).rejects.toMatchObject({ status: 409 });
    data.sqlite.exec("UPDATE event_credentials SET access_version=2; UPDATE events SET retouch_selection_enabled=0");
    expect((await guest.request(choose)).status).toBe(409);
    data.sqlite.exec("UPDATE events SET retouch_selection_enabled=1, access='public'");
    expect((await guest.request()).status).toBe(404);
    data.sqlite.exec("UPDATE events SET access='protected'");
    vi.setSystemTime(Date.parse(startsAt) + 86_400_000);
    expect((await guest.request()).status).toBe(404);
    await expect(repository.guestUpdate('event-1', 2, choose)).rejects.toMatchObject({ status: 409 });
    expect((await owner.board()).photos).toEqual([]);
  });
});
