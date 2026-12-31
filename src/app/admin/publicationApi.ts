import { ApiErrorSchema, PublicationSummarySchema } from '../../shared/schemas';
import type { PublicationState, PublicationSummary, UpdatePublicationInput } from '../../shared/schemas';

export async function getPublicationSummary(eventId: string, signal?: AbortSignal): Promise<PublicationSummary> {
  const response = await fetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/publication`, { credentials: 'same-origin', ...(signal ? { signal } : {}) });
  if (!response.ok) throw new Error(`Publication summary returned ${response.status}`);
  return PublicationSummarySchema.parse(await response.json());
}

export async function updatePublication(eventId: string, state: PublicationState, additions?: UpdatePublicationInput['additions']): Promise<PublicationSummary> {
  const response = await fetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/publication`, {
    body: JSON.stringify({ state, additions }),
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    method: 'PUT',
  });
  if (!response.ok) {
    const error = ApiErrorSchema.safeParse(await response.json().catch(() => null));
    throw new Error(error.success ? error.data.code : `Publication update returned ${response.status}`);
  }
  return PublicationSummarySchema.parse(await response.json());
}
