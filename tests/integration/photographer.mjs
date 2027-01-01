// Lightroom and gallery counters in a disposable studio. No Adobe host or provider required.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js';
import sharp from 'sharp';
import { buildStudio, createGallery, openStudio, publish, request, visit } from './studio.mjs';

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const data = await readFile(await file.path());
  await file.delete();
  return { name: file.suggestedFilename(), data };
}

async function importFolder(owner, folder) {
  const panel = owner.locator('.admin-import__lightroom');
  assert.match(await panel.locator('summary').innerText(), /Lightroom Classic .*BÊTA/u);
  await panel.locator('summary').click();
  assert.match(await panel.locator('button').first().innerText(), /BÊTA/u);
  const archive = await download(owner, panel.locator('button').first());
  assert.equal(archive.name, 'Cadrora-Lightroom-Classic.zip');
  const zip = new ZipReader(new Uint8ArrayReader(archive.data));
  assert.deepEqual((await zip.getEntries()).map(entry => entry.filename).sort(), [
    'Cadrora.lrplugin/Export.lua', 'Cadrora.lrplugin/Import.lua','Cadrora.lrplugin/Info.lua',
    'Cadrora.lrplugin/Selection.lua','Cadrora.lrplugin/TranslatedStrings_fr.txt','README.txt',
  ]);
  await zip.close();
  await writeFile(join('.artifacts/photographer', archive.name), archive.data);
  const names = ['Été.jpg', 'Sunset.jpg', 'Lac.jpg'];
  for (const [i, name] of names.entries()) {
    await sharp('demo/seed/parks/00' + (i + 1) + '.webp').resize(640).jpeg().toFile(join(folder, name));
  }
  const receipt = join(folder, 'Cadrora.txt');
  await writeFile(receipt, 'incomplete');
  const picker = panel.locator('input[type=file]');
  await picker.setInputFiles(folder);
  await panel.locator('[role=alert]').waitFor();
  await writeFile(receipt, 'CADRORA-JPEG/1\t3\n' + names.join('\n') + '\n');
  await picker.setInputFiles(folder);
  await panel.locator('[role=status]').filter({ hasText: '3 JPEG' }).waitFor();
  assert.equal(await owner.locator('.admin-import__progress').count(), 0);
  await owner.screenshot({ path: '.artifacts/photographer/lightroom.png' });
  await panel.locator('button').nth(2).click();
  await owner.locator('.admin-import__progress p').filter({ hasText: '3/3' }).waitFor();
  console.log('Lightroom ZIP, invalid receipt, review and delivery of three JPEGs verified.');
}

async function checkStatistics(studio, owner, client, gallery) {
  const api = '/api/v1/admin/galleries/' + gallery.id + '/statistics';
  assert.notEqual((await request(client, api)).status, 200);
  const live = await request(owner, api);
  assert.equal(live.status, 200);
  assert.equal(live.body.published, 3);
  assert.ok(live.body.days[0]?.opens > 0);
  assert.equal(live.body.days[0].downloads, 1);
  assert.equal(live.body.selection.favorites, 1);
  console.log('Owner counters:', live.body.days[0]);
  // Add historical fixtures only to inspect the graph, never to a live gallery.
  for (let i = 1; i < 30; i++) {
    const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    await studio.db.prepare('INSERT INTO gallery_activity(event_id,day,opens,downloads,bytes_served) VALUES(?,?,?,?,?)')
      .bind(gallery.id, day, (i * 13) % 23 + 4, i % 4, i % 4 * 2048000).run();
  }
  await owner.goto('/admin/galleries');
  await owner.locator('a[href$="/' + gallery.id + '/statistics"]').click();
  await owner.locator('.gallery-stats__totals').waitFor();
  await owner.evaluate(() => document.fonts.ready);
  await owner.screenshot({ path: '.artifacts/photographer/statistics.png', fullPage: true });
  await owner.locator('.gallery-stats__range button').first().click();
  await owner.locator('.gallery-stats__totals button').nth(1).click();
  await owner.locator('.gallery-stats summary').click();
  const csv = await download(owner, owner.locator('.gallery-stats details button'));
  assert.match(csv.name, /-7d\.csv$/u);
  assert.equal(csv.data.toString('utf8').trim().split('\r\n').length, 8);
  assert.equal(await owner.locator('.gallery-stats tbody tr').count(), 7);
  for (const width of [390, 320]) {
    await owner.setViewportSize({ width, height: 844 });
    await owner.reload();
    await owner.locator('.gallery-stats__totals').waitFor();
    await owner.locator('.gallery-stats__range button').last().click();
    await owner.locator('.gallery-stats summary').click();
    assert.equal(await owner.locator('.gallery-stats tbody tr').count(), 90);
    const scroller = owner.locator('.gallery-stats__table');
    const dateColumn = scroller.locator('tbody th').first();
    const before = await dateColumn.evaluate(cell => cell.getBoundingClientRect().left);
    const shift = await scroller.evaluate(table => {
      table.scrollLeft = table.scrollWidth;
      return table.scrollLeft;
    });
    assert.ok(shift > 0, 'Daily table can scroll on a narrow screen');
    assert.ok(Math.abs(await dateColumn.evaluate(cell => cell.getBoundingClientRect().left) - before) <= 1,
      'Date must stay next to the active row while inspecting totals');
    assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await owner.locator('.gallery-stats summary').click();
    await owner.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await owner.screenshot({ path: '.artifacts/photographer/statistics-' + width + '.png', fullPage: true });
  }
  console.log('Statistics, 7/30/90 days, compact navigation, CSV and owner-only access verified.');
}

