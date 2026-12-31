/** A new installation starts at 1. Migration 062 also understands legacy generation 0. */
export function faceGenerationSql(eventId: '?1' | '?2' | 'photos.event_id' | 'p.event_id') {
  return `COALESCE((SELECT generation FROM face_generations WHERE event_id = ${eventId}),
    CASE WHEN ${eventId} = 'demo-ai-face-search' THEN 0 ELSE 1 END)`;
}

/**
 * A later lease can still own the same deterministic ID. Check current D1
 * ownership for immediate and deferred compensation, including old queued jobs.
 * A photo marked for deletion cannot resume and may need a second provider delete.
 */
export async function unclaimedVectorIds(db: D1Database, ids: string[]) {
  const claimed = await db.prepare(
    `SELECT f.vector_id FROM faces f JOIN photos p ON p.id = f.photo_id
      WHERE f.vector_id IN (SELECT value FROM json_each(?1))
        AND p.face_state <> 'deleting' AND p.state NOT IN ('deleting', 'deleted')`,
  ).bind(JSON.stringify(ids)).all<{ vector_id: string }>();
  const keep = new Set(claimed.results.map((row) => row.vector_id));
  return ids.filter((id) => !keep.has(id));
}
