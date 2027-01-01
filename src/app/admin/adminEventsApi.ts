import { apiFetch } from '../apiFetch';
import { AdminEventListSchema, AdminEventSchema, ApiErrorSchema, DeleteGalleryResponseSchema, EventSchema } from '../../shared/schemas';
import type { ReplacementDecision } from '../../shared/schemas/gallery';
import type { Event } from '../../shared/schemas';
import { AdminCoverPhotosSchema, AdminFavoritePhotosSchema, AdminGalleryViewResponseSchema, AdminOriginalsStatusSchema, ReplacePhotoResponseSchema } from '../../shared/schemas/gallery';

export async function getAdminEventPage(cursor?: string) {
  const query = new URLSearchParams({ limit: '24' });
  if (cursor) query.set('cursor', cursor);
  const response = await apiFetch(`/api/v1/admin/galleries?${query}`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`Event list returned ${response.status}`);
  return AdminEventListSchema.parse(await response.json());
}

export async function getAdminEvent(eventId: string) {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`Event detail returned ${response.status}`);
  return AdminEventSchema.parse(await response.json());
}

export async function openAdminGallery(eventId: string): Promise<string> {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/view`, {
    credentials: 'same-origin', method: 'POST',
  });
  if (!response.ok) throw new Error(`Opening gallery returned ${response.status}`);
  return AdminGalleryViewResponseSchema.parse(await response.json()).slug;
}

export async function getCoverPhotos(eventId: string, offset: number) {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/cover-photos?offset=${offset}`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`Cover photos returned ${response.status}`);
  return AdminCoverPhotosSchema.parse(await response.json());
}

export async function deleteGalleryPhoto(photoId: string): Promise<void> {
  const response = await apiFetch(`/api/v1/admin/photos/${encodeURIComponent(photoId)}`, {
    credentials: 'same-origin', method: 'DELETE',
  });
  if (!response.ok) throw new Error(`Photo deletion returned ${response.status}`);
}

export async function getFavoritePhotos(eventId: string, offset: number, view: 'retouch' | 'favorites', signal?: AbortSignal) {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/selections?offset=${offset}&view=${view}`, { credentials: 'same-origin', signal: signal ?? null });
  if (!response.ok) throw new Error(`Favorite photos returned ${response.status}`);
  return AdminFavoritePhotosSchema.parse(await response.json());
}

export async function replaceFavoritePhoto(eventId: string, photoId: string, importId: string, review?: ReplacementDecision) {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/photos/${encodeURIComponent(photoId)}/replace`, {
    body: JSON.stringify({ importId, review }), credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, method: 'POST',
  });
  if (!response.ok) throw new Error(`Photo replacement returned ${response.status}`);
  return ReplacePhotoResponseSchema.parse(await response.json());
}

export async function getOriginalsStatus(eventId: string) {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/originals`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`Original status returned ${response.status}`);
  return AdminOriginalsStatusSchema.parse(await response.json());
}

export async function requestOriginalsCleanup(eventId: string) {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/originals/cleanup`, {
    credentials: 'same-origin', method: 'POST',
  });
  if (!response.ok) throw new Error(`Original cleanup returned ${response.status}`);
  return AdminOriginalsStatusSchema.parse(await response.json());
}

export async function abandonOriginalImports(eventId: string) {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}/originals/abandon-imports`, {
    credentials: 'same-origin', method: 'POST',
  });
  if (!response.ok) throw new Error(`Abandoning original imports returned ${response.status}`);
  return AdminOriginalsStatusSchema.parse(await response.json());
}

export async function createEvent(payload: unknown): Promise<Event> {
  const response = await apiFetch('/api/v1/admin/galleries', {
    body: JSON.stringify(payload),
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });
  if (!response.ok) throw new Error(`Event creation returned ${response.status}`);
  return EventSchema.parse(await response.json());
}

export class GalleryRevisionConflict extends Error {}

export async function updateEvent(eventId: string, payload: unknown): Promise<Event> {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}`, {
    body: JSON.stringify(payload),
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    method: 'PATCH',
  });
  if (!response.ok) {
    const error = ApiErrorSchema.safeParse(await response.json().catch(() => null));
    if (response.status === 409 && error.success && error.data.code === 'GALLERY_REVISION_CONFLICT') {
      throw new GalleryRevisionConflict();
    }
    throw new Error(`Event update returned ${response.status}`);
  }
  return EventSchema.parse(await response.json());
}

export async function deleteGallery(eventId: string, confirmation: string): Promise<void> {
  const response = await apiFetch(`/api/v1/admin/galleries/${encodeURIComponent(eventId)}`, {
    body: JSON.stringify({ confirmation }),
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    method: 'DELETE',
  });
  if (!response.ok) throw new Error(`Gallery deletion returned ${response.status}`);
  DeleteGalleryResponseSchema.parse(await response.json());
}
