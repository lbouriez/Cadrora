import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pilotModel } from './metrics.mjs';
import { worksheet } from './worksheet.mjs';

export async function pilotDocument() {
  const content = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const [tokens, css, labels] = await Promise.all([
    content('../../src/app/styles/tokens.css'), content('worksheet.css'), content('labels.json'),
  ]);
  const translations = JSON.stringify(JSON.parse(labels)).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Cadrora</title><style>${tokens}\n${css}</style></head>
<body><main></main><script>
(${worksheet.toString()})((${pilotModel.toString()})(), ${translations});
</script></body></html>`;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const dir = resolve('.artifacts', 'pilot');
  await mkdir(dir, { recursive: true });
  const path = join(dir, 'Cadrora.html');
  await writeFile(path, await pilotDocument(), 'utf8');
  console.log(path);
}
