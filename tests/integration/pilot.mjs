import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { pilotPhoto } from '../../scripts/pilot/photos.mjs';
import { editHome } from './branding.mjs';
import { openPilotGuests } from './pilotGuests.mjs';
import { buildStudio, createGallery, importBatch, openStudio, publish, request } from './studio.mjs';

// Software rehearsals only. Never turn these runs or elapsed times into pilot
// observations. The measurement sheet is independent and starts empty.
const contactEmail = 'studio@example.test';
const scenarios = [
  { width: 320, height: 568, lang: 'fr', downloads: false },
  { width: 320, height: 667, lang: 'en', downloads: true },
  { width: 390, height: 844, lang: 'fr', downloads: true },
  { width: 1280, height: 720, lang: 'en', downloads: false },
  { width: 1366, height: 768, lang: 'fr', downloads: true },
];

async function prepareWebsite(owner, lang) {
  // The shared branding exercise edits both titles from the French editor.
  await editHome(owner, { name: lang === 'fr' ? 'Accueil.jpg' : 'Home.jpg', mimeType: 'image/jpeg', buffer: await pilotPhoto(0) });
  await owner.evaluate((language) => localStorage.setItem('cadrora-language', language), lang);
  await owner.goto('/admin/settings');
  await owner.locator('[name=contactEmail]').fill(contactEmail);
  const [saved] = await Promise.all([
    owner.waitForResponse((r) => r.url().endsWith('/api/v1/admin/site') && r.request().method() === 'PATCH'),
    owner.locator('form.admin-event-form > button[type=submit]').click(),
  ]);
  assert.equal(saved.status(), 200);
}

async function checkWebsite(guest, lang) {
  const { body: site, status } = await request(guest, '/api/v1/site');
  assert.equal(status, 200);
  assert.equal(site.galleryDirectoryEnabled, true);
  assert.equal(site.contactEmail, contactEmail);
  assert.ok(site.homeHeroImageRevision > 0);
  await guest.waitForFunction((path) => [...document.querySelectorAll('.site-hero__art img')]
    .some((img) => img.naturalWidth > 0 && img.currentSrc.startsWith(location.origin + path)),
    '/service-media/home-hero/' + site.homeHeroImageRevision + '/');
  assert.equal(await guest.locator('.site-hero h1').textContent(), site.homeHeroCopy[lang].title);
  await guest.goto('/' + lang + '/contact/');
  await guest.locator('.contact-list a[href="mailto:' + contactEmail + '"]').waitFor();
}

async function unlock(page, password, expected) {
  const form = page.locator('.unlock-card');
  await form.locator('input[type=password]').fill(password);
  const [reply] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/unlock') && response.request().method() === 'POST'),
    form.locator('button[type=submit]').click(),
  ]);
  assert.equal(reply.status(), expected);
}

async function checkDirectory(guest) {
  const listing = await request(guest, '/api/v1/galleries?limit=24');
  assert.equal(listing.status, 200);
  assert.deepEqual(listing.body, { events: [], protectedGalleries: [], nextCursor: null });
}

async function checkMedia(guest, path, expected) {
  const reply = await request(guest, path);
  assert.equal(reply.status, expected, 'Access to the ' + path.split('/').at(-1) + ' route');
  if (expected === 200) assert.ok(reply.bytes > 0);
}

async function enterGallery(guest, { link, api, title, lang, thumb, download, password }) {
  await guest.goto(link);
  assert.equal((await request(guest, api)).status, 401);
  assert.equal((await request(guest, api + '/photos')).status, 401);
  await checkDirectory(guest);
  const preview = await request(guest, api + '/preview');
  assert.equal(preview.status, 200);
  assert.equal(preview.body.title, title);
  assert.deepEqual(Object.keys(preview.body).sort(),
    ['createdAt', 'description', 'id', 'localizedCopy', 'service', 'slug', 'startsAt', 'title']);
  const locked = guest.locator('.gallery-heading h1');
  await locked.waitFor();
  assert.equal(await locked.textContent(), title);
  assert.equal(await guest.locator('html').getAttribute('lang'), lang);
  assert.equal(await guest.locator('.photo-tile-shell, img[src^="/media/"]').count(), 0);
  await unlock(guest, randomBytes(18).toString('base64url'), 401);
  await guest.locator('.unlock-card [role=alert]').waitFor();
  assert.equal((await request(guest, api + '/photos')).status, 401);
  await checkMedia(guest, thumb, 403);
  await checkMedia(guest, download, 403);
  await unlock(guest, password, 200);
}

