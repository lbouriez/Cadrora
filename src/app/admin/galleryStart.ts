import { galleryDateValue } from '../../shared/galleryDate';
import type { Event } from '../../shared/schemas';

export function galleryWindow(event?: Event) {
  return {
    date: event ? galleryDateValue(event) : '',
    unlimited: event?.retentionDays == null,
    days: String(event?.retentionDays ?? ''),
  };
}

export type GalleryWindow = ReturnType<typeof galleryWindow>;

export { galleryDateValue };

/** Preserve a stored instant, even when the owner edits from another time zone. */
export function galleryStart(date: string, event?: Event) {
  if (event && date === galleryDateValue(event)) return { startsAt: event.startsAt, timezone: event.timezone };
  return {
    startsAt: new Date(`${date}T12:00:00`).toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  };
}
