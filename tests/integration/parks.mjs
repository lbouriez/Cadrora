// End-to-end exercise with real WebPs, a disposable D1, private R2 and the production gallery client.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { unstable_splitSqlQuery as splitSql } from 'wrangler';

import { parkPrefix, seedParkGallery } from '../../scripts/demo/parks.mjs';
import { synchronizeParks } from '../../scripts/demo/parkStorage.mjs';
import { buildShowcase, openDemoSite } from './studio.mjs';
import { seedMedia } from './demoSite.mjs';

async function install({ bucket, db }) {
  let writes = 0;
  const fetcher = async (path, options) => {
    const url = new URL(path);
    assert.equal(url.hostname, 'api.cloudflare.com');
    if (options.method === 'PUT') {
      const key = url.pathname.split('/objects/')[1];
      assert.ok(key.startsWith(parkPrefix));
      await bucket.put(key, options.body, { httpMetadata: { contentType: 'image/webp' } });
      writes++;
      return new Response('');
    }
    const { objects, truncated } = await bucket.list({ prefix: url.searchParams.get('prefix') });
    return Response.json({ success: true, result: objects.map(({ key, size }) => ({ key, size })),
      result_info: { is_truncated: truncated, count: objects.length } });
  };
  const seed = () => seedParkGallery({
    execute: async ([mode, query]) => {
      if (mode === '--command') return [await db.prepare(query).all()];
      assert.equal(mode, '--file');
      const sql = splitSql(await readFile(query, 'utf8')).map(s => s.trim()).filter(Boolean);
      for (const statement of sql) assert.ok(Buffer.byteLength(statement) < 100000);
      return db.batch(sql.map(s => db.prepare(s)));
    },
    synchronize: (catalog, variants) => synchronizeParks(
      { accountId: 'local', token: 'offline', fetcher }, 'disposable', catalog, variants, async () => {}),
  });
  await seed();
  assert.equal(writes, 1500);
  const source = await db.prepare("SELECT storage_key FROM photo_variants WHERE storage_key LIKE 'events/demo-parks/%' ORDER BY storage_key LIMIT 1").first();
  const before = await bucket.get(source.storage_key);
  await bucket.delete(source.storage_key);
  await seed();
  assert.equal(writes, 1501);
  assert.equal((await bucket.get(source.storage_key)).etag, before.etag);
  await seed();
  assert.equal(writes, 1501);
}

async function checkViewerSizes(site) {
  const sizes = [
    ['phone', 416, 762], ['rotated', 762, 416], ['fold', 884, 829],
    ['tablet', 820, 1180], ['tablet-wide', 1180, 820], ['laptop', 1366, 768],
  ];
  const page = await site.newPage(416, 762, 'fr');
  await page.goto('/e/parcs-500');
  for (const number of ['019', '003']) {
    await page.locator(`a.photo-tile[href*="/photo/park-${number}-"]`).click();
    const frame = page.locator('.photo-viewer__slide[aria-hidden=false] .progressive-photo--ready');
    await frame.locator('.progressive-photo__optimized').waitFor();
    const ratio = await frame.evaluate(element => {
      const image = element.querySelector('img');
      return Number(image.getAttribute('width')) / Number(image.getAttribute('height'));
    });
    assert.ok(number === '019' ? ratio > 1 : ratio < 1);
    for (const [device, width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => {
        const slide = document.querySelector('.photo-viewer__slide[aria-hidden=false]');
        const image = slide?.querySelector('.progressive-photo__optimized');
        return image?.complete && image.naturalWidth > 0 && parseFloat(image.sizes) === image.clientWidth
          && Math.abs(slide.getBoundingClientRect().left) < 1;
      });
      await frame.locator('.progressive-photo__optimized').evaluate(image => image.decode());
      const box = await frame.boundingBox();
      const message = JSON.stringify({ number, device, width, height, box });
      assert.ok(Math.abs(box.width - Math.min(width, height * ratio)) < 1, message);
      assert.ok(Math.abs(box.height - Math.min(height, width / ratio)) < 1, message);
      assert.ok(Math.abs(box.x * 2 + box.width - width) < 1, message);
      assert.ok(Math.abs(box.y * 2 + box.height - height) < 1, message);
      await page.screenshot({ path: `.artifacts/parks/${device}-${number}.png`, animations: 'disabled' });
      if (device === 'phone') {
        // The seeded parks have thumb, small and medium variants. Magnification
        // can request the largest display variant, never a download or an original.
        await page.locator('.photo-viewer__zoom').click();
        await page.waitForFunction(() => {
          const image = document.querySelector('.photo-viewer__slide[aria-hidden=false] .progressive-photo__optimized');
          return image?.complete && image.naturalWidth > 0 && image.currentSrc.endsWith('/medium');
        });
        assert.ok((await frame.boundingBox()).width > box.width);
        await page.locator('.photo-viewer__zoom').click();
        assert.deepEqual(await frame.boundingBox(), box);
      }
    }
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  }
  await page.context().close();
}

