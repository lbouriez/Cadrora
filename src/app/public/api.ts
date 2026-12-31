import { apiFetch } from '../apiFetch';
import { ApiErrorSchema } from '../../shared/schemas/apiError';
import { SiteSettingsSchema } from '../../shared/schemas/site';
import { PortfolioCollectionsSchema } from '../../shared/schemas/portfolio';
import { ServiceCardsSchema } from '../../shared/schemas/services';
import {
  PublicEventListSchema,
  PublicEventSchema,
  PublicPhotoPageSchema,
  PhotoFavoriteRequestSchema,
  PhotoFavoriteResponseSchema,
  PhotoRetouchRequestSchema,
  PhotoRetouchResponseSchema,
  ProtectedGalleryPreviewSchema,
  UnlockEventResponseSchema,
} from '../../shared/schemas/gallery';
import type { PublicEvent, PublicPhoto } from '../../shared/schemas/gallery';
import type { SiteSettings } from '../../shared/schemas/site';
import { identifyLegacyTariffs } from './sessionTariffs';
import { takeInitialPublicRequest } from './initialPublicRequests';

export class GalleryApiError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super(`Gallery API returned ${status}`);
  }
}

async function validatedFetch<T>(url: string, schema: { parse(value: unknown): T }, init?: RequestInit): Promise<T> {
  // Only optional, read-only website metadata has an outage fallback. Do not
  // turn a slow gallery write into an ambiguous timeout or retry it here.
  const metadata = url === '/api/v1/site' || url === '/api/v1/services' || url === '/api/v1/portfolio';
  const controller = metadata ? new AbortController() : undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    const initial = init === undefined ? takeInitialPublicRequest(url) : undefined;
    // A gallery can be published, edited or withdrawn while this tab stays open.
    // Revalidate JSON when React Query asks again, without bypassing the image cache.
    const options = !init && url.startsWith('/api/v1/galleries') ? { cache: 'no-cache' as const } : init;
    const response = (initial ? await initial : undefined) ?? await apiFetch(url, controller ? { ...options, signal: controller.signal } : options);
    if (!response.ok) {
      const error = ApiErrorSchema.safeParse(await response.clone().json().catch(() => null));
      throw new GalleryApiError(response.status, error.success ? error.data.code : undefined);
    }
    const value: unknown = await response.json();
    return schema.parse(value);
  };
  if (!controller) return read();
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new GalleryApiError(408, 'PUBLIC_METADATA_TIMEOUT'));
          controller.abort();
        }, 15_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function getPublicEvents(): Promise<PublicEvent[]> {
  return (await validatedFetch('/api/v1/galleries?access=public&limit=12', PublicEventListSchema)).events;
}

export async function getPublicGalleryIndex(cursor?: string) {
  const query = new URLSearchParams({ limit: '24' });
  if (cursor) query.set('cursor', cursor);
  return validatedFetch(`/api/v1/galleries?${query}`, PublicEventListSchema);
}

/** Optional runtime presentation setting; public pages retain a safe local fallback if it is unavailable. */
export async function getPublicSiteSettings(): Promise<SiteSettings> {
  return validatedFetch('/api/v1/site', SiteSettingsSchema);
}

export async function getPublicCollections() {
  return validatedFetch('/api/v1/portfolio', PortfolioCollectionsSchema);
}

export async function getPublicServices() {
  const cards = await validatedFetch('/api/v1/services', ServiceCardsSchema);
  await Promise.all(cards.map(identifyLegacyTariffs));
  return cards;
}

export async function getPublicEvent(locator: string): Promise<PublicEvent> {
  return validatedFetch(`/api/v1/galleries/${encodeURIComponent(locator)}`, PublicEventSchema);
}

export async function getProtectedGalleryPreview(locator: string) {
  return validatedFetch(`/api/v1/galleries/${encodeURIComponent(locator)}/preview`, ProtectedGalleryPreviewSchema);
}

export async function getPublicPhotos(locator: string, cursor?: string): Promise<{
  eventRevision: number;
  photos: PublicPhoto[];
  nextCursor: string | null;
}> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return validatedFetch(`/api/v1/galleries/${encodeURIComponent(locator)}/photos${query}`, PublicPhotoPageSchema);
}

export async function setPhotoFavorite(locator: string, photoId: string, liked: boolean): Promise<boolean> {
  const body = PhotoFavoriteRequestSchema.parse({ liked });
  const result = await validatedFetch(
    `/api/v1/galleries/${encodeURIComponent(locator)}/photos/${encodeURIComponent(photoId)}/favorite`,
    PhotoFavoriteResponseSchema,
    { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  );
  return result.liked;
}

export async function setPhotoRetouchSelection(locator: string, photoId: string, selected: boolean): Promise<boolean> {
  const body = PhotoRetouchRequestSchema.parse({ selected });
  const result = await validatedFetch(
    `/api/v1/galleries/${encodeURIComponent(locator)}/photos/${encodeURIComponent(photoId)}/retouch-selection`,
    PhotoRetouchResponseSchema,
    { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  );
  return result.selected;
}

export async function unlockEvent(locator: string, password: string, turnstileToken: string): Promise<void> {
  await validatedFetch(`/api/v1/galleries/${encodeURIComponent(locator)}/unlock`, UnlockEventResponseSchema, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, turnstileToken }),
  });
}
