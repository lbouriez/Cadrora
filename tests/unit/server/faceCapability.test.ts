import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockAdmin } from '../../../src/server/auth/testContext';
import { cacheHeaders } from '../../../src/server/middleware/cacheHeaders';
import * as activeIndex from '../../../src/server/repositories/activeFaceIndex';
import { registerFaceSearchRoutes } from '../../../src/server/routes/faceSearch';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import type { AppEnv } from '../../../src/server/types';
import { FACE_MODEL_MANIFEST } from '../../../src/shared/faceModelManifest';
import { FACE_MODEL_ID } from '../../../src/shared/schemas/face';
import { galleryDatabase, modelHead, seedGallery } from './galleryD1';

const gallery = '/api/v1/galleries/family';
const owner = '/api/v1/admin/galleries/event-1/face-index';
const now = '2030-03-09T17:00:01.000Z';
const expires = '2030-03-10T13:00:00.000Z';
const off = { faceSearchEnabled: false, nearbySearchEnabled: false };
const on = { faceSearchEnabled: true, nearbySearchEnabled: true };
const description = { dimensions: 128, vectorCount: 1 };
let data: ReturnType<typeof galleryDatabase>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date(now));
  data = galleryDatabase();
  seedGallery(data.sqlite, 'public');
  data.sqlite.exec("UPDATE photos SET face_state = 'ready'");
  data.sqlite.prepare('INSERT INTO face_partitions VALUES (?, ?, ?, ?, ?, ?)').run('part', 'event-1', 1, 0, 1, now);
  data.sqlite.prepare('INSERT INTO faces VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'face', 'event-1', 'photo-1', 0, 'part', 'vector', FACE_MODEL_ID, expires, now,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  data.sqlite.close();
});

function application() {
  const app = new Hono<AppEnv>();
  app.use('*', cacheHeaders);
  app.use('*', mockAdmin());
  app.route('/api/v1', createPublicEventRoutes());
  registerFaceSearchRoutes(app);
  const head = vi.fn(modelHead);
  const describeIndex = vi.fn(() => Promise.resolve(description));
  const bindings = {
    DB: data.db, MODELS_BUCKET: { head }, FACE_INDEX: { describe: describeIndex }, TURNSTILE_SECRET_KEY: 'synthetic',
  };
  const request = (path: string, legacy = false) =>
    app.request(path, legacy ? {} : { headers: { 'X-Cadrora-Format': '2' } }, bindings);
  return { head, describeIndex, request };
}

describe('optional portrait checks on authorized gallery detail', () => {
  it.each(['D1', 'yunet', 'sface', 'Vectorize'] as const)('uses one deadline even if %s hangs and ignores late answers', async (slow) => {
    const { head, describeIndex, request } = application();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const read = activeIndex.activeFaceIndex;
    vi.spyOn(activeIndex, 'activeFaceIndex').mockImplementationOnce(async (...args) => {
      const index = await read(...args);
      // Spend most of the budget before any provider call can start.
      if (slow === 'D1') await gate;
      else await new Promise((resolve) => setTimeout(resolve, 200));
      return index;
    });
    head.mockImplementation((key) => key.includes(slow) ? gate.then(() => modelHead(key)) : modelHead(key));
    if (slow === 'Vectorize') describeIndex.mockImplementationOnce(() => gate.then(() => description));
    const settled = vi.fn();
    const detail = Promise.resolve(request(gallery)).then((response) => { settled(); return response; });
    await vi.advanceTimersByTimeAsync(249);
    expect(settled).not.toHaveBeenCalled();
    expect((await request(gallery + '/photos')).status).toBe(200);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    const response = await detail;
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(head).toHaveBeenCalledTimes(slow === 'D1' ? 0 : 2);
    expect(describeIndex).toHaveBeenCalledTimes(slow === 'D1' ? 0 : 1);
    const body: unknown = await response.json();
    expect(body).toMatchObject(off);
    expect(body).not.toHaveProperty('faceSearchExpiresAt');
    expect(await (await request(gallery)).json()).toMatchObject({ ...on, faceSearchExpiresAt: expires });
  });

  it('falls back immediately on errors or missing references in either read format', async () => {
    const { request, head, describeIndex } = application();
    vi.spyOn(activeIndex, 'activeFaceIndex').mockRejectedValueOnce(new Error('offline'));
    expect(await (await request(gallery)).json()).toMatchObject(off);
    expect(head).not.toHaveBeenCalled();
    head.mockRejectedValueOnce(new Error('offline'));
    expect(await (await request(gallery, true)).json()).toMatchObject(off);
    describeIndex.mockRejectedValueOnce(new Error('offline'));
    expect(await (await request(gallery)).json()).toMatchObject(off);
    const legacy: unknown = await (await request(gallery, true)).json();
    expect(legacy).toMatchObject(on);
    expect(legacy).not.toHaveProperty('faceSearchExpiresAt');
    data.sqlite.exec('DELETE FROM faces');
    head.mockClear();
    describeIndex.mockClear();
    expect(await (await request(gallery)).json()).toMatchObject(off);
    expect(head).not.toHaveBeenCalled();
    expect(describeIndex).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('checks each pinned R2 size for visitors and owners against the deployment manifest', async () => {
    const { request, head } = application();
    const manifest: unknown = JSON.parse(readFileSync('scripts/models/manifest.json', 'utf8'));
    expect(manifest).toMatchObject({
      models: FACE_MODEL_MANIFEST.models.map(({ url, byteSize, sha256 }) => ({ storageKey: url.slice(1), byteSize, sha256 })),
    });
    for (const { url, byteSize } of FACE_MODEL_MANIFEST.models) {
      for (const size of [0, 1, byteSize, byteSize + 1]) {
        head.mockImplementation((key) => '/' + key === url ? Promise.resolve({ size }) : modelHead(key));
        expect(await (await request(gallery)).json()).toMatchObject(size === byteSize ? on : off);
        expect(await (await request(owner)).json()).toMatchObject({ state: size === byteSize ? 'ready' : 'unavailable' });
      }
    }
  });
});
