-- At most one anonymous aggregate per gallery and UTC day. The release
-- does not synthesize visits to galleries already in production.
CREATE TABLE gallery_activity (
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  day TEXT NOT NULL CHECK (length(day) = 10 AND day = date(day)),
  opens INTEGER NOT NULL DEFAULT 0 CHECK (opens >= 0),
  downloads INTEGER NOT NULL DEFAULT 0 CHECK (downloads >= 0),
  originals INTEGER NOT NULL DEFAULT 0 CHECK (originals BETWEEN 0 AND downloads),
  bytes_served INTEGER NOT NULL DEFAULT 0 CHECK (bytes_served >= 0),
  PRIMARY KEY (event_id, day)
);
CREATE INDEX idx_gallery_activity_day ON gallery_activity(day);
