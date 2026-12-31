/** New writes must name a zone the validating runtime can actually use. */
export function supportsGalleryTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Historical rows and older browsers can disagree about available zones. */
export function galleryDateTimeFormat(locale: string, timeZone: string, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  }
}

type GalleryDate = { startsAt: string; timezone?: string; sessionDate?: string | undefined };

/** The owner date field and the locked preview must agree without disclosing the zone. */
export function galleryDateValue({ startsAt, timezone = 'UTC' }: GalleryDate): string {
  const parts = galleryDateTimeFormat('en-US', timezone, {
    day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(new Date(startsAt));
  const value = (part: string) => parts.find((item) => item.type === part)?.value ?? '';
  const year = value('year').padStart(4, '0');
  // A zone east of UTC can push the last supported date into year 10000.
  return year.length === 4 ? `${year}-${value('month')}-${value('day')}` : startsAt.slice(0, 10);
}

export function galleryDateLabel({ startsAt, timezone = 'UTC', sessionDate }: GalleryDate, locale: string): string {
  // ISO date-only strings parse at UTC midnight. Never shift them into the reader's zone.
  return galleryDateTimeFormat(locale, sessionDate ? 'UTC' : timezone, { dateStyle: 'long' })
    .format(new Date(sessionDate ?? startsAt));
}
