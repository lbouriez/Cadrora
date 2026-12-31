import type { HomeHeroCopy, SiteSettings } from './schemas/site';

/** Shared by the document hint and the rendered photo. Preserve the 5% tolerance
 * for full-width covers. Only split covers shrink to a column on wide screens. */
export function homeHeroSizes(split: boolean) {
  return split ? '(max-width: 54rem) 95vw, (min-width: 82rem) 840px, 62vw' : '95vw';
}

export function homeHeroSources(settings?: Pick<SiteSettings,
  'homeHeroImageRevision' | 'homeHeroImageMediumWidth' | 'homeHeroImageLargeWidth'>) {
  const path = settings?.homeHeroImageRevision
    ? `/service-media/home-hero/${settings.homeHeroImageRevision}` : '/home-hero-image';
  return [
    { url: `${path}/preview`, width: 320 },
    { url: `${path}/small`, width: 640 },
    { url: `${path}/medium`, width: settings?.homeHeroImageMediumWidth ?? 960 },
    { url: `${path}/large`, width: settings?.homeHeroImageLargeWidth ?? 1280 },
  ];
}

export function homePhoneFocus(alignment: HomeHeroCopy['mobilePhotoAlignment'], revision?: number | null) {
  return alignment ?? (revision ? 'center' : 'sample');
}
