import type { Route } from '@playwright/test';

import { assertNoHorizontalOverflow, expect, test } from './fixtures';

const siteSettingsFixture = {
  siteName: 'Atelier Cadrora', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
  contactEmail: null, contactPhone: null, contactAddress: null, serviceArea: null,
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  enabledServices: ['wedding', 'family', 'brand', 'corporate', 'children'],
  homeGalleries: { enabled: true, limit: 6 },
  analyticsMeasurementId: null, themeMode: 'both', updatedAt: '2026-09-23T00:00:00.000Z',
};

function hideDirectory(route: Route) {
  return route.fulfill({ json: { ...siteSettingsFixture, galleryDirectoryEnabled: false } });
}

test.describe('site vitrine statique', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/site', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(siteSettingsFixture) }));
    await page.route('**/api/v1/services', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await page.route(/\/api\/v1\/galleries(?:\?.*)?$/u, async (route) => {
      await route.fulfill({
        body: JSON.stringify({ code: 'E2E_GALLERY_OFFLINE', message: 'errors.serviceUnavailable', requestId: 'e2e' }),
        contentType: 'application/json',
        status: 503,
      });
    });
  });

  for (const language of ['fr', 'en']) {
    for (const outcome of ['loaded', 'failed'] as const) {
      test(`transparent featured logo preserves its preview until the display image ${outcome}: ${language}`, async ({ page }) => {
        let releaseDisplay = () => {};
        const displayGate = new Promise<void>((resolve) => { releaseDisplay = resolve; });
        await page.route(/\/brand\/(?:responsive\/atelier-giulia-logo-\d+\.webp|atelier-giulia-logo\.png)$/u, async (route) => {
          if (route.request().url().endsWith('-32.webp')) { await route.continue(); return; }
          await displayGate;
          if (outcome === 'failed') await route.abort();
          else await route.continue();
        });
        try {
          await page.goto(`/${language}/`, { waitUntil: 'domcontentloaded' });
          const logo = page.locator('.featured-site-card__logo');
          await logo.scrollIntoViewIfNeeded();
          const preview = logo.locator('.progressive-photo__preview');
          const display = logo.locator('.progressive-photo__optimized');
          await expect(display).toHaveCount(1);
          await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
          await expect(preview).toHaveCSS('opacity', '1');
          await expect(display).toHaveCSS('opacity', '0');
          releaseDisplay();
          await expect.poll(() => display.evaluate((image: HTMLImageElement) => image.complete)).toBe(true);
          if (outcome === 'loaded') {
            await expect(preview).toHaveCSS('opacity', '0');
            await expect(display).toHaveCSS('opacity', '1');
            await expect.poll(() => display.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
          } else {
            await expect(preview).toHaveCSS('opacity', '1');
            await expect(display).toHaveCSS('opacity', '0');
            await expect(logo).not.toHaveClass(/progressive-photo--ready/u);
          }
        } finally { releaseDisplay(); }
      });
    }
  }

  test('editorial Home exposes owner-resolved copy while its selected photo loads', async ({ page }) => {
    let releaseImage = () => {};
    const imageReady = new Promise<void>((resolve) => { releaseImage = resolve; });
    await page.route('**/home-hero-image/**', async (route) => {
      await imageReady;
      await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="853"><rect width="1280" height="853" fill="#a65"/></svg>' });
    });
    try {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const hero = page.locator('.site-hero');
      await expect(hero.locator('.site-hero__copy')).toBeVisible();
      await expect(page.locator('.site-startup')).toHaveCount(0);
      await expect(page.locator('.session-home__stage')).not.toHaveAttribute('inert');
      await expect(hero.locator('.progressive-photo')).toHaveCSS('opacity', '0');
      releaseImage();
      await expect(page.locator('.site-startup')).toHaveCount(0);
      await expect(page.locator('.session-home__stage')).toHaveCSS('opacity', '1');
      await expect(hero.locator('.site-hero__copy')).toBeVisible();
    } finally { releaseImage(); }
  });

  test('the Home copy remains available when its photo fails', async ({ page }) => {
    await page.route('**/home-hero-image/**', (route) => route.fulfill({ status: 404 }));
    await page.goto('/');
    await expect(page.locator('.site-startup')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('reste utile lorsque les galeries sont indisponibles', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1 })).toContainText(/votre site et vos galeries clients|your website and client galleries/i);
    await expect(page.getByRole('heading', { name: /présentez les séances|present the sessions/i })).toBeVisible();
    await expect(page.locator('.gallery-notice[role="status"]')).toContainText(/ne sont pas disponibles pour le moment|unavailable right now/i);
    await expect(page.getByRole('link', { name: /ouvrir la galerie démo|open demo gallery/i })).toBeVisible();
    await expect(page.locator('.public-footer__credit')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  });

  test('présente les tarifs du service sans annuaire de galeries', async ({ page }) => {
    await page.route('**/api/v1/site', hideDirectory);
    await page.route('**/api/v1/services', (route) => route.fulfill({
      body: JSON.stringify([{ id: 'wedding', isBuiltin: true, sortOrder: 0, enabled: true, showOnHome: true,
        imageRevision: null, imageSources: [], copy: {
          fr: { title: 'Mariages', shortDescription: 'Vos moments', description: 'Une journée à raconter.', points: ['Préparation'],
            duration: '8 heures', priceRange: '2 000 $ à 3 000 $', details: 'Rencontre et galerie privée incluses.' },
          en: { title: 'Weddings', shortDescription: 'Your moments', description: 'A day to tell.', points: ['Planning'],
            duration: '8 hours', priceRange: '$2,000 to $3,000', details: 'Consultation and private gallery included.' },
        } }]), contentType: 'application/json', status: 200,
    }));
    await page.goto('/services');

    await expect(page.getByRole('navigation', { name: /navigation principale|primary navigation/i })
      .getByRole('link', { name: /galeries|galleries/i })).toHaveCount(0);
    await expect(page.locator('.service-detail-card')).not.toContainText('2 000 $ à 3 000 $');
    await page.getByRole('button', { name: /nécessaire seulement|necessary only/i }).click();
    await page.getByRole('button', { name: 'Découvrir cette séance' }).click();
    const dialog = page.getByRole('dialog', { name: 'Mariages' });
    await expect(dialog).toContainText('2 000 $ à 3 000 $');
    await expect(dialog).toContainText('8 heures');
    await expect(dialog).toContainText('Rencontre et galerie privée incluses.');
    await expect(dialog.getByRole('link', { name: 'Découvrir le portfolio' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('le portfolio reste consultable dans les deux langues sans annuaire de galeries', async ({ page }) => {
    await page.route('**/api/v1/site', hideDirectory);
    const imageSources = [
        { url: '/portfolio-media/portfolio-1/preview', width: 320, height: 213 },
        { url: '/portfolio-media/portfolio-1/small', width: 640, height: 427 },
        { url: '/portfolio-media/portfolio-1/medium', width: 960, height: 640 },
        { url: '/portfolio-media/portfolio-1/large', width: 1280, height: 853 },
    ];
    const portfolioCollection = {
      id: 'collection-1', slug: 'mariages', categoryId: 'wedding', sortOrder: 0, published: true,
      copy: { fr: { title: 'Mariages', description: 'Une histoire en images.' },
        en: { title: 'Weddings', description: 'A story in images.' } },
      coverPhotoId: 'portfolio-1', coverSources: imageSources, photoCount: 1,
    };
    await page.route('**/api/v1/portfolio/categories', (route) => route.fulfill({
      body: JSON.stringify([{ id: 'wedding', copy: { fr: 'Mariage', en: 'Wedding' } }]),
      contentType: 'application/json', status: 200,
    }));
    await page.route('**/api/v1/portfolio', (route) => route.fulfill({ body: JSON.stringify([portfolioCollection]),
      contentType: 'application/json', status: 200 }));
    await page.route('**/api/v1/portfolio/mariages', (route) => route.fulfill({ body: JSON.stringify({
      ...portfolioCollection, photos: [{ id: 'portfolio-1', collectionId: 'collection-1',
        alt: { fr: 'Un couple souriant', en: 'A smiling couple' }, sortOrder: 0, state: 'published', imageSources }],
    }), contentType: 'application/json', status: 200 }));
    await page.route('**/portfolio-media/**', (route) => route.fulfill({
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="213"><rect width="320" height="213" fill="#a86"/></svg>',
      contentType: 'image/svg+xml', status: 200,
    }));
    await page.goto('/portfolio');
    await expect(page.locator('.event-card__tap')).toContainText('Mariages');
    await page.locator('.event-card__tap').click();
    await expect(page).toHaveURL(/\/fr\/portfolio\/mariages\/?$/u);
    await expect(page.getByRole('heading', { level: 1, name: 'Mariages' })).toBeVisible();
    await expect(page).toHaveTitle(/Mariages/u);
    const document = await page.reload();
    expect(document?.status()).toBe(200);
    expect(await document?.text()).toContain('<title>Mariages |');
    await expect(page.getByRole('heading', { level: 1, name: 'Mariages' })).toBeVisible();
    await expect(page.locator('link[rel="canonical"]'))
      .toHaveAttribute('href', 'https://cadrora.com/fr/portfolio/mariages/');
    if (await page.locator('.public-header__language').isHidden()) await page.locator('.public-header__menu').click();
    await page.locator('.public-header__language').click();
    await expect(page).toHaveURL(/\/en\/portfolio\/mariages\/?$/u);
    if (await page.locator('.public-nav--open').count()) await page.locator('.public-header__menu').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Weddings' })).toBeVisible();
    await expect(page.locator('link[rel="alternate"][hreflang="fr"]'))
      .toHaveAttribute('href', 'https://cadrora.com/fr/portfolio/mariages/');
    const portfolioPhoto = page.locator('.photo-grid .progressive-photo');
    await expect(portfolioPhoto).toHaveCount(1);
    await portfolioPhoto.scrollIntoViewIfNeeded();
    await expect(portfolioPhoto.locator('.progressive-photo__preview')).toHaveAttribute('src', '/portfolio-media/portfolio-1/preview');
    await expect(portfolioPhoto.locator('.progressive-photo__optimized')).toHaveAttribute('srcset', /\/portfolio-media\/portfolio-1\/small 640w/u);
    await page.locator('.photo-tile').click();
    await expect(page.locator('.modal--photo-viewer')).toBeVisible();
    await expect(page.locator('.photo-viewer__favorite, .photo-viewer__retouch, .photo-viewer__download')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  });

  test('ne référence pas la page Galeries et rétablit le référencement du Portfolio', async ({ page }) => {
    await page.route('**/api/v1/site', (route) => route.fulfill({
      body: JSON.stringify({ ...siteSettingsFixture, galleryDirectoryEnabled: true }),
      contentType: 'application/json', status: 200,
    }));
    await page.goto('/galleries');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');
    const menuButton = page.getByRole('button', { name: /ouvrir le menu|open menu/i });
    if (await menuButton.isVisible()) await menuButton.click();
    await page.getByRole('navigation', { name: /navigation principale|primary navigation/i })
      .getByRole('link', { name: 'Portfolio' }).click();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index,follow');
  });

  test('présente les sites créés avec Cadrora dans les deux langues', async ({ page }) => {
    await page.route('**/api/v1/site', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await page.goto('/');

    const card = page.locator('.featured-site-card');
    await expect(page.getByRole('heading', { name: 'Deux façons de présenter votre travail.' })).toBeVisible();
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute('href', 'https://ateliergiulia.com/');
    await expect(card).toHaveAttribute('rel', 'noopener');
    await expect(card.locator('.featured-site-card__logo .progressive-photo__preview')).toHaveAttribute('src', '/brand/responsive/atelier-giulia-logo-32.webp');
    await expect(card).toContainText('Visiter le site');

    await page.getByRole('button', { name: 'Afficher en EN' }).click();
    await expect(page.getByRole('heading', { name: 'One platform, two ways to present your work.' })).toBeVisible();
    await expect(card).toContainText('Visit the website');
    await assertNoHorizontalOverflow(page);
  });

  test('ouvre les nouvelles pages en haut après une navigation depuis le bas', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('cadrora-privacy-consent-v1', 'necessary'));
    await page.goto('/');
    await expect(page.locator('.site-startup')).toHaveCount(0);
    const contactCta = page.locator('.public-footer a[href="/fr/contact"]');
    await contactCta.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await contactCta.click();
    await expect(page).toHaveURL('/fr/contact');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await page.locator('.public-footer a[href="/fr/contact"]').click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await page.locator('.public-footer a[href="/fr/privacy"]').click();
    await expect(page).toHaveURL('/fr/privacy');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('publie les coordonnees sans formulaire ni dependance distante', async ({ page, baseURL }) => {
    await page.route('**/api/v1/site', async (route) => {
      await route.fulfill({
        body: JSON.stringify({
          ...siteSettingsFixture,
          contactEmail: 'studio@runtime.example',
          contactPhone: '+1 438 555-0199',
          contactAddress: '456 rue du Studio, Québec',
          serviceArea: 'Québec et Charlevoix',
          map: { centerLatitude: 45.5019, centerLongitude: -73.5674, radiusKm: 175 },
        }),
        contentType: 'application/json',
      });
    });
    const remoteRequests: string[] = [];
    const localOrigin = new URL(baseURL ?? '').origin;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin !== localOrigin) remoteRequests.push(request.url());
    });

    await page.goto('/contact');

    await expect(page.getByRole('heading', { level: 1 })).toContainText(/un exemple de page contact|an example contact page/i);
    await expect(page.getByRole('link', { name: '+1 438 555-0199' })).toHaveAttribute('href', 'tel:+14385550199');
    await expect(page.getByRole('link', { name: 'studio@runtime.example' })).toHaveAttribute('href', 'mailto:studio@runtime.example');
    await expect(page.getByText('456 rue du Studio, Québec')).toBeVisible();
    await expect(page.getByText('Québec et Charlevoix')).toBeVisible();
    await expect(page.getByText('bonjour@example.test')).toHaveCount(0);
    await expect(page.getByText(/coordonnées sont fictives|demonstration details/i)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /là où nous créons|where we create/i })).toBeVisible();
    await expect(page.getByText(/175 km/)).toBeVisible();
    await expect(page.locator('.service-area-map__preview-image')).toBeVisible();
    await expect(page.locator('.service-area-map__preview')).toContainText(/afficher la carte|display the map/i);
    const previewGap = await page.locator('.service-area-map__visual').evaluate((visual) =>
      visual.getBoundingClientRect().bottom - visual.querySelector('.service-area-map__preview')!.getBoundingClientRect().bottom);
    expect(Math.abs(previewGap)).toBeLessThan(1);
    await expect(page.getByText(/map is supplied by OpenStreetMap|carte est fournie par OpenStreetMap/i)).toHaveCount(0);
    await expect(page.getByRole('link', { name: /zone de service sur google maps|service area in google maps/i })).toBeVisible();
    await expect(page.locator('iframe[src*="google.com/maps"], iframe[src*="openstreetmap.org"]')).toHaveCount(0);
    await expect(page.locator('form')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
    expect(remoteRequests).toEqual([]);

    await page.route('https://www.openstreetmap.org/export/embed.html?**', (route) => route.abort());
    await page.getByRole('button', { name: /afficher la carte|display the map/i }).click();
    await expect(page.locator('iframe[src*="openstreetmap.org/export/embed.html"]')).toHaveCount(1);
    await expect(page.locator('iframe[src*="layer=shortbread"]')).toHaveCount(1);
    await expect(page.locator('.service-area-map__preview')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /OpenStreetMap contributors/i })).toBeVisible();
  });

  test('charge GA4 avec un identifiant D1 fictif seulement après consentement', async ({ page }) => {
    const measurementId = 'G-TEST123456';
    const tagRequests: string[] = [];
    await page.route('**/api/v1/site', async (route) => {
      await route.fulfill({
        body: JSON.stringify({ ...siteSettingsFixture, analyticsMeasurementId: measurementId }),
        contentType: 'application/json',
      });
    });
    await page.route('https://www.googletagmanager.com/gtag/js?**', async (route) => {
      tagRequests.push(route.request().url());
      await route.fulfill({ body: '', contentType: 'text/javascript' });
    });

    await page.goto('/contact');
    await expect(page.locator('script[data-cadrora-analytics]')).toHaveCount(0);
    expect(tagRequests).toEqual([]);

    await page.getByRole('button', { name: /autoriser l'analyse|allow analytics/i }).click();
    await expect(page.locator('script[data-cadrora-analytics]')).toHaveAttribute('src', `https://www.googletagmanager.com/gtag/js?id=${measurementId}`);
    await expect.poll(() => tagRequests.length).toBe(1);
    expect(await page.evaluate(() => (window as Window & { dataLayer?: unknown[][] }).dataLayer?.some((entry) => entry[0] === 'event' && entry[1] === 'page_view' && (entry[2] as { page_path?: string }).page_path === '/fr/contact/' && Object.prototype.toString.call(entry) === '[object Arguments]'))).toBe(true);

    await page.getByRole('link', { name: /accueil|home/i }).first().click();
    await expect(page).toHaveURL('/fr');
    await expect.poll(() => page.evaluate(() => (window as Window & { dataLayer?: unknown[][] }).dataLayer?.some((entry) => entry[0] === 'event' && entry[1] === 'page_view' && (entry[2] as { page_path?: string }).page_path === '/fr'))).toBe(true);
    expect(await page.evaluate(() => (window as Window & { dataLayer?: unknown[][] }).dataLayer?.some((entry) => entry[0] === 'consent' && entry[1] === 'update' && (entry[2] as { analytics_storage?: string }).analytics_storage === 'denied'))).toBe(false);
    expect(tagRequests).toHaveLength(1);
  });

  test('ne montre pas de carte si le rayon est absent des reglages', async ({ page }) => {
    await page.route('**/api/v1/site', async (route) => {
      await route.fulfill({
        body: JSON.stringify({
          ...siteSettingsFixture,
          map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
        }),
        contentType: 'application/json',
      });
    });
    await page.goto('/contact');
    await expect(page.locator('.service-area-map')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('Contact ends near its footer and uses the logo to return Home', async ({ page }) => {
    await page.route('**/api/v1/site', (route) => route.fulfill({
      body: JSON.stringify({
        ...siteSettingsFixture,
        contactEmail: 'hello@example.test', contactPhone: '', contactAddress: '', serviceArea: '',
        map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
      }),
      contentType: 'application/json',
    }));
    await page.goto('/contact');
    await expect(page.locator('.contact-page__expectations')).toBeVisible();
    await expect(page.locator('.contact-page__back')).toHaveCount(0);
    const gap = await page.evaluate(() => {
      const lastSection = document.querySelector('.contact-page__expectations');
      const footer = document.querySelector('.public-footer');
      if (!lastSection || !footer) return Infinity;
      return footer.getBoundingClientRect().top - lastSection.getBoundingClientRect().bottom;
    });
    expect(gap).toBeLessThan(120);
    await page.locator('.public-brand').click();
    await expect(page).toHaveURL('/fr');
  });

  test('garde le repli compilé si D1 est indisponible, mais respecte les champs D1 vidés', async ({ page }) => {
    await page.route('**/api/v1/site', async (route) => {
      await route.fulfill({
        body: JSON.stringify({ code: 'SITE_OFFLINE', message: 'errors.serviceUnavailable', requestId: 'e2e' }),
        contentType: 'application/json',
        status: 503,
      });
    });
    await page.goto('/contact');
    await expect(page.getByRole('link', { name: 'bonjour@example.test' })).toBeVisible();

    await page.unroute('**/api/v1/site');
    await page.route('**/api/v1/site', async (route) => {
      await route.fulfill({
        body: JSON.stringify({
          ...siteSettingsFixture,
          contactEmail: '', contactPhone: '', contactAddress: '', serviceArea: '',
          map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
        }),
        contentType: 'application/json',
      });
    });
    await page.reload();
    await expect(page.getByRole('link', { name: 'bonjour@example.test' })).toHaveCount(0);
    await expect(page.getByText(/les coordonnées ne sont pas encore publiées|contact details are not published yet/i)).toBeVisible();
    await expect(page.locator('a[href*="/contact"], a[href^="tel:"], a[href^="mailto:"], .contact-page__expectations')).toHaveCount(0);
  });

  test('reveals landing cards with motion unless the visitor requests reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => localStorage.setItem('cadrora-privacy-consent-v1', 'necessary'));
    await page.goto('/');
    const heroCopy = page.locator('.site-hero__copy');
    await expect(page.locator('.site-startup')).toHaveCount(0);
    await expect(page.locator('.session-home__stage')).toHaveCSS('opacity', '1');
    await expect(heroCopy).toBeVisible();
    // Editorial content is usable before the separately fading photograph.
    await expect(page.locator('.site-hero__art > .progressive-photo')).toHaveCSS('transition-duration', '1s');
    const demoCard = page.locator('.demo-experience-card').first();
    await demoCard.scrollIntoViewIfNeeded();
    await expect(demoCard).toHaveClass(/motion-reveal--visible/);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await demoCard.evaluate((element) => getComputedStyle(element).transitionDuration)).toBe('0s');
  });

  test('présente les cinq services de démonstration', async ({ page }) => {
    await page.goto('/services');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/un exemple de page séances|an example sessions page/i);
    await expect(page.getByRole('heading', { name: /mariages|weddings/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /photos d’entreprise|workplace photography/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /portraits d’enfants|children’s portraits/i })).toBeVisible();
    await expect(page.locator('.service-detail-card .service-photo')).toHaveCount(5);
    await assertNoHorizontalOverflow(page);
  });

  test('présente les galeries de démonstration', async ({ page }) => {
    await page.goto('/galleries');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/galeries photo de démonstration|demo photo galleries/i);
    await expect(page.getByRole('heading', { name: /explorer les collections|explore the collections/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /essayer la recherche de photos avec l’ia|try finding photos with ai/i })).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  });

  test('explique les outils facultatifs sur la page de confidentialité', async ({ page }) => {
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { name: /retrouver vos photos|finding photos of yourself/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /mesure des visites et carte|analytics and the contact map/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /nécessaire seulement|necessary only/i })).toBeVisible();
    await assertNoHorizontalOverflow(page);
  });

  test('ne conserve pas de redirection depuis l ancienne route events', async ({ page }) => {
    await page.goto('/events');

    await expect(page).toHaveURL(/\/events$/u);
    await expect(page.getByRole('heading', { level: 1 })).not.toContainText(/histoires à retrouver|stories to return/i);
  });

  test('garde la navigation et les actions principales compactes sur telephone', async ({ page }) => {
    await page.route('**/api/v1/site', route => route.fulfill({ json: { ...siteSettingsFixture, siteName: 'Cadrora' } }));
    await page.setViewportSize({ width: 330, height: 740 });
    await page.addInitScript(() => localStorage.setItem('cadrora-privacy-consent-v1', 'necessary'));
    await page.goto('/');

    const header = page.locator('.public-header');
    expect((await header.boundingBox())?.height).toBeLessThan(85);
    const actions = await page.locator('.site-hero .site-actions .button').all();
    expect(actions).toHaveLength(2);
    const actionRows = await page.locator('.site-hero .site-actions .button').evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().y));
    expect(Math.abs((actionRows[0] ?? 0) - (actionRows[1] ?? 0))).toBeLessThan(1);
    await expect(page.locator('.site-hero__ai-card')).toHaveCount(0);
    await expect(page.locator('.public-brand__name')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await page.getByRole('button', { name: /ouvrir le menu|open menu/i }).click();
    await expect(page.getByRole('navigation', { name: /navigation principale|primary navigation/i })).toBeVisible();
    await page.getByRole('navigation', { name: /navigation principale|primary navigation/i }).getByRole('link', { name: /exemple de site|example website/i }).click();
    await expect(page.locator('#featured-sites-title')).toBeInViewport();
    await expect(page.getByRole('button', { name: /ouvrir le menu|open menu/i })).toBeVisible();
    await assertNoHorizontalOverflow(page);
  });

  test('un nom long reste entier avec des commandes séparées et utilisables au clavier', async ({ page }) => {
    const siteName = 'Studio de photographie et portraits';
    await page.route('**/api/v1/site', route => route.fulfill({ json: { ...siteSettingsFixture, siteName } }));
    await page.setViewportSize({ width: 330, height: 740 });
    await page.addInitScript(() => localStorage.setItem('cadrora-privacy-consent-v1', 'necessary'));
    await page.goto('/');
    const brand = page.locator('.public-brand__name');
    await expect(brand).toHaveText(siteName);
    await expect(brand).toBeVisible();
    expect(await brand.evaluate(element => element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth)).toBe(true);
    const bounds = await page.locator('.public-header').evaluate(element => {
      const brand = element.querySelector('.public-brand')!.getBoundingClientRect();
      const controls = element.querySelector('.public-header__controls')!.getBoundingClientRect();
      return brand.bottom <= controls.top || brand.right <= controls.left;
    });
    expect(bounds).toBe(true);
    await assertNoHorizontalOverflow(page);
    for (const control of await page.locator('.public-header__controls button').all()) {
      await control.focus();
      await expect(control).toBeFocused();
      expect(await control.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return hit === element || element.contains(hit);
      })).toBe(true);
    }
    // Its accessible name changes from Open to Close when expanded.
    const menu = page.locator('.public-header__menu');
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  test('garde la legende photo lisible en theme sombre', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('cadrora-theme', 'dark');
      localStorage.setItem('cadrora-privacy-consent-v1', 'necessary');
    });
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const caption = page.locator('.site-hero__art figcaption');
    await expect(caption).toBeVisible();
    expect(await caption.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(255, 255, 255)');
    expect(await caption.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  });
});

