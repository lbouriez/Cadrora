import { existsSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { expect, test, type Response } from '@playwright/test';
import { resolve } from 'node:path';
import { loadSiteProfile } from '../../scripts/sites/loadProfile.mjs';

test.skip(process.env.CADRORA_E2E_BUILD !== 'true', 'Requires the optimized build.');
const profile = loadSiteProfile(process.env.CADRORA_SITE || 'cadrora');
const splitSizes = '(max-width: 54rem) 95vw, (min-width: 82rem) 840px, 62vw';
const preloads = profile.homeImagePreload === 'full-width';

test('versioned scripts and styles have a long cache lifetime even when served directly', async ({ request }) => {
  const html = await (await request.get('/fr/')).text();
  const assets = [...html.matchAll(/(?:href|src)="(\/assets\/[^"]+\.(?:js|css))"/gu)].map((match) => match[1]);
  expect(assets.some((path) => path.endsWith('.js'))).toBe(true);
  expect(assets.some((path) => path.endsWith('.css'))).toBe(true);
  for (const path of new Set(assets)) {
    const response = await request.head(path);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.headers()['x-content-type-options']).toBe('nosniff');
  }
  const early = await request.head('/public-requests.js');
  expect(early.status()).toBe(200);
  expect(early.headers()['cache-control']).not.toContain('immutable');
});

test('only the opted-in Home document carries a public settings snapshot and photo hint', async ({ request }) => {
  for (const path of ['/', '/fr', '/fr/', '/en', '/en/']) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html.includes('data-home-photo-preload')).toBe(preloads);
    expect(html.includes('id="cadrora-initial-site"')).toBe(preloads);
  }
  const contact = await (await request.get('/fr/contact/')).text();
  expect(contact).not.toContain('data-home-photo-preload');
  expect(contact).not.toContain('id="cadrora-initial-site"');
});

// Exercise the shipped binary responses. A descriptor or naturalWidth alone can
// conceal a small file stretched to a full-width cover.
for (const language of ['fr', 'en']) {
  for (const width of [390, 1000, 1440]) {
    for (const dpr of [1, 2]) {
      test(`compiled cover bytes in ${language} at ${width}px DPR ${dpr}`, async ({ browser, baseURL }, info) => {
        test.skip(profile.startupPresentation === 'media', 'The immersive presentation uses a slideshow.');
        const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: dpr });
        try {
          const page = await context.newPage();
          const photos: Response[] = [];
          page.on('response', response => {
            if (response.url().includes('/home-hero-image/')) photos.push(response);
          });
          await page.goto(`${baseURL}/${language}/`);
          const photo = page.locator('.site-hero__art .progressive-photo__optimized');
          await expect(photo).toBeVisible();
          const { src, sizes, frame, split } = await photo.evaluate(async (image: HTMLImageElement) => {
            await image.decode();
            const rect = image.getBoundingClientRect();
            return { src: image.currentSrc, sizes: image.sizes, frame: [rect.width, rect.height],
              split: Boolean(image.closest('.site-hero--split')) };
          });
          const selected = photos.filter(response => response.url() === src);
          expect(selected).toHaveLength(1);
          expect(photos.filter(response => !response.url().endsWith('/preview'))).toHaveLength(1);
          if (preloads) await expect(page.locator('[data-home-photo-preload]')).toHaveAttribute('imagesizes', sizes);
          const bytes = await selected[0].body();
          const { width: pixels, height, format } = await sharp(bytes).metadata();
          await info.attach('cover.json', { contentType: 'application/json',
            body: JSON.stringify({ src, frame, sizes, pixels, height, bytes: bytes.length }) });
          expect(format).toBe('webp');
          expect(sizes).toBe(split ? splitSizes : '95vw');
          const file = 'dist/client' + profile.heroImageUrl;
          const variant = file.replace('/brand/', '/brand/responsive/').replace('.webp', '-' + pixels + '.webp');
          expect(bytes.equals(readFileSync(existsSync(variant) ? variant : file))).toBe(true);
          const minimum = width === 390 ? [640, 960] : width === 1000 && split ? [640, 1280]
            : width === 1000 || split ? [960, 1280] : [1280, 1280];
          expect(pixels).toBeGreaterThanOrEqual(minimum[dpr - 1]);
          if (!split) expect(frame[0]).toBe(width);
        } finally {
          await context.close();
        }
      });
    }
  }
}