buildStudio();
await mkdir('.artifacts/photographer', { recursive: true });
const studio = await openStudio();
const folder = await mkdtemp(join(process.cwd(), '.artifacts/photographer/Cadrora-'));
try {
  const owner = await studio.login('fr');
  const password = randomBytes(18).toString('hex');
  const gallery = await createGallery(owner, { title: 'Escapade au lac', password, downloads: true });
  await importFolder(owner, folder);
  await publish(owner, 'unlisted');
  const client = await studio.newPage(390, 844, 'en');
  await visit(client, gallery, password);
  const photos = (await request(client, '/api/v1/galleries/' + gallery.slug + '/photos')).body.photos;
  assert.equal(photos.length, 3);
  const chosen = photos[0];
  assert.equal((await request(client, chosen.downloadUrl)).status, 200);
  const heart = client.locator('.photo-tile__favorite').first();
  await heart.click();
  await client.locator('.photo-tile__favorite[aria-pressed=true]:enabled').waitFor();
  await owner.goto('/admin/galleries/' + gallery.id + '/selections');
  await owner.locator('.admin-favorites__views button').last().click();
  const exp = owner.locator('.lightroom-export');
  await owner.getByRole('button', { name: 'Préparer un ZIP de la photo 1', exact: true }).waitFor();
  if (await owner.evaluate(() => 'showDirectoryPicker' in window)) {
    await owner.getByRole('button', { name: 'Enregistrer la photo affichée', exact: true }).waitFor();
  }
  assert.match(await exp.locator('summary').innerText(), /Lightroom Classic .*BÊTA/u);
  await exp.locator('summary').click();
  const snapshot = '/api/v1/admin/galleries/' + gallery.id + '/selections/lightroom?view=favorites';
  assert.equal((await request(client, snapshot)).status, 401);
  const [reply, received] = await Promise.all([
    owner.waitForResponse(r => r.url().endsWith(snapshot)), download(owner, exp.locator('button').first()),
  ]);
  assert.equal(reply.status(), 200);
  assert.match(reply.headers()['cache-control'], /no-store/u);
  assert.deepEqual((await reply.json()).names, [chosen.filename]);
  assert.ok(received.name.endsWith('-favorites.cadrora'));
  assert.equal(received.data.toString('utf8'), 'CADRORA/1\tfr\t' + gallery.slug + '\tfavorites\t1\n' + chosen.filename + '\n');
  await checkStatistics(studio, owner, client, gallery);
  assert.deepEqual(studio.errors, []);
} finally {
  await studio.close();
  await rm(folder, { recursive: true, force: true });
}
