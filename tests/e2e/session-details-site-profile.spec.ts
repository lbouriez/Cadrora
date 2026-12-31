import { assertNoHorizontalOverflow, expect, sessionButtonName, test } from './fixtures';

const immersive = process.env.CADRORA_SITE === 'atelier-giulia';
const session = {
  id: 'family', isBuiltin: true, sortOrder: 0, enabled: true, showOnHome: true,
  imageRevision: null, imageSources: [],
  copy: {
    fr: { title: 'Familles', shortDescription: 'Vos liens en images.', description: 'Une séance pour toute votre famille.',
      points: ['Galerie privée', 'Photos choisies ensemble'], duration: 'Une heure', priceRange: '250 $ à 400 $',
      details: 'Nous préparons la séance ensemble.\nChoisissez vos tenues préférées.' },
    en: { title: 'Families', shortDescription: 'Your connections in pictures.', description: 'A session for your whole family.',
      points: ['Private gallery', 'Photos chosen together'], duration: 'One hour', priceRange: '$250 to $400',
      details: 'We plan the session together.\nBring your favourite outfits.' },
  },
};
const sessions = [session, { ...session, id: 'wedding', sortOrder: 1 },
  { ...session, id: 'portrait', sortOrder: 2, showOnHome: false },
  { ...session, id: 'brand', sortOrder: 3, enabled: false }];

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/site', (route) => route.fulfill({ json: {
    siteName: 'Example Studio', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
    contactEmail: 'hello@example.test', contactPhone: null, contactAddress: null, serviceArea: null,
    map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
    enabledServices: ['family', 'wedding', 'portrait'], themeMode: 'both', analyticsMeasurementId: null,
    galleryDirectoryEnabled: false, homeGalleries: { enabled: false, limit: 6 },
    updatedAt: '2026-09-30T00:00:00.000Z',
  } }));
  await page.route('**/api/v1/services', (route) => route.fulfill({ json: sessions }));
});

for (const language of ['fr', 'en'] as const) {
  test(`${language}: Home and Sessions share details, restore focus, and carry the session to Contact`, async ({ page }, testInfo) => {
    const label = sessionButtonName(language, session.copy[language].title);
    const contactLabel = immersive || process.env.CADRORA_SITE === 'studio'
      ? language === 'fr' ? 'Parlons de votre séance' : 'Let’s talk about your session'
      : language === 'fr' ? 'Voir la page Contact d’exemple' : 'View the sample Contact page';
    const title = session.copy[language].title;
    await page.goto(`/${language}/`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const consent = page.getByRole('button', { name: /nécessaire seulement|necessary only/i });
    if (await consent.isVisible()) await consent.click();
    const homeCards = page.locator(immersive ? '.swiper-slide.session-story__panel' : '.service-card');
    // Home placement is independent of Sessions-page visibility (ADR-047).
    await expect(homeCards).toHaveCount(3);
    if (immersive) {
      await page.locator('.vertical-story-slider__pagination button').nth(1).click();
      await expect(homeCards.nth(1)).toHaveClass(/swiper-slide-active/u);
    }
    const homeIndex = immersive ? 1 : 0;
    const selectedId = immersive ? 'wedding' : 'family';
    const opener = homeCards.nth(homeIndex).getByRole('button', { name: label });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: title });
    await expect(dialog.getByRole('link', { name: contactLabel })).toHaveCount(1);
    await expect(dialog.locator('details')).not.toHaveAttribute('open');
    await dialog.locator('summary').click();
    await expect(dialog).toContainText(session.copy[language].description);
    await expect(dialog).toContainText(session.copy[language].duration);
    await expect(dialog).toContainText(session.copy[language].priceRange);
    await expect(dialog).toContainText(session.copy[language].points[0]);
    await expect(dialog).toContainText(session.copy[language].details.split('\n')[0] ?? '');
    await expect(dialog.getByRole('link', { name: contactLabel }).first()).toHaveAttribute('href', `/${language}/contact?session=${selectedId}`);
    const homeDetails = await dialog.locator('.service-details-modal__body').innerText();
    await page.screenshot({ path: testInfo.outputPath('session-details.png') });
    if (testInfo.project.name === 'mobile-chromium') {
      const box = await dialog.boundingBox();
      expect(box?.width).toBe(page.viewportSize()?.width);
      expect(box?.height).toBe(page.viewportSize()?.height);
    }
    if (immersive) {
      await expect(page.locator('.session-story')).toHaveAttribute('inert', '');
      await page.keyboard.press('ArrowDown');
      await dialog.hover();
      await page.mouse.wheel(0, 800);
      await expect(homeCards.nth(homeIndex)).toHaveClass(/swiper-slide-active/u);
    }
    // Tab cycles within the dialog, then Escape returns to the same Home trigger.
    await dialog.locator('summary').focus();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    if (immersive) {
      await expect(page.locator('.session-story')).not.toHaveAttribute('inert', '');
      await expect(homeCards.nth(homeIndex)).toHaveClass(/swiper-slide-active/u);
      await expect.poll(() => page.locator('.swiper-wrapper').evaluate((element) => element.getAnimations().some((animation) => animation.playState === 'running'))).toBe(false);
      const next = page.locator('.vertical-story-slider__pagination button').first();
      await next.click();
      await expect(homeCards.first()).toHaveClass(/swiper-slide-active/u);
    }
    if (immersive) await expect(page.locator('.session-story__all')).toHaveCount(0);
    await page.goto(`/${language}/services`);
    await expect(page).toHaveURL(new RegExp(`/${language}/services/?$`, 'u'));
    const cards = page.locator('.service-detail-card');
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText(session.copy[language].shortDescription);
    await expect(cards.first()).not.toContainText(session.copy[language].description);
    await cards.first().getByRole('button', { name: label }).click();
    await dialog.locator('summary').click();
    await expect(dialog.locator('.service-details-modal__body')).toHaveText(homeDetails, { useInnerText: true });
    await dialog.getByRole('link', { name: contactLabel }).first().click();
    await expect(page).toHaveURL(`/${language}/contact?session=family`);
    await expect(page.locator('.contact-page__session')).toContainText(title);
    await expect(page.getByRole('link', { name: 'hello@example.test' })).toHaveAttribute('href', `mailto:hello@example.test?subject=${encodeURIComponent(title)}`);
    if (await page.locator('.public-header__language').isHidden()) await page.locator('.public-header__menu').click();
    await page.locator('.public-header__language').click();
    const other = language === 'fr' ? 'en' : 'fr';
    await expect(page).toHaveURL(`/${other}/contact?session=family`);
    await expect(page.locator('.contact-page__session')).toContainText(session.copy[other].title);
    await assertNoHorizontalOverflow(page);
  });
}

