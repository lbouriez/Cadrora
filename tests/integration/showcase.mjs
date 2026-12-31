import assert from 'node:assert/strict';
import { prepareFirstLook } from '../../scripts/pilot/firstLook.mjs';
import { openShowcase } from './demoSite.mjs';
import { buildShowcase, request } from './studio.mjs';

async function checkHostingLine(page, language) {
  const lines = page.locator('.site-hero__proof span');
  const [hosting, software, usage] = await lines.allTextContents();
  assert.equal(hosting, language === 'fr' ? 'Hébergement sur votre compte Cloudflare.' : 'Hosted in your Cloudflare account.');
  assert.equal(software, language === 'fr' ? 'Aucun abonnement à Cadrora.' : 'No Cadrora subscription required.');
  assert.match(usage, language === 'fr' ? /domaine.*quota.*payants\.$/u : /domain.*plan limits.*extra\.$/u);
  const box = await lines.first().boundingBox();
  assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= page.viewportSize().width && box.y + box.height <= page.viewportSize().height,
    'The hosting account must be visible during the first five seconds');
}

async function recall(page, language) {
  const title = await page.title();
  await prepareFirstLook(page, language);
  const ready = page.locator('dialog[data-phase="ready"]');
  await ready.waitFor();
  assert.equal(await page.title(), '…');
  assert.deepEqual(await ready.evaluate(el => {
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height];
  }), [0, 0, page.viewportSize().width, page.viewportSize().height]);
  // Measure the browser clock around the exposure, independent of test process load.
  await ready.evaluate(el => {
    const observer = new MutationObserver(() => {
      if (el.dataset.phase === 'view') performance.mark('shown');
      if (el.dataset.phase === 'recall') {
        performance.measure('first-look', 'shown');
        observer.disconnect();
      }
    });
    observer.observe(el, { attributes: true, attributeFilter: ['data-phase'] });
  });
  await page.getByRole('button', { name: language === 'fr' ? 'Commencer' : 'Start', exact: true }).click();
  await page.locator('dialog[data-phase="recall"]').waitFor();
  assert.ok(await page.evaluate(() => performance.getEntriesByName('first-look')[0].duration >= 4990));
  await page.keyboard.press('Escape');
  assert.equal(await page.title(), '…');
  await page.getByRole('button', { name: language === 'fr' ? 'Continuer' : 'Continue', exact: true }).click();
  assert.equal(await page.locator('dialog[data-phase]').count(), 0);
  assert.equal(await page.title(), title);
}

async function discover(site, lang, width, height) {
  const page = await site.firstVisit(lang, width, height);
  const fr = lang === 'fr';
  const rejected = [];
  const writes = [];
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (response.status() >= 400 && path !== '/api/v1/admin/session') rejected.push([response.status(), path]);
    if (path.startsWith('/api/v1/admin/') && response.request().method() !== 'GET') writes.push(path);
  });
  await checkHostingLine(page, lang);
  await recall(page, lang);
  await page.locator('.site-hero .site-actions .button--primary').click();
  await page.waitForURL('**/e/lumiere-et-promesses');
  await page.getByRole('button', { name: fr ? 'Voir côté photographe' : 'See the photographer’s view' }).click();
  assert.equal(await page.locator('input[type="password"]').count(), 0);
  const samples = page.locator('.demo-selections');
  await samples.locator('li').nth(2).waitFor();
  const choices = await samples.locator('li').allTextContents();
  assert.equal(choices.length, 3);
  assert.notEqual(choices[0], choices[1]);
  assert.equal(choices[1], choices[2]);
  await samples.locator('a[href="/admin/login?demo=1"]').click();
  await page.locator('.admin-login__form button[type="submit"]').click();
  const link = page.locator('.admin-shell__nav a[href="/admin/portfolio"]');
  await link.waitFor();
  assert.equal((await request(page, '/api/v1/admin/session')).body.access, 'read-only');
  await link.click();
  await page.locator('a[href^="/admin/portfolio/demo-portfolio-"]').first().click();
  const photo = page.locator('.admin-portfolio-list img').first();
  await photo.waitFor();
  await photo.evaluate(image => image.decode());
  assert.ok(await photo.evaluate(image => image.naturalWidth > 0));
  assert.equal(await page.locator('button[type="submit"]:enabled').count(), 0);
  assert.deepEqual(writes, ['/api/v1/admin/login']);
  assert.deepEqual(rejected, []);
  console.log(lang, 'public gallery, read-only sample choices, demo account and portfolio collection verified');
  await page.goto('/' + lang + '/');
  const guide = fr ? 'demarrer-fr' : 'deployment';
  const read = page.locator('#installation a[href$="/docs/' + guide + '.md"]');
  const [popup] = await Promise.all([page.waitForEvent('popup'), read.click()]);
  await popup.getByText(fr ? 'Copie locale du guide' : 'Local guide copy').waitFor();
  assert.equal(new URL(popup.url()).pathname, '/lbouriez/Cadrora/blob/main/docs/' + guide + '.md');
  assert.deepEqual(rejected, []);
  console.log(lang, 'five-second exposure and localized offline guide verified');
  await page.context().close();
}

buildShowcase();
const site = await openShowcase();
try {
  console.log(site.mediaCount, 'local gallery and portfolio objects with verified sizes and checksums');
  await discover(site, 'fr', 390, 844);
  await discover(site, 'en', 1366, 768);
  const small = await site.firstVisit('fr', 320, 568);
  await checkHostingLine(small, 'fr');
  console.log('Hosting and subscription terms separated, account visible from 320x568');
  await prepareFirstLook(small, 'fr');
  await small.getByRole('button', { name: 'Commencer', exact: true }).click();
  await small.locator('dialog[data-phase="view"]').waitFor();
  await small.setViewportSize({ width: 320, height: 667 });
  await small.locator('dialog[data-phase="interrupted"]').waitFor();
  console.log('Resizing during the five seconds invalidates the observation');
  assert.deepEqual(site.errors, []);
} finally {
  await site.close();
}
