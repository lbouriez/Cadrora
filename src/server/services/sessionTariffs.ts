import { ApiException } from '../../shared/errors/ApiError';
import { ServiceCopySchema, ServiceTariffIdsSchema } from '../../shared/schemas/services';
import type { ServiceCopy } from '../../shared/schemas/services';

const languages = ['fr', 'en'] as const;
function count(copy: ServiceCopy) {
  return Math.max(copy.fr.tariffs?.length ?? 0, copy.en.tariffs?.length ?? 0);
}

export function readServiceCopy(json: string | null, keys?: string | null): ServiceCopy | null {
  if (!json) return null;
  const copy: ServiceCopy = ServiceCopySchema.parse(JSON.parse(json) as unknown);
  if (!keys) return copy;
  const { ids } = ServiceTariffIdsSchema.parse(JSON.parse(keys) as unknown);
  if (ids.length !== count(copy)) return copy;
  for (const language of languages) {
    copy[language].tariffs?.forEach((tariff, index) => { tariff.id = ids[index]; });
  }
  return copy;
}

function invalidPair(): never {
  throw new ApiException('INVALID_REQUEST', 'errors.invalidRequest', 400);
}

/** A surviving ID must belong to this session and accompany both translations.
 * An omitted translation keeps its own IDs, so a unilateral reorder is rejected.
 * No caller can supply an ID for a new or previously removed package. */
export function writeServiceCopy(original: ServiceCopy | null, merged: ServiceCopy, changedLists: boolean) {
  const existing = new Set(languages.flatMap(language => original?.[language].tariffs?.map(row => row.id) ?? []));
  const ids = new Set<string>();
  if (changedLists) {
    for (let index = 0; index < count(merged); index++) {
      const fr = merged.fr.tariffs?.[index];
      const en = merged.en.tariffs?.[index];
      if (fr && en && fr.id !== en.id) invalidPair();
      const id = fr?.id ?? en?.id;
      if (id && (!existing.has(id) || ids.has(id))) invalidPair();
      ids.add(id ?? crypto.randomUUID().replaceAll('-', ''));
    }
  }
  for (const language of languages) {
    merged[language].tariffs?.forEach(tariff => { delete tariff.id; });
  }
  return {
    copy_json: JSON.stringify(ServiceCopySchema.parse(merged)),
    // A write marker distinguishes an intentional rename with unchanged IDs
    // from a copy-only update by a Worker unaware of these IDs.
    tariff_ids: !changedLists ? undefined : ids.size
      ? JSON.stringify(ServiceTariffIdsSchema.parse({ ids: [...ids], write: crypto.randomUUID() })) : null,
  };
}
