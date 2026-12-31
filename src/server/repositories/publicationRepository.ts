import type { PublicationState, PublicationSummary, UpdatePublicationInput, UsageSnapshot } from '../../shared/schemas';
import { galleryCachePurgeStatement } from '../services/galleryCachePurge';
import { galleryDeadline } from '../../shared/galleryLifecycle';
import { galleryWindowSql } from './galleryLifecycle';

interface CountRow {
  total: number;
}

interface PublicationRow {
  starts_at: string;
  retention_days: number | null;
  indexing_photos: number;
  published_at: string | null;
  published_photos: number;
  ready_photos: number;
  revision: number;
  total_photos: number;
  visibility: PublicationSummary['visibility'];
  offline_at: string | null;
}

const FACE_INDEX_LEASE_MS = 15 * 60_000;

type Additions = UpdatePublicationInput['additions'];

// Replacements are staging files for the atomic swap, never extra pictures.
export const ORDINARY_GALLERY_PHOTO = `EXISTS (
  SELECT 1 FROM imports i WHERE i.id = p.import_id AND i.event_id = p.event_id
    AND i.replacement_photo_id IS NULL
)`;

const ORDINARY_IMPORT = `JOIN imports i ON i.id = p.import_id AND i.event_id = p.event_id AND i.replacement_photo_id IS NULL`;
const READY_PHOTO = `p.state = 'published' OR (p.state = 'variants_ready' AND i.state = 'completed')`;

export interface PublicationRepository {
  deletePhoto(photoId: string, now: string): Promise<boolean>;
  updatePublication(eventId: string, state: PublicationState, now: string, additions?: Additions): Promise<PublicationUpdateResult>;
  publicationSummary(eventId: string, publishedAt?: string | null): Promise<PublicationSummary | null>;
  usage(now: string): Promise<UsageSnapshot>;
}

export type PublicationUpdateResult =
  | { status: 'updated'; summary: PublicationSummary; cachePurgeJobId?: string | undefined }
  | { status: 'not-found' | 'not-ready' | 'not-published' | 'public-disabled' | 'stale' | 'expired' };

export class D1PublicationRepository implements PublicationRepository {
  constructor(private readonly database: D1Database) {}

  async deletePhoto(photoId: string, now: string): Promise<boolean> {
    const photo = await this.database
      .prepare("SELECT id, event_id FROM photos WHERE id = ?1 AND state NOT IN ('deleting', 'deleted') LIMIT 1")
      .bind(photoId)
      .first<{ event_id: string; id: string }>();
    if (!photo) return false;

    const jobId = crypto.randomUUID();
    const staleBefore = new Date(Date.parse(now) - FACE_INDEX_LEASE_MS).toISOString();
    const results = await this.database.batch([
      this.database
        .prepare(
          `UPDATE photos
              SET state = 'deleting', face_state = 'deleting', updated_at = ?2
            WHERE id = ?1
              AND state IN ('variants_ready', 'published')
              AND EXISTS (SELECT 1 FROM events e WHERE e.id = photos.event_id AND e.deleting_at IS NULL)
              AND EXISTS (SELECT 1 FROM imports i WHERE i.id = photos.import_id AND i.event_id = photos.event_id
                AND i.state = 'completed' AND i.replacement_photo_id IS NULL)
              AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.replacement_photo_id = photos.id
                AND i.state NOT IN ('cancelled', 'failed') AND i.replacement_applied_at IS NULL)
              AND (face_state <> 'indexing' OR updated_at <= ?3)`,
        )
        .bind(photoId, now, staleBefore),
      this.database
        .prepare(
          `UPDATE events SET cover_photo_id = CASE WHEN cover_photo_id = ?2 THEN NULL ELSE cover_photo_id END,
            revision = revision + 1, updated_at = ?3
           WHERE id = ?1 AND changes() = 1
             AND EXISTS (SELECT 1 FROM photos WHERE id = ?2 AND state = 'deleting' AND updated_at = ?3)`,
        )
        .bind(photo.event_id, photoId, now),
      this.database
        .prepare(
          `INSERT INTO maintenance_jobs
             (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
           SELECT ?1, 'delete_photo_media', 'pending', ?2, ?3, 0, ?4, ?4, ?4
            WHERE EXISTS (
              SELECT 1 FROM photos WHERE id = ?5 AND state = 'deleting' AND updated_at = ?4
            )
           ON CONFLICT(idempotency_key) DO NOTHING`,
        )
        .bind(jobId, JSON.stringify({ eventId: photo.event_id, photoId }), `delete-photo:${photoId}`, now, photoId),
    ]);
    return (results[0]?.meta.changes ?? 0) === 1;
  }

