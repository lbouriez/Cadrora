import { assertNoHorizontalOverflow, expect, sessionButtonName, test } from './fixtures';
import { pauseMetadataClock, simulateMissingHomeSnapshot } from './homeDocument';

const settings = {
  siteName: 'Studio Lumen', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
  contactEmail: '', contactPhone: '', contactAddress: '', serviceArea: '',
  contactCopy: {
    fr: { notice: '', introduction: 'Décrivez votre projet.', emailAction: 'Écrire au studio' },
    en: { notice: '', introduction: 'Describe your project.', emailAction: 'Email the studio' },
  },
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  enabledServices: ['family'], homeGalleries: { enabled: false, limit: 6 },
  analyticsMeasurementId: null, themeMode: 'both', updatedAt: '2026-10-19T00:00:00.000Z',
};
const copy = { title: 'Familles', shortDescription: 'Portraits', description: 'Portraits', points: [],
  tariffs: [{ name: 'Mini', price: '$200', summary: '30 min' }] };
const session = { id: 'family', isBuiltin: true, enabled: true, showOnHome: true, sortOrder: 0,
  copy: { fr: copy, en: { ...copy, title: 'Families' } }, imageRevision: null, imageSources: [] };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('cadrora-privacy-consent-v1', 'necessary'));
  await simulateMissingHomeSnapshot(page);
  await page.route('**/api/v1/services', route => route.fulfill({ json: [session] }));
});

