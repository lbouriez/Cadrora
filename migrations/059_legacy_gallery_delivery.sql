-- Keep the cancellation and the media outbox atomic, including writes from
-- an older Worker between D1 migration and activation of the new Worker.
-- Whole-gallery removal has its own job and five-minute grace period.
CREATE TRIGGER IF NOT EXISTS cancel_unpublished_photos
AFTER UPDATE OF state ON imports
WHEN NEW.state = 'cancelled' AND EXISTS (
  SELECT 1 FROM events WHERE id = NEW.event_id AND deleting_at IS NULL
)
BEGIN
  UPDATE photos SET state = 'deleting', face_state = 'deleting',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE event_id = NEW.event_id AND import_id = NEW.id AND state IN ('pending', 'variants_ready');

  UPDATE events SET cover_photo_id = NULL, revision = revision + 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.event_id AND cover_photo_id IN (
    SELECT id FROM photos WHERE event_id = NEW.event_id AND import_id = NEW.id
      AND state IN ('deleting', 'deleted')
  );

  INSERT OR IGNORE INTO maintenance_jobs
    (id, kind, state, payload_json, idempotency_key, attempts, available_at, created_at, updated_at)
  SELECT lower(hex(randomblob(16))), 'delete_photo_media', 'pending',
    json_object('eventId', event_id, 'photoId', id), 'delete-photo:' || id, 0,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM photos WHERE event_id = NEW.event_id AND import_id = NEW.id AND state = 'deleting';
END;

-- A declaration may have passed its preflight before cancellation committed.
CREATE TRIGGER IF NOT EXISTS reject_cancelled_declaration
BEFORE INSERT ON photos
WHEN NEW.state IN ('pending', 'variants_ready') AND EXISTS (
  SELECT 1 FROM imports WHERE id = NEW.import_id AND state = 'cancelled'
)
BEGIN
  SELECT RAISE(ABORT, 'IMPORT_NOT_WRITABLE');
END;

-- Older visibility changes promoted every ready file, including a private
-- replacement. Ignore that row only, even while the old Worker still serves.
CREATE TRIGGER IF NOT EXISTS keep_replacements_private
BEFORE UPDATE OF state ON photos
WHEN NEW.state = 'published' AND EXISTS (
  SELECT 1 FROM imports WHERE id = NEW.import_id AND replacement_photo_id IS NOT NULL
)
BEGIN
  SELECT RAISE(IGNORE);
END;

-- Return an accidental extra publication to its normal pending swap. Neither
-- photo, its choices nor its variants are removed. Invalidate gallery cursors.
CREATE TRIGGER IF NOT EXISTS restage_legacy_replacement
AFTER UPDATE OF state ON imports
WHEN NEW.state = 'completed' AND NEW.replacement_photo_id IS NOT NULL AND NEW.replacement_applied_at IS NULL
BEGIN
  UPDATE events SET revision = revision + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    cover_photo_id = NULLIF(cover_photo_id, (
      SELECT id FROM photos WHERE event_id = NEW.event_id AND import_id = NEW.id AND id = events.cover_photo_id
    ))
  WHERE id = NEW.event_id AND deleting_at IS NULL AND EXISTS (
    SELECT 1 FROM photos WHERE event_id = NEW.event_id AND import_id = NEW.id
      AND (state = 'published' OR id = events.cover_photo_id)
  );

  UPDATE photos SET state = 'variants_ready'
  WHERE event_id = NEW.event_id AND import_id = NEW.id AND state = 'published';
END;

-- Prevent a stale settings write from reinstating a discarded cover.
CREATE TRIGGER IF NOT EXISTS reject_unavailable_gallery_cover
BEFORE UPDATE OF cover_photo_id ON events
WHEN NEW.cover_photo_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM photos p JOIN imports i ON i.id = p.import_id AND i.event_id = p.event_id
  WHERE p.id = NEW.cover_photo_id AND p.event_id = NEW.id AND p.state IN ('published', 'variants_ready')
    AND i.replacement_photo_id IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'INVALID_COVER_PHOTO');
END;

-- The scheduled repair only needs unfinished children, even on a large studio.
CREATE INDEX IF NOT EXISTS idx_unfinished_import_photos ON photos(import_id, event_id)
  WHERE state IN ('pending', 'variants_ready', 'deleting');

-- Exercise the same transitions for pre-existing rows, including late 057
-- cancellations. The trusted archive validator does this after loading rows.
UPDATE imports SET state = state WHERE state = 'cancelled' OR replacement_photo_id IS NOT NULL;