for (const width of [320, 390, 768, 1000, 1440]) {
  for (const dpr of [1, 2]) {
    test(`owner photo from ${preloads ? 'the preload' : 'the settings API'} is reused at ${width}px DPR ${dpr}`, async ({ browser, baseURL }) => {
      test.skip(profile.startupPresentation === 'media', 'The immersive presentation uses a slideshow.');
      const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: dpr });
      const page = await context.newPage();
      const images: string[] = [];
      let releaseBundle: () => void = () => {};
      const pendingBundle = new Promise<void>((resolve) => { releaseBundle = resolve; });
      let bundleReleased = false;
      let photoBeforeBundle = false;
      try {
        const settings = await (await context.request.get(`${baseURL}/api/v1/site`)).json() as Record<string, unknown>;
        const snapshot = { ...settings, siteName: 'Published owner', homeHeroImageRevision: 7,
          homeHeroImageMediumWidth: 960, homeHeroImageLargeWidth: 1280 };
        // A synthetic server hint is meaningful only for an opted-in document.
        // Studio uses its actual HTML and obtains the owner revision from the API.
        if (preloads) await page.route('**/fr/', async route => {
          const response = await route.fetch();
          const html = await response.text();
          const template = html.replace(/<link data-home-photo-preload[^>]*>/gu, '')
            .replace(/<script id="cadrora-initial-site"[^>]*>[\s\S]*?<\/script>/gu, '');
          const hint = html.match(/<link data-home-photo-preload[^>]*>/u)?.[0]
            .replaceAll('/home-hero-image/', '/service-media/home-hero/7/');
          if (!hint) throw new Error('Missing optimized Home hint');
          const json = JSON.stringify(snapshot).replaceAll('<', '\\u003c');
          await route.fulfill({ response, body: template.replace('</head>', () => `${hint}<script id="cadrora-initial-site" type="application/json">${json}</script></head>`) });
        });
        await page.route('**/assets/index-*.js', async route => {
          await pendingBundle;
          bundleReleased = true;
          await route.continue();
        });
        await page.route('**/api/v1/site', route => preloads ? route.abort() : route.fulfill({ json: snapshot }));
        await page.route('**/service-media/home-hero/7/*', route => {
          images.push(route.request().url());
          if (!bundleReleased) photoBeforeBundle = true;
          return route.fulfill({ path: resolve('public/brand/demo-hero.webp'), contentType: 'image/webp' });
        });
        const defaults: string[] = [];
        page.on('request', request => { if (request.url().includes('/home-hero-image/')) defaults.push(request.url()); });
        // Block the application until the browser requests the responsive
        // hint on its own. There is no fixed delay for the route handlers to race.
        await page.goto(`${baseURL}/fr/`, { waitUntil: 'commit' });
        if (preloads) await expect.poll(() => photoBeforeBundle).toBe(true);
        releaseBundle();
        // The navigation stopped at commit so we could observe the preload.
        // Wait for the deferred application module before checking React output.
        await page.waitForLoadState('domcontentloaded');
        await expect(page.locator('.public-brand__name')).toHaveText('Published owner');
        expect(bundleReleased).toBe(true);
        const photo = page.locator('.site-hero__art .progressive-photo__optimized');
        await expect(photo).toBeVisible();
        const selected = await photo.evaluate((image: HTMLImageElement) => image.currentSrc);
        expect(photoBeforeBundle).toBe(preloads);
        if (preloads) expect(images[0]).toBe(selected);
        expect(selected).toContain('/service-media/home-hero/7/');
        expect(images.filter(url => url === selected)).toHaveLength(1);
        expect(defaults).toEqual([]);
        await expect(photo).toHaveAttribute('sizes', await page.locator('.site-hero--split').count() ? splitSizes : '95vw');
      } finally {
        releaseBundle();
        await context.close();
      }
    });
  }
}

for (const language of ['fr', 'en']) {
  test(`collection 404 is readable and navigable without JavaScript (${language})`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 740 } });
    try {
      const page = await context.newPage();
      const response = await page.goto(`${baseURL}/${language}/portfolio/nonexistent-qa-collection/`);
      expect(response?.status()).toBe(404);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(language === 'fr' ? 'Page introuvable' : 'Page not found');
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Portfolio', exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: language === 'fr' ? 'Accueil' : 'Home', exact: true })).toBeFocused();
    } finally { await context.close(); }
  });
}