async function checkDelivery(guest, { api, downloads, thumb, download }, count) {
  const tiles = guest.locator('.photo-tile-shell');
  await tiles.nth(count - 1).waitFor();
  assert.equal(await tiles.count(), count);
  const { status, body } = await request(guest, api + '/photos');
  assert.equal(status, 200);
  assert.equal(body.nextCursor, null);
  const expected = Array.from({ length: count }, (_, i) => 'Photo ' + (i + 1) + '.jpg');
  const photos = body.photos;
  assert.deepEqual(photos.map((photo) => photo.filename).sort(), expected);
  assert.equal(new Set(photos.map((photo) => photo.id)).size, count);
  assert.ok(photos.every((photo) => Boolean(photo.downloadUrl) === downloads));
  assert.ok(photos.some((photo) => photo.sources.some((source) => source.url === thumb)
    && photo.downloadUrl === (downloads ? download : null)));
  await tiles.last().scrollIntoViewIfNeeded();
  await guest.waitForFunction((n) => [...document.querySelectorAll('.photo-tile-shell img[alt]:not([alt=""])')]
    .filter((img) => img.naturalWidth > 0).length === n, count);
  assert.deepEqual((await tiles.locator('img[alt]:not([alt=""])').evaluateAll((items) => items.map((img) => img.alt))).sort(), expected);
  assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  await checkMedia(guest, thumb, 200);
  await checkMedia(guest, download, downloads ? 200 : 403);
  if (count === 4) {
    assert.deepEqual(photos.filter((photo) => photo.liked).map((photo) => photo.filename), [expected[0]]);
    assert.deepEqual(photos.filter((photo) => photo.selectedForRetouch).map((photo) => photo.filename), [expected[1]]);
    await checkDirectory(guest);
  }
}

async function chooseAndReview(guest, owner, gallery) {
  for (const [control, path, filename] of [
    ['favorite', 'favorite', 'Photo 1.jpg'],
    ['retouch', 'retouch-selection', 'Photo 2.jpg'],
  ]) {
    const selector = '.photo-tile__' + control + '[aria-label*="' + filename + '"]';
    const [changed] = await Promise.all([
      guest.waitForResponse((r) => r.url().endsWith('/' + path) && r.request().method() === 'PUT'),
      guest.locator(selector).click(),
    ]);
    assert.equal(changed.status(), 200);
    await guest.locator(selector + '[aria-pressed=true]').waitFor();
  }
  await owner.goto('/admin/galleries/' + gallery.id + '/selections');
  const names = owner.locator('.admin-favorites__filename');
  await names.first().waitFor();
  assert.deepEqual(await names.allTextContents(), ['Photo 2.jpg']);
  await owner.locator('.admin-favorites__views button').last().click();
  await names.filter({ hasText: 'Photo 1.jpg' }).waitFor();
  assert.deepEqual(await names.allTextContents(), ['Photo 1.jpg']);
}

async function addFourth(owner, guest, gallery, api) {
  await owner.goto('/admin/galleries/' + gallery.id + '/import');
  await importBatch(owner, 1, 4);
  const pending = await request(guest, api + '/photos');
  assert.equal(pending.status, 200);
  assert.equal(pending.body.photos.length, 3, 'Addition remains private until published');
  const [sent] = await Promise.all([
    owner.waitForResponse((r) => r.url().endsWith('/publication') && r.request().method() === 'PUT'),
    owner.locator('.publish-panel__additions button').click(),
  ]);
  assert.equal(sent.status(), 200);
  assert.equal((await sent.json()).publishedPhotos, 4);
}

