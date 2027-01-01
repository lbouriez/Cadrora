import type { Context } from 'hono';

import { activityDays, GalleryStatisticsSchema } from '../../shared/schemas/galleryStatistics';
import type { AppEnv } from '../types';
import { ORDINARY_GALLERY_PHOTO } from './publicationRepository';

export function activityCutoff(now: Date) {
  return new Date(now.getTime() - (activityDays - 1) * 86_400_000).toISOString().slice(0, 10);
}

type Delivery = { bytes: number; original: boolean };

/** Record only issued metadata responses and attachment starts. An outage in
 * this optional write must never change the delivery or delay the R2 stream. */
export function recordGalleryActivity(context: Context<AppEnv>, eventId: string, file?: Delivery) {
  if (context.req.method !== 'GET' || context.get('auth')?.admin) return;
  // Intermediaries can combine repeated fields. Honor any opt-out in the list.
  const hasSignal = (name: string, signal: string) =>
    context.req.header(name)?.split(',').some(value => value.trim().toLowerCase() === signal);
  if (hasSignal('DNT', '1') || hasSignal('Sec-GPC', '1') || hasSignal('Sec-Fetch-Site', 'cross-site')
    || [context.req.header('Purpose'), context.req.header('Sec-Purpose')].some(purpose => purpose?.toLowerCase().includes('prefetch'))) return;
  const db = context.env?.DB;
  if (!db) return;
  const day = new Date().toISOString().slice(0, 10);
  const save = async () => {
    try {
      await db.prepare(`INSERT INTO gallery_activity (event_id, day, opens, downloads, originals, bytes_served)
        SELECT id, ?2, ?3, ?4, ?5, ?6 FROM events WHERE id = ?1 AND deleting_at IS NULL
        ON CONFLICT(event_id, day) DO UPDATE SET
          opens = opens + excluded.opens, downloads = downloads + excluded.downloads,
          originals = originals + excluded.originals, bytes_served = bytes_served + excluded.bytes_served`)
        .bind(eventId, day, file ? 0 : 1, file ? 1 : 0, file?.original ? 1 : 0, file?.bytes ?? 0).run();
    } catch { console.warn('gallery_statistics_unavailable'); }
  };
  const pending = save();
  try { context.executionCtx.waitUntil(pending); } catch { /* Local Hono requests can lack an execution context. */ }
}

interface Snapshot {
  id: string; title: string; slug: string; access: 'public' | 'protected';
  published: number; favorites: number; retouch: number; enabled: number;
  quota: number | null; submittedAt: string | null; version: number;
}

export async function galleryStatistics(db: D1Database, eventId: string, now = new Date()) {
  const asOf = now.toISOString();
  const [snapshot, activity] = await db.batch([
    db.prepare(`SELECT e.id, e.title, e.slug, e.access, e.retouch_selection_enabled AS enabled,
      e.selection_quota AS quota, e.selection_submitted_at AS submittedAt, e.selection_version AS version,
      count(p.id) AS published, count(*) FILTER (WHERE p.liked = 1) AS favorites,
      count(*) FILTER (WHERE p.selected_for_retouch = 1) AS retouch
      FROM events e LEFT JOIN photos p ON p.event_id = e.id AND p.state = 'published' AND ${ORDINARY_GALLERY_PHOTO}
      WHERE e.id = ? AND e.deleting_at IS NULL GROUP BY e.id`).bind(eventId),
    db.prepare(`SELECT day, opens, downloads, originals, bytes_served AS bytes FROM gallery_activity
      WHERE event_id = ? AND day BETWEEN ? AND ? ORDER BY day LIMIT ?`)
      .bind(eventId, activityCutoff(now), asOf.slice(0, 10), activityDays),
  ]);
  const row = snapshot?.results[0] as Snapshot | undefined;
  if (!row) return null;
  return GalleryStatisticsSchema.parse({
    id: row.id, title: row.title, slug: row.slug, published: row.published, asOf,
    selection: row.access === 'protected' ? {
      enabled: row.enabled === 1, favorites: row.favorites, retouch: row.retouch,
      quota: row.quota, submittedAt: row.submittedAt, version: row.version,
    } : null,
    days: activity?.results,
  });
}
