import { describe, expect, it } from 'vitest';

import { identifyLegacyTariffs, uniqueTariff } from '../../../src/app/public/sessionTariffs';
import { ServiceCardSchema } from '../../../src/shared/schemas/services';

const mini = { name: 'Mini', price: '200', summary: 'Short' };
const signature = { name: 'Signature', price: '400', summary: 'Long' };
async function legacy(tariffs: typeof mini[]) {
  const language = { title: 'Photo', shortDescription: 'Short', description: 'Long', points: [], tariffs };
  const card = ServiceCardSchema.parse({
    id: 'family', isBuiltin: true, enabled: true, showOnHome: true, sortOrder: 0,
    imageRevision: null, imageSources: [], copy: { fr: language, en: language },
  });
  await identifyLegacyTariffs(card);
  return card.copy!.en.tariffs!;
}

describe('links created with an earlier service response', () => {
  it('uses exact bilingual copy independent of position, with no selection on edits or ambiguous links', async () => {
    const source = await legacy([mini, signature]);
    const id = source[1]?.id;
    expect(id).toMatch(/^[0-9a-f]{32}$/u);
    expect(uniqueTariff(await legacy([signature, mini]), id)?.name).toBe('Signature');
    expect(uniqueTariff(await legacy([signature, signature]), id)).toBeUndefined();
    expect(uniqueTariff(await legacy([{ ...signature, name: 'New' }, mini]), id)).toBeUndefined();
    expect(uniqueTariff(await legacy([mini]), id)).toBeUndefined();
    for (const value of ['0', '1', 'unknown', 'Signature', undefined, null]) expect(uniqueTariff(source, value)).toBeUndefined();
  });
});
