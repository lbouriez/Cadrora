-- Per-instance in-flight bytes. Do not seed, export or restore these leases.
-- The existing storage counter continues to count committed variants only.
CREATE TABLE IF NOT EXISTS media_upload_reservations (
  storage_key TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  writers INTEGER NOT NULL CHECK (writers >= 0),
  cleaning INTEGER NOT NULL CHECK (cleaning IN (0, 1)),
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_media_upload_expiry ON media_upload_reservations(expires_at);

-- A failed delete moves to the existing media cleanup outbox. Fence reuse
-- of that exact key until the runner has acknowledged the R2 deletion.
CREATE TRIGGER IF NOT EXISTS complete_upload_cleanup
AFTER UPDATE OF state ON maintenance_jobs
WHEN NEW.state = 'completed' AND NEW.idempotency_key = 'upload-cleanup:' || NEW.id
BEGIN
  DELETE FROM media_upload_reservations WHERE token = NEW.id AND cleaning = 1;
END;
