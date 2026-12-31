import type { ReplacementDecision } from '../../shared/schemas/gallery';
import { FACE_INDEX_LEASE_MS } from './publicationRepository';

// A completed replacement uses the single active slot for this target. Keep
// it out of the gallery inventory, but let the owner review both versions.
export const replacementColumns = `p.revision, p.selected_for_retouch, pending.id AS pending_import_id,
  staged.id AS staged_id, staged.filename AS staged_filename`;
export const replacementJoin = `LEFT JOIN imports pending
  ON pending.event_id = p.event_id AND pending.replacement_photo_id = p.id
    AND pending.replacement_applied_at IS NULL AND pending.state = 'completed'
  LEFT JOIN photos staged ON staged.event_id = p.event_id AND staged.import_id = pending.id
    AND staged.state = 'variants_ready'`;

export interface ReplacementRow {
  id: string;
  filename: string;
  revision: number;
  selected_for_retouch: number;
  pending_import_id: string | null;
  staged_id: string | null;
  staged_filename: string | null;
}

export function ownerPhoto(eventId: string, row: ReplacementRow, manager: boolean, protectedGallery: boolean) {
  const thumbnail = (id: string) => `/api/v1/admin/galleries/${encodeURIComponent(eventId)}/cover-photos/${encodeURIComponent(id)}`;
  const pendingReplacement = manager && row.staged_id && row.pending_import_id ? {
    importId: row.pending_import_id,
    stagedPhotoId: row.staged_id,
    expectedRevision: row.revision,
    filename: row.staged_filename,
    thumbnailUrl: thumbnail(row.staged_id),
    canApply: protectedGallery && row.selected_for_retouch === 1,
  } : undefined;
  // A swap keeps the photo ID. Give the browser a new image source after
  // refetching the list so it does not retain the previous thumbnail.
  const thumbnailUrl = thumbnail(row.id) + (row.revision ? '?revision=' + row.revision : '');
  return {
    id: row.id, filename: row.filename, thumbnailUrl,
    ...(pendingReplacement ? { pendingReplacement } : {}),
  };
}

/** Keep the current published photo. Never cancel an ordinary completed lot
 * or a replacement already applied by another owner tab. Migration 059
 * fences only the staged row and queues cleanup in this same write.
 */
export async function discardReplacement(
  db: D1Database, eventId: string, targetId: string, importId: string, review: ReplacementDecision,
) {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - FACE_INDEX_LEASE_MS).toISOString();
  const result = await db.prepare(
    `UPDATE imports SET state = 'cancelled', updated_at = ?6
       WHERE id = ?1 AND event_id = ?2 AND replacement_photo_id = ?3 AND replacement_applied_at IS NULL
         AND total_photos = 1 AND state = 'completed'
         AND EXISTS (SELECT 1 FROM events WHERE id = ?2 AND deleting_at IS NULL)
         AND EXISTS (SELECT 1 FROM photos WHERE id = ?3 AND event_id = ?2
           AND state = 'published' AND revision = ?4)
         AND EXISTS (SELECT 1 FROM photos WHERE id = ?5 AND event_id = ?2 AND import_id = ?1
           AND state = 'variants_ready' AND (face_state <> 'indexing' OR updated_at <= ?7))
         AND NOT EXISTS (SELECT 1 FROM photos WHERE import_id = ?1 AND id <> ?5)
       RETURNING id`,
  ).bind(importId, eventId, targetId, review.expectedRevision, review.stagedPhotoId, now.toISOString(), staleBefore).first();
  return Boolean(result);
}
