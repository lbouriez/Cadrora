import type { Import, ImportDeclarePhotosRequest, ImportCancellationSnapshot, ImportRecoverySnapshot } from '../../shared/schemas/import';

type Cancellation = { importId: string; recovery?: ImportRecoverySnapshot | ImportCancellationSnapshot } | { originalEventId: string };

export async function recoverableBatches(database: D1Database, eventId: string, includeAll = false) {
  const details = includeAll ? `, i.replacement_photo_id AS replacementPhotoId,
      (SELECT filename FROM photos WHERE id = i.replacement_photo_id AND event_id = i.event_id) AS replacementFilename,
      (SELECT COUNT(*) FROM photos f JOIN photo_variants v ON v.photo_id = f.id
        WHERE f.import_id = i.id) AS variantCount` : '';
  const result = await database.prepare(
    `SELECT i.id, i.event_id AS eventId, i.updated_at AS updatedAt, i.total_photos AS totalPhotos,
      i.completed_photos AS completedPhotos, COUNT(p.id) AS declaredPhotos,
      (SELECT filename FROM photos WHERE import_id = i.id ORDER BY sort_key, id LIMIT 1) AS firstFilename
      ${details}
     FROM imports i LEFT JOIN photos p ON p.import_id = i.id
     WHERE i.event_id = ?1 AND i.state NOT IN ('cancelled', 'completed') AND i.replacement_applied_at IS NULL
       ${includeAll ? '' : 'AND i.replacement_photo_id IS NULL AND p.id IS NOT NULL'}
     GROUP BY i.id ORDER BY i.updated_at DESC, i.id`,
  ).bind(eventId).all();
  return result.results;
}

const recoveryGuard = `AND event_id = ?3 AND replacement_applied_at IS NULL AND updated_at = ?4
  AND total_photos = ?5 AND completed_photos = ?6
  AND (SELECT COUNT(*) FROM photos WHERE import_id = imports.id) = ?7
  AND EXISTS (SELECT 1 FROM events WHERE id = ?3 AND deleting_at IS NULL)`;

// A variant PUT advances the transfer without changing the import timestamp.
// Check the count inside the same transaction that fences further uploads.
const cancellationGuard = `${recoveryGuard}
  AND id = ?8 AND replacement_photo_id IS ?9
  AND (SELECT COUNT(*) FROM photos p JOIN photo_variants v ON v.photo_id = p.id WHERE p.import_id = imports.id) = ?10`;
const ordinaryGuard = `${recoveryGuard} AND replacement_photo_id IS NULL AND ?7 > 0`;

function snapshotValues(data: ImportRecoverySnapshot) {
  return [data.eventId, data.updatedAt, data.totalPhotos, data.completedPhotos, data.declaredPhotos];
}

/** The owner can close a gap between chunks. Never skip a declared photo. */
export async function finishDeclaredBatch(database: D1Database, id: string, data: ImportRecoverySnapshot, now: string) {
  await database.prepare(
    `UPDATE imports SET total_photos = completed_photos, state = 'completed', updated_at = ?2
     WHERE id = ?1 AND state NOT IN ('completed', 'cancelled') ${ordinaryGuard}
       AND ?7 = ?6 AND ?7 < ?5
       AND NOT EXISTS (SELECT 1 FROM photos WHERE import_id = ?1 AND state NOT IN ('variants_ready', 'published'))`,
  ).bind(id, now, ...snapshotValues(data)).run();
}

function cancellationConditions(snapshot?: ImportRecoverySnapshot | ImportCancellationSnapshot) {
  if (!snapshot) return { guard: '', expected: [] };
  const expected: (string | number | null)[] = snapshotValues(snapshot);
  if (!('variantCount' in snapshot)) return { guard: ordinaryGuard, expected };
  expected.push(snapshot.id, snapshot.replacementPhotoId, snapshot.variantCount);
  return { guard: cancellationGuard, expected };
}

/** Fence declarations and schedule media cleanup in one D1 transaction, from either owner action. */
export async function cancelImports(database: D1Database, target: Cancellation, now: string): Promise<string[]> {
  const key = 'importId' in target ? target.importId : target.originalEventId;
  const { guard, expected } = cancellationConditions('importId' in target ? target.recovery : undefined);
  const scope = 'importId' in target ? 'id = ?1' : 'event_id = ?1 AND keep_originals = 1';
  // Replays can also repair a lot already closed by an older Worker.
  // A gallery deletion that won the race owns its entire delayed sweep.
  const affected = `SELECT id FROM imports WHERE ${scope} AND state = 'cancelled'
    AND EXISTS (SELECT 1 FROM events e WHERE e.id = imports.event_id AND e.deleting_at IS NULL)`;
  const [cancelled] = await database.batch<{ id: string }>([
    database.prepare(
      `UPDATE imports SET state = 'cancelled', updated_at = ?2
       WHERE ${scope} AND state NOT IN ('completed', 'cancelled') ${guard}
       RETURNING id`,
    ).bind(key, now, ...expected),
    database.prepare(
      `UPDATE photos SET state = 'deleting', face_state = 'deleting', updated_at = ?2
       WHERE import_id IN (${affected}) AND state IN ('pending', 'variants_ready')`,
    ).bind(key, now),
    database.prepare(
      `INSERT OR IGNORE INTO maintenance_jobs
         (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
       SELECT lower(hex(randomblob(16))), 'delete_photo_media', 'pending',
              json_object('eventId', event_id, 'photoId', id), 'delete-photo:' || id,
              0, ?2, ?2, ?2
         FROM photos WHERE import_id IN (${affected}) AND state = 'deleting'`,
    ).bind(key, now),
  ]);
  return cancelled?.results?.map((row) => row.id) ?? [];
}