async function exercise(site, width, height, language) {
  const page = await site.newPage(width, height, language);
  const errors = [];
  const seen = new Set();
  let pages = 0;
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/media/demo-parks/')) {
      if (!response.ok()) errors.push(url.pathname + ' ' + response.status());
      seen.add(url.pathname.split('/')[3]);
    }
    if (url.pathname.endsWith('/parcs-500/photos')) pages++;
  });
  await page.goto('/' + language + '/');
  const link = page.locator('#demo a[href="/e/parcs-500"]');
  await link.scrollIntoViewIfNeeded();
  await page.locator('.demo-experience-card--parks .progressive-photo--ready').waitFor();
  await page.locator('.demo-experience-card--parks').screenshot({ path: '.artifacts/parks/' + language + '-feature.png' });
  await link.click();
  const grid = page.locator('#gallery-photos .photo-tile');
  await grid.first().locator('.progressive-photo--ready').waitFor();
  const cover = page.locator('.gallery-heading__park-cover.progressive-photo--ready .progressive-photo__optimized');
  await cover.waitFor();
  assert.ok(await cover.evaluate(image => image.complete && image.naturalWidth > 0 && image.currentSrc.includes('/park-012-')));
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: '.artifacts/parks/' + language + '-start.png', animations: 'disabled' });
  const initial = { tiles: await grid.count(), photosRequested: seen.size, pages };
  assert.ok(initial.tiles > 0 && initial.tiles < 500 && initial.photosRequested < 25, JSON.stringify(initial));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  async function checkPosition(number) {
    const label = language === 'fr' ? `Photo ${number} sur 500` : `Photo ${number} of 500`;
    await page.getByRole('dialog', { name: label, exact: true }).waitFor();
    assert.equal(await page.locator('.photo-viewer__rail').getAttribute('aria-label'), label);
    assert.equal(await page.locator('.photo-viewer__counter').textContent(), `${number} / 500`);
    assert.equal(await page.getByRole('dialog').getByRole('progressbar').count(), 0);
    await page.waitForURL(url => url.pathname.includes('/photo/park-' + String(number).padStart(3, '0') + '-'));
    await page.waitForFunction(n => {
      const slide = document.querySelector('.photo-viewer__slide[aria-hidden=false]');
      const frame = document.querySelector('.photo-viewer__viewport');
      const image = slide?.querySelector('.progressive-photo--ready .progressive-photo__optimized');
      return frame && image?.naturalWidth && image.currentSrc.includes('/park-' + String(n).padStart(3, '0') + '-')
        && getComputedStyle(image).opacity === '1'
        && Math.abs(slide.getBoundingClientRect().left - frame.getBoundingClientRect().left) < 1;
    }, number);
    await page.locator('.photo-viewer__slide[aria-hidden=false] .progressive-photo__optimized').evaluate(image => image.decode());
    if (width >= 1024) {
      await page.locator('.photo-viewer__counter').click();
      await page.waitForFunction(() => {
        const active = document.querySelector('.photo-viewer__rail [aria-current=true]');
        if (!active) return false;
        const rail = active.parentElement.getBoundingClientRect();
        const tile = active.getBoundingClientRect();
        return tile.width > 0 && tile.left >= rail.left - 1 && tile.right <= rail.right + 1;
      });
      await page.locator('.photo-viewer__counter').click();
    }
  }
  await grid.first().click();
  await checkPosition(1);
  await page.locator('.photo-viewer__slide[aria-hidden=false] .progressive-photo--ready').waitFor();
  const previous = page.url();
  await page.locator('.photo-viewer__arrow--next').click();
  await page.waitForURL(url => url.href !== previous);
  await page.keyboard.press('Escape');
  await page.locator('.photo-viewer').waitFor({ state: 'detached' });
  async function scrollToBatch(size) {
    for (let count = await grid.count(); count < size; count = await grid.count()) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForFunction(n => document.querySelectorAll('#gallery-photos .photo-tile').length > n, count);
    }
    assert.equal(await grid.count(), size);
  }
  await scrollToBatch(160);
  const bear = page.locator('a.photo-tile[href*="/photo/park-121-"]');
  await bear.click();
  await checkPosition(121);
  assert.equal(await grid.count(), 160);
  await page.screenshot({ path: '.artifacts/parks/' + language + '-bear.png', animations: 'disabled' });
  const viewer = page.getByRole('dialog');
  await viewer.locator('.photo-viewer__favorite').click();
  await viewer.locator('.photo-viewer__favorite[aria-pressed=true]').waitFor();
  await page.reload();
  await checkPosition(121);
  await viewer.locator('.photo-viewer__favorite[aria-pressed=true]').waitFor();
  assert.equal(await grid.count(), 160);
  if (width >= 1024) {
    await page.locator('.photo-viewer__counter').click();
    const rail = viewer.locator('.photo-viewer__rail');
    await rail.evaluate(element => { element.scrollLeft = element.scrollWidth; });
    await rail.locator('button').nth(199).waitFor({ state: 'attached' });
    await rail.locator('button').nth(159).click();
  } else {
    await page.keyboard.press('Escape');
    await page.locator('a.photo-tile[href*="/photo/park-160-"]').click();
  }
  await checkPosition(160);
  await viewer.locator('.photo-viewer__arrow--next:enabled').click();
  await checkPosition(161);
  await page.keyboard.press('ArrowLeft');
  await checkPosition(160);
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'detached' });
  await scrollToBatch(500);
  const paths = await grid.evaluateAll(items => items.map(item => item.pathname));
  assert.equal(paths.length, 500);
  assert.equal(new Set(paths).size, 500);
  const last = page.locator('a.photo-tile[href*="/photo/park-500-"]');
  await last.scrollIntoViewIfNeeded();
  await last.locator('.progressive-photo--ready').waitFor();
  await page.screenshot({ path: '.artifacts/parks/' + language + '-end.png', animations: 'disabled' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await last.click();
  await checkPosition(500);
  assert.equal(await viewer.locator('.photo-viewer__arrow--next').isDisabled(), true);
  assert.deepEqual(errors, []);
  console.log({ language, width, initial, pages, uniquePhotos: paths.length });
  await page.context().close();
}

buildShowcase();
const site = await openDemoSite();
try {
  await mkdir('.artifacts/parks', { recursive: true });
  await seedMedia(site);
  await install(site);
  await checkViewerSizes(site);
  await exercise(site, 1440, 900, 'fr');
  await exercise(site, 390, 844, 'en');
  assert.deepEqual(site.errors, []);
} finally {
  await site.close();
}
