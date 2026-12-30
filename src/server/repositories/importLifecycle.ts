type Cancellation = { importId: string } | { originalEventId: string };

/** Fence declarations and schedule media cleanup in one D1 transaction, from either owner action. */
export async function cancelImports(database: D1Database, target: Cancellation, now: string): Promise<void> {
  const key = 'importId' in target ? target.importId : target.originalEventId;
  const scope = 'importId' in target ? 'id = ?1' : 'event_id = ?1 AND keep_originals = 1';
  const affected = `SELECT id FROM imports WHERE ${scope} AND state = 'cancelled'`;
  await database.batch([
    database.prepare(
      `UPDATE imports SET state = 'cancelled', updated_at = ?2
       WHERE ${scope} AND state NOT IN ('completed', 'cancelled')`,
    ).bind(key, now),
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
