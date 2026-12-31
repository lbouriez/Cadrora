import { ApiException } from '../../shared/errors/ApiError';

/** An older tab sends a full snapshot without any way to prove its freshness. */
export function checkCatalogRevision(body: unknown) {
  if (body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length && !('expectedRevision' in body)) {
    throw new ApiException('CATALOG_REVISION_REQUIRED', 'errors.invalidRequest', 409);
  }
}

export function catalogConflict(): never {
  throw new ApiException('CATALOG_REVISION_CONFLICT', 'errors.invalidRequest', 409);
}

interface CatalogColumns {
  slug?: string | undefined;
  category_id?: string | undefined;
  copy_json?: string | null | undefined;
  tariff_ids?: string | null | undefined;
  sort_order?: number | undefined;
  published?: boolean | undefined;
  cover_photo_id?: string | null | undefined;
  enabled?: boolean | undefined;
  show_on_home?: boolean | undefined;
  booking_url?: string | null | undefined;
  photo_alignment?: string | undefined;
  mobile_photo_alignment?: string | null | undefined;
  mobile_photo_focus?: string | null | undefined;
}

/** Only route-defined column names enter SQL. Explicit null clears a setting and omission leaves it alone. */
export function catalogUpdate(db: D1Database, table: 'portfolio_collections' | 'site_services',
  id: string, revision: number, columns: CatalogColumns) {
  const set = ['updated_at = ?'];
  const values: (string | number | null)[] = [new Date().toISOString()];
  for (const column of Object.keys(columns) as (keyof CatalogColumns)[]) {
    const value = columns[column];
    if (value === undefined) continue;
    set.push(column + ' = ?');
    values.push(typeof value === 'boolean' ? Number(value) : value);
  }
  const where = ['id = ?', 'edit_revision = ?'];
  values.push(id, revision);
  // A photo can disappear between the read and the write, even while the collection is still a draft.
  if (columns.published || columns.cover_photo_id) {
    where.push(`EXISTS (SELECT 1 FROM portfolio_photos WHERE collection_id = portfolio_collections.id
      AND state = 'published' AND (? IS NULL OR id = ?))`);
    values.push(columns.cover_photo_id ?? null, columns.cover_photo_id ?? null);
  }
  return db.prepare(`UPDATE ${table} SET ${set.join(', ')} WHERE ${where.join(' AND ')}`).bind(...values);
}
