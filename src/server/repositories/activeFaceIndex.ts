import { FACE_MODEL_ID } from '../../shared/schemas/face';

/** Only the intentionally synthetic demonstration index has no expiration. */
export function activeFaceSql(now: '?' | '?2') {
  return `p.state = 'published' AND p.face_state = 'ready'
    AND f.event_id = p.event_id AND f.model_id = '${FACE_MODEL_ID}'
    AND ((f.event_id = 'demo-ai-face-search' AND f.expires_at IS NULL)
      OR julianday(f.expires_at) > julianday(${now}))`;
}

export async function activeFaceIndex(db: D1Database, eventId: string, now: string) {
  return db.prepare(
    `SELECT fp.generation, MAX(f.expires_at) AS expires_at
       FROM face_partitions fp JOIN faces f ON f.partition_id = fp.id AND f.event_id = fp.event_id
       JOIN photos p ON p.id = f.photo_id
      WHERE fp.event_id = ?1 AND fp.face_count > 0 AND ${activeFaceSql('?2')}
      GROUP BY fp.generation ORDER BY fp.generation DESC LIMIT 1`,
  ).bind(eventId, now).first<{ generation: number; expires_at: string | null }>();
}
