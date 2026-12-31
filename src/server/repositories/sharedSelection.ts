import { ApiException } from '../../shared/errors/ApiError';
import { MAX_SELECTION, SharedSelectionSchema, type AdminSelectionUpdate, type SelectionUpdate, type SharedSelection } from '../../shared/schemas/selection';
import { galleryOpenSql, photoUpdatedAtSql } from './galleryLifecycle';
import { ORDINARY_GALLERY_PHOTO } from './publicationRepository';
import { ORDINARY_IMPORT } from './publicationSummarySql';

interface SelectionRow {
  event_revision: number;
  selection_revision: number;
  version: number;
  quota: number | null;
  capacity: number | null;
  submitted_at: string | null;
  reopened_at: string | null;
  items_json: string;
}

function changed(): never {
  throw new ApiException('SELECTION_CHANGED', 'errors.invalidRequest', 409);
}

// This guard is repeated in the D1 write so changing a password, taking a
// gallery offline, or reaching its deadline also fences an in-flight edit.
function guestAccess(version: `?${number}`, clock: `?${number}`) {
  return `e.access = 'protected' AND e.retouch_selection_enabled = 1 AND e.selection_quota IS NOT NULL
    AND ${galleryOpenSql('e', clock)} AND EXISTS (
      SELECT 1 FROM event_credentials c WHERE c.event_id = e.id AND c.access_version = ${version}
    )`;
}

// Use the mosaic's publication rules, independent of how many pages a guest
// has loaded. No supported quota needs a scan past MAX_SELECTION photos.
const eligible = `FROM photos p ${ORDINARY_IMPORT} WHERE p.event_id = ?1 AND p.state = 'published'`;
const capacity = `SELECT COUNT(*) FROM (SELECT 1 ${eligible} LIMIT ${MAX_SELECTION})`;
const chosen = `${eligible} AND p.selected_for_retouch = 1`;
const selectedCount = `SELECT COUNT(*) ${chosen}`;

// Capture names and photo revisions at submission, before any later retouch
// can replace a file. Keep ordering deterministic across computers.
const selectionJson = `SELECT json_group_array(json_object(
    'id', id, 'filename', filename, 'revision', revision, 'note', selection_note))
  FROM (SELECT p.id, p.filename, p.revision, p.selection_note ${chosen}
    ORDER BY p.sort_key, p.id)`;

export class D1SharedSelection {
  constructor(private readonly db: D1Database) {}

  async read(eventId: string, accessVersion?: number, historicalVersion?: number): Promise<SharedSelection> {
    const guest = accessVersion !== undefined;
    if (guest && historicalVersion !== undefined) changed();
    const historical = historicalVersion !== undefined;
    const query = this.db.prepare(
      `SELECT e.revision AS event_revision, e.selection_revision,
        ${historical ? 's.version' : 'e.selection_version'} AS version,
        ${historical ? 's.quota' : 'e.selection_quota'} AS quota,
        ${historical ? 'NULL' : `CASE WHEN e.selection_submitted_at IS NULL THEN (${capacity}) END`} AS capacity,
        ${historical ? 's.submitted_at' : 'e.selection_submitted_at'} AS submitted_at,
        s.reopened_at,
        ${historical ? 's.items_json' : `CASE
          WHEN e.selection_quota IS NULL THEN '[]'
          WHEN e.selection_submitted_at IS NOT NULL THEN s.items_json
          ELSE (${selectionJson}) END`} AS items_json
      FROM events e ${historical ? 'JOIN' : 'LEFT JOIN'} selection_submissions s ON s.event_id = e.id
        AND s.version = ${historical ? '?2' : 'e.selection_version'}
      WHERE e.id = ?1 AND e.access = 'protected' AND e.deleting_at IS NULL
        ${guest ? 'AND ' + guestAccess('?2', '?3') : ''}`,
    );
    const row = await (guest ? query.bind(eventId, accessVersion, Date.now())
      : historical ? query.bind(eventId, historicalVersion) : query.bind(eventId)).first<SelectionRow>();
    if (!row) throw new ApiException('EVENT_NOT_FOUND', 'errors.eventNotFound', 404);
    return SharedSelectionSchema.parse({
      revision: row.selection_revision, eventRevision: row.event_revision, quota: row.quota,
      ...(row.capacity !== null ? { capacity: row.capacity } : {}),
      version: row.version, submittedAt: row.submitted_at, reopenedAt: row.reopened_at,
      photos: JSON.parse(row.items_json) as unknown,
    });
  }

