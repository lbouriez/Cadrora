import { MAX_SERVICE_TARIFFS } from '../../shared/schemas/services';
import type { ServiceCopy } from '../../shared/schemas/services';
import { reconcileCatalog } from './useCatalogDraft';

type Tariff = NonNullable<ServiceCopy['fr']['tariffs']>[number];
type Pair = { fr: Tariff | undefined; en: Tariff | undefined };
type Packages = Map<string, Pair>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function packages(copy: ServiceCopy) {
  const result: Packages = new Map();
  const { fr, en } = copy;
  const length = Math.max(fr.tariffs?.length ?? 0, en.tariffs?.length ?? 0);
  for (let i = 0; i < length; i++) {
    const pair = { fr: fr.tariffs?.[i], en: en.tariffs?.[i] };
    // Temporary keys belong only to this draft and never enter a PATCH.
    result.set(pair.fr?.id ?? pair.en?.id ?? 'draft-' + i, pair);
  }
  return result;
}

function withoutId(row?: Tariff) {
  return row && { name: row.name, price: row.price, summary: row.summary };
}

function asNew(pair: Pair) {
  return { fr: withoutId(pair.fr), en: withoutId(pair.en) };
}

// Use the selected order for surviving packages. Insert additions from the
// other tab before their next surviving neighbour, or at the end.
function ordered(rows: Packages, preferred: Packages, other: Packages) {
  const keys = [...preferred.keys()].filter(key => rows.has(key));
  const extra = [...other.keys()].filter(key => rows.has(key));
  extra.forEach((key, i) => {
    if (preferred.has(key)) return;
    const next = extra.slice(i + 1).find(id => preferred.has(id));
    keys.splice(next ? keys.indexOf(next) : keys.length, 0, key);
  });
  return keys.map(key => rows.get(key)!);
}

function withPackages<T extends { copy: ServiceCopy }>(draft: T, pairs: Pair[], server: ServiceCopy): T {
  function language(key: keyof Pair) {
    // Historical copies may lack a translation at the end of one list.
    // Never slide a later translation into the empty slot after a move.
    const last = pairs.findLastIndex(pair => pair[key] !== undefined);
    const tariffs = pairs.slice(0, last + 1).map(pair => pair[key] ?? {
      id: pair.fr?.id ?? pair.en?.id, name: '', price: '', summary: '',
    });
    return { ...draft.copy[key], tariffs: tariffs.length || server[key].tariffs ? tariffs : undefined };
  }
  return { ...draft, copy: { fr: language('fr'), en: language('en') } };
}

/** A package has one position and identity across both lists. Reconcile its
 * translated fields independently, but apply moves and removals to the pair. */
export function reconcileServiceDraft<T extends { copy: ServiceCopy }>(saved: T, local: T, server: T) {
  const merged = reconcileCatalog(saved, local, server);
  const lists = (copy: ServiceCopy) => [copy.fr.tariffs, copy.en.tariffs];
  const baseLists = lists(saved.copy);
  if (same(baseLists, lists(local.copy)) || same(baseLists, lists(server.copy)) ||
    same(lists(local.copy), lists(server.copy))) return merged;

  const base = packages(saved.copy);
  const edit = packages(local.copy);
  const current = packages(server.copy);
  const conflicts = new Set(merged.conflicts.filter(key => !key.endsWith('.tariffs')));
  // A downgraded Worker can omit all IDs. Never match those rows by index or name.
  if ([...base.keys(), ...current.keys()].some(key => key.startsWith('draft-'))) {
    conflicts.add('tariffLegacy');
    return {
      fields: withPackages(merged.fields, [...edit.values()].map(asNew), server.copy),
      acceptServer: withPackages(merged.acceptServer, [...current.values()], server.copy),
      conflicts: [...conflicts],
    };
  }

  const keep: Packages = new Map();
  const accept: Packages = new Map();
  for (const key of new Set([...base.keys(), ...edit.keys(), ...current.keys()])) {
    const before = base.get(key);
    const mine = edit.get(key);
    const recent = current.get(key);
    if (!before) {
      const added = mine ?? recent!;
      keep.set(key, added);
      accept.set(key, added);
    } else if (mine && recent) {
      const pair = reconcileCatalog(before, mine, recent);
      keep.set(key, pair.fields);
      accept.set(key, pair.acceptServer);
      for (const path of pair.conflicts) conflicts.add('copy.' + path.split('.')[0] + '.tariffs');
    } else if (mine && !same(before, mine)) {
      // Only an explicit choice and a later save may create a replacement.
      conflicts.add('tariffRemoved');
      keep.set(key, asNew(mine));
    } else if (recent && !same(before, recent)) {
      conflicts.add('tariffEdited');
      accept.set(key, recent);
    }
  }

  const shared = (rows: Packages) => [...rows.keys()].filter(id => base.has(id) && edit.has(id) && current.has(id));
  const movedHere = !same(shared(edit), shared(base));
  const movedThere = !same(shared(current), shared(base));
  if (movedHere && movedThere && !same(shared(edit), shared(current))) conflicts.add('tariffOrder');
  if (Math.max(keep.size, accept.size) > MAX_SERVICE_TARIFFS) {
    conflicts.add('tariffLimit');
    for (const key of keep.keys()) if (!edit.has(key)) keep.delete(key);
    for (const key of accept.keys()) if (!current.has(key)) accept.delete(key);
  }
  return {
    fields: withPackages(merged.fields, movedHere ? ordered(keep, edit, current) : ordered(keep, current, edit), server.copy),
    acceptServer: withPackages(merged.acceptServer, movedHere && !movedThere
      ? ordered(accept, edit, current) : ordered(accept, current, edit), server.copy),
    conflicts: [...conflicts],
  };
}
