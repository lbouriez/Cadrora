import { apiFetch } from '../apiFetch';
import { useEffect } from 'react';

import { ApiErrorSchema } from '../../shared/schemas';
import { useAdminDraft } from './useAdminDraft';

export class CatalogRevisionConflict extends Error {}

export async function catalogJson<T>(url: string, schema: { parse(value: unknown): T }, init?: RequestInit): Promise<T> {
  const response = await apiFetch(url, { credentials: 'same-origin', ...init });
  if (!response.ok) {
    const error = ApiErrorSchema.safeParse(await response.json().catch(() => null));
    if (response.status === 409 && error.success && error.data.code === 'CATALOG_REVISION_CONFLICT') {
      throw new CatalogRevisionConflict();
    }
    throw new Error(error.success ? error.data.code : `Catalog request returned ${response.status}`);
  }
  return schema.parse(await response.json());
}

const same = (left: unknown, right: unknown) => Object.is(left, right) || JSON.stringify(left) === JSON.stringify(right);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Compare individual localized fields. A catalog with stable row IDs can reconcile its lists separately. */
export function reconcileCatalog<T extends object>(saved: T, local: T, server: T) {
  const conflicts: string[] = [];
  function merge(base: unknown, edit: unknown, current: unknown, path: string): { fields: unknown; acceptServer: unknown } {
    if (same(base, edit) || same(edit, current)) return { fields: current, acceptServer: current };
    if (record(base) && record(edit) && record(current)) {
      const fields = { ...current };
      const acceptServer = { ...current };
      for (const key of Object.keys(edit)) {
        const merged = merge(base[key], edit[key], current[key], path ? path + '.' + key : key);
        fields[key] = merged.fields;
        acceptServer[key] = merged.acceptServer;
      }
      return { fields, acceptServer };
    }
    const conflict = !same(base, current);
    if (conflict) conflicts.push(path);
    return { fields: edit, acceptServer: conflict ? current : edit };
  }
  // Both alternatives are assembled from matching paths in the same editor's three snapshots.
  const { fields, acceptServer } = merge(saved, local, server, '');
  return { fields: fields as T, acceptServer: acceptServer as T, conflicts };
}

/** Diff normalized editor fields only. Explicit null and empty string are meaningful changes. */
export function catalogChanges(base: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  for (const key of Object.keys(next)) {
    const before = base[key];
    const after = next[key];
    if (same(before, after)) continue;
    if (record(before) && record(after)) {
      const nested = catalogChanges(before, after);
      if (Object.keys(nested).length) changes[key] = nested;
    } else changes[key] = after;
  }
  return changes;
}

export function useCatalogDraft<R, T extends object>(key: string, current: R, fieldsOf: (row: R) => T,
  readOnly: boolean, busy: boolean, available: (fields: T, row: R) => T = fields => fields,
  reconcile: (saved: T, local: T, server: T) => ReturnType<typeof reconcileCatalog<T>> = reconcileCatalog) {
  const latest = fieldsOf(current);
  const draft = useAdminDraft(key, latest, !readOnly);
  const local = available(draft.value, current);
  const { fields, conflicts, acceptServer } = reconcile(draft.saved, local, latest);
  const conflict = conflicts.length > 0;
  const dirty = !readOnly && !same(fields, latest);
  // Adopt a new baseline only after a clean merge. In particular, retire a deleted
  // cover and publication choice before a later upload can make them available again.
  useEffect(() => {
    if (readOnly || busy || !draft.isCurrent()) return;
    if (conflict) {
      if (!same(draft.value, local)) draft.rebase(draft.saved, local);
    } else if (!same(draft.saved, latest) || !same(draft.value, fields)) draft.rebase(latest, fields);
  }, [readOnly, busy, conflict, draft, latest, fields, local]);

  const change = (patch: Partial<T>) => {
    if (!readOnly && !busy && !conflict && draft.isCurrent()) draft.rebase(latest, { ...fields, ...patch });
  };
  const resolve = (keepLocal: boolean) => draft.rebase(latest, keepLocal ? fields : acceptServer);

  async function save(write: (row: R, value: T) => Promise<R>, read?: () => Promise<R>) {
    if (readOnly || busy || conflict || !draft.isCurrent()) return false;
    let row = current;
    let value = fields;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await write(row, value);
        if (!draft.isCurrent()) return false;
        const confirmed = fieldsOf(result);
        draft.rebase(confirmed, confirmed);
        return true;
      } catch (error) {
        if (!(error instanceof CatalogRevisionConflict) || !read) throw error;
        if (!draft.isCurrent()) return false;
        row = await read();
        if (!draft.isCurrent()) return false;
        const merged = reconcile(latest, available(fields, row), fieldsOf(row));
        // The read updates the query cache, so both conflict choices use that exact version.
        if (merged.conflicts.length) return false;
        if (attempt > 0) throw error;
        value = merged.fields;
      }
    }
    return false;
  }
  return { fields, change, dirty, conflicts, conflict, resolve, save, isCurrent: draft.isCurrent,
    clear: () => draft.rebase(latest, latest) };
}
