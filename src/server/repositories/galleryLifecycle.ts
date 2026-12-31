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
  // ISO can include more than three fractional digits. Date.parse truncates
  // these digits while SQLite would round up, possibly leaving a 1 ms gap.
  const instant = `CASE WHEN substr(${start}, 20, 1) = '.' AND substr(${start}, 24, 1) GLOB '[0-9]'
    THEN substr(${start}, 1, 23) || CASE WHEN substr(${start}, -1) = 'Z' THEN 'Z' ELSE substr(${start}, -6) END
    ELSE ${start} END`;
  return `(${alias}.retention_days IS NULL OR (
      typeof(${alias}.retention_days) = 'integer' AND ${alias}.retention_days > 0
      AND ROUND((julianday(${instant}) - 2440587.5) * ${DAY_MS}) + ${alias}.retention_days * ${DAY_MS}
        BETWEEN ${nowMs} + 1 AND ${MAX_GALLERY_INSTANT}
    ))`;
}
