import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { buildStudio, createGallery, importBatch, openDeliveryStudio, publish, request, visit } from './studio.mjs';

async function change(page, action, expected = 200) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/selection') && r.request().method() === 'PUT'),
    action(),
  ]);
  assert.equal(response.status(), expected, 'Shared selection update');
  console.log('Selection change acknowledged', expected);
  return expected === 200 ? response.json() : null;
}

async function refresh(page) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/selection') && r.request().method() === 'GET'),
    page.locator('.selection-board__heading button').click(),
  ]);
  assert.equal(response.status(), 200);
  console.log('Board refreshed');
  return response.json();
}

async function exportsFor(owner, expected) {
  for (const ext of ['txt', 'json']) {
    const [download] = await Promise.all([
      owner.waitForEvent('download'),
      owner.locator('.selection-board__body .selection-board__actions button').nth(ext === 'txt' ? 1 : 2).click(),
    ]);
    assert.match(download.suggestedFilename(), new RegExp('-selection-v' + expected.version + '\\.' + ext + '$'));
    const content = await readFile(await download.path(), 'utf8');
    if (ext === 'json') assert.deepEqual(JSON.parse(content).photos, expected.photos);
    else assert.deepEqual(content.trimEnd().split('\r\n'), expected.photos.map((photo) => photo.filename));
    await download.delete();
  }
  const lightroom = owner.locator('.selection-board__body .lightroom-export').first();
  assert.match(await lightroom.locator('summary').textContent(), /Lightroom Classic .*B[ÊE]TA/u);
  if (!(await lightroom.evaluate(node => node.open))) await lightroom.locator('summary').click();
  const [manifest] = await Promise.all([
    owner.waitForEvent('download'), lightroom.locator('button').first().click(),
  ]);
  assert.ok(manifest.suggestedFilename().endsWith('-v' + expected.version + '.cadrora'));
  const [header, ...names] = (await readFile(await manifest.path(), 'utf8')).trimEnd().split('\n');
  assert.equal(header.split('\t')[3], 'v' + expected.version);
  assert.deepEqual(names, expected.photos.map(photo => photo.filename));
  await manifest.delete();
}

async function submit(page, checkDialog) {
  await page.locator('.selection-board__submit').click();
  if (checkDialog) checkDialog(await page.getByRole('dialog').innerText());
  return change(page, () => page.locator('[role=dialog] .confirm-dialog__actions button').last().click());
}

async function reopen(owner) {
  await owner.locator('.selection-board').getByRole('button', { name: /Rouvrir la sélection|Reopen selection/iu }).click();
  return change(owner, () => owner.locator('[role=dialog] .confirm-dialog__actions button').last().click());
}

async function checkShortage(page, language, mobile, expected) {
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.evaluate(lang => localStorage.setItem('cadrora-language', lang), language);
  await page.reload();
  const notice = page.locator('.selection-board__notice');
  assert.match(await notice.innerText(), expected);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
}

