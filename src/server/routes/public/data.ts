import { galleryDateValue } from '../../../shared/galleryDate';
import type { Event, PhotoVariant } from '../../../shared/schemas';
import { galleryDeadline } from '../../../shared/galleryLifecycle';
import { EventLocalizedCopySchema } from '../../../shared/schemas/event';
import type { ProtectedGalleryPreview, PublicEvent, PublicPhoto } from '../../../shared/schemas/gallery';

export interface EventRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  localized_copy?: string | null;
  service?: Event['service'];
  starts_at: string;
  timezone: string;
  cover_photo_id: string | null;
  visibility: Event['visibility'];
  access: Event['access'];
  allow_downloads: number;
  face_search_enabled: number;
  nearby_search_enabled: number;
  show_photo_metadata: number;
  retouch_selection_enabled: number;
  selection_quota?: number | null;
  show_on_gallery_page: number;
  keep_originals: number;
  retention_days: number | null;
  offline_at: string | null;
  deleting_at: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

export function eventFromRow(row: EventRow): Event {
  let localizedCopy: Event['localizedCopy'] = null;
  if (row.localized_copy) {
    try {
      localizedCopy = EventLocalizedCopySchema.parse(JSON.parse(row.localized_copy) as unknown);
    } catch {
      // Malformed optional copy must not prevent access to the gallery's legacy text.
    }
  }
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    localizedCopy,
    service: row.service ?? null,
    startsAt: row.starts_at,
    timezone: row.timezone,
    coverPhotoId: row.cover_photo_id,
    visibility: row.visibility,
    access: row.access,
    allowDownloads: row.allow_downloads === 1,
    faceSearchEnabled: row.face_search_enabled === 1,
    nearbySearchEnabled: row.nearby_search_enabled === 1,
    showPhotoMetadata: row.show_photo_metadata === 1,
    retouchSelectionEnabled: row.retouch_selection_enabled === 1,
    ...(row.selection_quota && row.access === 'protected' ? { selectionQuota: row.selection_quota } : {}),
    showOnGalleryPage: row.show_on_gallery_page === 1,
    keepOriginals: row.keep_originals === 1,
    retentionDays: row.retention_days,
    offlineAt: row.offline_at,
    deletingAt: row.deleting_at,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export { isGalleryAvailable as isEventAvailable } from '../../../shared/galleryLifecycle';

function deadlineFields(event: Event): { accessEndsAt?: string } {
  const deadline = galleryDeadline(event);
  return deadline !== null && Number.isFinite(deadline) ? { accessEndsAt: new Date(deadline).toISOString() } : {};
}

export function toProtectedPreview(event: Event): ProtectedGalleryPreview {
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    description: event.description,
    localizedCopy: event.localizedCopy ?? null,
    service: event.service,
    startsAt: event.startsAt,
    sessionDate: galleryDateValue(event),
    ...deadlineFields(event),
    createdAt: event.createdAt,
  };
}

export function toPublicEvent(event: Event, coverRevision: number | null = null): PublicEvent {
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    description: event.description,
    localizedCopy: event.localizedCopy ?? null,
    service: event.service,
    startsAt: event.startsAt,
    timezone: event.timezone,
    coverPhotoId: event.coverPhotoId,
    coverPhotoUrl: event.coverPhotoId && coverRevision !== null
      ? `/media/${encodeURIComponent(event.id)}/${encodeURIComponent(event.coverPhotoId)}/${coverRevision}/medium`
      : null,
    visibility: event.visibility,
    access: event.access,
    allowDownloads: event.allowDownloads,
    // A saved preference is insufficient. Only an authorized detail read
    // can confirm an active index and usable provider for the search button.
    faceSearchEnabled: false,
    nearbySearchEnabled: false,
    showPhotoMetadata: event.showPhotoMetadata,
    retouchSelectionEnabled: event.retouchSelectionEnabled,
    ...(event.selectionQuota && event.access === 'protected' && event.retouchSelectionEnabled
      ? { selectionQuota: event.selectionQuota } : {}),
    createdAt: event.createdAt,
    retentionDays: event.retentionDays,
    ...deadlineFields(event),
    revision: event.revision,
    updatedAt: event.updatedAt,
  };
}

export async function findEvent(database: D1Database, locator: string): Promise<Event | null> {
  const row = await database
    .prepare('SELECT * FROM events WHERE id = ?1 OR slug = ?1 LIMIT 1')
    .bind(locator)
    .first<EventRow>();
  return row ? eventFromRow(row) : null;
}

export interface PhotoWithVariantRow {
  id: string;
  event_id: string;
  filename: string;
  width: number;
  height: number;
  captured_at: string | null;
  sort_key: string;
  revision: number;
  variant: PhotoVariant['variant'];
  content_type: PhotoVariant['contentType'];
  variant_width: number;
  variant_height: number;
  liked: number;
  selected_for_retouch: number;
}

export function photosFromRows(rows: PhotoWithVariantRow[], allowDownloads: boolean, keepOriginals = false, showFavorites = false): PublicPhoto[] {
  const byId = new Map<string, PublicPhoto>();
  for (const row of rows) {
    let photo = byId.get(row.id);
    if (!photo) {
      photo = {
        id: row.id,
        eventId: row.event_id,
        filename: row.filename,
        width: row.width,
        height: row.height,
        capturedAt: row.captured_at,
        sortKey: row.sort_key,
        revision: row.revision,
        sources: [],
        downloadUrl: allowDownloads
          ? `/media/${encodeURIComponent(row.event_id)}/${encodeURIComponent(row.id)}/${row.revision}/download`
          : null,
        liked: showFavorites && row.liked === 1,
        selectedForRetouch: showFavorites && row.selected_for_retouch === 1,
      };
      byId.set(row.id, photo);
    }
    const url = `/media/${encodeURIComponent(row.event_id)}/${encodeURIComponent(row.id)}/${row.revision}/${row.variant}`;
    if (row.variant === 'download' || row.variant === 'original') {
      if (allowDownloads && keepOriginals && row.variant === 'original') photo.downloadUrl = url;
    } else {
      if (row.content_type === 'image/png') continue;
      photo.sources.push({
        url,
        width: row.variant_width,
        height: row.variant_height,
        contentType: row.content_type,
      });
    }
  }
  return [...byId.values()].filter((photo) => photo.sources.length > 0);
}
