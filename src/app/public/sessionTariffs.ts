import { ServiceTariffIdSchema } from '../../shared/schemas/services';
import type { ServiceCard, ServiceCopy } from '../../shared/schemas/services';

type Tariffs = NonNullable<ServiceCopy['fr']['tariffs']>;

/** During a rolling upgrade only, a previous Worker can return copy without
 * IDs. Bind the link to the exact bilingual package, never to its position.
 * An edit to either translation then requires confirmation. */
export async function identifyLegacyTariffs(card: ServiceCard) {
  const { copy } = card;
  if (!copy || !globalThis.crypto?.subtle) return;
  const fr = copy.fr.tariffs ?? [];
  const en = copy.en.tariffs ?? [];
  if (fr.some(row => row.id) || en.some(row => row.id)) return;
  await Promise.all(Array.from({ length: Math.max(fr.length, en.length) }, async (_, index) => {
    const pair = [fr[index], en[index]];
    const content = JSON.stringify([card.id, ...pair.map(row => row && [row.name, row.price, row.summary])]);
    const bytes = new TextEncoder().encode(content);
    const digest = await crypto.subtle.digest('SHA-256', bytes).catch(() => null);
    if (!digest) return;
    const id = Array.from(new Uint8Array(digest, 0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
    for (const row of pair) if (row) row.id = id;
  }));
}

export function uniqueTariff(tariffs: Tariffs, raw: unknown) {
  const id = ServiceTariffIdSchema.safeParse(raw);
  if (!id.success) return undefined;
  const matches = tariffs.filter(row => row.id === id.data);
  return matches.length === 1 ? matches[0] : undefined;
}
