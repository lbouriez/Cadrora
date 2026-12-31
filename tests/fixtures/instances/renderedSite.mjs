import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Minimal compiler output for CLI simulations. The integration test uses Vite.
export function renderSite(root, site, hostname) {
  const write = (language, directory, suffix) => {
    const path = join(root, 'dist/client', directory);
    const url = 'https://' + hostname + '/' + language + '/' + suffix;
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'index.html'), `<!doctype html>
<html lang="${language}" data-site="${site.id}">
<head>
<link rel="canonical" href="${url}">
<meta property="og:url" content="${url}">
</head><body></body></html>`);
  };
  write(site.defaultLanguage ?? 'fr', '', '');
  for (const lang of ['en', 'fr']) {
    for (const suffix of ['', 'services/', 'portfolio/', 'about/', 'contact/', 'privacy/']) {
      write(lang, lang + '/' + suffix, suffix);
    }
  }
}
