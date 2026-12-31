import { galleryDeadline } from '../../shared/galleryLifecycle';
import type { AdminFaceInputSchema, FaceSearchMatch } from '../../shared/schemas';
import type { z } from 'zod';
import type { FaceVectorMatch, FaceVectorService } from '../services/faceVectorSearch';
import { activeFaceIndex, activeFaceSql } from './activeFaceIndex';
import { ORDINARY_GALLERY_PHOTO } from './publicationRepository';

type AdminFaceInput = z.infer<typeof AdminFaceInputSchema>;

interface PhotoEventRow {
  event_id: string;
  face_search_enabled: number;
  retention_days: number | null;
  starts_at: string;
}

interface ExistingFaceRow {
  expires_at: string | null;
  generation: number;
  id: string;
  partition_id: string;
  vector_id: string;
}

interface PartitionRow {
  id: string;
}

interface SearchPhotoRow {
  photo_id: string;
  revision: number;
  captured_at: string | null;
  moment_id: string | null;
}

export interface RelatedPhoto {
  photoId: string;
  revision: number;
  capturedAt: string | null;
  momentId: string | null;
  thumbnailUrl: string;
}

export interface FaceSearchRepository {
  currentGeneration(eventId: string, now: string): Promise<number | null>;
  enqueuePurge(eventId: string, now: string): Promise<boolean>;
  partitions(eventId: string, generation: number): Promise<string[]>;
  recordVectorQuery(now: string): Promise<void>;
  related(eventId: string, photoId: string): Promise<RelatedPhoto[] | null>;
  resultsForMatches(eventId: string, matches: FaceVectorMatch[], now: string): Promise<FaceSearchMatch[]>;
  upsertPhotoFaces(
    photoId: string,
    input: AdminFaceInput,
    vectors: FaceVectorService,
    now: string,
    maxFacesPerEvent: number,
    maxFacesTotal?: number,
  ): Promise<number>;
}

export class D1FaceSearchRepository implements FaceSearchRepository {
  constructor(private readonly database: D1Database) {}

  async currentGeneration(eventId: string, now: string): Promise<number | null> {
    const row = await activeFaceIndex(this.database, eventId, now);
    return row?.generation ?? null;
  }

  async partitions(eventId: string, generation: number): Promise<string[]> {
    const result = await this.database.prepare(
      'SELECT id FROM face_partitions WHERE event_id = ?1 AND generation = ?2 AND face_count > 0 ORDER BY partition_number ASC',
    ).bind(eventId, generation).all<{ id: string }>();
    return result.results.map((row) => row.id);
  }

