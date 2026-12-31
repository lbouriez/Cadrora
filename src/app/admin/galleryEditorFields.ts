import { galleryListingDefault } from '../../shared/galleryLifecycle';
import type { Event } from '../../shared/schemas';
import { UpdateEventRequestSchema } from '../../shared/schemas/gallery';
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

// Coupled settings must move together. In particular, a change in access
// affects both directory visibility and retouch permissions.
const groups = {
  title: ['title'], description: ['description'], service: ['service'], date: ['window'],
  access: ['access', 'showOnGalleryPage', 'retouchSelectionEnabled'],
  allowDownloads: ['allowDownloads', 'keepOriginals'],
  faceSearch: ['faceSearchEnabled', 'nearbySearchEnabled'],
  showPhotoMetadata: ['showPhotoMetadata'],
} as const satisfies Record<string, readonly (keyof GalleryFields)[]>;

export function reconcileGalleryFields(saved: GalleryFields, draft: GalleryFields, server: GalleryFields) {
  const fields = { ...server };
  const acceptServer = { ...server };
  const conflicts: string[] = [];
  const copy = <K extends keyof GalleryFields>(target: GalleryFields, key: K) => { target[key] = draft[key]; };
  for (const [label, keys] of Object.entries(groups)) {
    const matches = (a: GalleryFields, b: GalleryFields) => keys.every(key => JSON.stringify(a[key]) === JSON.stringify(b[key]));
    if (matches(saved, draft) || matches(draft, server)) continue;
    for (const key of keys) copy(fields, key);
    if (matches(saved, server)) {
      for (const key of keys) copy(acceptServer, key);
    } else conflicts.push(label);
  }
  return { fields, conflicts, acceptServer };
}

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

/** A title edit must not rewrite the deadline or any other unedited setting. */
export function galleryPatch(fields: GalleryFields, password: string, directory: boolean, event: Event) {
  const base: UpdateEventRequest = galleryPayload(galleryEditorFields(event), '', directory, event);
  const next: UpdateEventRequest = galleryPayload(fields, password, directory, event);
  const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) =>
    base[key as keyof UpdateEventRequest] !== value || (key === 'showOnGalleryPage' && fields.access !== event.access)));
  if (!Object.keys(patch).length) return null;
  return UpdateEventRequestSchema.parse({ ...patch, expectedRevision: event.revision });
}
