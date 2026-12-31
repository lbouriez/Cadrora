import { lstat, readdir, stat, unlink } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { loadSiteProfile } from '../sites/loadProfile.mjs';
import { selectedSite } from './siteDefinition.mjs';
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

// Vite copies all public files, including variants left by earlier builds.
// Prune only local pictures in the two managed output directories, after
// verification. Never modify the source directories or follow links.
export async function removeUnusedImages(output, required) {
  for (const path of [output, join(output, 'brand')]) {
    if (!(await lstat(path)).isDirectory()) throw new Error('Invalid compiled site image directory.');
  }
  async function visit(directory) {
    const entries = await readdir(join(output, directory), { withFileTypes: true });
    for (const entry of entries) {
      const path = directory + '/' + entry.name;
      if (entry.isSymbolicLink()) throw new Error('Linked site profile asset: ' + path);
      if (entry.isDirectory()) await visit(path);
      else if (/\.(?:png|jpe?g|webp|svg|avif)$/iu.test(path) && !required.has('/' + path)) {
        await unlink(join(output, path));
      }
    }
  }
  await visit('brand');
  // A non-demo fork may have removed all sample portraits from its source.
  for (const path of [join(output, 'demo'), join(output, 'demo/face-search')]) {
    const directory = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!directory) return;
    if (!directory.isDirectory()) throw new Error('Invalid compiled site image directory.');
  }
  await visit('demo/face-search');
}

export async function checkBuiltBrandAssets() {
  const { default: sharp } = await import('sharp');
  const { profile, photos } = await selectedSite();
  const output = resolve('dist/client');
  const images = checkCompiledAssets(profile, output, photos);
  for (const image of images) {
    const { width, height, format } = await sharp(join(output, image)).metadata();
    const extension = extname(image).slice(1);
    const expected = extension === 'jpg' ? 'jpeg' : extension === 'avif' ? 'heif' : extension;
    if (!width || !height || format !== expected) throw new Error('Invalid compiled site image: ' + image);
  }
  await removeUnusedImages(output, images);
}