for (const language of ['fr', 'en'] as const) {
  const title = session.copy[language].title;
  const contact = settings.contactCopy[language];
  const empty = language === 'fr' ? 'Les coordonnées ne sont pas encore publiées.' : 'Contact details are not published yet.';
  const loading = language === 'fr' ? 'Chargement des coordonnées…' : 'Loading contact details…';

  test(`${language} direct Contact waits for settings and reuses them after navigation`, async ({ page }) => {
    let release = () => {};
    const pending = new Promise<void>(resolve => { release = resolve; });
    let reads = 0;
    await page.route('**/api/v1/site', async route => {
      reads++;
      await pending;
      await route.fulfill({ json: { ...settings, contactEmail: 'owner@example.test' } });
    });
    await pauseMetadataClock(page);
    const heading = page.locator('.contact-page h1');
    let firstTitle: string;
    try {
      await page.goto(`/${language}/contact?session=family`);
      await page.clock.runFor(250);
      await expect(heading).toContainText(/contact/i);
      firstTitle = await heading.innerText();
      await expect(page.getByRole('status', { name: loading })).toBeVisible();
      await expect(page.getByText(empty)).toHaveCount(0);
      await expect(page.locator('.contact-page a, .contact-page__session, .contact-page__expectations')).toHaveCount(0);
    } finally {
      release();
      await page.clock.resume();
    }
    await expect(page.getByText(contact.introduction)).toBeVisible();
    await expect(heading).toHaveText(firstTitle);
    const email = `mailto:owner@example.test?subject=${encodeURIComponent(title)}`;
    await expect(page.getByRole('link', { name: contact.emailAction })).toHaveAttribute('href', email);
    await expect(page.getByRole('link', { name: 'owner@example.test' })).toHaveAttribute('href', email);
    await page.locator('.public-footer a[href$="/privacy"]').click();
    await expect(page.locator('.privacy-page')).toBeVisible();
    await page.locator('.public-footer a[href$="/contact"]').click();
    await expect(page.getByRole('link', { name: contact.emailAction })).toHaveAttribute('href', 'mailto:owner@example.test');
    expect(reads).toBe(1);
    await assertNoHorizontalOverflow(page);
  });

  test(`${language} the session email action waits for its subject while direct contact stays available`, async ({ page }) => {
    let release = () => {};
    const catalog = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/v1/site', route => route.fulfill({ json: {
      ...settings, contactEmail: 'owner@example.test', contactPhone: '+15145550123',
    } }));
    await page.route('**/api/v1/services', async route => {
      await catalog;
      await route.fulfill({ json: [session] });
    });
    const action = page.getByRole('link', { name: contact.emailAction });
    const address = page.getByRole('link', { name: 'owner@example.test' });
    try {
      await page.goto(`/${language}/contact?session=family`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('button', { name: contact.emailAction })).toBeDisabled();
      await expect(action).toHaveCount(0);
      await expect(address).toHaveAttribute('href', 'mailto:owner@example.test');
      await expect(page.locator('.contact-list a[href="tel:+15145550123"]')).toBeVisible();
    } finally {
      release();
    }
    const email = `mailto:owner@example.test?subject=${encodeURIComponent(title)}`;
    await expect(action).toHaveAttribute('href', email);
    await expect(address).toHaveAttribute('href', email);
  });

  test(`${language} Contact distinguishes a failed read from a confirmed absence of direct contact`, async ({ page }) => {
    await page.route('**/api/v1/site', route => route.fulfill({ status: 503, json: {} }));
    await page.goto(`/${language}/contact?session=family`);
    await expect(page.locator('.contact-page .public-page-intro [role=status]')).toContainText(language === 'fr'
      ? 'Impossible de vérifier les coordonnées actuelles.' : 'We couldn’t check the latest contact details.');
    await expect(page.getByText(empty)).toHaveCount(0);
    await expect(page.locator('.contact-page .product-link')).toHaveCount(0);
    if ((process.env.CADRORA_SITE || 'cadrora') === 'cadrora' && process.env.CADRORA_E2E_BUILD !== 'true') {
      // The local demo server supplies compiled fallback coordinates for outages.
      await expect(page.locator('.contact-list a[href^="mailto:"]')).toHaveAttribute('href', /^mailto:bonjour@example\.test/u);
      await expect(page.locator('.contact-list a[href^="tel:"]')).toHaveAttribute('href', 'tel:+15145550142');
    } else {
      await expect(page.locator('.contact-page__expectations, .contact-page a')).toHaveCount(0);
    }
    const contactPhone = 'Téléphone disponible en 2027';
    await page.route('**/api/v1/site', route => route.fulfill({ json: { ...settings, contactPhone, serviceArea: 'Nord' } }));
    await page.getByRole('button', { name: language === 'fr' ? 'Réessayer' : 'Try again' }).click();
    await expect(page.getByText(empty)).toBeVisible();
    await expect(page.getByText('Nord', { exact: true })).toBeVisible();
    await expect(page.getByText(contactPhone)).toBeVisible();
    await expect(page.getByText(contact.introduction)).toHaveCount(0);
    await expect(page.locator('.contact-page .product-link')).toHaveAttribute('href', '/' + language);
    await expect(page.locator('.contact-page__session, .contact-page__expectations, a[href*="/contact"], a[href^="tel:"], a[href^="mailto:"]')).toHaveCount(0);
  });

  test(`${language} an external booking works without inviting direct contact or package enquiries`, async ({ page }) => {
    const bookingUrl = 'https://booking.example.test/portraits';
    await page.route('**/api/v1/site', route => route.fulfill({ json: settings }));
    await page.route('**/api/v1/services', route => route.fulfill({ json: [{ ...session, bookingUrl }] }));
    for (const path of ['/', '/services']) {
      await page.goto('/' + language + path);
      await page.getByRole('button', { name: sessionButtonName(language, title), exact: true }).click();
      const dialog = page.getByRole('dialog', { name: title });
      await expect(dialog.locator('a')).toHaveAttribute('href', bookingUrl);
      await expect(dialog.locator('.service-details-modal__tariffs')).toContainText('Mini');
      await expect(page.locator('a[href*="/contact"], .site-contact-callout, .process-section')).toHaveCount(0);
      await assertNoHorizontalOverflow(page);
    }
  });

  test(`${language} phone-only contact keeps the session and dials the extension separately`, async ({ page }) => {
    const contactPhone = language === 'fr' ? '+1 514 555 0130 poste 34' : '+33 (0)6 12 34 56 78 ext. 34';
    await page.route('**/api/v1/site', route => route.fulfill({ json: { ...settings, contactPhone } }));
    await page.goto(`/${language}/`);
    await page.getByRole('button', { name: sessionButtonName(language, title), exact: true }).click();
    const dialog = page.getByRole('dialog', { name: title });
    await expect(dialog.locator('.service-details-modal__tariffs a')).toHaveCount(1);
    await dialog.locator('.service-details-modal__summary a').click();
    await expect(page.locator('.contact-page__session')).toContainText(title);
    await expect(page.getByRole('link', { name: contactPhone })).toHaveAttribute('href', language === 'fr'
      ? 'tel:+15145550130;ext=34' : 'tel:+33612345678;ext=34');
    await expect(page.locator('.contact-page__action, a[href^="mailto:"]')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  });
}
