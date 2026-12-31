import { loadSiteProfile } from '../../scripts/sites/loadProfile.mjs';
import { assertNoHorizontalOverflow, expect, test } from './fixtures';
import { pauseMetadataClock } from './homeDocument';

const profile = loadSiteProfile(process.env.CADRORA_SITE || 'cadrora');
test.skip(profile.startupPresentation === 'media', 'The immersive header has its own layout.');

const longName = 'Les photographies de Marie-Louise et Jean-Christophe sur la côte fleurie en Normandie';
const settings = {
  defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'], themeMode: 'both',
  contactEmail: 'photo@example.org', contactPhone: null, contactAddress: null, serviceArea: null,
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  enabledServices: ['family'], galleryDirectoryEnabled: false, sessionsPageEnabled: true,
  homeGalleries: { enabled: false, limit: 6 }, analyticsMeasurementId: null, updatedAt: '2026-09-30T00:00:00.000Z',
};

const phone = { width: 320, height: 568 };
const desktop = { width: 1366, height: 768 };
const cases = [
  { scenario: 'no notice', siteName: 'Studio', notice: false },
  { scenario: 'notice', siteName: 'Studio', notice: true },
  { scenario: 'long name and notice', siteName: longName, notice: true },
];

for (const language of ['fr', 'en']) {
  for (const path of ['contact', 'services']) {
    for (const { scenario, siteName, notice } of cases) {
      test(`delayed settings keep navigation and ${path} in place in ${language} (${scenario})`, async ({ page }, info) => {
        test.slow(); // One cold navigation, three resizes and a complete keyboard menu interaction.
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await pauseMetadataClock(page);
        await page.route('**/api/v1/services', route => route.fulfill({ json: [] }));
        await page.route('**/api/v1/portfolio', route => route.fulfill({ json: [] }));
        let release = () => {};
        const waiting = new Promise<void>(resolve => { release = resolve; });
        await page.route('**/api/v1/site', async route => {
          await waiting;
          await route.fulfill({ json: { ...settings, siteName, constructionNoticeEnabled: notice } });
        });
        const positions = () => page.evaluate(() => {
          const rect = (name: string) => document.querySelector(name)?.getBoundingClientRect();
          const menu = rect(innerWidth === 320 ? '.public-header__menu' : '.public-nav a');
          return { header: rect('.public-header')?.top, menu: menu?.top, x: menu?.left,
            main: rect('.public-main')?.top, title: rect('main h1')?.top };
        });
        const trigger = page.locator('.public-header__menu');
        const firstLink = page.locator('.public-nav a').first();
        await page.setViewportSize(desktop);
        try {
          await page.goto('/' + language + '/' + path + '/', { waitUntil: 'domcontentloaded' });
          await page.clock.runFor(250);
          await expect(page.locator('.public-notice-space')).toBeAttached();
          await expect(firstLink).toBeVisible();
          await page.evaluate(() => document.fonts.ready);
          const beforeDesktop = await positions();
          await page.setViewportSize(phone);
          await expect(trigger).toBeVisible();
          const beforePhone = await positions();
          await trigger.focus();
          await page.keyboard.press('Enter');
          await expect(firstLink).toBeFocused();
          const focused = await firstLink.boundingBox();
          release();
          await page.clock.resume();
          await expect(page.locator('.public-brand__name')).toHaveText(siteName);
          await expect(page.locator('.public-construction-notice')).toHaveCount(Number(notice));
          await expect(page.locator('main h1')).toBeVisible();
          await expect(firstLink).toBeFocused();
          expect(await firstLink.boundingBox()).toEqual(focused);
          await page.keyboard.press('Escape');
          await expect(trigger).toBeFocused();
          for (const [viewport, before] of [[phone, beforePhone], [desktop, beforeDesktop]] as const) {
            if (viewport === desktop) await page.setViewportSize(viewport);
            const after = await positions();
            // Sessions has no title until its availability is known.
            expect(after).toEqual({ ...before, title: before.title ?? after.title });
            for (const button of await page.locator('.public-header__controls button:visible').all()) {
              expect(await button.evaluate(element => {
                const box = element.getBoundingClientRect();
                return box.height >= 44 && box.width >= 44
                  && element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
              })).toBe(true);
            }
            await assertNoHorizontalOverflow(page);
            if (siteName === longName) await page.screenshot({ path: info.outputPath(`name-${viewport.width}.png`) });
          }
        } finally { release(); }
      });
    }
  }
}
