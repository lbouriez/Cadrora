import { galleryDeadline } from '../../shared/galleryLifecycle';
import type { AdminFaceInputSchema, FaceSearchMatch } from '../../shared/schemas';
import type { z } from 'zod';
import type { FaceVectorMatch, FaceVectorService } from '../services/faceVectorSearch';
import { activeFaceIndex, activeFaceSql } from './activeFaceIndex';
import { faceGenerationSql, unclaimedVectorIds } from './faceGeneration';
import { checkFaceReservations, reservePhotoFaces } from './faceReservations';
import { MANAGEABLE_PHOTO } from './publicationSummarySql';

type AdminFaceInput = z.infer<typeof AdminFaceInputSchema>;

interface PhotoEventRow {
  event_id: string;
  face_search_enabled: number;
  generation: number;
  retention_days: number | null;
  starts_at: string;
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
      `SELECT p.event_id, e.face_search_enabled, e.retention_days, e.starts_at,
              ${faceGenerationSql('p.event_id')} AS generation
       FROM photos p JOIN events e ON e.id = p.event_id
       JOIN imports i ON i.id = p.import_id AND i.event_id = p.event_id
       WHERE p.id = ?1 AND e.deleting_at IS NULL AND ${MANAGEABLE_PHOTO}`,
    ).bind(photoId).first<PhotoEventRow>();
    if (!photo) throw new Error('PHOTO_NOT_FOUND');
    if (photo.face_search_enabled !== 1) throw new Error('FACE_SEARCH_DISABLED');
    if (photo.generation !== input.generation) throw new Error('FACE_GENERATION_CONFLICT');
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
            AND ${faceGenerationSql('photos.event_id')} = ?5
            AND EXISTS (SELECT 1 FROM events WHERE id = photos.event_id AND face_search_enabled = 1 AND deleting_at IS NULL)`,
      ).bind(photoId, now, input.revision ?? null, stale, input.generation).run();
      if (!scanned.meta.changes) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
      return 0;
    }
    const scan = { eventId: photo.event_id, photoId, now, input, expiresAt, maxFacesPerEvent, maxFacesTotal };
    const previous = await checkFaceReservations(this.database, scan);
    const acquired = await this.database.prepare(
      `UPDATE photos
          SET face_state = 'indexing', updated_at = ?2
        WHERE id = ?1
          AND state NOT IN ('deleting', 'deleted')
          AND face_state <> 'deleting'
          AND (face_state <> 'indexing' OR updated_at < ?3)
          AND (?4 IS NULL OR revision = ?4)
          AND ${faceGenerationSql('photos.event_id')} = ?5
          AND EXISTS (SELECT 1 FROM events WHERE id = photos.event_id AND face_search_enabled = 1 AND deleting_at IS NULL)`,
    ).bind(photoId, now, stale, input.revision ?? null, input.generation).run();
    if ((acquired.meta.changes ?? 0) !== 1) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');

    try {
      const writes = await reservePhotoFaces(this.database, scan, previous);
      if (previous.size > 0 && !(await this.ownsPhotoLease(photoId, now, input.generation))) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
      // Record every reference before one provider call. Failed writes reuse
      // the same IDs, and a purge that wins the race can find every vector.
      if (vectors.upsertBatch) await vectors.upsertBatch(writes);
      else for (const write of writes) await vectors.upsert(write.id, write.embedding, write.metadata);
      const completed = await this.database.prepare(
        `UPDATE photos
            SET face_state = 'ready', updated_at = ?2
          WHERE id = ?1
            AND state NOT IN ('deleting', 'deleted')
            AND face_state = 'indexing'
            AND updated_at = ?2 AND ${faceGenerationSql('photos.event_id')} = ?3`,
      ).bind(photoId, now, input.generation).run();
      if (completed.meta.changes !== 1) {
        const written = writes.map((write) => write.id);
        try {
          const ids = await unclaimedVectorIds(this.database, written);
          if (ids.length) {
            if (vectors.deleteBatch) await vectors.deleteBatch(ids);
            else for (const id of ids) await vectors.delete(id);
          }
        } catch {
          // The job repeats the ownership check, including after a D1 read failure.
          await this.enqueueVectorCleanup(written, now);
        }
        throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
      }
      return writes.length;
    } catch (error) {
      await this.database.prepare(
        `UPDATE photos
            SET face_state = 'failed', updated_at = ?2
          WHERE id = ?1
            AND state NOT IN ('deleting', 'deleted')
            AND face_state = 'indexing'
            AND updated_at = ?2 AND ${faceGenerationSql('photos.event_id')} = ?3`,
      ).bind(photoId, now, input.generation).run();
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

  private async ownsPhotoLease(photoId: string, leaseTimestamp: string, generation: number): Promise<boolean> {
    const lease = await this.database.prepare(
      `SELECT 1 AS owned FROM photos
        WHERE id = ?1
          AND state NOT IN ('deleting', 'deleted')
          AND face_state = 'indexing'
          AND updated_at = ?2 AND ${faceGenerationSql('photos.event_id')} = ?3`,
    ).bind(photoId, leaseTimestamp, generation).first<{ owned: number }>();
    return Boolean(lease);
  }

  private async enqueueVectorCleanup(ids: string[], now: string): Promise<void> {
    const jobs = ids.map((vectorId) => ({
      id: crypto.randomUUID(), vectorId, key: `delete-face-vector:${vectorId}`,
    }));
    await this.database.prepare(
      `INSERT OR IGNORE INTO maintenance_jobs
        (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
       SELECT json_extract(value, '$.id'), 'delete_face_vector', 'pending',
         json_object('vectorId', json_extract(value, '$.vectorId')), json_extract(value, '$.key'), 0, ?2, ?2, ?2
         FROM json_each(?1)`,
    ).bind(JSON.stringify(jobs), now).run();
  }
}