  async guestUpdate(eventId: string, accessVersion: number, data: SelectionUpdate): Promise<SharedSelection> {
    const now = Date.now();
    const iso = new Date(now).toISOString();
    const condition = `e.id = ?1 AND e.selection_revision = ?2 AND e.revision = ?3
      AND e.selection_submitted_at IS NULL AND ${guestAccess('?4', '?5')}`;
    const input = [eventId, data.revision, data.eventRevision, accessVersion, now];
    const statements: D1PreparedStatement[] = [];
    if (data.action === 'submit') {
      statements.push(
        this.db.prepare(`UPDATE events AS e SET selection_revision = selection_revision + 1,
          selection_version = selection_version + 1, selection_submitted_at = ?6
          WHERE ${condition} AND e.selection_quota = (${selectedCount})`).bind(...input, iso),
        this.db.prepare(`INSERT INTO selection_submissions(event_id, version, quota, submitted_at, items_json)
          SELECT id, selection_version, selection_quota, selection_submitted_at, (${selectionJson})
          FROM events WHERE id = ?1 AND changes() = 1`).bind(eventId),
      );
    } else {
      const note = data.action === 'note';
      // An actual change of membership starts or ends a note's lifetime.
      // Old open-mode removals may have left a note on an unselected photo.
      const fields = note ? 'selection_note = ?6' : "selected_for_retouch = ?6, selection_note = ''";
      const guard = note ? 'selected_for_retouch = 1' : `selected_for_retouch != ?6 AND
        (?6 = 0 OR (${selectedCount}) < e.selection_quota)`;
      statements.push(
        this.db.prepare(`UPDATE photos AS p SET ${fields}, updated_at = ${photoUpdatedAtSql('?8')}
          WHERE id = ?7 AND event_id = ?1 AND state = 'published' AND ${ORDINARY_GALLERY_PHOTO}
            AND EXISTS (SELECT 1 FROM events e WHERE ${condition} AND ${guard})`)
          .bind(...input, note ? data.note : Number(data.selected), data.photoId, iso),
        this.db.prepare(`UPDATE events SET selection_revision = selection_revision + 1
          WHERE id = ?1 AND changes() = 1`).bind(eventId),
      );
    }
    await this.commit(statements);
    return this.read(eventId, accessVersion);
  }

  async ownerUpdate(eventId: string, data: AdminSelectionUpdate): Promise<SharedSelection> {
    const now = new Date().toISOString();
    const input = [eventId, data.revision, data.eventRevision];
    const guard = `id = ?1 AND selection_revision = ?2 AND revision = ?3 AND access = 'protected' AND deleting_at IS NULL`;
    if (data.action === 'configure') {
      // Preserve existing choices. A smaller quota cannot silently drop photos.
      const result = await this.db.prepare(`UPDATE events SET selection_quota = ?4,
        selection_revision = selection_revision + 1, revision = revision + 1, updated_at = ?5
        WHERE ${guard} AND selection_submitted_at IS NULL
          AND (?4 IS NULL OR (retouch_selection_enabled = 1 AND (${selectedCount}) <= ?4))`)
        .bind(...input, data.quota, now).run();
      if (result.meta.changes !== 1) changed();
    } else {
      await this.commit([
        this.db.prepare(`UPDATE events SET selection_submitted_at = NULL, selection_revision = selection_revision + 1
          WHERE ${guard} AND selection_submitted_at IS NOT NULL`).bind(...input),
        this.db.prepare(`UPDATE selection_submissions SET reopened_at = ?2 WHERE event_id = ?1
          AND version = (SELECT selection_version FROM events WHERE id = ?1) AND changes() = 1`).bind(eventId, now),
      ]);
    }
    return this.read(eventId);
  }

  private async commit(statements: D1PreparedStatement[]) {
    const results = await this.db.batch(statements);
    if (results.length !== statements.length || results.some((result) => result.meta.changes !== 1)) changed();
  }
}
