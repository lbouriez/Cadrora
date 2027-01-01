import { resolve } from 'node:path';
import { loadSiteProfile } from '../sites/loadProfile.mjs';
import shared from '../../src/shared/siteImages.json' with { type: 'json' };

// Every URL a shared component can render, including cross-profile examples.
// Icon and static share originals are independent of responsive picture layers.
export function profilePhotos(site, demo) {
  const featured = site.home.sections.includes('featuredSites') ? site.home.featuredSites ?? [] : [];
  const photos = [
    site.logoUrl, site.heroImageUrl, site.heroAccentImageUrl, site.mapPreviewUrl, site.privateGalleryCoverUrl,
    ...Object.values(site.serviceImages), shared.about,
    ...(demo ? [shared.parks, ...shared.portraits.map(({ src }) => src)] : [shared.credit]),
    ...(featured.length ? Object.values(shared.studio) : []),
    ...featured.flatMap(item => [item.logoUrl, item.previewUrl]),
    ...(site.additionalImages ?? []),
  ].filter(url => url !== null && url !== undefined);
  return [...new Set(photos)];
}

// Only the build executes the selected site module. Windows and GitHub
// preflight read data files before npm packages are installed.
export async function selectedSite() {
  const { runnerImport } = await import('vite');
  const profile = loadSiteProfile(process.env.CADRORA_SITE?.trim() || 'cadrora');
  const { module: { default: site } } = await runnerImport(resolve('sites', profile.id, 'site.ts'));
  if (site?.id !== profile.id || site.heroImageUrl !== profile.heroImageUrl) {
    throw new Error('The site definition and profile must select the same site and Home photo.');
  }
  const demo = process.env.CADRORA_SEED_DEMO?.trim().toLowerCase() === 'true' && site.demo !== null;
  return { profile, site, photos: profilePhotos(site, demo) };
}
