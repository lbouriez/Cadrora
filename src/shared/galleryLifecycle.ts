import type { Event } from './schemas/event';

export const DAY_MS = 86_400_000;
export const MAX_GALLERY_INSTANT = Date.parse('9999-12-31T23:59:59.999Z');

/** Listing a password-protected gallery requires an explicit owner decision. */
export function galleryListingDefault(access: Event['access']): boolean {
  return access === 'public';
}
type Window = Pick<Event, 'startsAt' | 'retentionDays'>;
type State = Window & Pick<Event, 'visibility' | 'offlineAt' | 'deletingAt'>;

/** One absolute instant, including through a DST transition. Missing/invalid timed data fails closed. */
export function galleryDeadline(gallery: Window): number | null {
  if (gallery.retentionDays === null) return null;
  const end = Date.parse(gallery.startsAt) + gallery.retentionDays * DAY_MS;
  return Number.isSafeInteger(gallery.retentionDays) && gallery.retentionDays > 0
    && Number.isFinite(end) && end <= MAX_GALLERY_INSTANT ? end : Number.NEGATIVE_INFINITY;
}

export function isGalleryExpired(gallery: Window, now = Date.now()): boolean {
  const deadline = galleryDeadline(gallery);
  return deadline !== null && !(now < deadline);
}

export function isGalleryAvailable(gallery: State, now = Date.now()): boolean {
  return (gallery.visibility === 'published' || gallery.visibility === 'unlisted')
    && gallery.offlineAt === null && gallery.deletingAt === null && !isGalleryExpired(gallery, now);
}

export function galleryDeadlineLabel(deadline: number, locale: string, zone: string): string {
  const options = { dateStyle: 'long', timeStyle: 'long' } as const;
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: zone }).format(deadline);
  } catch {
    // A legacy gallery may not use an IANA zone supported by the current browser.
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(deadline);
  }
}