test('Contact remains usable with invalid, unknown, hidden, or unavailable session context', async ({ page }) => {
  await page.route('**/api/v1/services', (route) => route.fulfill({ json: sessions.map((card) => card.id === 'brand' ? { ...card, showOnHome: false } : card) }));
  for (const id of ['invalid/id', 'unknown-session', 'brand']) {
    await page.goto(`/en/contact?session=${encodeURIComponent(id)}`);
    await expect(page.getByRole('link', { name: 'hello@example.test' })).toBeVisible();
    await expect(page.locator('.contact-page__session')).toHaveCount(0);
  }
  await page.route('**/api/v1/services', (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto('/en/contact?session=unknown-session');
  await expect(page.getByRole('link', { name: 'hello@example.test' })).toBeVisible();
  await expect(page.locator('.contact-page__session')).toHaveCount(0);
});

for (const language of ['fr', 'en'] as const) {
  test(`${language}: sharing a detail, Back from Contact and Forward preserve the owner session`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const home = `/${language}/?source=invite`;
    await page.goto(home);
    const dialog = page.getByRole('dialog');
    const trigger = page.locator('[data-session-trigger="wedding"]');
    const consent = page.getByRole('button', { name: /nécessaire seulement|necessary only/iu });
    await expect(page.locator('[data-session-trigger]').first()).toBeVisible();
    if (await consent.isVisible()) await consent.click();
    if (immersive) {
      const previousLength = await page.evaluate(() => history.length);
      await page.locator('.vertical-story-slider').focus();
      await page.keyboard.press('ArrowDown');
      await expect(trigger.locator('xpath=ancestor::article')).toHaveClass(/swiper-slide-active/u);
      expect(await page.evaluate(() => history.length)).toBe(previousLength);
    }
    await trigger.click();
    await expect(dialog.getByRole('button')).toBeFocused();
    const shared = page.url();
    expect(new URL(shared).searchParams.get('session')).toBe('wedding');
    await dialog.getByRole('link').first().click();
    await expect(page).toHaveURL(`/${language}/contact?session=wedding`);
    // The URL changes before the lazy Contact route has replaced the dialog.
    await expect(page.locator('.contact-page h1')).toBeVisible();
    await page.goBack();
    await expect(dialog.getByRole('button')).toBeFocused();
    if (immersive) await expect(trigger.locator('xpath=ancestor::article')).toHaveClass(/swiper-slide-active/u);
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.goForward();
    await expect(dialog.getByRole('button')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(page).toHaveURL(home);
    await page.goto(shared);
    await expect(dialog.getByRole('button')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(page).toHaveURL(home);
    await page.route('**/api/v1/services', route => route.fulfill({ json: sessions.filter(item => item.id !== 'wedding') }));
    await page.goto(shared);
    await expect(page.locator('[data-session-trigger="family"]')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toHaveCount(0);
  });
}
