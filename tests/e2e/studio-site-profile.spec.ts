import { assertNoHorizontalOverflow, expect, test } from './fixtures';
import { simulateMissingHomeSnapshot } from './homeDocument';

test.skip(process.env.CADRORA_SITE !== 'studio', 'Independent Studio profile.');

const services = ['wedding', 'family', 'portrait', 'couples'];
const settings = {
  siteName: 'Studio Lumen', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
  contactEmail: '', contactPhone: '', contactAddress: null, serviceArea: null,
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  enabledServices: services, analyticsMeasurementId: null, themeMode: 'light',
  galleryDirectoryEnabled: true, sessionsPageEnabled: true, aboutEnabled: true,
  homeGalleries: { enabled: false, limit: 6 }, updatedAt: '2026-10-19T00:00:00.000Z',
};
const contactSettings = {
  ...settings, serviceArea: 'Montréal', contactEmail: 'studio@example.org', contactPhone: '+1 514 555 0130',
};
const examples = services.map((id, sortOrder) => ({
  id, sortOrder, enabled: true, showOnHome: sortOrder < 3, isBuiltin: true, copy: null, imageRevision: null, imageSources: [],
}));
const gallery = { events: [], protectedGalleries: [], nextCursor: null };
const work = {
  id: 'collection-1', slug: 'mariages', categoryId: 'wedding', sortOrder: 0, published: true,
  copy: { fr: { title: 'Mariages', description: 'Une histoire en images.' },
    en: { title: 'Weddings', description: 'A story in images.' } },
  coverPhotoId: 'studio-1', coverSources: [{ url: '/portfolio-media/studio-1/small', width: 640, height: 427 }], photoCount: 1,
};
test.beforeEach(async ({ page }) => {
  await simulateMissingHomeSnapshot(page);
  await page.route('**/api/v1/site', route => route.fulfill({ json: settings }));
  await page.route('**/api/v1/services', route => route.fulfill({ json: examples }));
  await page.route('**/api/v1/portfolio', route => route.fulfill({ json: [] }));
  await page.route('**/api/v1/galleries?**', route => route.fulfill({ json: gallery }));
});

