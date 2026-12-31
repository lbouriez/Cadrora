import type { z } from 'zod';

import type { AdminFaceInputSchema } from '../../shared/schemas';
import { validVectorId } from '../services/vectorize';
import type { FaceVectorWrite } from '../services/faceVectorSearch';
import { faceGenerationSql } from './faceGeneration';

type Input = z.infer<typeof AdminFaceInputSchema>;

interface ExistingFace {
  expires_at: string | null;
  face_number: number;
  generation: number;
  id: string;
  partition_id: string;
  vector_id: string;
}

interface Scan {
  eventId: string;
  photoId: string;
  expiresAt: string;
  input: Input;
  now: string;
  maxFacesPerEvent: number;
  maxFacesTotal: number;
}

async function deterministicId(seed: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)));
  return [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Reserve a whole photo at once, even for a large group. Partitions hold up to 100 faces. */
async function reservePartition(database: D1Database, scan: Scan, count: number): Promise<string> {
  const { eventId, input: { generation }, now } = scan;
  for (let attempt = 0; attempt < 4; attempt++) {
    const existing = await database.prepare(
      `SELECT id FROM face_partitions
        WHERE event_id = ?1 AND generation = ?2 AND face_count + ?3 <= 100
        ORDER BY face_count DESC, partition_number ASC LIMIT 1`,
    ).bind(eventId, generation, count).first<{ id: string }>();
    if (existing) {
      const reserved = await database.prepare(
        'UPDATE face_partitions SET face_count = face_count + ?2 WHERE id = ?1 AND face_count + ?2 <= 100',
      ).bind(existing.id, count).run();
      if (reserved.meta.changes === 1) return existing.id;
      continue;
    }
    const number = await database.prepare(
      'SELECT COALESCE(MAX(partition_number), -1) + 1 AS next FROM face_partitions WHERE event_id = ?1 AND generation = ?2',
    ).bind(eventId, generation).first<{ next: number }>();
    const id = await deterministicId(`partition:${eventId}:${generation}:${number?.next ?? 0}`);
    const created = await database.prepare(
      `INSERT OR IGNORE INTO face_partitions (id, event_id, generation, partition_number, face_count, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ${faceGenerationSql('?2')} = ?3`,
    ).bind(id, eventId, generation, number?.next ?? 0, count, now).run();
    // D1 includes the generation trigger in changes on a gallery's first partition.
    if (created.meta.changes > 0) return id;
  }
  throw new Error('FACE_PARTITION_UNAVAILABLE');
}

export async function checkFaceReservations(database: D1Database, scan: Scan) {
  const { eventId, photoId, expiresAt, input } = scan;
  const rows = await database.prepare(
    `SELECT f.id, f.face_number, f.partition_id, f.vector_id, f.expires_at, fp.generation
       FROM faces f JOIN face_partitions fp ON fp.id = f.partition_id AND fp.event_id = f.event_id
      WHERE f.photo_id = ?1 AND f.model_id = ?2 AND f.event_id = ?3`,
  ).bind(photoId, input.modelId, eventId).all<ExistingFace>();
  const numbers = new Set(input.faces.map((face) => face.faceNumber));
  for (const row of rows.results) {
    if (row.generation !== input.generation || !numbers.has(row.face_number)) throw new Error('FACE_GENERATION_CONFLICT');
    if (!row.expires_at || Date.parse(row.expires_at) !== Date.parse(expiresAt)) throw new Error('FACE_EXPIRY_IMMUTABLE');
  }
  const additions = input.faces.length - rows.results.length;
  const event = await database.prepare('SELECT COUNT(*) AS count FROM faces WHERE event_id = ?1')
    .bind(eventId).first<{ count: number }>();
  const total = await database.prepare('SELECT COUNT(*) AS count FROM faces').first<{ count: number }>();
  if ((event?.count ?? 0) + additions > scan.maxFacesPerEvent || (total?.count ?? 0) + additions > scan.maxFacesTotal) {
    throw new Error('FACE_QUOTA_EXCEEDED');
  }
  return new Map(rows.results.map((row) => [row.face_number, row]));
}

/** D1 gets references only. No embedding or image is passed to a SQL statement. */
export async function reservePhotoFaces(
  database: D1Database, scan: Scan, previous: Map<number, ExistingFace>,
): Promise<FaceVectorWrite[]> {
  const { eventId, photoId, input, expiresAt, now, maxFacesPerEvent, maxFacesTotal } = scan;
  const ids = await Promise.all(input.faces.map(async ({ faceNumber }) => {
    const existing = previous.get(faceNumber);
    const id = existing?.id ?? await deterministicId(`face:${photoId}:${faceNumber}:${input.modelId}:${expiresAt}`);
    const vectorId = existing && validVectorId(existing.vector_id)
      ? existing.vector_id : await deterministicId(`vector:${eventId}:${input.generation}:${id}`);
    return { id, faceNumber, vectorId };
  }));
  const repaired = ids.filter((ref) => {
    const old = previous.get(ref.faceNumber);
    return old && old.vector_id !== ref.vectorId;
  });
  if (repaired.length) {
    // Older failed uploads may still have an overlong reference in D1.
    const updated = await database.prepare(
      `UPDATE faces SET vector_id = json_extract(item.value, '$.vectorId')
        FROM json_each(?1) AS item WHERE faces.id = json_extract(item.value, '$.id') AND faces.photo_id = ?2
          AND EXISTS (SELECT 1 FROM photos WHERE id = ?2 AND face_state = 'indexing' AND updated_at = ?3
             AND ${faceGenerationSql('photos.event_id')} = ?4)`,
    ).bind(JSON.stringify(repaired), photoId, now, input.generation).run();
    if (updated.meta.changes !== repaired.length) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
  }
  const additions = ids.filter((ref) => !previous.has(ref.faceNumber));
  const partition = additions.length ? await reservePartition(database, scan, additions.length) : null;
  if (partition) {
    try {
      // One conditional statement reserves all references or none, including when
      // another photo consumed the last available places after the initial check.
      const saved = await database.prepare(
        `INSERT INTO faces (id, event_id, photo_id, face_number, partition_id, vector_id, model_id, expires_at, created_at)
         SELECT json_extract(value, '$.id'), ?2, ?3, json_extract(value, '$.faceNumber'), ?4,
               json_extract(value, '$.vectorId'), ?5, ?6, ?7
           FROM json_each(?1)
          WHERE EXISTS (
             SELECT 1 FROM photos WHERE id = ?3 AND state NOT IN ('deleting', 'deleted')
               AND face_state = 'indexing' AND updated_at = ?7
          ) AND EXISTS (
             SELECT 1 FROM face_partitions WHERE id = ?4 AND event_id = ?2 AND generation = ${faceGenerationSql('?2')}
          ) AND (SELECT COUNT(*) FROM faces WHERE event_id = ?2) + ?8 <= ?9
            AND (SELECT COUNT(*) FROM faces) + ?8 <= ?10`,
      ).bind(JSON.stringify(additions), eventId, photoId, partition, input.modelId, expiresAt,
        now, additions.length, maxFacesPerEvent, maxFacesTotal).run();
      if (saved.meta.changes !== additions.length) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
    } catch (error) {
      await database.prepare('UPDATE face_partitions SET face_count = MAX(0, face_count - ?2) WHERE id = ?1')
        .bind(partition, additions.length).run();
      throw error;
    }
  }
  return ids.map(({ faceNumber, id, vectorId }, i) => {
    const partitionId = previous.get(faceNumber)?.partition_id ?? partition;
    const embedding = input.faces[i]?.embedding;
    if (!partitionId || !embedding) throw new Error('PHOTO_FACE_INDEX_UNAVAILABLE');
    return {
      id: vectorId, embedding,
      metadata: { eventId, faceId: id, generation: input.generation, partitionId, photoId },
    };
  });
}
