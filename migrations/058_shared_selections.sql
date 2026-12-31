-- An optional explicit hand-off for the existing protected retouch list.
-- Hearts, public browser favourites and exports are independent.
ALTER TABLE events ADD COLUMN selection_quota INTEGER
  CHECK (selection_quota IS NULL OR selection_quota BETWEEN 1 AND 200);
ALTER TABLE events ADD COLUMN selection_revision INTEGER NOT NULL DEFAULT 0 CHECK (selection_revision >= 0);
ALTER TABLE events ADD COLUMN selection_version INTEGER NOT NULL DEFAULT 0 CHECK (selection_version >= 0);
ALTER TABLE events ADD COLUMN selection_submitted_at TEXT;
ALTER TABLE photos ADD COLUMN selection_note TEXT NOT NULL DEFAULT '' CHECK (length(selection_note) <= 300);

CREATE TABLE selection_submissions (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  quota INTEGER NOT NULL CHECK (quota BETWEEN 1 AND 200),
  submitted_at TEXT NOT NULL,
  reopened_at TEXT,
  items_json TEXT NOT NULL CHECK (json_valid(items_json) AND json_array_length(items_json) = quota),
  PRIMARY KEY (event_id, version)
);
CREATE INDEX idx_photos_retouch_board ON photos(event_id, sort_key, id)
  WHERE selected_for_retouch = 1 AND state = 'published';
