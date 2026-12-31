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
}

async function submit(page) {
  await page.locator('.selection-board__submit').click();
  return change(page, () => page.locator('[role=dialog] .confirm-dialog__actions button').last().click());
}

async function exercise(studio, owner) {
  const password = randomBytes(20).toString('base64url');
  const gallery = await createGallery(owner, { title: 'Portraits à valider', password, downloads: false });
  await importBatch(owner, 13);
  await publish(owner, 'unlisted');
  await owner.goto('/admin/galleries/' + gallery.id + '/selections');
  const panel = owner.locator('.selection-board');
  await panel.locator('[name=quota]').fill('12');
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
  await panel.getByRole('button', { name: /Rouvrir la sélection|Reopen selection/iu }).click();
  const reopened = await change(owner, () => owner.locator('[role=dialog] .confirm-dialog__actions button').last().click());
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
  await exercise(studio, await studio.login());
  assert.deepEqual(studio.errors, []);
} finally {
  await studio.close();
}
