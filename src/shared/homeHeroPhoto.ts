import type { SiteSettings } from './schemas/site';

/** Full-width editorial photos on mobile, one column of a 78rem layout on desktop.
 * The preload and renderer must use identical candidates AND sizes for cache reuse. */
export const HOME_HERO_RESPONSIVE_SIZES = '(max-width: 54rem) 95vw, (min-width: 82rem) 640px, 49vw';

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
