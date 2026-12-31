import { galleryListingDefault } from '../../shared/galleryLifecycle';
import type { Event } from '../../shared/schemas';
import type { CreateEventRequest, UpdateEventRequest } from '../../shared/schemas/gallery';
import { galleryStart, galleryWindow } from './galleryStart';

export function galleryEditorFields(event?: Event) {
  const access = event?.access ?? 'protected';
  return {
    title: event?.title ?? '',
    description: event?.description ?? '',
    service: event?.service ?? null,
    window: galleryWindow(event),
    access,
    showOnGalleryPage: event?.showOnGalleryPage ?? galleryListingDefault(access),
    allowDownloads: event?.allowDownloads ?? false,
    keepOriginals: Boolean(event?.allowDownloads && event.keepOriginals),
    faceSearchEnabled: event?.faceSearchEnabled ?? false,
    nearbySearchEnabled: Boolean(event?.faceSearchEnabled && event.nearbySearchEnabled),
    retouchSelectionEnabled: event?.retouchSelectionEnabled ?? true,
    showPhotoMetadata: event?.showPhotoMetadata ?? false,
  };
}

export type GalleryFields = ReturnType<typeof galleryEditorFields>;

export function galleryPayload(fields: GalleryFields, password: string, directoryEnabled: boolean, event?: Event) {
  const { window, description, ...settings } = fields;
  const payload = {
    ...settings, title: fields.title.trim(), description: description.trim() || null,
    ...galleryStart(window.date, event),
    ...(settings.access === 'protected' && password ? { password } : {}),
    retentionDays: window.unlimited ? null : Number(window.days),
    retouchSelectionEnabled: settings.access === 'protected' && settings.retouchSelectionEnabled,
    keepOriginals: settings.allowDownloads && settings.keepOriginals,
    nearbySearchEnabled: settings.faceSearchEnabled && settings.nearbySearchEnabled,
    showOnGalleryPage: directoryEnabled ? settings.showOnGalleryPage
      : event?.access === settings.access && event.showOnGalleryPage,
  } satisfies UpdateEventRequest;
  if (event) return payload;
  return { ...payload, visibility: 'draft' } satisfies CreateEventRequest;
}
