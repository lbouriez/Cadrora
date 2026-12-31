import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function copyStudio(root) {
  for (const path of ['sites/studio', 'public/brand/service-couples.webp', 'public/brand/studio-icon.svg']) {
    cpSync(path, join(root, path), { recursive: true });
  }
}

// Minimal compiler output for CLI simulations. The integration test uses Vite.
export function renderSite(root, site, hostname) {
  const share = site.document.shareImage ?? '/home-hero-image/large';
  const shareUrl = 'https://' + hostname + share;
  const client = join(root, 'dist/client');
  mkdirSync(join(client, 'brand/responsive'), { recursive: true });
  for (const image of [site.heroImageUrl, site.document.icon, share]) {
    if (image?.startsWith('/brand/')) cpSync('public' + image, join(client, image));
  }
  for (const width of [320, 640, 960]) {
    writeFileSync(join(client, 'brand/responsive/service-couples-' + width + '.webp'), 'fixture');
  }
  const write = (language, directory, suffix) => {
    const path = join(root, 'dist/client', directory);
    const url = 'https://' + hostname + '/' + language + '/' + suffix;
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'index.html'), `<!doctype html>
<html lang="${language}" data-site="${site.id}">
<head>
<meta name="theme-color" content="${site.document.themeColor}">
${site.document.icon ? `<link rel="icon" href="${site.document.icon}">` : ''}
<meta property="og:image" content="${shareUrl}">
<meta name="twitter:image" content="${shareUrl}">
<script id="site-organization" type="application/ld+json">${JSON.stringify({
  name: site.name, url: 'https://' + hostname, image: shareUrl,
})}</script>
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