for (const language of ['fr', 'en']) {
  test(`Studio without contact or photos presents sessions without dead links in ${language}`, async ({ page }) => {
    await page.goto(`/${language}/`);
    await expect(page.locator('.site-hero__art')).toHaveAttribute('data-phone-focus', 'sample');
    await expect(page.locator('.site-hero__copy .button')).toHaveAttribute('href', '#services');
    await expect(page.locator('a[href*="/contact"], a[href*="/portfolio"], a[href="/galleries"]')).toHaveCount(0);
    await page.locator('.site-hero__copy .button').click();
    await expect(page.locator('#services article')).toHaveCount(3);
    await expect(page.locator('#services-title')).toBeInViewport();
    await page.locator('#services article button').first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('a')).toHaveCount(0);
    await expect(dialog).not.toContainText('$');
    await page.keyboard.press('Escape');
    await page.locator('#services a[href$="/services"]').click();
    await expect(page.locator('.service-detail-card')).toHaveCount(4);
    await expect(page.locator('a[href*="/contact"]')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  });

  test(`About omits the portrait and contact prompt when neither is configured in ${language}`, async ({ page }) => {
    await page.goto(`/${language}/about/`);
    await expect(page.locator('.about-page--text')).toBeVisible();
    await expect(page.locator('.about-page img, a[href*="/contact"]')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  });

  test(`Contact offers a return home for a new studio in ${language}`, async ({ page }) => {
    await page.goto(`/${language}/contact/`);
    await expect(page.locator('.contact-page .product-link')).toHaveAttribute('href', '/' + language);
    await expect(page.locator('.contact-page__expectations, .contact-page__unconfigured')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  });

  test(`Privacy names the studio and hides unavailable contact links in ${language}`, async ({ page }) => {
    await page.goto(`/${language}/privacy/`);
    await expect(page.locator('#privacy-operator')).toContainText(settings.siteName);
    // The English rights paragraph also describes the optional "contact map".
    // Verify the rights information independently from the invitation to write.
    await expect(page.locator('#privacy-rights')).toContainText(language === 'fr'
      ? 'de rectification et de suppression' : 'access, correct or delete');
    await expect(page.locator('.privacy-page__contact')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /want to get in touch|vous souhaitez nous joindre/i })).toHaveCount(0);
    await expect(page.locator('a[href*="/contact"]')).toHaveCount(0);
    await expect(page.locator('#privacy-gallery')).toContainText(/GPS/);
    await expect(page.locator('#privacy-ai')).toContainText(/Cloudflare Vectorize/);
    await assertNoHorizontalOverflow(page);
  });

  test(`Published work and a public contact become available in ${language}`, async ({ page }) => {
    const french = language === 'fr';
    await page.route('**/api/v1/site', route => route.fulfill({ json: contactSettings }));
    await page.route('**/api/v1/portfolio', route => route.fulfill({ json: [work] }));
    await page.route('**/portfolio-media/**', route => route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="427"><rect width="640" height="427"/></svg>' }));
    await page.route('**/api/v1/galleries?**', route => route.fulfill({ json: { ...gallery,
      protectedGalleries: [{ id: 'private', slug: 'private', title: 'Private', description: null,
        startsAt: settings.updatedAt, createdAt: settings.updatedAt, service: null }],
    } }));
    await page.goto(`/${language}/`);
    await expect(page.locator('.site-hero__copy')).toContainText('Montréal');
    await expect(page.locator('.site-hero__copy .button--primary')).toHaveAttribute('href', `/${language}/portfolio/mariages`);
    await expect(page.locator('.studio-work a')).toHaveAttribute('href', `/${language}/portfolio/mariages`);
    await expect(page.locator('#public-navigation a[href="/galleries"]')).toHaveCount(1);
    const contact = page.locator('.site-hero__copy .button--secondary');
    await expect(contact).toHaveAttribute('href', `/${language}/contact`);
    await contact.click();
    await expect(page.locator('.contact-list a[href^="mailto:"]')).toHaveAttribute('href', 'mailto:studio@example.org');
    await expect(page.locator('.contact-list a[href^="tel:"]')).toHaveAttribute('href', 'tel:+15145550130');
    await page.locator('.public-brand').click();
    await expect(page.locator('#services article')).toHaveCount(3);
    await page.locator('#services article button').first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(french ? 'Tarif sur demande' : 'Price on request');
    await expect(dialog.locator('a')).toHaveAttribute('href', `/${language}/contact?session=wedding`);
    await dialog.locator('a').click();
    await expect(page.locator('.contact-list a[href^="mailto:"]')).toHaveAttribute('href', /^mailto:studio@example\.org\?subject=.+/u);
    await expect(page.locator('.contact-list a[href^="tel:"]')).toHaveAttribute('href', 'tel:+15145550130');
    await assertNoHorizontalOverflow(page);
  });

  test(`Privacy offers a configured studio contact on a direct visit in ${language}`, async ({ page }) => {
    await page.route('**/api/v1/site', route => route.fulfill({ json: contactSettings }));
    await page.goto(`/${language}/privacy/`);
    await expect(page.locator('.privacy-page__contact a')).toHaveAttribute('href', `/${language}/contact`);
    await assertNoHorizontalOverflow(page);
  });
}

test('owner text, phone focal point, saved contact preference and booking link survive an empty portfolio', async ({ page }) => {
  const copy = { title: 'Studio personnel', label: 'Photo', description: 'Portraits sur place', caption: '', imageAlt: 'Un portrait' };
  await page.route('**/api/v1/site', route => route.fulfill({ json: { ...settings, homeHeroCopy: {
    fr: copy, en: copy, mobilePhotoAlignment: 'top', buttons: [
      { href: '/contact', labels: { fr: 'Écrire', en: 'Write' }, variant: 'primary' },
      { href: '/portfolio', labels: { fr: 'Portfolio', en: 'Portfolio' }, variant: 'secondary' },
    ],
  } } }));
  await page.route('**/api/v1/services', route => route.fulfill({ json: [
    { ...examples[0], bookingUrl: 'https://booking.example.org/wedding' },
  ] }));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/fr/');
  await expect(page.locator('.site-hero h1')).toHaveText(copy.title);
  await expect(page.locator('.site-hero__art img').first()).toHaveCSS('object-position', '50% 0%');
  await expect(page.locator('.site-hero__copy .button')).toHaveAttribute('href', '#services');
  await page.locator('#services article button').first().click();
  await expect(page.getByRole('dialog').locator('a')).toHaveAttribute('href', 'https://booking.example.org/wedding');
  await assertNoHorizontalOverflow(page);
});

for (const language of ['fr', 'en']) {
  for (const target of ['contact', 'sessions', 'sessions-with-contact']) {
    test(`late work preserves the focused ${target} link in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const copy = { title: 'Studio', label: 'Studio', description: 'Portraits', caption: '', imageAlt: 'Photo' };
      const homeHeroCopy = { fr: copy, en: copy, buttons: [
        { href: '/portfolio', labels: { fr: 'Portfolio', en: 'Portfolio' }, variant: 'primary' },
        { href: '/contact', labels: { fr: 'Écrire', en: 'Write' }, variant: 'secondary' },
      ] };
      const owner = target === 'contact' ? { ...contactSettings, homeHeroCopy } : target === 'sessions' ? settings : contactSettings;
      await page.route('**/api/v1/site', route => route.fulfill({ json: owner }));
      let release = () => {};
      const pending = new Promise<void>(resolve => { release = resolve; });
      await page.route('**/api/v1/portfolio', async route => { await pending; await route.fulfill({ json: [work] }); });
      const href = target === 'contact' ? `/${language}/contact` : '#services';
      const chosen = page.locator(`.site-hero__copy a[href="${href}"]`);
      try {
        await page.goto(`/${language}/`);
        await expect(chosen).toBeVisible();
        for (let i = 0; i < 12 && !await chosen.evaluate(el => el === document.activeElement); i++) {
          await page.keyboard.press('Tab');
        }
        await expect(chosen).toBeFocused();
      } finally { release(); }
      await expect(page.locator('.studio-work')).toBeVisible();
      await expect(chosen).toBeFocused();
      await page.keyboard.press('Enter');
      if (target === 'contact') await expect(page).toHaveURL(new RegExp(href + '$'));
      else await expect(page).toHaveURL(/#services$/u);
    });
  }

  for (const published of [true, false]) {
    test(`late portfolio success=${published} preserves the Sessions reading position in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      let release = () => {};
      const pending = new Promise<void>(resolve => { release = resolve; });
      await page.route('**/api/v1/portfolio', async route => {
        await pending;
        await route.fulfill(published ? { json: [work] } : { status: 503 });
      });
      const y = () => page.locator('#services-title').evaluate(title => title.getBoundingClientRect().top);
      let before: number;
      try {
        await page.goto(`/${language}/`);
        await expect(page.locator('.studio-work__loading')).toBeAttached();
        await page.locator('.site-hero__copy a[href="#services"]').click();
        await expect(page.locator('#services-title')).toBeInViewport();
        before = await y();
      } finally { release(); }
      await expect(page.locator('.studio-work__loading')).toHaveCount(0);
      await expect(page.locator('.studio-work')).toHaveCount(Number(published));
      await expect.poll(async () => Math.abs(await y() - before)).toBeLessThan(2);
    });
  }
}
