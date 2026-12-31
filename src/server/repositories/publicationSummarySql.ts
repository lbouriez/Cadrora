export const ORDINARY_IMPORT = `JOIN imports i ON i.id = p.import_id AND i.event_id = p.event_id AND i.replacement_photo_id IS NULL`;
export const READY_PHOTO = `p.state = 'published' OR (p.state = 'variants_ready' AND i.state = 'completed')`;

// Older releases let owners publish a ready chunk and cancel only the rest.
// A cancelled transfer stays closed. Only its already delivered photos qualify.
export const MANAGEABLE_PHOTO = `i.replacement_photo_id IS NULL AND (
  (i.state = 'completed' AND p.state IN ('variants_ready', 'published'))
  OR (i.state = 'cancelled' AND p.state = 'published')
)`;

// Used by the Worker and the local D1 cost rehearsal.
export const PUBLICATION_SUMMARY_SQL = `SELECT COUNT(*) AS total_photos,
                COALESCE(SUM(CASE WHEN ${READY_PHOTO} THEN 1 ELSE 0 END), 0) AS ready_photos,
                COALESCE(SUM(CASE WHEN p.state = 'published' THEN 1 ELSE 0 END), 0) AS published_photos,
                COALESCE(SUM(CASE WHEN face_state IN ('pending', 'indexing') THEN 1 ELSE 0 END), 0) AS indexing_photos,
                (SELECT CASE WHEN visibility != 'draft' AND offline_at IS NULL THEN updated_at ELSE NULL END FROM events WHERE id = ?1) AS published_at,
                (SELECT visibility FROM events WHERE id = ?1) AS visibility,
                (SELECT starts_at FROM events WHERE id = ?1) AS starts_at,
                (SELECT retention_days FROM events WHERE id = ?1) AS retention_days,
                (SELECT revision FROM events WHERE id = ?1) AS revision,
                (SELECT offline_at FROM events WHERE id = ?1) AS offline_at
           FROM photos p ${ORDINARY_IMPORT}
          WHERE p.event_id = ?1 AND p.state NOT IN ('deleting', 'deleted')
         HAVING EXISTS (SELECT 1 FROM events WHERE id = ?1 AND deleting_at IS NULL)`;
