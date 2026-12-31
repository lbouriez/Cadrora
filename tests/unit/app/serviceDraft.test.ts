import { describe, expect, it } from 'vitest';

import { reconcileServiceDraft } from '../../../src/app/admin/reconcileServiceDraft';
import { catalogChanges } from '../../../src/app/admin/useCatalogDraft';
import { ServiceCardUpdateSchema } from '../../../src/shared/schemas';
import type { Language, ServiceCopy } from '../../../src/shared/schemas';

const id = (n: number) => n.toString(16).padStart(32, '0');
function draft(...order: number[]) {
  const language = (locale: Language) => ({
    title: locale, shortDescription: locale, description: locale, points: [],
    tariffs: order.map(n => ({
      ...(n > 0 ? { id: id(n) } : {}), name: locale + n, price: '250', summary: 'Details',
    })),
  });
  const copy: ServiceCopy = { fr: language('fr'), en: language('en') };
  return { copy, bookingUrl: '', enabled: true };
}

type Draft = ReturnType<typeof draft>;
const row = (value: Draft, language: Language, index = 0) => value.copy[language].tariffs![index]!;
function verify(result: Draft, current: Draft, ...order: number[]) {
  const changes = catalogChanges(current, result);
  if (Object.keys(changes).length) ServiceCardUpdateSchema.parse({ expectedRevision: 2, ...changes });
  for (const language of ['fr', 'en'] as const) {
    const ids = result.copy[language].tariffs!.map(item => item.id);
    expect(ids).toEqual(order.map(n => n > 0 ? id(n) : undefined));
    expect(ids.filter(Boolean)).toEqual([...new Set(ids.filter(Boolean))]);
    for (const key of ids) if (key) expect(current.copy[language].tariffs!.some(item => item.id === key)).toBe(true);
  }
}

describe.each(['fr', 'en'] as const)('concurrent package edits in %s', language => {
  const other = language === 'fr' ? 'en' : 'fr';

  it.each([true, false])('combines a move and a rename in either direction (local move %s)', moveHere => {
    const base = draft(1, 2);
    const moved = draft(2, 1);
    const renamed = draft(1, 2);
    row(renamed, language).name = 'Mini';
    row(moved, other, 1).summary = 'Updated';
    const server = moveHere ? renamed : moved;
    const result = reconcileServiceDraft(base, moveHere ? moved : renamed, server);
    expect(result.conflicts).toEqual([]);
    verify(result.fields, server, 2, 1);
    expect(row(result.fields, language, 1).name).toBe('Mini');
    expect(row(result.fields, other, 1).summary).toBe('Updated');
  });

  it('resolves only the overlapping field, even after a move, with no change to other packages', () => {
    const local = draft(1, 2);
    const server = draft(2, 1);
    row(local, language).name = 'Local';
    row(local, language).price = '300';
    local.bookingUrl = 'https://example.test/book';
    row(server, language, 1).name = 'Remote';
    row(server, language, 1).summary = 'New summary';
    server.enabled = false;
    const result = reconcileServiceDraft(draft(1, 2), local, server);
    expect(result.conflicts).toEqual(['copy.' + language + '.tariffs']);
    for (const choice of [result.fields, result.acceptServer]) {
      verify(choice, server, 2, 1);
      expect(row(choice, language, 1)).toMatchObject({
        name: choice === result.fields ? 'Local' : 'Remote', price: '300', summary: 'New summary',
      });
      expect(choice).toMatchObject({ enabled: false, bookingUrl: local.bookingUrl });
    }
  });

  it('preserves unrelated removals, both additions, translations and the order of survivors', () => {
    const local = draft(1, 0, 3, 4);
    const server = draft(5, 3, 2, 1);
    row(local, language, 2).name = 'Edited';
    const result = reconcileServiceDraft(draft(1, 2, 3, 4), local, server);
    expect(result.conflicts).toEqual([]);
    verify(result.fields, server, 5, 0, 3, 1);
    expect(row(result.fields, language, 2).name).toBe('Edited');
    expect(row(result.fields, other, 2).name).toBe(other + '3');
    expect(row(result.fields, language, 1).name).toBe(language + '0');
  });

  it('never restores a retired ID or attaches a rename to a new package of the same name', () => {
    const local = draft(1, 2);
    row(local, language).name = 'Renamed';
    const server = draft(3, 2);
    row(server, language).name = language + '1';
    const result = reconcileServiceDraft(draft(1, 2), local, server);
    expect(result.conflicts).toEqual(['tariffRemoved']);
    verify(result.acceptServer, server, 3, 2);
    verify(result.fields, server, 3, 0, 2);
    expect(row(result.fields, language, 0)).toEqual(row(server, language));
    expect(row(result.fields, language, 1).name).toBe('Renamed');
    expect(row(result.fields, other, 1).name).toBe(other + '1');
    expect(row(local, language).id).toBe(id(1));
  });

  it('asks before discarding the other tab’s edit with a local removal', () => {
    const server = draft(2, 1, 3);
    row(server, language, 1).price = '350';
    const result = reconcileServiceDraft(draft(1, 2), draft(2), server);
    expect(result.conflicts).toEqual(['tariffEdited']);
    verify(result.fields, server, 2, 3);
    verify(result.acceptServer, server, 2, 1, 3);
    expect(row(result.acceptServer, language, 1).price).toBe('350');
  });

  it('requires a choice for conflicting orders and keeps both translations of a separate change', () => {
    const local = draft(2, 1, 3);
    const server = draft(3, 1, 2);
    row(local, language, 0).price = '400';
    row(server, other, 2).name = 'Special';
    const result = reconcileServiceDraft(draft(1, 2, 3), local, server);
    expect(result.conflicts).toEqual(['tariffOrder']);
    verify(result.fields, server, 2, 1, 3);
    verify(result.acceptServer, server, 3, 1, 2);
    for (const choice of [result.fields, result.acceptServer]) {
      expect(choice.copy[language].tariffs!.find(item => item.id === id(2))?.price).toBe('400');
      expect(choice.copy[other].tariffs!.find(item => item.id === id(2))?.name).toBe('Special');
    }
  });

  it('offers two valid lists when both editors used the last slot', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7];
    const local = draft(...ids, 0);
    row(local, language).summary = 'Kept';
    const server = draft(...ids, 8);
    const result = reconcileServiceDraft(draft(...ids), local, server);
    expect(result.conflicts).toEqual(['tariffLimit']);
    verify(result.fields, server, ...ids, 0);
    verify(result.acceptServer, server, ...ids, 8);
    expect(row(result.acceptServer, language).summary).toBe('Kept');
  });

  it('completes a missing historical translation by ID after the server moves the package', () => {
    const base = draft(1, 2);
    base.copy[language].tariffs!.pop();
    const local = draft(1, 2);
    row(local, language, 1).name = 'Translated';
    const server = draft(2, 1);
    row(server, other).price = '500';
    const result = reconcileServiceDraft(base, local, server);
    expect(result.conflicts).toEqual(['copy.' + language + '.tariffs']);
    verify(result.fields, server, 2, 1);
    expect(row(result.fields, language).name).toBe('Translated');
    expect(row(result.fields, other).price).toBe('500');
  });
});

it('does not assume that earlier responses without IDs have the same rows at the same positions', () => {
  const local = draft(1, 2);
  row(local, 'fr').price = '400';
  const server = draft(0);
  const result = reconcileServiceDraft(draft(1, 2), local, server);
  expect(result.conflicts).toEqual(['tariffLegacy']);
  verify(result.fields, server, 0, 0);
  verify(result.acceptServer, server, 0);
});
