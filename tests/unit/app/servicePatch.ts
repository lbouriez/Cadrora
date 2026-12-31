import { AdminServiceCardSchema, ServiceCardUpdateSchema } from '../../../src/shared/schemas';
import type { AdminServiceCard } from '../../../src/shared/schemas';

/** Merge the sparse request like the server so UI tests exercise the unmodified translation too. */
export function servicePatch(card: AdminServiceCard, request: unknown) {
  const { expectedRevision, copy, ...patch } = ServiceCardUpdateSchema.parse(request);
  if (card.revision !== expectedRevision) throw new Error('Stale request');
  return AdminServiceCardSchema.parse({ ...card, ...patch, revision: card.revision + 1,
    copy: copy ? { fr: { ...card.copy?.fr, ...copy.fr }, en: { ...card.copy?.en, ...copy.en } }
      : copy === null ? null : card.copy });
}
