-- An index can be empty between an acknowledged purge and a fresh owner run.
-- Keep its generation even when the last partition has been removed.
CREATE TABLE face_generations (
  event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL CHECK (generation >= 0)
) WITHOUT ROWID, STRICT;

-- Preserve existing namespaces, including an older generation zero.
INSERT INTO face_generations (event_id, generation)
SELECT event_id, MAX(generation) FROM face_partitions
WHERE event_id <> 'demo-ai-face-search' GROUP BY event_id;

-- Before this migration the first owner run always started at 1. Earlier
-- API-only purge keys also recorded an explicit generation instead of a UUID.
WITH completed AS (
  SELECT json_extract(payload_json, '$.eventId') AS event_id,
    substr(idempotency_key, length('purge_event_faces:' || json_extract(payload_json, '$.eventId') || ':') + 1) AS suffix
  FROM maintenance_jobs WHERE kind = 'purge_event_faces' AND state = 'completed'
)
INSERT OR IGNORE INTO face_generations (event_id, generation)
SELECT e.id, 1 + MAX(COUNT(*), MAX(CASE WHEN suffix NOT GLOB '*[^0-9]*' THEN CAST(suffix AS INTEGER) ELSE 0 END))
FROM completed c JOIN events e ON e.id = c.event_id
WHERE e.id <> 'demo-ai-face-search' GROUP BY e.id;

-- Cover partitions created by the previous Worker while an upgrade rolls out.
-- The fictional demo uses its own fixed namespace and separate seed process.
CREATE TRIGGER record_face_generation AFTER INSERT ON face_partitions
WHEN NEW.event_id <> 'demo-ai-face-search'
BEGIN
  SELECT RAISE(ABORT, 'FACE_GENERATION_CONFLICT')
    WHERE NEW.generation < (SELECT generation FROM face_generations WHERE event_id = NEW.event_id);
  INSERT INTO face_generations (event_id, generation) VALUES (NEW.event_id, NEW.generation)
  ON CONFLICT(event_id) DO UPDATE SET generation = excluded.generation WHERE generation < excluded.generation;
END;

-- Rotation belongs to the same transaction as final D1 cleanup. An expired
-- subset cannot rotate a live namespace, and a retry cannot advance twice.
CREATE TRIGGER advance_face_generation AFTER UPDATE OF state ON maintenance_jobs
WHEN NEW.kind IN ('purge_event_faces', 'purge_expired_faces')
  AND NEW.state = 'completed' AND OLD.state <> 'completed'
  AND NOT EXISTS (SELECT 1 FROM face_partitions WHERE event_id = json_extract(NEW.payload_json, '$.eventId'))
BEGIN
  INSERT INTO face_generations (event_id, generation)
    SELECT id, 2 FROM events WHERE id = json_extract(NEW.payload_json, '$.eventId') AND id <> 'demo-ai-face-search'
  ON CONFLICT(event_id) DO UPDATE SET generation = generation + 1;
END;

-- Keep invalid legacy intents for an idempotent retry or expiry under their
-- original deadline. Record only the aggregate, never an ID or embedding.
INSERT INTO usage_counters (key, value, updated_at)
SELECT 'legacy_invalid_vector_ids_062', COUNT(*), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM faces WHERE length(CAST(vector_id AS BLOB)) NOT BETWEEN 1 AND 64 HAVING COUNT(*) > 0;

UPDATE photos SET face_state = 'failed'
WHERE face_state = 'ready' AND id IN (
  SELECT photo_id FROM faces WHERE length(CAST(vector_id AS BLOB)) NOT BETWEEN 1 AND 64
);