test('presente les galeries publiees avec une couverture plein cadre et les visages visibles', async ({ page }) => {
  await page.route('**/api/v1/site', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(siteSettingsFixture) }));
  await page.route('**/media/demo-ai-face-search/demo-ai-01/0/*', async (route) => {
    await route.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#ad806a"/></svg>', contentType: 'image/svg+xml' });
  });
  await page.route(/\/api\/v1\/galleries(?:\?.*)?$/u, async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        events: [{
          id: 'demo-ai-face-search', slug: 'find-your-photos', title: 'Find your photos',
          description: 'A portrait gallery', service: 'portrait', startsAt: '2026-09-20T15:00:00.000Z',
          timezone: 'America/Toronto', coverPhotoId: 'demo-ai-01', coverPhotoUrl: '/media/demo-ai-face-search/demo-ai-01/0/medium', visibility: 'published',
          access: 'public', allowDownloads: true, faceSearchEnabled: true,
          nearbySearchEnabled: true, showPhotoMetadata: true, retouchSelectionEnabled: true, retentionDays: null,
          revision: 1, createdAt: '2026-09-18T15:00:00.000Z', updatedAt: '2026-09-20T15:00:00.000Z',
        }],
        protectedGalleries: [{
          id: 'private-sample', slug: 'family-afternoon', title: 'A family afternoon', description: 'An afternoon worth keeping.',
          startsAt: '2026-09-21T15:00:00.000Z', createdAt: '2026-09-19T15:00:00.000Z', service: 'family',
        }],
        nextCursor: null,
      }),
      contentType: 'application/json',
    });
  });
  await page.route(/\/api\/v1\/galleries\/private-sample(?:\/photos)?(?:\?.*)?$/u, async (route) => {
    await route.fulfill({
      status: 401, contentType: 'application/json',
      body: JSON.stringify({ code: 'EVENT_ACCESS_REQUIRED', message: 'errors.eventAccessRequired', requestId: 'e2e' }),
    });
  });
  await page.route('**/api/v1/galleries/private-sample/preview', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'private-sample', slug: 'family-afternoon', title: 'A family afternoon',
        description: 'An afternoon worth keeping.', service: 'family', startsAt: '2026-09-21T15:00:00.000Z',
        createdAt: '2026-09-19T15:00:00.000Z',
      }),
    });
  });

  await page.goto('/galleries', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Find your photos' })).toBeVisible();
  const cover = page.locator('.event-card:not(.event-card--protected) .progressive-photo');
  const image = cover.locator('.progressive-photo__preview');
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty('naturalWidth', 800);
  expect(await image.evaluate((element) => getComputedStyle(element).objectFit)).toBe('cover');
  await expect(image).toHaveAttribute('src', '/media/demo-ai-face-search/demo-ai-01/0/thumb');
  await expect(cover.locator('.progressive-photo__optimized')).toHaveAttribute('srcset', /thumb 480w/u);
  const coverSize = await cover.evaluate((element) => Math.ceil(element.clientWidth));
  await expect(cover.locator('.progressive-photo__optimized')).toHaveAttribute('sizes', `${coverSize}px`);
  await expect(cover).toHaveClass(/progressive-photo--ready/u);
  await expect(page.locator('.event-card').first().locator('a')).toHaveAttribute('href', '/e/private-sample');
  await expect(page.locator('.event-card').nth(1).locator('a')).toHaveAttribute('href', '/e/find-your-photos');
  await expect(page.locator('.event-card--protected')).toHaveCount(1);
  const protectedCard = page.locator('.event-card--protected');
  await expect(protectedCard.getByRole('heading', { name: 'A family afternoon' })).toBeVisible();
  await expect(protectedCard.locator('.event-card__service')).toHaveText('Famille');
  await expect(page.locator('.event-card:not(.event-card--protected) .event-card__service')).toHaveText('Portrait');
  await expect(protectedCard.getByText('An afternoon worth keeping.')).toBeVisible();
  await expect(protectedCard.locator('.progressive-photo__preview')).toHaveAttribute('src', '/brand/responsive/private-gallery-cover-320.webp');
  expect(await protectedCard.locator('img').evaluateAll((images) => images.every((image) => !image.getAttribute('src')?.startsWith('/media/')))).toBe(true);
  await expect(protectedCard.locator('a')).toHaveAttribute('href', '/e/private-sample');
  const arrowBottomGaps = await page.locator('.event-card').evaluateAll((cards) => cards.map((card) => {
    const arrow = card.querySelector('.event-card__arrow');
    return arrow ? card.getBoundingClientRect().bottom - arrow.getBoundingClientRect().bottom : -1;
  }));
  expect(Math.max(...arrowBottomGaps) - Math.min(...arrowBottomGaps)).toBeLessThan(2);
  await assertNoHorizontalOverflow(page);
  const [preview] = await Promise.all([
    page.waitForResponse('**/api/v1/galleries/private-sample/preview'),
    protectedCard.locator('a').click(),
  ]);
  expect(preview.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'A family afternoon' })).toBeVisible();
  await expect(page.getByText('An afternoon worth keeping.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: /gallery password|mot de passe de la galerie/i })).toBeVisible();
});
