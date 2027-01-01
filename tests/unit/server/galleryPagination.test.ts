import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PublicPhotoPageSchema } from '../../../src/shared/schemas/gallery';
import { mockEventGrant } from '../../../src/server/auth/testContext';
import { errorBoundary } from '../../../src/server/middleware/errorBoundary';
import { requestId } from '../../../src/server/middleware/requestId';
import { createPublicEventRoutes } from '../../../src/server/routes/public/galleries';
import type { AppEnv } from '../../../src/server/types';
import { galleryDatabase, seedGallery } from './galleryD1';

let data: ReturnType<typeof galleryDatabase>;
beforeEach(() => {
  data = galleryDatabase();
  seedGallery(data.sqlite);
  data.sqlite.exec(`UPDATE events SET retention_days=NULL;
    INSERT INTO imports (id, event_id, state, total_photos, completed_photos, created_at, updated_at, replacement_photo_id)
      SELECT 'replacement', event_id, state, 1, 1, created_at, updated_at, 'photo-1' FROM imports;
    INSERT INTO photos (id, event_id, import_id, filename, content_type, width, height, sort_key, revision, state, face_state, created_at, updated_at)
      SELECT 'photo-' || n, event_id, CASE WHEN n=4 THEN 'replacement' ELSE import_id END, filename, content_type, width, height, sort_key,
        revision, CASE WHEN n=3 THEN 'variants_ready' ELSE 'published' END, face_state, created_at, updated_at
      FROM photos CROSS JOIN (SELECT 2 AS n UNION ALL SELECT 3 UNION ALL SELECT 4);
    INSERT INTO photo_variants (photo_id, variant, storage_key, content_type, byte_size, width, height, checksum_sha256, created_at)
      SELECT 'photo-2', variant, storage_key || '-2', content_type, byte_size, width, height, checksum_sha256, created_at FROM photo_variants;`);
});
afterEach(() => data.sqlite.close());

function read(query = '', grant = true, legacy = false) {
  const app = new Hono<AppEnv>();
  app.onError(errorBoundary);
  app.use('*', requestId);
  app.use('*', async (context, next) => { context.set('auth', {}); await next(); });
  if (grant) app.use('*', mockEventGrant('event-1', 2));
  app.route('/api/v1', createPublicEventRoutes());
  return app.request('/api/v1/galleries/family/photos?limit=1' + query,
    legacy ? {} : { headers: { 'X-Cadrora-Format': '2' } }, { DB: data.db });
}

describe('gallery pagination', () => {
  it('counts published non-replacement photos only once and retains keyset order for equal sort keys', async () => {
    const first = await read();
    expect(first.headers.get('Vary')).toContain('X-Cadrora-Format');
    expect(first.headers.get('Cache-Control')).toBe('private, no-store');
    const page = PublicPhotoPageSchema.parse(await first.json());
    expect(page.totalPublished).toBe(2);
    expect(page.photos.map(photo => photo.id)).toEqual(['photo-1']);
    const query = '&cursor=' + page.nextCursor;
    const next = PublicPhotoPageSchema.parse(await (await read(query)).json());
    expect(next).not.toHaveProperty('totalPublished');
    expect(next.photos.map(photo => photo.id)).toEqual(['photo-2']);
    expect(next.nextCursor).toBeNull();
    data.sqlite.exec('UPDATE events SET revision=revision+1');
    expect((await read(query)).status).toBe(409);
  });

  it('keeps legacy responses unchanged and hides the count before unlock', async () => {
    const denied = await read('', false);
    expect(denied.status).toBe(401);
    expect(await denied.json()).not.toHaveProperty('totalPublished');
    const legacy = await read('', true, true);
    expect(legacy.headers.get('ETag')).not.toBe((await read()).headers.get('ETag'));
    expect(await legacy.json()).not.toHaveProperty('totalPublished');
    data.sqlite.exec("UPDATE events SET access='public'; UPDATE photos SET state='deleting'");
    expect(await (await read('', false)).json()).toMatchObject({ totalPublished: 0, photos: [], nextCursor: null });
  });
});
