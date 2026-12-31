import type { Page } from '@playwright/test';
import { assertNoHorizontalOverflow, expect, test } from './fixtures';
import { navigate, owner, session } from './adminSettings';

const studio = process.env.CADRORA_SITE === 'studio';
const slides = process.env.CADRORA_SITE === 'atelier-giulia';

async function expectFocusedSection(page: Page, section: string) {
  const title = page.locator('#admin-settings-' + section + ' > legend');
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect.poll(() => title.evaluate(node => {
    const nav = document.querySelector('.admin-settings-nav');
    return node.getBoundingClientRect().top >= (nav?.getBoundingClientRect().bottom ?? 0);
  })).toBe(true);
}

for (const language of ['fr', 'en'] as const) {
  test('Settings focuses late anchors and supports internal links, Back and direct entry in ' + language, async ({ page }) => {
    test.skip(!slides && !studio);
    await owner(page, language);
    await navigate(page, '/admin/galleries');
    const link = page.locator('.admin-shell__nav [href$="#admin-settings-services"]');
    await link.click();
    await expectFocusedSection(page, 'services');
    await page.locator('.admin-settings-nav [href="#admin-settings-home"]').click();
    await expectFocusedSection(page, 'home');
    await page.locator('.admin-settings-nav [href="#admin-settings-services"]').click();
    await expectFocusedSection(page, 'services');
    await page.goBack();
    await expectFocusedSection(page, 'home');
    await page.goBack();
    await expectFocusedSection(page, 'services');
    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/galleries$/);
    await navigate(page, '/admin/settings#admin-settings-services');
    await expectFocusedSection(page, 'services');
    await assertNoHorizontalOverflow(page);
  });

  test('Studio launch protects pending website changes in ' + language, async ({ page }, info) => {
    test.skip(!studio);
    const { writes } = await owner(page, language);
    await navigate(page, '/admin/settings');
    const email = page.locator('input[name=contactEmail]');
    const contact = page.locator('#admin-settings-contact textarea').first();
    const portrait = page.locator('.studio-launch a[href="/admin/about"]');
    const dialog = page.getByRole('dialog');
    await expect(portrait).toBeVisible();
    for (const link of await page.locator('.studio-launch a').all()) {
      const bounds = await link.boundingBox();
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
    }
    await email.fill('contact@example.org');
    await contact.fill('Contact');
    await portrait.click();
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: info.outputPath('draft.png') });
    await page.keyboard.press('Escape');
    await expect(portrait).toBeFocused();
    await portrait.click();
    await dialog.getByRole('button', { name: /Keep draft|Garder le brouillon/ }).click();
    await expect(page.locator('.admin-about')).toBeVisible();
    await page.goBack();
    await expect(email).toHaveValue('contact@example.org');
    await expect(contact).toHaveValue('Contact');
    await portrait.click();
    await dialog.getByRole('button', { name: /Discard settings|Abandonner les réglages/ }).click();
    await expect(page.locator('.admin-about')).toBeVisible();
    await page.goBack();
    await expect(email).toHaveValue('');
    await expect(contact).toHaveValue('');
    await email.fill('pending@example.org');
    await page.locator('.admin-shell__controls button').click();
    await expect(page).toHaveURL(/\/admin\/login/);
    await navigate(page, '/admin/settings');
    await expect(email).toHaveValue('');
    expect(writes).toHaveLength(0);
    await assertNoHorizontalOverflow(page);
  });

  test('Slideshow settings reflect the public Home selection in ' + language, async ({ page }, info) => {
    test.skip(!slides);
    const { cards, writes } = await owner(page, language);
    await navigate(page, '/admin/settings#admin-settings-home');
    const home = page.locator('#admin-settings-home');
    const slide = home.locator('.session-story--preview');
    await expect(slide.getByRole('heading')).toHaveText(session.copy[language].title);
    await expect(home.locator('input[type="text"], textarea, [name="homeGalleriesEnabled"], [name="homeGalleryLimit"]')).toHaveCount(0);
    await expect(home.locator('a[href="#admin-settings-services"]')).toBeVisible();
    await expect(slide.locator('.progressive-photo--ready')).toBeVisible();
    await expect(slide.locator('img').first()).toHaveCSS('object-position', '13% 72%');
    await assertNoHorizontalOverflow(page);
    await home.screenshot({ path: info.outputPath('slides.png') });
    await page.locator('input[name="siteName"]').fill('New name');
    await page.locator('.admin-settings-save button').click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({ homeGalleries: { enabled: true, limit: 9 }, siteName: 'New name' });
    expect(writes[0]).not.toHaveProperty('homeHeroCopy');
    await navigate(page, '/' + language + '/');
    await expect(page.locator('.session-story__panel h1')).toHaveText(session.copy[language].title);
    cards.length = 0;
    await page.goto('/admin/login');
    await navigate(page, '/admin/settings#admin-settings-home');
    await expect(home.getByRole('status')).toContainText(/No sessions|Aucune séance/);
    await expect(slide).toHaveCount(0);
    await navigate(page, '/' + language + '/');
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page.locator('.session-story')).toHaveCount(0);
  });

  test('Studio phone previews match both public crops at all five focal points in ' + language, async ({ page }, info) => {
    test.skip(!studio);
    test.slow();
    const { settings } = await owner(page, language);
    for (const focus of ['top', 'bottom', 'left', 'right', 'center']) {
      await navigate(page, '/admin/settings#admin-settings-home');
      const home = page.locator('#admin-settings-home');
      await home.locator('summary').click();
      await home.getByLabel(language === 'fr' ? 'Point d’ancrage sur téléphone' : 'Phone focal point', { exact: true }).selectOption(focus);
      const crops = home.locator('.studio-crop');
      await expect(crops).toHaveCount(2);
      await crops.first().scrollIntoViewIfNeeded();
      if (focus === 'top') await home.locator('.studio-crops').screenshot({ path: info.outputPath('crops.png') });
      const previews = await crops.evaluateAll(items => items.map(item => {
        const img = item.querySelector('img')!;
        const bounds = img.getBoundingClientRect();
        return { ratio: bounds.width / bounds.height, position: getComputedStyle(img).objectPosition };
      }));
      await assertNoHorizontalOverflow(page);
      await home.getByRole('button', { name: /Save introduction|Enregistrer l’introduction/ }).click();
      await expect.poll(() => settings.homeHeroCopy.mobilePhotoAlignment).toBe(focus);
      await navigate(page, '/' + language + '/');
      for (const [index, viewport] of [{ width: 390, height: 844 }, { width: 320, height: 568 }].entries()) {
        await page.setViewportSize(viewport);
        const images = page.locator('.site-hero__art > .progressive-photo img');
        await expect(images).toHaveCount(2);
        for (const image of await images.all()) {
          await expect(image).toHaveCSS('object-position', previews[index].position);
          const box = await image.boundingBox();
          expect(box!.width / box!.height).toBeCloseTo(previews[index].ratio, 2);
        }
      }
    }
  });
}

