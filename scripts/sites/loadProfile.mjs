import studioMetadata from '../../src/shared/i18n/studioMetadata.json' with { type: 'json' };
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const sitePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

// The same name becomes one VITE_APP_NAME line in GitHub's environment file.
// Validate hand-edited profiles before the installer configures the fork.
export function assertProfileName(name) {
  if (typeof name !== 'string' || !name.trim() || [...name].some((character) => character.codePointAt(0) < 32)) {
    throw new Error('profileNameInvalid');
  }
}

export function loadSiteProfile(siteId, workspace = process.cwd()) {
  if (typeof siteId !== 'string' || !sitePattern.test(siteId)) throw new Error(`Invalid CADRORA_SITE: ${siteId}`);
  const path = resolve(workspace, 'sites', siteId, 'profile.json');
  if (!existsSync(path)) throw new Error(`Unknown CADRORA_SITE: ${siteId}`);
  const profile = JSON.parse(readFileSync(path, 'utf8'));
  assertProfileName(profile?.name);
  if (profile.id !== siteId ||
      typeof profile.document?.description !== 'string' || !profile.document.description.trim()) {
    throw new Error(`Invalid site profile: ${siteId}`);
  }
  if (typeof profile.heroImageUrl !== 'string' || !/^\/brand\/[a-z0-9-]+\.webp$/u.test(profile.heroImageUrl)) {
    throw new Error(`Invalid heroImageUrl for site profile: ${siteId}`);
  }
  if (profile.defaultLanguage !== undefined && profile.defaultLanguage !== 'fr' && profile.defaultLanguage !== 'en') {
    throw new Error(`Invalid defaultLanguage for site profile: ${siteId}`);
  }
  if (profile.startupPresentation !== undefined && profile.startupPresentation !== 'media') {
    throw new Error(`Invalid startupPresentation for site profile: ${siteId}`);
  }
  if (profile.homeImagePreload !== undefined && profile.homeImagePreload !== 'full-width') {
    throw new Error(`Invalid homeImagePreload for site profile: ${siteId}`);
  }
  if (profile.document.fonts !== undefined && (!Array.isArray(profile.document.fonts)
      || profile.document.fonts.some((font) => typeof font !== 'string'
        || !new RegExp(`^/sites/${siteId}/fonts/[a-zA-Z0-9-]+\\.woff2$`, 'u').test(font)
        || !existsSync(resolve(workspace, font.slice(1)))))) {
    throw new Error(`Invalid document fonts for site profile: ${siteId}`);
  }
  const { origin, shareImage, pages, locales } = profile.document;
  if (origin !== undefined && (typeof origin !== 'string' || !URL.canParse(origin)
      || new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin)) {
    throw new Error(`Invalid SEO origin for site profile: ${siteId}`);
  }
  if ((origin !== undefined || shareImage !== undefined) && (typeof shareImage !== 'string'
      || !/^\/(?:brand\/[a-z0-9-]+\.(?:png|jpg|webp)|home-hero-image\/large(?:\?source=first-session)?)$/u.test(shareImage))) {
    throw new Error(`Invalid share image for site profile: ${siteId}`);
  }
  // A fork can get its origin from the deployment descriptor. Explicit copy
  // must still be complete. Only an omitted block uses Studio's defaults.
  if ((origin !== undefined || pages !== undefined) && Object.keys(studioMetadata).some((page) =>
    ['fr', 'en'].some((language) => {
      const copy = pages?.[page]?.[language];
      return typeof copy?.title !== 'string' || !copy.title.trim()
        || typeof copy?.description !== 'string' || !copy.description.trim();
    }))) throw new Error(`Missing bilingual SEO copy for site profile: ${siteId}`);
  if (locales !== undefined && ['fr', 'en'].some((language) => typeof locales?.[language] !== 'string'
    || !new RegExp(`^${language}_[A-Z]{2}$`, 'u').test(locales[language]))) {
    throw new Error(`Invalid social locale for site profile: ${siteId}`);
  }
  return profile;
}

export function profileWorkerVars(profile) {
  return {
    SITE_NAME: profile.name,
    SITE_DESCRIPTION: profile.document.description,
    SITE_HERO_IMAGE_URL: profile.heroImageUrl,
    SITE_DEFAULT_LANG: profile.defaultLanguage ?? 'fr',
    SITE_ORIGIN: profile.document.origin ?? '',
  };
}

export function listSiteProfiles(workspace = process.cwd()) {
  return readdirSync(resolve(workspace, 'sites'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && sitePattern.test(entry.name))
    .filter((entry) => existsSync(resolve(workspace, 'sites', entry.name, 'profile.json')))
    .map((entry) => loadSiteProfile(entry.name, workspace));
}

/** Both the Vite app and the static documents must identify the same deployment. */
export function buildMetadata(profile, hostname) {
  const host = hostname?.trim().toLowerCase();
  if (host && (host.length > 253 || !host.includes('.') || host.split('.').some((label) =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label)))) {
    throw new Error('CADRORA_HOSTNAME must be a DNS hostname without a scheme, path or port.');
  }
  const document = profile.document;
  const origin = host ? `https://${host}` : document.origin ?? null;
  const pages = document.pages ?? Object.fromEntries(Object.entries(studioMetadata).map(([key, translations]) =>
    [key, Object.fromEntries(Object.entries(translations).map(([language, copy]) =>
      [language, { title: `${copy.title} | ${profile.name}`, description: copy.description }]))]));
  return {
    origin, pages,
    shareImage: document.shareImage ?? '/home-hero-image/large',
    locales: document.locales ?? { fr: 'fr_CA', en: 'en_CA' },
  };
}
