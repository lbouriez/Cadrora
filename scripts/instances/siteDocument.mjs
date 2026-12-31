import studioMetadata from '../../src/shared/i18n/studioMetadata.json' with { type: 'json' };

// Match only the markup produced by generateLocalizedPages. The Worker may
// insert a preload and owner settings, so the entire live HTML can differ.
export function assertSiteDocument(html, release, language = release.language, suffix = '') {
  const expected = 'https://' + release.hostname + '/' + language + '/' + suffix;
  const root = /^\s*<!doctype html>\s*<html lang="([^"]+)" data-site="([^"]+)">/u.exec(html);
  const head = /<head>([\s\S]*?)<\/head>/u.exec(html)?.[1] ?? '';
  const single = (pattern, value) => {
    const matches = [...head.matchAll(pattern)];
    return matches.length === 1 && matches[0][1] === value;
  };
  const shareImage = 'https://' + release.hostname + release.shareImage;
  if (!single(/<meta name="theme-color" content="([^"]+)"/gu, release.themeColor)
    || (release.icon ? !single(/<link rel="icon" href="([^"]+)"/gu, release.icon) : head.includes('<link rel="icon"'))
    || !single(/<meta property="og:image" content="([^"]+)"/gu, shareImage)
    || !single(/<meta name="twitter:image" content="([^"]+)"/gu, shareImage)) {
    throw new Error('Release HTML changed or does not match the profile theme, icon and share image.');
  }
  const organization = /<script id="site-organization" type="application\/ld\+json">([^<]+)<\/script>/u.exec(head);
  const brand = organization && JSON.parse(organization[1]);
  if (brand?.name !== release.siteName || brand?.url !== 'https://' + release.hostname || brand?.image !== shareImage
    || root?.[1] !== language || root?.[2] !== release.profile
    || !single(/<link rel="canonical" href="([^"]+)"/gu, expected)
    || !single(/<meta property="og:url" content="([^"]+)"/gu, expected)) {
    throw new Error('Release HTML changed or does not match the selected profile, language and origin.');
  }
}

export function siteDocuments(release) {
  const documents = new Map([['client/index.html', [release.language, '']]]);
  for (const language of ['fr', 'en']) {
    for (const page of Object.keys(studioMetadata)) {
      const suffix = page === 'home' ? '' : page + '/';
      documents.set('client/' + language + '/' + suffix + 'index.html', [language, suffix]);
    }
  }
  return documents;
}
