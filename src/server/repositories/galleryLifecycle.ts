import { DAY_MS, MAX_GALLERY_INSTANT } from '../../shared/galleryLifecycle';

/** Publication and guest choices must preserve the timestamp that owns an in-flight face scan. */
export function photoUpdatedAtSql(now: `?${number}`): string {
  return `CASE WHEN face_state = 'indexing' THEN updated_at ELSE ${now} END`;
}

/**
 * D1 equivalent of isGalleryAvailable. Apply BEFORE pagination and inside write
 * guards. The bound Worker time and the start instant both use epoch milliseconds.
 * ROUND removes SQLite's fractional-day floating-point error at the millisecond.
 */
export function galleryOpenSql(alias: 'events' | 'e', nowMs: `?${number}`): string {
  return `${alias}.visibility IN ('published', 'unlisted')
    AND ${alias}.offline_at IS NULL AND ${alias}.deleting_at IS NULL
    AND ${galleryWindowSql(alias, nowMs)}`;
}

export function galleryWindowSql(alias: 'events' | 'e', nowMs: `?${number}`): string {
  const start = `${alias}.starts_at`;
  // Existing rows can carry all ISO offsets through ±23:59. SQLite only
  // accepts offsets up to ±14:59 on a timestamp, so apply the inverse as a
  // time modifier. Truncate fractions to milliseconds just like Date.parse.
  const suffix = `CASE WHEN substr(${start}, -1) = 'Z' THEN 1 ELSE 6 END`;
  const wall = `substr(${start}, 1, length(${start}) - ${suffix})`;
  const modifier = `CASE
    WHEN substr(${start}, -1) = 'Z' THEN '+00:00'
    WHEN substr(${start}, -6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND substr(${start}, -5, 2) < '24'
    THEN CASE substr(${start}, -6, 1) WHEN '+' THEN '-' ELSE '+' END || substr(${start}, -5)
    END`;
  const instant = `julianday(substr(${wall}, 1, 23), ${modifier})`;
  return `(${alias}.retention_days IS NULL OR (
      typeof(${alias}.retention_days) = 'integer' AND ${alias}.retention_days > 0
      AND (length(${wall}) = 19 OR (substr(${start}, 20, 1) = '.'
        AND length(${wall}) > 20 AND substr(${wall}, 21) NOT GLOB '*[^0-9]*'))
      AND ROUND((${instant} - 2440587.5) * ${DAY_MS}) + ${alias}.retention_days * ${DAY_MS}
        BETWEEN ${nowMs} + 1 AND ${MAX_GALLERY_INSTANT}
    ))`;
}