  async upsertPhotoFaces(
    photoId: string,
    input: AdminFaceInput,
    vectors: FaceVectorService,
    now: string,
    maxFacesPerEvent: number,
    maxFacesTotal = maxFacesPerEvent,
  ): Promise<number> {
    const photo = await this.database.prepare(
      `SELECT p.event_id, e.face_search_enabled, e.retention_days, e.starts_at
       FROM photos p JOIN events e ON e.id = p.event_id
       WHERE p.id = ?1 AND p.state IN ('variants_ready', 'published') AND e.deleting_at IS NULL
         AND ${ORDINARY_GALLERY_PHOTO} AND EXISTS (
           SELECT 1 FROM imports i WHERE i.id = p.import_id AND i.state = 'completed'
         )`,
    ).bind(photoId).first<PhotoEventRow>();
    if (!photo) throw new Error('PHOTO_NOT_FOUND');
    if (photo.face_search_enabled !== 1) throw new Error('FACE_SEARCH_DISABLED');
    const deadline = galleryDeadline({ startsAt: photo.starts_at, retentionDays: photo.retention_days });
    if (deadline !== null && Date.parse(input.expiresAt) > deadline) throw new Error('FACE_EXPIRY_EXCEEDS_RETENTION');
    const expiresAt = new Date(input.expiresAt).toISOString();
    const stale = new Date(Date.parse(now) - 15 * 60_000).toISOString();
    if (Date.parse(expiresAt) <= Date.parse(now)) throw new Error('FACE_EXPIRY_EXCEEDS_RETENTION');
    if (!input.faces.length) {
      // A completed scan with no detections is distinct from an unprocessed
      // photo. Never silently replace a prior nonempty index with an empty one.
      const scanned = await this.database.prepare(
        `UPDATE photos SET face_state = 'ready', updated_at = ?2
          WHERE id = ?1 AND state IN ('variants_ready', 'published')
            AND face_state <> 'deleting'
            AND (face_state <> 'indexing' OR updated_at < ?4)
            AND (?3 IS NULL OR revision = ?3)
            AND NOT EXISTS (SELECT 1 FROM faces WHERE photo_id = ?1)
            AND EXISTS (SELECT 1 FROM events WHERE id = photos.event_id AND face_search_enabled = 1 AND deleting_at IS NULL)`,
      ).bind(photoId, now, input.revision ?? null, stale).run();
      if (!scanned.meta.changes) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
      return 0;
    }
    const count = await this.database.prepare('SELECT COUNT(*) AS count FROM faces WHERE event_id = ?1')
      .bind(photo.event_id).first<{ count: number }>();
    let newFaces = 0;
    for (const face of input.faces) {
      const exists = await this.database.prepare(
        'SELECT 1 AS found FROM faces WHERE photo_id = ?1 AND face_number = ?2 AND model_id = ?3',
      ).bind(photoId, face.faceNumber, input.modelId).first();
      if (!exists) newFaces += 1;
    }
    const totalCount = await this.database.prepare('SELECT COUNT(*) AS count FROM faces')
      .first<{ count: number }>();
    if (
      (count?.count ?? 0) + newFaces > maxFacesPerEvent
      || (totalCount?.count ?? 0) + newFaces > maxFacesTotal
    ) throw new Error('FACE_QUOTA_EXCEEDED');

    const acquired = await this.database.prepare(
      `UPDATE photos
          SET face_state = 'indexing', updated_at = ?2
        WHERE id = ?1
          AND state NOT IN ('deleting', 'deleted')
          AND face_state <> 'deleting'
          AND (face_state <> 'indexing' OR updated_at < ?3)
          AND (?4 IS NULL OR revision = ?4)
          AND EXISTS (SELECT 1 FROM events WHERE id = photos.event_id AND face_search_enabled = 1 AND deleting_at IS NULL)`,
    ).bind(photoId, now, stale, input.revision ?? null).run();
    if ((acquired.meta.changes ?? 0) !== 1) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');

    try {
      let indexed = 0;
      for (const face of input.faces) {
        const existing = await this.database.prepare(
          `SELECT f.id, f.partition_id, f.vector_id, f.expires_at, fp.generation
           FROM faces f JOIN face_partitions fp ON fp.id = f.partition_id
           WHERE f.photo_id = ?1 AND f.face_number = ?2 AND f.model_id = ?3`,
        ).bind(photoId, face.faceNumber, input.modelId).first<ExistingFaceRow>();
        if (existing && existing.generation !== input.generation) throw new Error('FACE_GENERATION_CONFLICT');
        if (existing && (!existing.expires_at || Date.parse(existing.expires_at) !== Date.parse(expiresAt))) {
          throw new Error('FACE_EXPIRY_IMMUTABLE');
        }
        const faceId = existing?.id
          ?? await deterministicId(`face:${photoId}:${face.faceNumber}:${input.modelId}:${expiresAt}`);
        const vectorId = existing && new TextEncoder().encode(existing.vector_id).byteLength <= 64
          ? existing.vector_id
          : await deterministicId(`vector:${photo.event_id}:${input.generation}:${faceId}`);
        const reservation = existing ? null : await this.reservePartition(photo.event_id, input.generation, now);
        const partitionId = existing?.partition_id ?? reservation?.id;
        if (!partitionId) throw new Error('FACE_PARTITION_UNAVAILABLE');
        if (!existing) {
          try {
            const inserted = await this.database.prepare(
              `INSERT INTO faces (id, event_id, photo_id, face_number, partition_id, vector_id, model_id, expires_at, created_at)
               SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
                WHERE EXISTS (
                  SELECT 1 FROM photos
                   WHERE id = ?3
                     AND state NOT IN ('deleting', 'deleted')
                     AND face_state = 'indexing'
                     AND updated_at = ?10
                ) AND (SELECT COUNT(*) FROM faces WHERE event_id = ?2) < ?11
                  AND (SELECT COUNT(*) FROM faces) < ?12`,
            ).bind(
              faceId,
              photo.event_id,
              photoId,
              face.faceNumber,
              partitionId,
              vectorId,
              input.modelId,
              expiresAt,
              now,
              now,
              maxFacesPerEvent,
              maxFacesTotal,
            ).run();
            if ((inserted.meta.changes ?? 0) !== 1) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
          } catch (error) {
            if (reservation) await this.releasePartition(reservation.id);
            throw error;
          }
        } else {
          if (!(await this.ownsPhotoLease(photoId, now))) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
          if (existing.vector_id !== vectorId) {
            // Old D1 reservations could exceed Vectorize's 64-byte limit.
            // Recover these failed uploads without allocating a second face.
            const updated = await this.database.prepare(
              'UPDATE faces SET vector_id = ?1 WHERE id = ?2 AND vector_id = ?3',
            ).bind(vectorId, existing.id, existing.vector_id).run();
            if (!updated.meta.changes) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
          }
        }
        // D1 records intent before the provider mutation. If Vectorize fails, a
        // later idempotent retry sees the same row/vector id instead of leaving
        // an untracked biometric vector behind.
        await vectors.upsert(vectorId, face.embedding, {
          eventId: photo.event_id,
          faceId,
          generation: input.generation,
          partitionId,
          photoId,
        });
        if (!(await this.ownsPhotoLease(photoId, now))) {
          try {
            await vectors.delete(vectorId);
          } catch {
            await this.enqueueVectorCleanup(vectorId, now);
          }
          throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
        }
        indexed += 1;
      }
      const completed = await this.database.prepare(
        `UPDATE photos
            SET face_state = 'ready', updated_at = ?2
          WHERE id = ?1
            AND state NOT IN ('deleting', 'deleted')
            AND face_state = 'indexing'
            AND updated_at = ?2`,
      ).bind(photoId, now).run();
      if ((completed.meta.changes ?? 0) !== 1) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
      return indexed;
    } catch (error) {
      await this.database.prepare(
        `UPDATE photos
            SET face_state = 'failed', updated_at = ?2
          WHERE id = ?1
            AND state NOT IN ('deleting', 'deleted')
            AND face_state = 'indexing'
            AND updated_at = ?2`,
      ).bind(photoId, now).run();
      throw error;
    }
  }