for (const language of ['fr', 'en'] as const) {
  test('Studio previews and publishes captions below both phone crops in ' + language, async ({ page }, info) => {
    test.skip(!studio);
    test.slow();
    const { settings } = await owner(page, language);
    // Use the actual Studio photo rather than a synthetic owner placeholder.
    Object.assign(settings, { homeHeroImageRevision: null });
    const sentence = language === 'fr'
      ? 'Une promenade au bord de la mer, juste avant le coucher du soleil. '
      : 'A walk along the shore, just before the last light of the day. ';
    const viewport = [{ width: 390, height: 844 }, { width: 320, height: 568 }];
    for (const length of [0, 116, 120]) {
      await page.setViewportSize({ width: 1100, height: 900 });
      await navigate(page, '/admin/settings#admin-settings-home');
      const home = page.locator('#admin-settings-home');
      await home.locator('summary').click();
      const input = home.getByLabel(/^(Légende de la photo|Photo caption)/);
      const caption = sentence.repeat(3).slice(0, length).trimEnd().padEnd(length, '.');
      await input.fill(caption);
      const preview = home.locator('.studio-crops');
      const selector = home.getByLabel(/^(Langue de l’aperçu|Preview language)/);
      await selector.selectOption(language === 'fr' ? 'en' : 'fr');
      await expect(preview.locator('figcaption')).toHaveCount(0);
      await selector.selectOption(language);
      await expect(preview.locator('figcaption')).toHaveCount(length ? 2 : 0);
      if (length) await expect(preview.locator('figcaption')).toHaveText([caption, caption]);
      await preview.scrollIntoViewIfNeeded();
      await expect(preview.locator('.progressive-photo--ready')).toHaveCount(2);
      const metrics = (element: Element) => {
        const photo = element.querySelector('img')!.getBoundingClientRect();
        const text = element.querySelector('figcaption');
        return {
          width: photo.width, height: photo.height,
          gap: text ? text.getBoundingClientRect().top - photo.bottom : null,
          captionHeight: text?.getBoundingClientRect().height,
        };
      };
      const expected = await Promise.all((await preview.locator('figure').all()).map(item => item.evaluate(metrics)));
      if (length === 120) await preview.screenshot({ path: info.outputPath('preview.png') });
      await home.getByRole('button', { name: /Save introduction|Enregistrer l’introduction/ }).click();
      await expect(home.getByRole('status')).toHaveText(/Introduction (saved|enregistrée)/);
      expect(settings.homeHeroCopy[language].caption).toBe(caption);
      await navigate(page, '/' + language + '/');
      const figure = page.locator('.site-hero__art');
      await expect(figure.locator('.progressive-photo--ready')).toBeVisible();
      for (const [index, size] of viewport.entries()) {
        await page.setViewportSize(size);
        if (length) await expect(figure.locator('figcaption')).toHaveText(caption);
        else await expect(figure.locator('figcaption')).toHaveCount(0);
        const actual = await figure.evaluate(metrics);
        expect(actual).toEqual(expected[index]);
        if (length) expect(actual.gap).toBeGreaterThanOrEqual(0);
        await assertNoHorizontalOverflow(page);
        if (length === 120) await figure.screenshot({ path: info.outputPath('caption-' + size.width + '.png') });
      }
    }
  });
}
