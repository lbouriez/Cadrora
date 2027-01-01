import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { buildStudio, createGallery, importBatch, openStudio, publish, request, selectFiles } from './studio.mjs';

async function saveCover(owner, gallery) {
  const api = '/api/v1/admin/galleries/' + gallery.id;
  await owner.goto('/admin/galleries/' + gallery.id);
  const form = owner.locator('.admin-event-settings form');
  const field = form.locator('[name=title]');
  const title = 'Nouveau titre à conserver';
  await field.fill(title);
  const patch = (action) => Promise.all([
    owner.waitForResponse((r) => r.url().endsWith(api) && r.request().method() === 'PATCH'), action(),
  ]).then(([reply]) => {
    assert.equal(reply.status(), 200);
    return reply.json();
  });
  const cover = await patch(() => owner.locator('.admin-cover__choice').nth(1).click());
  assert.ok(cover.coverPhotoId);
  assert.equal(cover.title, gallery.title);
  await owner.locator('.admin-cover__current').first().waitFor();
  assert.equal(await field.inputValue(), title);
  const saved = await patch(() => form.locator('button[type=submit]').click());
  assert.equal(saved.title, title);
  assert.equal(saved.coverPhotoId, cover.coverPhotoId);
  assert.equal((await request(owner, api)).body.title, title);
  console.log('A cover change preserved the draft and both edits survived a server read.');

  const second = await owner.context().newPage();
  try {
    await second.goto(owner.url());
    await second.locator('.admin-event-settings [name=title]').waitFor();
    const revisedTitle = 'Titre du premier onglet';
    await field.fill(revisedTitle);
    const remote = await request(second, api, 'PATCH', { retentionDays: 7, expectedRevision: saved.revision });
    assert.equal(remote.status, 200);
    const [result] = await Promise.all([
      owner.waitForResponse(r => r.url().endsWith(api) && r.request().method() === 'PATCH' && r.status() === 200),
      form.locator('button[type=submit]').click(),
    ]);
    assert.deepEqual(result.request().postDataJSON(), { title: revisedTitle, expectedRevision: remote.body.revision });
    const after = (await request(second, api)).body;
    assert.equal(after.title, revisedTitle);
    assert.equal(after.retentionDays, 7);
    assert.equal(after.coverPhotoId, cover.coverPhotoId);
    console.log('Two tabs preserved a title, a separate seven-day deadline and the selected cover.');
  } finally { await second.close(); }
}

async function downloadBatch(owner, start, end) {
  const downloads = owner.locator('.admin-favorites__downloads');
  const name = start === end ? 'Préparer un ZIP de la photo ' + start : 'Préparer un ZIP des photos ' + start + ' à ' + end;
  const prepare = downloads.getByRole('button', { name, exact: true });
  await prepare.click();
  const result = downloads.locator('a[download$="-' + start + '-' + end + '.zip"]');
  await result.waitFor({ timeout: 240_000 });
  const [file] = await Promise.all([owner.waitForEvent('download'), result.click()]);
  assert.ok(file.suggestedFilename().endsWith('-' + start + '-' + end + '.zip'));
  const archive = new ZipReader(new Uint8ArrayReader(await readFile(await file.path())));
  try {
    const files = await archive.getEntries();
    assert.equal(files.length, end - start + 1);
    for (const item of files) {
      assert.equal(item.directory, false);
      const bytes = await item.getData(new Uint8ArrayWriter(), { checkSignature: true, useWebWorkers: false });
      assert.ok(bytes.byteLength > 0);
    }
    return files.map((item) => item.filename);
  } finally { await archive.close(); await file.delete(); }
}