  async resultsForMatches(eventId: string, matches: FaceVectorMatch[], now: string): Promise<FaceSearchMatch[]> {
    const bestByVector = new Map<string, number>();
    for (const match of matches) {
      const current = bestByVector.get(match.vectorId);
      if (current === undefined || match.score > current) bestByVector.set(match.vectorId, match.score);
    }
    const ids = [...bestByVector.keys()];
    if (ids.length === 0) return [];
    const bestByPhoto = new Map<string, { row: SearchPhotoRow; score: number }>();
    // Each D1 statement needs two more parameters for the gallery and cutoff.
    for (let offset = 0; offset < ids.length; offset += 98) {
      const chunk = ids.slice(offset, offset + 98);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await this.database.prepare(
        `SELECT p.id AS photo_id, p.revision, p.captured_at, p.moment_id, f.vector_id
         FROM photos p JOIN faces f ON f.photo_id = p.id
         WHERE p.event_id = ? AND f.vector_id IN (${placeholders}) AND ${activeFaceSql('?')}`,
      ).bind(eventId, ...chunk, now).all<SearchPhotoRow & { vector_id: string }>();
      for (const row of rows.results) {
        const score = bestByVector.get(row.vector_id) ?? 0;
        const current = bestByPhoto.get(row.photo_id);
        if (!current || score > current.score) bestByPhoto.set(row.photo_id, { row, score });
      }
    }
    return [...bestByPhoto.values()].map(({ row, score }) => ({
      photoId: row.photo_id,
      score: Math.max(0, Math.min(1, score)),
      revision: row.revision,
      thumbnailUrl: `/media/${encodeURIComponent(eventId)}/${encodeURIComponent(row.photo_id)}/${row.revision}/thumb`,
      capturedAt: row.captured_at,
      momentId: row.moment_id,
    })).sort((left, right) => right.score - left.score);
  }

  async related(eventId: string, photoId: string): Promise<RelatedPhoto[] | null> {
    const source = await this.database.prepare(
      "SELECT captured_at, sort_key FROM photos WHERE id = ?1 AND event_id = ?2 AND state = 'published'",
    ).bind(photoId, eventId).first<{ captured_at: string | null; sort_key: string }>();
    if (!source) return null;
    if (!source.captured_at) return [];
    const sharedSelect = `SELECT id AS photo_id, revision, captured_at, moment_id FROM photos
      WHERE event_id = ?1 AND state = 'published' AND id <> ?4 AND captured_at IS NOT NULL`;
    const previous = await this.database.prepare(
      `${sharedSelect}
       AND julianday(captured_at) >= julianday(?2) - (5.0 / 1440.0)
       AND (
         julianday(captured_at) < julianday(?2)
         OR (julianday(captured_at) = julianday(?2) AND (sort_key < ?3 OR (sort_key = ?3 AND id < ?4)))
       )
       ORDER BY julianday(captured_at) DESC, sort_key DESC, id DESC LIMIT 4`,
    ).bind(eventId, source.captured_at, source.sort_key, photoId).all<SearchPhotoRow>();
    const following = await this.database.prepare(
      `${sharedSelect}
       AND julianday(captured_at) <= julianday(?2) + (5.0 / 1440.0)
       AND (
         julianday(captured_at) > julianday(?2)
         OR (julianday(captured_at) = julianday(?2) AND (sort_key > ?3 OR (sort_key = ?3 AND id > ?4)))
       )
       ORDER BY julianday(captured_at) ASC, sort_key ASC, id ASC LIMIT 4`,
    ).bind(eventId, source.captured_at, source.sort_key, photoId).all<SearchPhotoRow>();
    const chronological = [...previous.results].reverse().concat(following.results);
    return chronological.map((row) => ({
      photoId: row.photo_id,
      revision: row.revision,
      capturedAt: row.captured_at,
      momentId: row.moment_id,
      thumbnailUrl: `/media/${encodeURIComponent(eventId)}/${encodeURIComponent(row.photo_id)}/${row.revision}/thumb`,
    }));
  }