  async updatePublication(eventId: string, state: PublicationState, now: string, additions?: Additions): Promise<PublicationUpdateResult> {
    const before = await this.publicationSummary(eventId);
    if (!before) return { status: 'not-found' };
    const currentState = before.offlineAt ? 'offline' : before.visibility;
    if (state !== 'offline' && before.accessEndsAt && Date.parse(now) >= Date.parse(before.accessEndsAt)) {
      return { status: 'expired' };
    }
    if (additions && (state === 'offline' || state !== currentState || before.totalPhotos !== additions.totalPhotos)) {
      return { status: 'stale' };
    }
    if (currentState === state && (state === 'offline' || before.publishedPhotos === before.totalPhotos)) {
      return { status: 'updated', summary: before };
    }
    if (additions && (additions.publishedPhotos !== before.publishedPhotos
      || (additions.revision !== undefined && additions.revision !== before.revision))) {
      return { status: 'stale' };
    }
    if (state === 'offline' && before.visibility === 'draft') return { status: 'not-published' };
    if (state !== 'offline' && (before.totalPhotos === 0 || before.readyPhotos !== before.totalPhotos)) {
      return { status: 'not-ready' };
    }
    if (state === 'published') {
      const publicDisabled = await this.database.prepare(
        `SELECT 1 FROM events e JOIN site_settings s ON s.id = 1
         WHERE e.id = ?1 AND e.access = 'public' AND s.gallery_directory_enabled = 0`,
      ).bind(eventId).first();
      if (publicDisabled) return { status: 'public-disabled' };
    }

    const statements: D1PreparedStatement[] = [];
    let cachePurgeJobId: string | undefined;
    if (state === 'offline') {
      const cachePurge = galleryCachePurgeStatement(this.database, eventId, now);
      statements.push(
        this.database
          .prepare('UPDATE events SET offline_at = ?2, revision = revision + 1, updated_at = ?2 WHERE id = ?1')
          .bind(eventId, now),
        this.database
          .prepare('UPDATE event_credentials SET access_version = access_version + 1, updated_at = ?2 WHERE event_id = ?1')
          .bind(eventId, now),
        cachePurge.statement,
      );
      cachePurgeJobId = cachePurge.jobId;
    } else {
      // The summary above helps the UI explain failures. Only this conditional
      // write decides what may be committed. Verify the same online state,
      // directory policy and counts inside D1's transaction. Concurrent retries
      // cannot increment revision twice or bring an offline gallery back.
      const directoryGuard = state === 'published'
        ? `AND (access <> 'public' OR NOT EXISTS (
            SELECT 1 FROM site_settings s WHERE s.id = 1 AND s.gallery_directory_enabled = 0
          ))`
        : '';
      statements.push(
        this.database.prepare(
          `UPDATE events SET visibility = ?2, offline_at = NULL, revision = revision + 1, updated_at = ?3
            WHERE id = ?1 AND deleting_at IS NULL AND visibility = ?4 AND offline_at IS ?5 AND revision = ?8
              AND ${galleryWindowSql('events', '?9')}
              ${directoryGuard}
              AND EXISTS (
                SELECT 1 FROM photos p ${ORDINARY_IMPORT}
                 WHERE p.event_id = ?1 AND p.state NOT IN ('deleting', 'deleted')
                 GROUP BY p.event_id
                HAVING COUNT(*) = ?6
                   AND SUM(CASE WHEN ${READY_PHOTO} THEN 1 ELSE 0 END) = ?6
                   AND SUM(CASE WHEN p.state = 'published' THEN 1 ELSE 0 END) = ?7
              )`,
        ).bind(eventId, state, now, before.visibility, before.offlineAt, before.totalPhotos, before.publishedPhotos,
          before.revision ?? 0, Date.parse(now)),
        // Keep adjacent to the guarded event update. SQLite changes() reports
        // that single statement within this atomic D1 batch.
        this.database.prepare(
          `UPDATE photos AS p SET state = 'published', updated_at = ?2
            WHERE changes() = 1 AND p.event_id = ?1 AND p.state = 'variants_ready' AND ${ORDINARY_GALLERY_PHOTO}`,
        ).bind(eventId, now),
      );
    }
    const results = await this.database.batch(statements);

    const summary = await this.publicationSummary(eventId);
    if (!summary) return { status: 'not-found' };
    if (state !== 'offline' && results[0]?.meta.changes === 0) {
      const alreadyPublished = !summary.offlineAt && summary.visibility === state
        && summary.totalPhotos === before.totalPhotos && summary.publishedPhotos === summary.totalPhotos;
      if (!alreadyPublished) return { status: 'stale' };
    }
    return { status: 'updated', summary, cachePurgeJobId };
  }

