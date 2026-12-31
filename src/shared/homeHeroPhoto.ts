import type { HomeHeroCopy, SiteSettings } from './schemas/site';

/** Full-width on phones. A 3:2 desktop photo cropped into a 560px tall frame needs 840 source pixels.
 * The preload and renderer must use identical candidates AND sizes for cache reuse. */
export const HOME_HERO_RESPONSIVE_SIZES = '(max-width: 54rem) 95vw, (min-width: 82rem) 840px, 62vw';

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
