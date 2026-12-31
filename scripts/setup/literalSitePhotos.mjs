import { profilePhotos } from '../build/siteDefinition.mjs';
import { isLocalImage } from '../sites/profileAssets.mjs';

// Setup runs before npm ci. Read only the literal fields of the exported site
// object, never execute a profile. The build resolves imports and expressions.
export function literalSitePhotos(source) {
  const tokens = (source.match(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|[\w$]+|\S/gu) ?? [])
    .filter(token => !token.startsWith('//') && !token.startsWith('/*'));
  const exported = tokens.findIndex((token, index) => token === 'export' && tokens[index + 1] === 'default');
  if (exported < 0) return [];
  let start = exported + 2;
  if (tokens[start] !== '{') {
    const name = tokens[start];
    const binding = tokens.findIndex((token, index) => token === 'const' && tokens[index + 1] === name);
    if (binding < 0) return [];
    start = binding + 2;
    if (tokens[start] === ':' && tokens[start + 1] === 'SiteDefinition') start += 2;
    if (tokens[start] !== '=' || tokens[start + 1] !== '{') return [];
    start++;
  }

  const site = { home: { sections: [], featuredSites: [] }, serviceImages: {}, additionalImages: [] };
  const scope = ['site'];
  const quoted = token => /^['"`]/u.test(token);
  for (let i = start + 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (['}', ']', ')'].includes(token)) {
      scope.pop();
      if (!scope.length) break;
      continue;
    }
    const key = tokens[i - 1] === ':' && ['{', ','].includes(tokens[i - 3]) ? tokens[i - 2] : '';
    const field = quoted(key) ? key.slice(1, -1) : key;
    if (['{', '[', '('].includes(token)) {
      scope.push(field || '*');
      continue;
    }
    if (!quoted(token) || ![',', '}', ']'].includes(tokens[i + 1])) continue;
    const value = token.slice(1, -1);
    const item = ['[', ','].includes(tokens[i - 1]);
    const group = scope.join('.');
    if (group === 'site.home.sections' && item) site.home.sections.push(value);
    if (!isLocalImage(value)) continue;
    if (group === 'site' && ['logoUrl', 'heroImageUrl', 'heroAccentImageUrl', 'mapPreviewUrl', 'privateGalleryCoverUrl'].includes(field)) {
      site[field] = value;
    } else if (group === 'site.serviceImages' && field) site.serviceImages[field] = value;
    else if (group === 'site.additionalImages' && item) site.additionalImages.push(value);
    else if (group === 'site.home.featuredSites.*' && ['logoUrl', 'previewUrl'].includes(field)) {
      site.home.featuredSites.push({ [field]: value });
    }
  }
  return profilePhotos(site, false);
}