async function exerciseModes(studio, owner) {
  const password = randomBytes(20).toString('base64url');
  const gallery = await createGallery(owner, { title: 'Petite galerie', password, downloads: false });
  await importBatch(owner, 3);
  await publish(owner, 'unlisted');
  await owner.goto('/admin/galleries/' + gallery.id + '/selections');
  const panel = owner.locator('.selection-board');
  const quota = panel.locator('[name=quota]');
  const configure = async (target = 3) => {
    await quota.fill(String(target));
    assert.equal(await panel.locator('.selection-board__notice').count(), target > 3 ? 1 : 0);
    return change(owner, () => quota.press('Enter'));
  };
  assert.equal(await quota.inputValue(), '3');
  const planned = await configure(12);
  assert.equal(planned.capacity, 3);
  assert.equal(planned.quota, 12);
  await checkShortage(owner, 'fr', true, /3 photos publiées.+réduisez le quota/u);
  await checkShortage(owner, 'en', false, /3 photos published.+lower the quota/u);
  const guest = await studio.newPage(390, 844);
  await visit(guest, gallery, password);
  await checkShortage(guest, 'en', false, /3 photos published.+gallery is incomplete/u);
  await checkShortage(guest, 'fr', true, /3 photos publiées.+galerie est incomplète/u);
  const board = guest.locator('.selection-board');
  const tile = (n) => guest.locator('.photo-tile__retouch[aria-label*="Photo ' + n + '.jpg"]');
  for (const n of [1, 2, 3]) await change(guest, () => tile(n).click());
  const path = '/api/v1/galleries/' + gallery.slug + '/selection';
  const incomplete = (await request(guest, path)).body;
  assert.equal(incomplete.photos.length, 3);
  assert.equal(await board.locator('.selection-board__submit').isDisabled(), true);
  assert.equal((await request(guest, path, 'PUT', {
    action: 'submit', revision: incomplete.revision, eventRevision: incomplete.eventRevision,
  })).status, 409);
  assert.deepEqual((await request(guest, path)).body, incomplete);
  await refresh(owner);
  assert.deepEqual((await configure()).photos, incomplete.photos);
  await refresh(guest);
  await board.locator('.selection-board__notice').waitFor({ state: 'detached' });
  assert.equal(await board.locator('.selection-board__submit').isEnabled(), true);
  const item = board.locator('.selection-board__item').filter({ has: guest.getByRole('textbox', { name: /Photo 1\.jpg/u }) });
  const note = 'Recadrer en carré pour le tirage.';
  const edit = async (text) => {
    await item.locator('textarea').fill(text);
    return change(guest, () => item.locator('button').first().click());
  };
  const savedNote = (state) => state.photos.find(photo => photo.filename === 'Photo 1.jpg').note;
  await board.locator('summary').click();
  assert.equal(savedNote(await edit(note)), note);
  await board.locator('summary').click();
  const first = await submit(guest, text => assert.ok(text.includes(note)));
  await refresh(owner);
  await reopen(owner);
  const free = await change(owner, () => panel.getByRole('button', { name: /Revenir au choix libre|Return to open selection/iu }).click());
  assert.equal(free.quota, null);
  await guest.reload();
  await tile(1).waitFor();
  assert.equal(await board.count(), 0);
  const [removed] = await Promise.all([
    guest.waitForResponse(r => r.url().endsWith('/retouch-selection') && r.request().method() === 'PUT'),
    tile(1).click(),
  ]);
  assert.equal(removed.status(), 200);
  assert.deepEqual(await removed.json(), { selected: false });
  assert.equal((await configure()).photos.length, 2);
  await guest.reload();
  await board.locator('.selection-board__count').waitFor();
  assert.equal(savedNote(await change(guest, () => tile(1).click())), '');
  assert.equal(await board.locator('details').getAttribute('open'), null);
  const second = await submit(guest, text => {
    assert.ok(!text.includes(note));
    assert.match(text, /Aucune note à transmettre|No notes to send/u);
  });
  assert.equal(savedNote(second), '');
  await refresh(owner);
  await exportsFor(owner, second);
  await reopen(owner);
  await refresh(guest);
  await board.locator('summary').click();
  await item.locator('textarea').fill('Brouillon');
  await change(guest, () => tile(1).click());
  await change(guest, () => tile(1).click());
  assert.equal(await item.locator('textarea').inputValue(), '');
  assert.equal(savedNote(await edit('Nouvelle note')), 'Nouvelle note');
  assert.equal(savedNote(await edit('')), '');
  const third = await submit(guest);
  assert.equal(savedNote(third), '');
  await refresh(owner);
  await exportsFor(owner, third);
  for (const receipt of [first, second]) {
    await Promise.all([
      owner.waitForResponse(r => r.url().endsWith('/selection?version=' + receipt.version)),
      panel.locator('select').selectOption(String(receipt.version)),
    ]);
    await exportsFor(owner, receipt);
  }
  console.log('Open and shared selections, withdrawn choices, cleared notes and three independent receipts');

  await refresh(owner);
  await reopen(owner);
  await configure(4);
  await refresh(guest);
  await board.locator('.selection-board__notice').waitFor();
  await owner.goto('/admin/galleries/' + gallery.id + '/import');
  await importBatch(owner, 1, 4);
  assert.equal((await refresh(guest)).capacity, 3);
  const added = owner.waitForResponse(r => r.url().endsWith('/publication') && r.request().method() === 'PUT');
  await owner.locator('.publish-panel__additions button').click();
  assert.equal((await added).status(), 200);
  assert.equal((await refresh(guest)).capacity, 4);
  await board.locator('.selection-board__notice').waitFor({ state: 'detached' });
  const four = await change(guest, () => tile(4).click());
  assert.equal(four.photos.length, 4);
  const addedPhoto = four.photos.find(photo => photo.filename === 'Photo 4.jpg');
  assert.equal((await request(owner, '/api/v1/admin/photos/' + addedPhoto.id, 'DELETE')).status, 204);
  const reduced = await refresh(guest);
  assert.equal(reduced.capacity, 3);
  assert.deepEqual(reduced.photos, third.photos);
  await board.locator('.selection-board__notice').waitFor();
  assert.equal(await board.locator('.selection-board__submit').isDisabled(), true);
  console.log('Small gallery, planned quota, later publication and removal reflected on refresh');
}

