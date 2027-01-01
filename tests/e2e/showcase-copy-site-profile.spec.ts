import { expect, test, assertNoHorizontalOverflow, publicEvent, publicPhoto } from './fixtures';
import { simulateMissingHomeSnapshot } from './homeDocument';

test.skip(process.env.CADRORA_SITE === 'studio', 'Studio has its own owner-site checks.');

const atelier = process.env.CADRORA_SITE === 'atelier-giulia';

const settings = {
  siteName: atelier ? 'Atelier Giulia' : 'Cadrora', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
  contactEmail: null, contactPhone: null, contactAddress: null, serviceArea: null,
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  enabledServices: ['wedding', 'family', 'corporate', 'children'], analyticsMeasurementId: null, themeMode: 'light',
  galleryDirectoryEnabled: !atelier, sessionsPageEnabled: true, homeGalleries: { enabled: false, limit: 6 },
  updatedAt: '2026-10-19T00:00:00.000Z',
};

test.beforeEach(async ({ page }) => {
  await simulateMissingHomeSnapshot(page);
  await page.route('**/api/v1/services', (route) => route.fulfill({ status: 503 }));
});

for (const language of ['fr', 'en'] as const) {
  test(`Home copy and actions stay clear in ${language}`, async ({ page }) => {
    await page.route('**/api/v1/site', (route) => route.fulfill({ json: settings }));
    if (atelier) {
      await page.route('**/api/v1/services', route => route.fulfill({ json: [{
        id: 'wedding', isBuiltin: true, enabled: true, showOnHome: true, sortOrder: 0, copy: null, imageRevision: 3,
        imageSources: [
          { url: '/service-media/wedding/3/preview', width: 320, height: 200 },
          { url: '/service-media/wedding/3/large', width: 1600, height: 1000 },
        ],
      }] }));
      await page.route('**/service-media/wedding/3/*', route => route.fulfill({
        contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"/>',
      }));
    }
    await page.goto(`/${language}/`);
    await expect(page.locator('.site-startup')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    const consent = page.getByRole('button', { name: /nécessaire seulement|necessary only/i });
    if (await consent.isVisible()) await consent.click();
    await assertNoHorizontalOverflow(page);
    if (atelier) {
      await expect(page.locator('.session-story')).toBeVisible();
      // ADR-055 keeps Atelier's introduction in the page metadata, outside the slide.
      await expect(page.locator('.session-story__introduction')).toHaveCount(0);
      const active = page.locator('.swiper-slide-active');
      await expect(active.getByRole('heading', { level: 1 })).toHaveText(language === 'fr'
        ? 'Mariages et événements' : 'Weddings & events');
      await expect(active.locator('.session-story__photo img[srcset]')).toHaveAttribute('srcset', /wedding\/3\/large/u);
      const open = active.getByRole('button', { name: language === 'fr'
        ? 'Découvrir cette séance' : 'Explore this session', exact: true });
      await expect(open).toBeVisible();
      await expect(page.locator('#demo, a[href*="/contact"]')).toHaveCount(0);
      await open.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('a, .service-details-modal__example-note')).toHaveCount(0);
    } else {
      const french = language === 'fr';
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(french
        ? 'Votre site et vos galeries clients, sur votre domaine.' : 'Your website and client galleries, on your domain.');
      await expect(page.locator('.site-hero__proof')).toContainText('Cloudflare');
      await expect(page.locator('#public-navigation a')).toHaveText(french
        ? ['Démo', 'Exemple de site', 'Coûts', 'Installation'] : ['Demo', 'Example website', 'Costs', 'Setup']);
      expect(await page.locator('#demo, #examples, #hosting, #installation, #services').evaluateAll(
        items => items.map(item => item.id))).toEqual(['demo', 'examples', 'hosting', 'installation', 'services']);
      const destinations = [
        '/e/lumiere-et-promesses', '/e/instants-en-famille', '/admin/login?demo=1',
        '/e/parcs-500', '/e/find-your-photos/find',
      ];
      const demos = page.locator('#demo a');
      await expect(demos).toHaveCount(destinations.length);
      expect(await demos.evaluateAll(links => links.map(link => link.getAttribute('href')))).toEqual(destinations);
      await expect(page.locator('#demo a[href="/e/parcs-500"]')).toHaveAccessibleName(
        french ? 'Explorer les 500 photos' : 'Explore all 500 photos',
      );
      const preview = page.getByRole('link', { name: french ? /Agrandir la capture/ : /Enlarge the Studio/ });
      await expect(preview).toHaveAttribute('href', `/brand/studio-preview-${language}.webp`);
      await preview.scrollIntoViewIfNeeded();
      await expect(preview.locator('.progressive-photo')).toHaveClass(/progressive-photo--ready/u);
      await expect(page.locator('#services article')).toHaveCount(3);
      await expect(page.locator('#services a[href$="/services"]')).toBeVisible();
      await page.locator('.site-hero .site-actions a[href="#installation"]').click();
      await expect(page.locator('#stack-title')).toBeInViewport();
      const beginnerGuide = french ? '/fr/guides/installation/' : '/en/guides/setup/';
      await expect(page.locator('#installation a.button')).toHaveAttribute('href', beginnerGuide);
      await expect(page.locator('#hosting a[href^="/guides/hosting/"]')).toHaveAttribute('href', `/guides/hosting/#budget-${language}`);
      await expect(page.locator('.product-faq a[data-marketing-action="setup_guide"]')).toHaveAttribute('href', beginnerGuide);
      await expect(page.locator('#installation').getByRole('link', { name: /macOS/ }))
        .toHaveAttribute('href', '/en/guides/deployment/');
      await expect(page.locator('#installation a[href="/en/guides/license/"]')).toBeVisible();
      const heroLink = page.locator('.site-hero .site-actions .button--primary');
      await expect(heroLink).toHaveAccessibleName(french ? 'Ouvrir la galerie démo' : 'Open demo gallery');
      await expect(heroLink).toHaveAttribute('href', '/e/lumiere-et-promesses');
      await expect(page.locator('.site-hero figcaption a')).toHaveAttribute('href', '/e/lumiere-et-promesses');
    }
  });

  if (atelier) {
    test(`A missing catalog never advertises a sample slide or an unavailable contact in ${language}`, async ({ page }) => {
      await page.route('**/api/v1/site', route => route.fulfill({ json: settings }));
      await page.goto(`/${language}/`);
      await expect(page.getByRole('status').filter({ hasText: /séances n’ont pas pu|couldn’t load/i })).toBeVisible();
      await expect(page.locator('.session-story, .service-photo, a[href*="/contact"]')).toHaveCount(0);
      await expect(page.locator('main')).not.toContainText(/racontez-nous votre projet|tell us about your plans/i);
      await assertNoHorizontalOverflow(page);
    });
    continue;
  }
  test(`saved Home actions open the read-only client and photographer views in ${language}`, async ({ page }) => {
    const french = language === 'fr';
    const gallery = { ...publicEvent, slug: 'lumiere-et-promesses', title: 'Lumière et promesses',
      faceSearchEnabled: false, nearbySearchEnabled: false, retentionDays: null };
    const api = '**/api/v1/galleries/lumiere-et-promesses';
    await page.route(api, route => route.fulfill({ json: gallery }));
    await page.route(api + '/photos**', route => route.fulfill({ json: {
      eventRevision: gallery.revision, nextCursor: null,
      photos: [publicPhoto, { ...publicPhoto, filename: 'soirée.jpg', id: 'photo-2', sortKey: '00000002' }],
    } }));
    await page.route('**/e2e/photo-1.svg', route => route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480"><rect width="720" height="480"/></svg>' }));
    const requests: string[] = [];
    page.on('request', request => {
      if (request.url().includes('/api/v1/') && (request.method() !== 'GET' || request.url().includes('/admin/'))) requests.push(request.url());
    });
    const heroLink = page.locator('.site-hero .site-actions .button--primary');
    // A saved introduction can retain the primary action and caption alongside owner edits.
    const fr = { label: 'Photo', title: 'Notre vitrine', description: 'Une introduction.', imageAlt: 'Couple',
      caption: 'Galerie de démonstration' };
    const en = { label: 'Photography', title: 'Our showcase', description: 'An introduction.', imageAlt: 'Couple',
      caption: 'Demo gallery' };
    await page.route('**/api/v1/site', route => route.fulfill({ json: { ...settings, homeHeroCopy: { fr, en, buttons: [
      { href: '#demo-gallery', labels: { fr: 'Découvrir les photographies', en: 'Open the demo gallery' }, variant: 'primary' },
      { href: '#installation', labels: { fr: 'Mon guide', en: 'My guide' }, variant: 'secondary' },
    ] } } }));
    await page.goto(`/${language}/`);
    await expect(page.locator('.site-hero h1')).toHaveText(french ? fr.title : en.title);
    await expect(heroLink).toHaveAttribute('href', '/e/lumiere-et-promesses');
    await expect(page.locator('.site-hero figcaption a')).toHaveAttribute('href', '/e/lumiere-et-promesses');
    await expect(page.locator('.site-hero .button--secondary')).toHaveAccessibleName(french ? 'Mon guide' : 'My guide');
    const [response] = await Promise.all([page.waitForResponse(api), heroLink.click()]);
    expect(response.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(gallery.title);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await page.getByRole('button', { name: french ? 'Voir côté photographe' : 'See the photographer’s view' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(french ? 'Lecture seule' : 'Read only');
    await expect(dialog).toContainText(french ? 'restent dans votre navigateur' : 'stay in your browser');
    await expect(dialog.locator('li')).toHaveText([publicPhoto.filename, 'soirée.jpg', 'soirée.jpg']);
    expect(requests).toEqual([]);
    await assertNoHorizontalOverflow(page);
  });
}
