import { describe, expect, it, vi } from 'vitest';

import { galleryCachePurgeStatement, tryImmediateGalleryCachePurge } from '../../../src/server/services/galleryCachePurge';
import { galleryDatabase } from './galleryD1';

describe('gallery cache purge outbox', () => {
  it('keeps a delayed second purge pending after an immediate successful purge', async () => {
    const { db, sqlite } = galleryDatabase();
    try {
      const now = '2030-01-01T00:00:00.000Z';
      const { jobId, statement } = galleryCachePurgeStatement(db, 'gallery-1', now);
      await statement.run();
      const read = () => sqlite.prepare('SELECT * FROM maintenance_jobs WHERE id = ?').get(jobId);
      const job = {
        id: jobId,
        kind: 'purge_gallery_cache',
        state: 'pending',
        payload_json: JSON.stringify({ eventId: 'gallery-1' }),
        idempotency_key: `purge-gallery-cache:${jobId}`,
        attempts: 0,
        available_at: '2030-01-01T00:05:00.000Z',
        created_at: now,
        updated_at: now,
        last_error: null,
      };
      expect(read()).toMatchObject(job);

      const purgeGallery = vi.fn().mockResolvedValue(undefined);
      const context = { exports: { PublicMediaCache: { purgeGallery } } };
      const later = '2030-01-01T00:00:01.000Z';
      await tryImmediateGalleryCachePurge(db, context, 'gallery-1', jobId, later);
      expect(purgeGallery).toHaveBeenCalledWith('gallery-1');
      expect(read()).toMatchObject({ ...job, updated_at: later });

      // A late callback must not overwrite a job already owned by the scheduler.
      sqlite.prepare("UPDATE maintenance_jobs SET state = 'running' WHERE id = ?").run(jobId);
      await tryImmediateGalleryCachePurge(db, context, 'gallery-1', jobId, '2030-01-01T00:05:01.000Z');
      expect(read()).toMatchObject({ ...job, state: 'running', updated_at: later });
    } finally {
      sqlite.close();
    }
  });
});