  async enqueuePurge(eventId: string, now: string): Promise<boolean> {
    const event = await this.database.prepare('SELECT id FROM events WHERE id = ?1 AND deleting_at IS NULL').bind(eventId).first();
    if (!event) return false;
    const jobId = crypto.randomUUID();
    const idempotencyKey = `purge_event_faces:${eventId}:${jobId}`;
    await this.database.batch([
      this.database.prepare('UPDATE events SET face_search_enabled = 0, nearby_search_enabled = 0, revision = revision + 1, updated_at = ?2 WHERE id = ?1').bind(eventId, now),
      this.database.prepare("UPDATE photos SET face_state = 'deleting', updated_at = ?2 WHERE event_id = ?1 AND face_state <> 'disabled'").bind(eventId, now),
      this.database.prepare(
        `INSERT OR IGNORE INTO maintenance_jobs
         (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
         SELECT ?1, 'purge_event_faces', 'pending', ?2, ?3, 0, ?4, ?4, ?4
           WHERE NOT EXISTS (SELECT 1 FROM maintenance_jobs WHERE kind = 'purge_event_faces'
             AND state IN ('pending', 'running') AND json_extract(payload_json, '$.eventId') = ?5)`,
      ).bind(jobId, JSON.stringify({ eventId }), idempotencyKey, now, eventId),
    ]);
    return true;
  }

  async recordVectorQuery(now: string): Promise<void> {
    await this.database.prepare(
      `INSERT INTO usage_counters (key, value, updated_at) VALUES ('vector_dimensions_queried', 128, ?1)
       ON CONFLICT(key) DO UPDATE SET value = value + 128, updated_at = excluded.updated_at`,
    ).bind(now).run();
  }

  private async reservePartition(eventId: string, generation: number, now: string): Promise<{ id: string }> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const existing = await this.database.prepare(
      `SELECT id FROM face_partitions
       WHERE event_id = ?1 AND generation = ?2 AND face_count < 100
       ORDER BY partition_number ASC LIMIT 1`,
      ).bind(eventId, generation).first<PartitionRow>();
      if (existing) {
        const reserved = await this.database.prepare(
          'UPDATE face_partitions SET face_count = face_count + 1 WHERE id = ?1 AND face_count < 100',
        ).bind(existing.id).run();
        if ((reserved.meta.changes ?? 0) === 1) return { id: existing.id };
        continue;
      }
      const number = await this.database.prepare(
      'SELECT COALESCE(MAX(partition_number), -1) + 1 AS next FROM face_partitions WHERE event_id = ?1 AND generation = ?2',
      ).bind(eventId, generation).first<{ next: number }>();
      const id = await deterministicId(`partition:${eventId}:${generation}:${number?.next ?? 0}`);
      try {
        await this.database.prepare(
          'INSERT INTO face_partitions (id, event_id, generation, partition_number, face_count, created_at) VALUES (?1, ?2, ?3, ?4, 1, ?5)',
        ).bind(id, eventId, generation, number?.next ?? 0, now).run();
        return { id };
      } catch {
        // Another writer may have created this partition number. Retry the
        // conditional reservation against current D1 state.
      }
    }
    throw new Error('FACE_PARTITION_UNAVAILABLE');
  }

  private async releasePartition(partitionId: string): Promise<void> {
    await this.database.prepare(
      'UPDATE face_partitions SET face_count = MAX(0, face_count - 1) WHERE id = ?1',
    ).bind(partitionId).run();
  }

  private async ownsPhotoLease(photoId: string, leaseTimestamp: string): Promise<boolean> {
    const lease = await this.database.prepare(
      `SELECT 1 AS owned FROM photos
        WHERE id = ?1
          AND state NOT IN ('deleting', 'deleted')
          AND face_state = 'indexing'
          AND updated_at = ?2`,
    ).bind(photoId, leaseTimestamp).first<{ owned: number }>();
    return Boolean(lease);
  }

  private async enqueueVectorCleanup(vectorId: string, now: string): Promise<void> {
    await this.database.prepare(
      `INSERT INTO maintenance_jobs
        (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
       VALUES (?1, 'delete_face_vector', 'pending', ?2, ?3, 0, ?4, ?4, ?4)
       ON CONFLICT(idempotency_key) DO NOTHING`,
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ vectorId }),
      `delete-face-vector:${vectorId}`,
      now,
    ).run();
  }
}

async function deterministicId(seed: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)));
  return [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