async function withdraw(owner, guests, { link, api, thumb, download, title }) {
  const panel = owner.locator('.publish-panel');
  await panel.locator('select').selectOption('offline');
  await panel.locator('.publish-panel__actions button').first().click();
  const [closed] = await Promise.all([
    owner.waitForResponse((response) => response.url().endsWith('/publication') && response.request().method() === 'PUT'),
    owner.locator('[role=dialog] .confirm-dialog__actions button').last().click(),
  ]);
  assert.equal(closed.status(), 200);
  // Retain both grants. Test the link as well as fresh, uncached API and
  // media requests in each session.
  for (const guest of guests) {
    for (const path of [api, api + '/preview', api + '/photos', thumb, download]) {
      assert.equal((await request(guest, path)).status, 404, 'Offline gallery must refuse ' + path.split('/').at(-1));
    }
    const response = await guest.goto(link);
    if (response.status() === 404) {
      assert.equal(await guest.locator('.site-unavailable__code').textContent(), '404');
    } else {
      // When the Worker's optional lookup times out, it returns a generic
      // shell. Its mandatory gallery request must still show the refusal.
      assert.equal(response.status(), 200);
      await guest.locator('main [role=alert]').waitFor();
    }
    assert.equal((await guest.locator('main').textContent()).includes(title), false);
    assert.equal(await guest.locator('.gallery-heading, .photo-tile-shell, .unlock-card, img[src^="/media/"]').count(), 0);
  }
}

async function run(studio, { width, height, lang, downloads }, id) {
  const before = await studio.db.prepare('SELECT COUNT(*) AS total FROM events').first();
  assert.equal(before.total, 0);
  assert.equal((await studio.bucket.list()).objects.length, 0);
  const owner = await studio.login();
  await prepareWebsite(owner, lang);
  const guests = await openPilotGuests(studio, owner, lang, width, height);
  await checkWebsite(guests[0], lang);
  const title = (lang === 'fr' ? 'Séance privée ' : 'Private session ') + id;
  const password = randomBytes(20).toString('base64url');
  const gallery = await createGallery(owner, { title, password, downloads });
  assert.equal(gallery.access, 'protected');
  assert.equal(gallery.showOnGalleryPage, false);
  await importBatch(owner, 3);
  const panel = owner.locator('.publish-panel');
  await panel.locator('.publish-panel__preview strong').waitFor();
  assert.equal(await panel.locator('.publish-panel__preview strong').textContent(), title);
  assert.equal(await panel.locator('select').inputValue(), 'unlisted');
  assert.equal((await publish(owner, 'unlisted')).publishedPhotos, 3);
  const link = await panel.locator('input[type=url]').inputValue();
  assert.equal(link, studio.origin + '/e/' + gallery.slug);
  // Take the test URLs from the isolated studio. A locked client must never
  // receive the paths in the preview, even when it knows the gallery link.
  const photo = await studio.db.prepare("SELECT id,revision FROM photos WHERE event_id=? AND state='published' ORDER BY filename LIMIT 1")
    .bind(gallery.id).first();
  const media = '/media/' + gallery.id + '/' + photo.id + '/' + photo.revision;
  const delivery = { link, api: '/api/v1/galleries/' + gallery.slug, title, lang, downloads, password,
    thumb: media + '/thumb', download: media + '/download' };
  for (const guest of guests) {
    await enterGallery(guest, delivery);
    await checkDelivery(guest, delivery, 3);
  }
  await chooseAndReview(guests[0], owner, gallery);
  console.log('Synthetic rehearsal', id, 'both guests unlocked three photos. Owner verified the favorite and the retouch request.');
  await addFourth(owner, guests[0], gallery, delivery.api);
  for (const guest of guests) {
    await guest.reload();
    await checkDelivery(guest, delivery, 4);
  }
  const retained = (await studio.bucket.list()).objects.length;
  assert.ok(retained > 0);
  await withdraw(owner, guests, delivery);
  assert.equal((await studio.bucket.list()).objects.length, retained);
  assert.deepEqual(studio.errors, []);
  console.log('Synthetic rehearsal', id, lang, width + 'x' + height,
    'website, protected 3 + 1 delivery, distinct choices and withdrawal in both guest sessions passed.');
}

buildStudio();
for (const [index, scenario] of scenarios.entries()) {
  const studio = await openStudio();
  // Any failed privacy check aborts the entire run before the next studio.
  try { await run(studio, scenario, index + 1); } finally { await studio.close(); }
}
