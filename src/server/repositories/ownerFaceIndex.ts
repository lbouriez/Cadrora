import { galleryDeadline, isGalleryExpired } from '../../shared/galleryLifecycle';
import type { Event } from '../../shared/schemas';
import type { AdminFaceIndex } from '../../shared/schemas/face';
import { FACE_MODEL_ID } from '../../shared/schemas/face';
import { optionalRead } from '../http/optionalRead';
import { faceSearchProvider } from '../services/faceCapability';
import { faceGenerationSql } from './faceGeneration';
import { MANAGEABLE_PHOTO } from './publicationSummarySql';

const eligible = `FROM photos p JOIN imports i ON i.id = p.import_id AND i.event_id = p.event_id
  WHERE p.event_id = ?1 AND ${MANAGEABLE_PHOTO}`;

interface Counts {
  total: number;
  scanned: number;
  busy: number;
}

interface References {
  stored: number;
  published: number;
  expires_at: string | null;
  generation: number;
}

export async function ownerFaceIndex(env: CloudflareBindings, event: Event, now: string): Promise<AdminFaceIndex> {
  const db = env.DB;
  const stale = new Date(Date.parse(now) - 15 * 60_000).toISOString();
  const [counts, references, job, provider] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS total,
         COUNT(*) FILTER (WHERE p.face_state = 'ready') AS scanned,
         COUNT(*) FILTER (WHERE p.face_state = 'indexing' AND p.updated_at >= ?2) AS busy
       ${eligible}`).bind(event.id, stale).first<Counts>(),
    db.prepare(`SELECT COUNT(*) AS stored,
         COUNT(*) FILTER (WHERE p.state = 'published' AND p.face_state = 'ready'
            AND f.model_id = ?2 AND (julianday(f.expires_at) > julianday(?3)
              OR (f.event_id = 'demo-ai-face-search' AND f.expires_at IS NULL))) AS published,
         MIN(f.expires_at) AS expires_at,
         ${faceGenerationSql('?1')} AS generation
       FROM faces f JOIN photos p ON f.photo_id = p.id AND p.event_id = f.event_id
       JOIN face_partitions fp ON fp.id = f.partition_id AND fp.event_id = f.event_id
       WHERE f.event_id = ?1`).bind(event.id, FACE_MODEL_ID, now).first<References>(),
    db.prepare(`SELECT state FROM maintenance_jobs WHERE kind = 'purge_event_faces'
        AND json_extract(payload_json, '$.eventId') = ?1
        ORDER BY created_at DESC, rowid DESC LIMIT 1`).bind(event.id).first<{ state: AdminFaceIndex['purge'] }>(),
    event.faceSearchEnabled ? optionalRead(() => faceSearchProvider(env)) : null,
  ]);
  if (!counts || !references) throw new Error('FACE_PROGRESS_UNAVAILABLE');
  const expiresAt = references.expires_at;
  const deadline = galleryDeadline(event);
  const expired = isGalleryExpired(event, Date.parse(now)) || Boolean(expiresAt && Date.parse(expiresAt) <= Date.parse(now));
  // Existing references keep their expiry. No addition can inherit it beyond the new gallery deadline.
  const shorterWindow = deadline !== null && expiresAt && Date.parse(expiresAt) > deadline;
  const source = event.id === 'demo-ai-face-search' ? 'demo' : 'import';
  const purge = job?.state ?? 'idle';
  const waiting = counts.total > counts.scanned;
  const state = !event.faceSearchEnabled ? 'disabled'
    : !provider?.available ? 'unavailable'
    : expired ? 'expired'
    : counts.busy ? 'indexing'
    : waiting || !counts.total ? 'pending'
    : references.published && !provider.populated ? 'indexing'
    : !references.stored ? 'empty'
    : references.published ? 'ready' : 'unpublished';
  const candidates = source === 'import' && state === 'pending' && waiting && !shorterWindow && !['pending', 'running'].includes(purge)
    ? await db.prepare(`SELECT p.id, p.revision ${eligible} AND p.face_state NOT IN ('ready', 'deleting')
        AND (p.face_state <> 'indexing' OR p.updated_at < ?2) ORDER BY p.id LIMIT 12`)
      .bind(event.id, stale).all<AdminFaceIndex['candidates'][number]>()
    : null;
  return {
    state, source, purge, total: counts.total, scanned: counts.scanned,
    storedFaces: references.stored, publishedFaces: references.published,
    generation: references.generation, expiresAt, candidates: candidates?.results ?? [],
  };
}

export async function preparedFacePhoto(db: D1Database, eventId: string, photoId: string) {
  return db.prepare(`SELECT v.storage_key, v.content_type FROM photo_variants v
    JOIN photos p ON p.id = v.photo_id JOIN imports i ON i.id = p.import_id AND i.event_id = p.event_id
    JOIN events e ON e.id = p.event_id
    WHERE p.event_id = ?1 AND p.id = ?2 AND v.variant = 'medium'
      AND p.face_state <> 'deleting' AND ${MANAGEABLE_PHOTO}
      AND e.deleting_at IS NULL AND e.face_search_enabled = 1`)
    .bind(eventId, photoId).first<{ storage_key: string; content_type: string }>();
}