async function exercise(studio, owner) {
  const password = randomBytes(20).toString('base64url');
  const gallery = await createGallery(owner, { title: 'Portraits à valider', password, downloads: false });
  await importBatch(owner, 13);
  await publish(owner, 'unlisted');
  await owner.goto('/admin/galleries/' + gallery.id + '/selections');
  const panel = owner.locator('.selection-board');
  assert.equal(await panel.locator('[name=quota]').inputValue(), '12');
  const configured = await change(owner, () => panel.locator('button[type=submit]').click());
  assert.equal(configured.quota, 12);
  const first = await studio.newPage(390, 844);
  const second = await studio.newPage(320, 667, 'en-US');
  const path = '/api/v1/galleries/' + gallery.slug + '/selection';
  assert.equal((await requestFromFreshPage(second, path)).status, 401);
  await Promise.all([visit(first, gallery, password), visit(second, gallery, password)]);
  for (const page of [first, second]) {
    await page.locator('.selection-board__count').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  }
  console.log('Both guests have unlocked the board');
  const choose = (page, index) => () => page.locator('.photo-tile__retouch[aria-label*="Photo ' + (index + 1) + '.jpg"]').click();
  await change(first, choose(first, 0));
  await change(second, choose(second, 1), 409);
  await second.locator('.selection-board [role=alert]').waitFor();
  console.log('Conflict displayed on the second device');
  await refresh(second);
  for (let index = 1; index < 6; index++) await change(second, choose(second, index));
  await refresh(first);
  for (let index = 6; index < 12; index++) await change(first, choose(first, index));
  await first.locator('.selection-board summary').click();
  await refresh(second);
  await second.locator('.selection-board summary').click();
  const otherDraft = 'Ne pas recadrer.';
  const otherNote = second.locator('.selection-board textarea').first();
  await otherNote.fill(otherDraft);
  const note = 'Préserver le grain et le cadrage.';
  await first.locator('.selection-board textarea').first().fill(note);
  assert.equal(await first.locator('.selection-board__submit').isDisabled(), true);
  const noted = await change(first, () => first.locator('.selection-board__item button').first().click());
  assert.equal(noted.photos[0].note, note);
  await change(second, () => second.locator('.selection-board__item button').first().click(), 409);
  await second.locator('.selection-board [role=alert]').waitFor();
  await refresh(second);
  const received = second.locator('.selection-board__conflict p');
  await received.waitFor();
  assert.equal(await received.textContent(), note);
  assert.equal(await otherNote.inputValue(), otherDraft);
  assert.equal(await second.locator('.selection-board__submit').isDisabled(), true);
  await second.getByRole('button', { name: /Garder la note reçue|Keep current note/iu }).click();
  assert.equal(await otherNote.inputValue(), note);
  assert.equal(await received.count(), 0);
  const submitted = await submit(first);
  assert.equal(submitted.version, 1);
  assert.ok(submitted.submittedAt);
  assert.equal(submitted.photos.length, 12);
  await first.locator('.photo-tile__retouch').first().waitFor({ state: 'detached' });
  await refresh(second);
  await second.locator('.photo-tile__retouch').first().waitFor({ state: 'detached' });
  assert.deepEqual((await refresh(owner)).photos, submitted.photos);
  await exportsFor(owner, submitted);
  const reopened = await reopen(owner);
  assert.ok(reopened.reopenedAt);
  await refresh(second);
  await change(second, () => second.locator('.photo-tile__retouch[aria-pressed=true]').first().click());
  await change(second, () => second.locator('.photo-tile__retouch[aria-pressed=false]').last().click());
  const next = await submit(second);
  assert.equal(next.version, 2);
  assert.notDeepEqual(next.photos, submitted.photos);
  await refresh(owner);
  await Promise.all([
    owner.waitForResponse((r) => r.url().endsWith('/selection?version=1')),
    panel.locator('select').selectOption('1'),
  ]);
  await exportsFor(owner, submitted);
  const previous = await request(owner, '/api/v1/admin/galleries/' + gallery.id + '/selection?version=1');
  assert.equal(previous.body.reopenedAt, reopened.reopenedAt);
  assert.deepEqual(previous.body.photos, submitted.photos);
  console.log('Two guests, 12 of 13 photos, concurrent edit refused, note, two locked versions, exact TXT and JSON exports');
}

async function requestFromFreshPage(page, path) {
  await page.goto('/');
  return request(page, path);
}

buildStudio();
const studio = await openDeliveryStudio();
try {
  const owner = await studio.login();
  await exercise(studio, owner);
  await exerciseModes(studio, owner);
  assert.deepEqual(studio.errors, []);
} finally {
  await studio.close();
}