async function zipBatches(owner, records) {
  const more = owner.getByRole('button', { name: 'Voir plus de photos sélectionnées', exact: true });
  await more.click();
  await owner.locator('.admin-favorites__photo').nth(95).waitFor({ state: 'attached' });
  await more.click();
  await owner.locator('.admin-favorites__photo').nth(100).waitFor({ state: 'attached' });
  const files = [...await downloadBatch(owner, 1, 100), ...await downloadBatch(owner, 101, 101)];
  assert.equal(new Set(files).size, 101);
  for (const { id } of records) {
    assert.equal(files.filter((name) => name.slice(0, name.lastIndexOf('.')).endsWith('-' + id)).length, 1);
  }
  console.log('Two real ZIPs verified. Each of the 101 selections appeared once, with valid CRC and non-empty content.');
  // Hold just the first transfer, cancel deliberately, then allow the page to recover.
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  await owner.route('**/photos/*/download', async (route) => {
    await pending;
    await route.abort().catch(() => undefined);
  }, { times: 1 });
  const controls = owner.locator('.admin-favorites__downloads');
  const prepare = controls.getByRole('button', { name: /ZIP.* 1 à 100$/u });
  try {
    await Promise.all([owner.waitForRequest('**/photos/*/download'), prepare.click()]);
    await controls.getByRole('button', { name: 'Annuler', exact: true }).click();
    await controls.locator('[role=status]').waitFor({ state: 'detached' });
    assert.equal(await controls.locator('a[download], [role=alert]').count(), 0);
    assert.equal(await prepare.isEnabled(), true);
  } finally { release(); }
  console.log('Explicit cancellation stopped an in-flight ZIP without a stale download link.');
}

async function retryReplacement(studio, owner, gallery, photo) {
  const path = '/api/v1/admin/galleries/' + gallery.id + '/photos/' + photo.id + '/replace';
  const ids = [];
  const count = (r) => { if (r.url().endsWith(path)) ids.push(r.postDataJSON().importId); };
  owner.on('request', count);
  await owner.route('**' + path, (route) => route.fulfill({ status: 503, body: '' }), { times: 1 });
  await owner.locator('a[href$="replace=' + photo.id + '"]').click();
  const [failed] = await Promise.all([owner.waitForResponse('**' + path), selectFiles(owner, 1, 501)]);
  assert.equal(failed.status(), 503);
  const button = owner.getByRole('button', { name: 'Terminer le remplacement', exact: true });
  await button.waitFor();
  const [applied] = await Promise.all([owner.waitForResponse('**' + path), button.click()]);
  assert.equal(applied.status(), 200);
  await owner.locator('.admin-import [role=status] a[href$="/selections"]').waitFor();
  owner.off('request', count);
  assert.ok(ids.length === 2 && ids[0] && ids[0] === ids[1]);
  assert.equal((await applied.json()).revision, photo.revision + 1);
  const live = await studio.db.prepare("SELECT revision FROM photos WHERE id=? AND state='published'").bind(photo.id).first();
  assert.equal(live.revision, photo.revision + 1);
  const done = await studio.db.prepare('SELECT COUNT(*) AS n FROM imports WHERE replacement_photo_id=? AND replacement_applied_at IS NOT NULL')
    .bind(photo.id).first();
  assert.equal(done.n, 1);
  await owner.locator('.admin-import [role=status] a[href$="/selections"]').click();
  const updated = owner.locator('.admin-favorites__filename').filter({ hasText: /^Photo 501\.jpg$/u });
  await updated.waitFor();
  assert.equal(await updated.count(), 1);
  console.log('One 503, two requests for the same staging import, one replacement confirmed in the selections list.');
}

buildStudio();
const studio = await openStudio();
try {
  const owner = await studio.login('fr');
  const gallery = await createGallery(owner, { title: 'Une journée au studio', password: randomBytes(20).toString('base64url') });
  await importBatch(owner, 101);
  const live = await publish(owner, 'unlisted');
  assert.equal(live.publishedPhotos, 101);
  await saveCover(owner, gallery);
  // The guest selection journey has its own two-device test. Seed only the
  // retouch flags here. Bytes, pagination, downloads and replacements are real.
  await studio.db.prepare("UPDATE photos SET selected_for_retouch=1 WHERE event_id=? AND state='published'").bind(gallery.id).run();
  const { results } = await studio.db.prepare("SELECT id,revision FROM photos WHERE event_id=? AND state='published' ORDER BY sort_key,id")
    .bind(gallery.id).all();
  assert.equal(results.length, 101);
  await owner.goto('/admin/galleries/' + gallery.id + '/selections');
  await zipBatches(owner, results);
  await retryReplacement(studio, owner, gallery, results[0]);
  assert.deepEqual(studio.errors, []);
} finally { await studio.close(); }
