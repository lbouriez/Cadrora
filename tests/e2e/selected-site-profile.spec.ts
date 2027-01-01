import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { buildMetadata, loadSiteProfile } from '../../scripts/sites/loadProfile.mjs';
import { assertNoHorizontalOverflow } from './fixtures';

const profile = loadSiteProfile(process.env.CADRORA_SITE || 'cadrora');

test('compiled release serves its first-visit and sharing images', async ({ request, page }) => {
  test.skip(process.env.CADRORA_E2E_BUILD !== 'true', 'Requires the candidate Worker and static assets.');
  const { shareImage } = buildMetadata(profile, process.env.CADRORA_HOSTNAME);
  const sources = new Set([profile.heroImageUrl, shareImage,
    ...['preview', 'small', 'medium', 'large'].map((size) => '/home-hero-image/' + size)]);
  if (profile.document.icon) sources.add(profile.document.icon);
  for (const path of sources) {
    let response = await request.get(path, { maxRedirects: 0 });
    if (response.status() === 302) {
      // A selected first session may already have a published image. Follow
      // only the same-origin Worker route that supplies the exact variant.
      expect(path).toBe('/home-hero-image/large?source=first-session');
      const location = response.headers().location;
      expect(location).toMatch(/^\/service-media\/[a-z0-9-]+\/[1-9][0-9]*\/large$/u);
      response = await request.get(location, { maxRedirects: 0 });
    }
    expect(response.status(), path).toBe(200);
    expect(response.headers()['content-type'], path).toMatch(/^image\//u);
    expect((await response.body()).length, path).toBeGreaterThan(0);
  }
  const home = await request.get('/');
  const html = await home.text();
  const theme = /<meta name="theme-color" content="([^"]+)"/u.exec(html)?.[1] ?? '';
  expect(theme).toBe(profile.document.themeColor);
  expect(await page.evaluate((color) => CSS.supports('color', color), theme)).toBe(true);
});

for (const language of ['fr', 'en']) {
  test(`${language}: Contact keeps the manifest share image after navigation and reload`, async ({ page, request }) => {
    const { origin, shareImage } = buildMetadata(profile, process.env.CADRORA_HOSTNAME);
    test.skip(process.env.CADRORA_E2E_BUILD !== 'true' || !origin, 'Requires a build with a canonical origin.');
    const expected = new URL(shareImage, origin!).href;
    const path = `/${language}/contact/`;
    const html = await (await request.get(path)).text();
    expect(html).toContain(`property="og:image" content="${expected}"`);
    expect(html).toContain(`name="twitter:image" content="${expected}"`);
    expect(html).toContain(`"image":"${expected}"`);
    const check = async () => {
      await expect(page.locator('.public-brand')).toBeVisible();
      await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', origin + path);
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', expected);
      await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', expected);
      await expect.poll(async () => {
        const data = await page.locator('#site-organization').textContent();
        return data && (JSON.parse(data) as { image?: string }).image;
      }).toBe(expected);
    };
    await page.addInitScript(() => localStorage.setItem('cadrora-privacy-consent-v1', 'necessary'));
    await page.goto(path);
    await check();
    await page.locator('.public-footer a[href*="/privacy"]').first().click();
    await expect(page).toHaveURL(/\/privacy\/?$/u);
    await page.goBack();
    await check();
    await page.reload();
    await check();
  });

  test(`${language}: selected profile stays usable without the gallery API`, async ({ page }, testInfo) => {
    await page.route('**/api/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await page.addInitScript(() => localStorage.setItem('cadrora-privacy-consent-v1', 'necessary'));
    await page.goto(`/${language}/`);
    await expect(page.locator('html')).toHaveAttribute('data-site', profile.id);
    await expect(page.locator('.public-brand')).toContainText(profile.name);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.site-startup')).toHaveCount(0);
    // A failed catalog can remove the pending services section. Resolve that
    // layout before indexing blocks, so scrolling and assertions target the same one.
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
    await page.evaluate(async () => { await document.fonts.ready; });
    if (profile.id === 'studio') await expect(page.locator('.site-statement')).toHaveCount(1);
    // Visit the complete page as a reader would: reveals and lazy photos must
    // settle before capturing the design, including the below-fold sections.
    for (const block of await page.locator('.motion-reveal').all()) {
      await block.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expect(block).toBeInViewport();
      await expect(block).toHaveClass(/motion-reveal--visible/u);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: testInfo.outputPath('home.png'), fullPage: true });
    await page.goto(`/${language}/contact/`);
    await expect(page.locator('.public-brand')).toContainText(profile.name);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const version = page.locator('.public-footer__version');
    const generator = page.locator('meta[name="generator"]');
    if (!profile.showFooterVersion) {
      await expect(version).toHaveCount(0);
      await expect(generator).toHaveCount(0);
      if (process.env.CADRORA_E2E_BUILD === 'true') expect(existsSync('dist/build-info.json')).toBe(false);
    } else if (process.env.CADRORA_E2E_BUILD === 'true') {
      const info = JSON.parse(readFileSync('dist/build-info.json', 'utf8')) as { display: string; commitSha: string };
      await expect(version).toBeVisible();
      await expect(version).toHaveText('v' + info.display);
      await expect(generator).toHaveAttribute('content', 'Cadrora ' + info.display);
      expect(existsSync('dist/client/build-info.json')).toBe(false);
      expect(await page.content()).not.toContain(info.commitSha);
    }
    await assertNoHorizontalOverflow(page);
    await expect(page.locator('iframe')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('contact.png'), fullPage: true });
  });
}