  async usage(now: string): Promise<UsageSnapshot> {
    const [events, photos, storage, faces, vectorDimensions] = await Promise.all([
      this.count('SELECT COUNT(*) AS total FROM events'),
      this.count("SELECT COUNT(*) AS total FROM photos WHERE state != 'deleted'"),
      this.count(
        `SELECT COALESCE(SUM(pv.byte_size), 0) AS total
           FROM photo_variants pv
           JOIN photos p ON p.id = pv.photo_id
          WHERE p.state != 'deleted'`,
      ),
      this.count('SELECT COUNT(*) AS total FROM faces'),
      this.database
        .prepare("SELECT value AS total FROM usage_counters WHERE key = 'vector_dimensions_queried'")
        .first<CountRow>()
        .then((row) => row?.total ?? 0),
    ]);

    return {
      capturedAt: now,
      events,
      photos,
      storageBytes: storage,
      faces,
      vectorDimensionsQueried: vectorDimensions,
    };
  }

  private async count(sql: string): Promise<number> {
    return (await this.database.prepare(sql).first<CountRow>())?.total ?? 0;
  }

  async publicationSummary(eventId: string, publishedAt?: string | null): Promise<PublicationSummary | null> {
    const row = await this.database
      .prepare(
        `SELECT COUNT(*) AS total_photos,
                COALESCE(SUM(CASE WHEN ${READY_PHOTO} THEN 1 ELSE 0 END), 0) AS ready_photos,
                COALESCE(SUM(CASE WHEN p.state = 'published' THEN 1 ELSE 0 END), 0) AS published_photos,
                COALESCE(SUM(CASE WHEN face_state IN ('pending', 'indexing') THEN 1 ELSE 0 END), 0) AS indexing_photos,
                (SELECT CASE WHEN visibility != 'draft' AND offline_at IS NULL THEN updated_at ELSE NULL END FROM events WHERE id = ?1) AS published_at,
                (SELECT visibility FROM events WHERE id = ?1) AS visibility,
                (SELECT starts_at FROM events WHERE id = ?1) AS starts_at,
                (SELECT retention_days FROM events WHERE id = ?1) AS retention_days,
                (SELECT revision FROM events WHERE id = ?1) AS revision,
                (SELECT offline_at FROM events WHERE id = ?1) AS offline_at
           FROM photos p ${ORDINARY_IMPORT}
          WHERE p.event_id = ?1 AND p.state NOT IN ('deleting', 'deleted')
         HAVING EXISTS (SELECT 1 FROM events WHERE id = ?1 AND deleting_at IS NULL)`,
      )
      .bind(eventId)
      .first<PublicationRow>();
    if (!row) return null;

    const deadline = galleryDeadline({ startsAt: row.starts_at, retentionDays: row.retention_days });
    return {
      eventId,
      ...(deadline !== null && Number.isFinite(deadline) ? { accessEndsAt: new Date(deadline).toISOString() } : {}),
      totalPhotos: row.total_photos,
      readyPhotos: row.ready_photos,
      revision: row.revision,
      publishedPhotos: row.published_photos,
      indexingPhotos: row.indexing_photos,
      publishedAt: publishedAt === undefined ? row.published_at : publishedAt,
      visibility: row.visibility,
      offlineAt: row.offline_at,
    };
  }
}
