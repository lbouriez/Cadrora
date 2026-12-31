import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { buildStudio, createGallery, importBatch, openStudio, publish, request } from './studio.mjs';

// Software rehearsals only. Never turn these runs or elapsed times into pilot
// observations. The measurement sheet is independent and starts empty.
const scenarios = [
  { width: 320, height: 568, lang: 'fr', downloads: false },
  { width: 320, height: 667, lang: 'en', downloads: true },
  { width: 390, height: 844, lang: 'fr', downloads: true },
  { width: 1280, height: 720, lang: 'en', downloads: false },
  { width: 1366, height: 768, lang: 'fr', downloads: true },
];

async function unlock(page, password, expected) {
  const form = page.locator('.unlock-card');
  await form.locator('input[type=password]').fill(password);
  const [reply] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/unlock') && response.request().method() === 'POST'),
    form.locator('button[type=submit]').click(),
  ]);
  assert.equal(reply.status(), expected);
}

async function run(studio, { width, height, lang, downloads }, id) {
  const before = await studio.db.prepare('SELECT COUNT(*) AS total FROM events').first();
  assert.equal(before.total, 0);
  assert.equal((await studio.bucket.list()).objects.length, 0);
  const owner = await studio.login(lang);
  const title = (lang === 'fr' ? 'Séance privée ' : 'Private session ') + id;
  const password = randomBytes(20).toString('base64url');
  const gallery = await createGallery(owner, { title, password, downloads });
  assert.equal(gallery.access, 'protected');
  assert.equal(gallery.showOnGalleryPage, false);
  await importBatch(owner, 2, 1 + id * 2);
  const panel = owner.locator('.publish-panel');
  await panel.locator('.publish-panel__preview strong').waitFor();
  assert.equal(await panel.locator('.publish-panel__preview strong').textContent(), title);
  assert.equal(await panel.locator('select').inputValue(), 'unlisted');
  const summary = await publish(owner, 'unlisted');
  assert.equal(summary.publishedPhotos, 2);
  const share = new URL(await panel.locator('input[type=url]').inputValue());
  assert.equal(share.origin, studio.origin);
  assert.equal(share.pathname, '/e/' + gallery.slug);

  const guest = await studio.newPage(width, height);
  await guest.addInitScript((language) => localStorage.setItem('cadrora-language', language), lang);
  await guest.goto(share.href);
  const api = '/api/v1/galleries/' + gallery.slug;
  const locked = guest.locator('.gallery-heading h1');
  await locked.waitFor();
  assert.equal(await locked.textContent(), title);
  assert.equal(await guest.locator('html').getAttribute('lang'), lang);
  assert.equal(await guest.locator('.photo-tile-shell').count(), 0);
  const listings = (await request(guest, '/api/v1/galleries')).body;
  assert.equal(listings.events.length + listings.protectedGalleries.length, 0);
  const preview = await request(guest, api + '/preview');
  assert.equal(preview.body.title, title);
  assert.equal('coverPhotoId' in preview.body || 'photos' in preview.body, false);
  await unlock(guest, randomBytes(18).toString('base64url'), 401);
  assert.equal((await request(guest, api + '/photos')).status, 401);
  await guest.locator('.unlock-card [role=alert]').waitFor();
  await unlock(guest, password, 200);
  await guest.locator('.photo-tile-shell').nth(1).waitFor();
  const { photos } = (await request(guest, api + '/photos')).body;
  assert.equal(photos.length, 2);
  assert.equal(!!photos[0].downloadUrl, downloads);
  assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  const media = photos[0].sources[0].url;
  assert.equal((await request(guest, media)).status, 200);
  if (downloads) assert.equal((await request(guest, photos[0].downloadUrl)).status, 200);

  await panel.locator('select').selectOption('offline');
  await panel.locator('.publish-panel__actions button').first().click();
  const [closed] = await Promise.all([
    owner.waitForResponse((response) => response.url().endsWith('/publication') && response.request().method() === 'PUT'),
    owner.locator('[role=dialog] .confirm-dialog__actions button').last().click(),
  ]);
  assert.equal(closed.status(), 200);
  for (const path of [api, api + '/preview', api + '/photos', media]) {
    assert.equal((await request(guest, path)).status, 404);
  }
  assert.ok((await studio.bucket.list()).objects.length > 0);
  assert.deepEqual(studio.errors, []);
  console.log('Synthetic rehearsal', id, lang, width + 'x' + height, 'protected link, two photos, offline withdrawal passed.');
}

buildStudio();
for (const [index, scenario] of scenarios.entries()) {
  const studio = await openStudio();
  try { await run(studio, scenario, index + 1); } finally { await studio.close(); }
}
