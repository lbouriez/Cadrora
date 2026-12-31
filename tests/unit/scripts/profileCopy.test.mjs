import { describe, expect, it } from 'vitest';
import { createInstance } from 'i18next';
import { validateProfileCopy } from '../../../scripts/build/profileCopy.mjs';
import { publicResources } from '../../../src/app/public/i18n';
import product from '../../../sites/cadrora/site';
import studio from '../../../sites/studio/site';
import immersive from '../../../sites/atelier-giulia/site';

describe('site profile translation requirements', () => {
  it.each([product, studio, immersive])('accepts the complete $id presentation', site => {
    expect(() => validateProfileCopy(site, publicResources)).not.toThrow();
  });

  const partial = { ...studio, id: 'moon', copy: {
    en: { gallery: { heroTitle: 'Owner EN' } }, fr: { gallery: { heroTitle: 'Owner FR' } },
  } };
  it.each(['fr', 'en'])('renders partial Studio upgrades with readable %s defaults', async language => {
    validateProfileCopy(partial, publicResources);
    const instance = createInstance();
    await instance.init({ lng: language, fallbackLng: false, resources: {} });
    instance.addResourceBundle(language, 'translation', publicResources[language], true, true);
    instance.addResourceBundle(language, 'translation', partial.copy[language], true, true);
    expect(instance.t('gallery.heroTitle')).toBe('Owner ' + language.toUpperCase());
    expect(instance.t('gallery.serviceDetails', { name: 'Moon' })).toContain('Moon');
    for (const key of ['viewStory', 'priceOnRequest', 'contactUnavailable', 'studioSessionsAction', 'selectedWork']) {
      expect(instance.t('gallery.' + key)).toBe(studio.copy[language].gallery[key]);
    }
  });

  it('fails if a required key is missing even in both shared dictionaries', () => {
    const missing = structuredClone(publicResources);
    delete missing.fr.gallery.selectedWork;
    delete missing.en.gallery.selectedWork;
    expect(() => validateProfileCopy(partial, missing)).toThrow(/moon: fr gallery.selectedWork, en gallery.selectedWork/u);
    expect(() => validateProfileCopy(studio, missing)).not.toThrow();
    expect(() => validateProfileCopy(immersive, missing)).not.toThrow();
  });

  it('rejects object overrides that replace a required text in both languages', () => {
    const broken = structuredClone(partial);
    broken.copy.fr.gallery.heroTitle = {};
    broken.copy.en.gallery.heroTitle = {};
    expect(() => validateProfileCopy(broken, publicResources)).toThrow('fr gallery.heroTitle, en gallery.heroTitle');
  });

  it('detects missing short labels, empty overrides and asymmetric translations', () => {
    const broken = structuredClone(partial);
    broken.home.primaryAction.shortLabelKey = 'gallery.myCustomLabel';
    broken.copy.fr.gallery.myCustomLabel = 'Commander';
    broken.copy.en.gallery.heroTitle = '  ';
    expect(() => validateProfileCopy(broken, publicResources)).toThrow(/en override gallery.myCustomLabel.*en gallery.heroTitle/u);
  });
});
