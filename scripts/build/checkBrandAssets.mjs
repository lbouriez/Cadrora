import { readdir, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { loadSiteProfile } from '../sites/loadProfile.mjs';
import { checkCompiledAssets } from '../sites/profileAssets.mjs';

const selectedProfile = () => loadSiteProfile(process.env.CADRORA_SITE?.trim() || 'cadrora');

if (import.meta.main) {
  selectedProfile();
  const directory = new URL('../../public/brand/', import.meta.url);
  const maxBytes = 350_000;
  const images = (await readdir(directory)).filter((name) => /\.(?:avif|jpe?g|png|webp)$/iu.test(name));
  const oversized = [];
  for (const name of images) {
    const { size } = await stat(new URL(name, directory));
    if (size > maxBytes) oversized.push(`${name}: ${size} bytes`);
  }
  if (oversized.length) {
    throw new Error(`Optimize brand images before building (limit ${maxBytes} bytes):\n${oversized.join('\n')}`);
  }
}

// Only the build executes the selected site module. The Windows/GitHub
// preflight reads data files and works before npm dependencies are installed.
export async function checkBuiltBrandAssets() {
  const { runnerImport } = await import('vite');
  const { default: sharp } = await import('sharp');
  const profile = selectedProfile();
  const { module: { default: site } } = await runnerImport(resolve('sites', profile.id, 'site.ts'));
  if (site?.id !== profile.id || site.heroImageUrl !== profile.heroImageUrl) {
    throw new Error('The site definition and profile must select the same site and Home photo.');
  }
  const photos = [
    site.logoUrl, site.heroImageUrl, site.heroAccentImageUrl, site.mapPreviewUrl, site.privateGalleryCoverUrl,
    ...Object.values(site.serviceImages),
    ...(site.home.featuredSites ?? []).flatMap((featured) => [featured.logoUrl, featured.previewUrl]),
  ].filter((url) => url !== null && url !== undefined);
  const output = resolve('dist/client');
  const images = checkCompiledAssets(profile, output, photos);
  for (const image of images) {
    const { width, height, format } = await sharp(join(output, image)).metadata();
    const extension = extname(image).slice(1);
    const expected = extension === 'jpg' ? 'jpeg' : extension === 'avif' ? 'heif' : extension;
    if (!width || !height || format !== expected) throw new Error('Invalid compiled site image: ' + image);
  }
}
