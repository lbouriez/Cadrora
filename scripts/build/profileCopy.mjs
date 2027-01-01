import { resolve } from 'node:path';

// Requirements come from the components, independently of either dictionary.
// This catches a missing key even when both language files omit it.
const prefix = (name, keys) => keys.map(key => name + '.' + key);
const sections = {
  work: ['portfolio', 'selectedWork', 'viewStory', 'portfolioPage.homeAction'],
  services: ['servicesEyebrow', 'servicesTitle', 'servicesLead', 'servicesLoading', 'servicesPage.viewAll', 'servicesPage.moreInfo'],
  approach: ['approachEyebrow', 'approachTitle', 'approachBody'],
  galleries: ['galleryEyebrow', 'events', 'galleryLead', 'loading', 'eventsUnavailable', 'noEvents'],
  contact: ['contactEyebrow', 'contactCalloutTitle', 'contactCalloutAction'],
  featuredSites: prefix('featuredSites', ['eyebrow', 'title', 'lead', 'enlargeStudio', 'template', 'studioLead', 'storyTitle', 'visit']),
  hosting: prefix('hosting', ['eyebrow', 'title', 'subtitle', 'lead', 'ownership', 'plan', 'amount', 'period', 'caption',
    'mediaBody', 'site', 'photos', 'software', 'domain', 'limitsLink', 'providerTitle', 'providerBody', 'docs', 'note']),
  stack: prefix('stack', ['eyebrow', 'title', 'body', 'setupGuide', 'advanced', 'license', 'cost',
    ...['prepare', 'install', 'customize'].flatMap(key => prefix(key, ['title', 'body']))]),
  workflow: prefix('workflow', ['eyebrow', 'title',
    ...['present', 'share', 'select'].flatMap(key => prefix(key, ['title', 'body']))]),
  faq: ['stack.openGallery', 'stack.readGuide', ...prefix('faq', ['title', 'lightroom.guide',
    ...['hosting', 'lightroom', 'statistics', 'search', 'editing', 'updates'].flatMap(key => prefix(key, ['question', 'answer']))])],
  demo: prefix('demo', ['eyebrow', 'sectionTitle', 'sectionLead', 'aiVisualLabel', 'parksCredits', 'parksCount',
    ...['public', 'private', 'admin', 'ai', 'parks'].flatMap(item => ['Eyebrow', 'Title', 'Body', 'Action'].map(key => item + key))]),
};

export function requiredProfileKeys(site) {
  const { home } = site;
  const keys = ['home', 'contact', 'contactTitle', 'contactBody', 'contactUnavailable', 'footerTagline',
    'contactAddress', 'contactEmail', 'contactPhone', 'contactCopyEmail', 'contactCopied', 'contactCopyFailed',
    'contactServiceArea', 'contactLoading', 'contactLoadFailed', 'backHome', 'contactExpectation1', 'contactExpectation2', 'contactExpectation3', 'contactExpectationEyebrow', 'contactExpectationTitle',
    'heroEyebrow', 'heroTitle', 'heroLead', 'heroArtCaption', 'heroImageAlt', 'services', 'about', 'portfolio', 'events',
    'primaryNavigation', 'skipContent', 'openMenu', 'closeMenu', 'footerNavigation', 'footerCredit', 'footerVersion', 'themeDark', 'themeLight', 'privacy', 'installCadrora',
    ...prefix('aboutPage', ['body', 'title', 'imageAlt']),
    ...prefix('portfolioPage', ['title', 'lead', 'emptyCollections', 'unavailable']),
    ...prefix('servicesPage', ['booking', 'bookingSite', 'closeDetails', 'contactAction', 'contactContext', 'descriptionLabel',
      'durationLabel', 'goodToKnowLabel', 'includedLabel', 'priceLabel', 'tariffContact', 'confirmTariff', 'tariffsLabel'])];
  if (site.heroAccentImageUrl && home.presentation !== 'editorial') keys.push('heroAiLabel', 'heroAiValue');
  if (home.layout) keys.push('heroEmphasis');
  if (home.layout === 'studio') keys.push('viewStory', 'studioSessionsAction', 'contactCalloutAction', 'serviceDetails', 'priceOnRequest');
  if (home.layout === 'product') keys.push('heroCollection', ...prefix('productNav', ['demo', 'examples', 'hosting', 'installation']));
  if (home.showProof) keys.push('productProofLabel', ...prefix('productProof', ['free', 'private', 'open']));
  if (site.demo) keys.push('sampleContact', 'adminDemo', 'footerDemo', 'servicesPage.exampleNotice', ...prefix('demo', ['photographer', 'close', 'readOnly', 'shared', 'favorites', 'retouch', 'local']));
  for (const section of home.sections) {
    if (section === 'featuredSites' && !home.featuredSites?.length) continue;
    if (section === 'demo' && !site.demo) continue;
    keys.push(...sections[section]);
  }
  return new Set([
    ...prefix('gallery', keys),
    ...[home.primaryAction, home.secondaryAction].flatMap(action => [action.labelKey, action.shortLabelKey]),
    ...(home.featuredSites ?? []).map(item => item.descriptionKey),
  ]);
}

export function copyLeaves(object, parent = '') {
  return Object.entries(object).flatMap(([name, value]) => {
    const path = parent ? parent + '.' + name : name;
    return value && typeof value === 'object' && !Array.isArray(value) ? copyLeaves(value, path) : [[path, value]];
  });
}

export function validateProfileCopy(site, resources) {
  const required = requiredProfileKeys(site);
  const errors = [];
  const overrides = Object.fromEntries(['fr', 'en'].map(language => [language, new Map(copyLeaves(site.copy[language]))]));
  for (const language of ['fr', 'en']) {
    const shared = new Map(copyLeaves(resources[language]));
    const own = overrides[language];
    for (const [key, value] of own) {
      if (typeof value !== 'string' || [...required].some(name => name.startsWith(key + '.'))) {
        errors.push(language + ' invalid override ' + key);
      }
    }
    for (const key of overrides[language === 'fr' ? 'en' : 'fr'].keys()) {
      if (!own.has(key)) errors.push(`${language} override ${key}`);
    }
    for (const key of required) {
      // A nested object can shadow a shared leaf, including an empty object
      // that contributes no keys to the flattened override list.
      const override = own.has(key) ? own.get(key) : key.split('.').reduce((group, part) => group?.[part], site.copy[language]);
      const value = override === undefined ? shared.get(key) : override;
      const optional = ['gallery.heroArtCaption', 'gallery.heroEmphasis', 'gallery.heroImageAlt', 'gallery.aboutPage.imageAlt'].includes(key);
      if (typeof value !== 'string' || (!optional && !value.trim()) || value.trim() === key) {
        errors.push(language + ' ' + key);
      }
    }
  }
  if (errors.length) throw new Error(`Missing or invalid bilingual copy for ${site.id}: ${errors.join(', ')}`);
}

/** Load the same FR/EN resources and site alias used by the client. */
export async function sharedCopy(site, root = process.cwd()) {
  const { runnerImport } = await import('vite');
  const { module } = await runnerImport(resolve('src/app/public/i18n.ts'), {
    resolve: { alias: { '@site-definition': resolve(root, 'sites', site.id, 'site.ts') } },
    define: { __CADRORA_SITE_ID__: JSON.stringify(site.id) },
  });
  return module.publicResources;
}
