import { readdir, readFile, writeFile } from 'node:fs/promises';
import { checkBuiltBrandAssets } from './checkBrandAssets.mjs';
import { immutableAssetPolicy, isHashedAsset } from '../../src/server/http/assetCache.ts';

// Workers Static Assets can serve these paths without running our middleware.
// Match the build's filenames exactly, never mutable files or a whole directory.
export function staticAssetHeaders(template, filenames) {
  const paths = filenames.map((name) => '/assets/' + name).filter(isHashedAsset).sort();
  const existing = template.split('\n').filter((line) => /^(?:\/|https?:\/\/)/u.test(line.trim())).length;
  if (existing + paths.length > 100) throw new Error('Cloudflare _headers exceeds the 100-rule limit.');
  return [template.trimEnd(), ...paths.map((path) => path + '\n  Cache-Control: ' + immutableAssetPolicy)].join('\n\n') + '\n';
}

if (import.meta.main) {
  await checkBuiltBrandAssets();
  const template = await readFile('public/_headers', 'utf8');
  const files = await readdir('dist/client/assets', { withFileTypes: true });
  const headers = staticAssetHeaders(template, files.filter((entry) => entry.isFile()).map((entry) => entry.name));
  await writeFile('dist/client/_headers', headers);
}