/** Repair older cancellations after an interrupted rollout. Re-enter the
 * same D1 trigger as a live cancellation, in small batches. Never requeue
 * a failed/running job or compete with the gallery deletion workflow.
 */
export async function reconcileCancelledImports(database: D1Database): Promise<void> {
  await database.prepare(
    `UPDATE imports SET state = 'cancelled' WHERE state = 'cancelled' AND id IN (
       SELECT DISTINCT p.import_id FROM photos p
       JOIN imports i ON i.id = p.import_id AND i.event_id = p.event_id AND i.state = 'cancelled'
       JOIN events e ON e.id = p.event_id AND e.deleting_at IS NULL
       WHERE p.state IN ('pending', 'variants_ready', 'deleting')
         AND (p.state <> 'deleting' OR p.id = e.cover_photo_id OR NOT EXISTS (
           SELECT 1 FROM maintenance_jobs j WHERE j.idempotency_key = 'delete-photo:' || p.id
         ))
       LIMIT 10
     )`,
  ).run();
}

/** Only the first pending -> ready transition contributes to the total.
 * D1 runs a batch on one connection, so changes() refers to that exact transition.
 */
export async function finalizeImportPhoto(database: D1Database, photoId: string, importId: string, now: string): Promise<void> {
  await database.batch([
    database.prepare(
      `UPDATE photos SET state = 'variants_ready', updated_at = ?3
       WHERE id = ?1 AND import_id = ?2 AND state = 'pending'
       AND EXISTS (SELECT 1 FROM imports WHERE id = ?2 AND state NOT IN ('completed', 'cancelled'))`,
    ).bind(photoId, importId, now),
    database.prepare(
      `UPDATE imports SET completed_photos = MIN(total_photos, completed_photos + 1),
         state = CASE WHEN completed_photos + 1 >= total_photos THEN 'completed' ELSE 'processing' END,
         updated_at = ?2
       WHERE id = ?1 AND changes() = 1 AND state NOT IN ('completed', 'cancelled')`,
    ).bind(importId, now),
  ]);
}

/** Count the IDs still missing at the point of admission. A single guarded
 * write gates both following statements in the D1 transaction via changes().
 * No per-photo quota reads, and a duplicate source aborts the full batch.
 */
export async function declareImportChunk(
  database: D1Database, job: Import, chunk: ImportDeclarePhotosRequest, limit: number, now: string,
): Promise<boolean> {
  const ids = JSON.stringify(chunk.photos.map(photo => photo.id));
  const [admission] = await database.batch([
    database.prepare(
      `WITH requested AS (
         SELECT ids.value, p.import_id, p.event_id FROM json_each(?3) ids LEFT JOIN photos p ON p.id = ids.value
       ), capacity AS (SELECT COUNT(*) AS needed FROM requested WHERE import_id IS NULL)
       INSERT INTO import_chunks (import_id, chunk_number, state, photo_ids_json, updated_at)
       SELECT i.id, ?2, 'uploading', ?3, ?4 FROM imports i CROSS JOIN capacity
       WHERE i.id = ?1 AND i.event_id = ?5 AND i.state NOT IN ('cancelled', 'completed')
         AND EXISTS (SELECT 1 FROM events WHERE id = ?5 AND deleting_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM requested WHERE import_id <> ?1 OR event_id <> ?5)
         AND (needed = 0 OR (
           (SELECT COUNT(*) FROM photos WHERE import_id = ?1) + needed <= i.total_photos
           AND (SELECT COUNT(*) FROM photos WHERE event_id = ?5 AND state NOT IN ('deleting', 'deleted'))
             + needed <= ?6 + (i.replacement_photo_id IS NOT NULL)
         ))
       ON CONFLICT(import_id, chunk_number) DO UPDATE SET
         state = CASE WHEN import_chunks.state = 'finalized' THEN 'finalized' ELSE 'uploading' END,
         updated_at = excluded.updated_at
       WHERE json(import_chunks.photo_ids_json) = excluded.photo_ids_json`,
    ).bind(job.id, chunk.chunkNumber, ids, now, job.eventId, limit),
    database.prepare(
      "UPDATE imports SET state = 'processing', updated_at = ?2 WHERE id = ?1 AND changes() = 1",
    ).bind(job.id, now),
    database.prepare(
      `INSERT INTO photos (id, event_id, import_id, filename, content_type, width, height, captured_at,
         sort_key, revision, state, face_state, source_sha256, created_at, updated_at)
       SELECT item.value ->> 'id', i.event_id, i.id, item.value ->> 'filename', item.value ->> 'contentType',
         item.value ->> 'width', item.value ->> 'height', item.value ->> 'capturedAt',
         item.value ->> 'sortKey', 0, 'pending', 'disabled',
         CASE WHEN i.replacement_photo_id IS NULL THEN item.value ->> 'sourceSha256' END, ?3, ?3
       FROM imports i CROSS JOIN json_each(?2) item WHERE i.id = ?1 AND changes() = 1
         AND NOT EXISTS (SELECT 1 FROM photos WHERE id = item.value ->> 'id')`,
    ).bind(job.id, JSON.stringify(chunk.photos), now),
  ]);
  return admission?.meta.changes === 1;
}
