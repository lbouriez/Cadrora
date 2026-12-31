import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { buildStudio, createGallery, importBatch, journalCounts, openDeliveryStudio, publish, request, visit } from './studio.mjs';

const ACCESS_QUERY = `SELECT e.access, c.access_version, e.show_on_gallery_page, e.visibility
  FROM events e LEFT JOIN event_credentials c ON c.event_id=e.id WHERE e.id=?`;

async function checkListing(page, slug, listed) {
  const response = await request(page, '/api/v1/galleries?limit=24');
  assert.equal(response.status, 200);
  const rows = [...response.body.events, ...response.body.protectedGalleries];
  assert.equal(rows.some((g) => g.slug === slug), listed, 'Visible in the directory only as requested');
}

async function checkClosed(studio, client, gallery, photo) {
  const api = '/api/v1/galleries/' + gallery.slug;
  const past = '2020-01-01T12:00:00.000Z';
  const before = (await studio.bucket.list()).objects.length;
  assert.ok(before > 0);
  await studio.db.prepare('UPDATE events SET starts_at=?1,created_at=?1,updated_at=?1,retention_days=1 WHERE id=?2')
    .bind(past, gallery.id).run();
  // The scheduler has not run. Even the very same visitor must lose access.
  for (const path of [api, api + '/photos', api + '/preview', photo.sources[0].url, photo.downloadUrl]) {
    assert.equal((await request(client, path)).status, 404, 'Expired gallery must not serve ' + path.split('/').at(-1));
  }
  await checkListing(client, gallery.slug, false);
  assert.equal((await studio.bucket.list()).objects.length, before, 'An end date must never delete objects');
}

async function deliver(studio, owner, { mode, password }) {
  const listed = mode === 'published';
  const gallery = await createGallery(owner, { title: listed ? 'Série publique' : 'Série privée',
    password, listed, originals: !!password });
  const api = '/api/v1/galleries/' + gallery.slug;
  const panel = '/api/v1/admin/galleries/' + gallery.id + '/publication';
  await importBatch(owner, 1);
  assert.equal((await publish(owner, mode)).publishedPhotos, 1);
  const client = await studio.newPage(390, 844);
  await visit(client, gallery, password);
  await checkListing(client, gallery.slug, listed);
  const first = await request(client, api + '/photos');
  assert.equal(first.status, 200);
  assert.equal(first.body.photos.length, 1);
  const access = await studio.db.prepare(ACCESS_QUERY).bind(gallery.id).first();
  await importBatch(owner, 1, 2);
  assert.deepEqual(await journalCounts(owner), [0, 0, 0]);
  const ready = (await request(owner, panel)).body;
  assert.deepEqual([ready.readyPhotos, ready.publishedPhotos], [2, 1]);
  const add = owner.locator('.publish-panel__additions button');
  await add.waitFor({ timeout: 15_000 });
  const sent = owner.waitForResponse((r) => r.url().endsWith('/publication') && r.request().method() === 'PUT');
  await add.click();
  const update = await sent;
  assert.equal(update.status(), 200);
  assert.equal((await update.json()).publishedPhotos, 2);
  const replay = await request(owner, panel, 'PUT', update.request().postDataJSON());
  assert.equal(replay.status, 200);
  assert.equal(replay.body.publishedPhotos, 2);
  assert.deepEqual(await studio.db.prepare(ACCESS_QUERY)
    .bind(gallery.id).first(), access);
  await client.reload();
  await client.locator('.photo-tile-shell').nth(1).waitFor();
  const final = await request(client, api + '/photos');
  assert.equal(final.status, 200);
  assert.equal(final.body.photos.length, 2);
  assert.equal(new Set(final.body.photos.map((p) => p.id)).size, 2);
  await checkListing(client, gallery.slug, listed);
  const photo = final.body.photos[0];
  if (password) assert.match(photo.downloadUrl, /\/original$/u);
  for (const path of [photo.sources[0].url, photo.downloadUrl]) {
    const media = await request(client, path);
    assert.ok(media.status === 200 && media.bytes > 0);
  }
  await owner.locator('.admin-shell__nav a[href="/admin/galleries"]').click();
  const row = owner.locator('.admin-event-row').filter({ has: owner.locator('a[href$="/' + gallery.id + '/import"]') });
  await row.locator('.admin-event-row__badge').filter({ hasText: /^2 photos$/iu }).waitFor();
  await row.locator('a[href$="/e/' + gallery.slug + '"], button').first().waitFor();
  await checkClosed(studio, client, gallery, photo);
  await client.close();
  console.log(mode, 'two batches and idempotent retry, visibility and access unchanged, expired access denied, objects retained');
}

buildStudio();
const studio = await openDeliveryStudio();
try {
  const owner = await studio.login();
  await deliver(studio, owner, { mode: 'published' });
  await deliver(studio, owner, { mode: 'unlisted', password: randomBytes(18).toString('base64url') });
  assert.deepEqual(studio.errors, []);
} finally {
  await studio.close();
}
