import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import dimensions from '../../src/shared/brand-photo-dimensions.json' with { type: 'json' };

// Share URLs handled by the Worker are never filesystem paths.
export function staticProfileImages(profile) {
  const { icon, shareImage } = profile.document;
  return [...new Set([profile.heroImageUrl, icon, shareImage?.startsWith('/brand/') && shareImage].filter(Boolean))];
}

export function isLocalImage(url) {
  return typeof url === 'string' && /^\/(?:brand|demo\/face-search)\/[a-zA-Z0-9_-]+\.(?:webp|png|jpe?g|svg|avif)$/u.test(url);
}

function requireFile(directory, url) {
  const parts = url.slice(1).split('/');
  let path = directory;
  for (const [index, part] of parts.entries()) {
    if (!part || ['.', '..'].includes(part) || part.includes('\\')) throw new Error('Invalid site profile asset.');
    path = join(path, part);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (index < parts.length - 1 ? !entry?.isDirectory() : !entry?.isFile() || !entry.size) {
      throw new Error('Missing, empty or linked site profile asset: ' + url);
    }
  }
}

export function checkSourceAssets(profile, workspace) {
  for (const image of staticProfileImages(profile)) requireFile(join(workspace, 'public'), image);
  for (const font of profile.document.fonts ?? []) requireFile(workspace, font);
}

export function responsiveWidths(image) {
  if (image.endsWith('-logo.png')) return [32, 64, 128, 256];
  if (image.startsWith('/demo/')) return [64, 128, 320, 640, 960, 1280];
  return [320, 640, 960, 1280];
}

// The Home Worker serves generated sizes only for catalogued photos. A
// custom, uncatalogued hero uses its original file at all four endpoints.
export function checkCompiledAssets(profile, directory, photos = []) {
  const required = new Set(staticProfileImages(profile));
  for (const image of [profile.heroImageUrl, ...photos]) {
    if (!isLocalImage(image)) {
      throw new Error('Invalid local image path for site profile: ' + profile.id);
    }
    required.add(image);
    const photo = dimensions[image];
    if (!photo) continue;
    const basename = image.slice(image.startsWith('/brand/') ? '/brand/'.length : 1)
      .replace(/\.(?:webp|png)$/u, '').replaceAll('/', '-');
    for (const width of responsiveWidths(image)) if (width < photo.width) required.add('/brand/responsive/' + basename + '-' + width + '.webp');
  }
  for (const file of required) requireFile(directory, file);
  if (profile.document.fonts?.length) {
    // Vite rewrites preloads to hashed assets. Check their actual output URLs.
    const html = readFileSync(join(directory, 'index.html'), 'utf8');
    const fonts = [...html.matchAll(/<link rel="preload" href="(\/assets\/[a-zA-Z0-9_-]+\.woff2)" as="font"/gu)];
    if (fonts.length !== profile.document.fonts.length) throw new Error('Missing compiled site profile font preload.');
    for (const [, url] of fonts) requireFile(directory, url);
  }
  return required;
}
