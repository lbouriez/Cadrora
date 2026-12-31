import type { Page } from '@playwright/test';
import { NOW } from './fixtures';

export const session = {
  id: 'family', isBuiltin: true, sortOrder: 1, enabled: false, showOnHome: true,
  copy: {
    fr: { title: 'Le matin', shortDescription: 'Au soleil', description: 'La séance', points: [] },
    en: { title: 'Morning', shortDescription: 'In sunlight', description: 'The session', points: [] },
  },
  imageRevision: 4, mobilePhotoFocus: { x: 13, y: 72 },
  imageSources: [{ url: '/service-media/family/4/preview', width: 320, height: 240 },
    { url: '/service-media/family/4/large', width: 2560, height: 1920 }],
};
const photo = '<svg xmlns="http://www.w3.org/2000/svg" width="2560" height="1920"><rect width="2560" height="1920" fill="#739b92"/><rect width="2560" height="1920" fill="none" stroke="#efcfaf" stroke-width="180"/><circle cx="2350" cy="250" r="125" fill="#23283b"/></svg>';

export async function navigate(page: Page, path: string) {
  await page.evaluate(url => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

export async function owner(page: Page, language: 'fr' | 'en') {
  await page.addInitScript(lang => localStorage.setItem('cadrora-language', lang), language);
  const hero = { title: 'Opening', label: 'Intro', imageAlt: 'View', description: 'Words', caption: '' };
  const settings = {
    siteName: 'Studio', defaultLanguage: language, enabledLanguages: ['fr', 'en'],
    contactEmail: '', contactPhone: '', contactAddress: null, serviceArea: null,
    map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
    enabledServices: ['family'], sessionsPageEnabled: false, galleryDirectoryEnabled: true, aboutEnabled: true,
    analyticsMeasurementId: null, themeMode: 'light', homeGalleries: { enabled: true, limit: 9 },
    homeHeroImageRevision: 7, homeHeroCopy: { fr: hero, en: hero, buttons: [], mobilePhotoAlignment: 'center' },
    updatedAt: NOW, quotaCeilings: { faceLimit: 39000, storageLimitBytes: 9900000000 },
    quotas: { faceLimit: 10000, storageLimitBytes: 2000000000 }, usage: { faces: 0, storageBytes: 0 },
  };
  const cards = [{ ...session, id: 'portrait', enabled: true, showOnHome: false, sortOrder: 0 }, session];
  const writes: unknown[] = [];
  await page.route('**/api/v1/site', route => route.fulfill({ json: settings }));
  await page.route('**/api/v1/services', route => route.fulfill({ json: cards }));
  await page.route('**/service-media/**', route => route.fulfill({ contentType: 'image/svg+xml', body: photo }));
  await page.route('**/api/v1/admin/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = [];
    if (path.endsWith('/session')) body = {
      access: 'manage', authMode: 'password', createdAt: NOW,
      expiresAt: '2030-10-01T00:00:00.000Z', id: 'test-owner', subject: 'owner', revokedAt: null,
    };
    if (path.endsWith('/site')) {
      if (route.request().method() === 'PATCH') {
        const patch: unknown = route.request().postDataJSON();
        writes.push(patch);
        Object.assign(settings, patch);
      }
      body = settings;
    }
    if (path.endsWith('/site/home-hero')) {
      settings.homeHeroCopy = route.request().postDataJSON() as typeof settings.homeHeroCopy;
      body = settings;
    }
    if (path.endsWith('/services')) body = cards.map(card => ({ ...card, revision: 1 }));
    if (path.endsWith('/galleries')) body = { events: [], nextCursor: null };
    await route.fulfill({ json: body });
  });
  await page.goto('/admin/login');
  return { settings, writes, cards };
}
