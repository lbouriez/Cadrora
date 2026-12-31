import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { sharedCopy, validateProfileCopy } from './profileCopy.mjs';
import { selectedSite } from './siteDefinition.mjs';
import { responsiveWidths } from '../sites/profileAssets.mjs';

const root = new URL('../../', import.meta.url);
const dimensions = JSON.parse(await readFile(new URL('src/shared/brand-photo-dimensions.json', root), 'utf8'));
const output = new URL('public/brand/responsive/', root);
await mkdir(output, { recursive: true });

const { site, photos } = await selectedSite();
validateProfileCopy(site, await sharedCopy(site));
for (const url of photos) {
  const expected = dimensions[url];
  if (!expected) continue;
  if (!/^\/(?:brand\/[a-z0-9-]+|demo\/face-search\/test-portrait-[a-z0-9-]+)\.(?:webp|png)$/u.test(url)) throw new Error(`Invalid brand photo path: ${url}`);
  const filename = url.slice(url.startsWith('/brand/') ? '/brand/'.length : 1).replaceAll('/', '-');
  const input = fileURLToPath(new URL(`public${url}`, root));
  const actual = await sharp(input).metadata();
  if (actual.width !== expected.width || actual.height !== expected.height) {
    throw new Error(`Update brand-photo-dimensions.json for ${filename}: expected ${expected.width}x${expected.height}, found ${actual.width}x${actual.height}`);
  }
  const isLogo = url.endsWith('-logo.png');
  for (const width of responsiveWidths(url)) {
    if (width >= expected.width) continue;
    const bytes = await sharp(input).resize({ width, withoutEnlargement: true })
      .webp(isLogo ? { lossless: true, effort: 5 } : { quality: 72, effort: 5 }).toBuffer();
    await writeFile(new URL(`${filename.replace(/\.(?:webp|png)$/u, '')}-${width}.webp`, output), bytes);
  }
}
