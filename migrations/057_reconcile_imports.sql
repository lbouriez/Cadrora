-- Older original-file abandonment only closed the import. Repair unfinished
-- children once. Published photographs and completed imports remain untouched.
UPDATE photos SET state = 'deleting', face_state = 'deleting',
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE import_id IN (SELECT id FROM imports WHERE state = 'cancelled')
  AND state IN ('pending', 'variants_ready');

INSERT OR IGNORE INTO maintenance_jobs
  (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
SELECT lower(hex(randomblob(16))), 'delete_photo_media', 'pending',
       json_object('eventId', event_id, 'photoId', id), 'delete-photo:' || id, 0,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM photos WHERE state = 'deleting' AND import_id IN (SELECT id FROM imports WHERE state = 'cancelled');

-- Repair active counters that could previously be overwritten out of order.
UPDATE imports SET completed_photos = MIN(total_photos,
  (SELECT COUNT(*) FROM photos WHERE import_id = imports.id AND state IN ('variants_ready', 'published')))
WHERE state NOT IN ('completed', 'cancelled');

UPDATE imports SET state = 'completed'
WHERE state NOT IN ('completed', 'cancelled') AND total_photos > 0 AND completed_photos = total_photos;
