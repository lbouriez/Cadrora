import assert from 'node:assert/strict';
import { buildStudio, createGallery, importBatch, journalCounts, openStudio, request, selectFiles } from './studio.mjs';

async function checkSession(studio, owner) {
  // Temporary failure must leave a retry action. No redirect until a real 401.
  await owner.route('**/admin/session', (route) => route.fulfill({ status: 503, body: '' }), { times: 1 });
  await owner.goto('/admin/about');
  await owner.locator('.admin-login [role="alert"]').waitFor();
  const retry = owner.locator('.admin-login button');
  assert.match(await retry.innerText(), /Réessayer|Try again/iu);
  const [first] = await Promise.all([owner.waitForResponse('**/admin/session'), retry.click()]);
  assert.equal(first.status(), 200);
  const about = owner.locator('.admin-about textarea').first();
  const draft = 'Texte en cours de rédaction';
  await about.fill(draft);
  const dirty = () => owner.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(await dirty(), true);
  await owner.clock.setFixedTime(new Date(Date.now() + 45_000));
  const [renewed] = await Promise.all([owner.waitForResponse('**/admin/session'),
    owner.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))]);
  assert.equal(renewed.status(), 200);
  assert.equal((await renewed.json()).id, (await first.json()).id);
  assert.equal(await about.inputValue(), draft);
  assert.equal(await dirty(), true);
  await owner.locator('.admin-shell__controls button').click();
  await owner.waitForURL('**/admin/login');
  assert.equal(await dirty(), false);
  assert.equal((await request(owner, '/api/v1/admin/session')).status, 401);
  await owner.goto('/admin/about');
  await owner.waitForURL('**/admin/login');
  await owner.close();
  assert.deepEqual(studio.errors, []);
  console.log('Session: 503 and retry, renewable login, retained draft, logout purge, 401 redirect');
}

async function checkDurability(studio, owner) {
  const resume = owner.locator('.admin-import__actions button').first();
  const idle = owner.locator('.admin-import input[type=file]:enabled');
  const ready = () => idle.waitFor({ state: 'attached' });
  const paused = () => owner.getByRole('button', { name: /Resume import|Reprendre l.importation/iu }).waitFor();
  const abandoned = await createGallery(owner, { title: 'Interrompue' });
  let finalized = 0;
  const failSecond = (route) => ++finalized === 2 ? route.abort() : route.continue();
  await owner.route('**/finalize', failSecond);
  await selectFiles(owner, 2);
  await paused();
  await owner.unroute('**/finalize', failSecond);
  assert.deepEqual(await journalCounts(owner), [1, 1, 1], 'Only the unfinished photo is retained');

  const gallery = await createGallery(owner, { title: 'Terminée' });
  await importBatch(owner, 2);
  assert.deepEqual(await journalCounts(owner), [1, 1, 1], 'Finishing a different batch cannot clear the paused import');
  let declared = 0;
  let uploads = 0;
  const count = (r) => {
    if (r.url().includes('/variants/') && r.method() === 'PUT') uploads++;
    if (r.url().endsWith('/photos') && r.method() === 'POST') declared++;
  };
  owner.on('request', count);
  await owner.route('**/finalize', async (route) => {
    const result = await route.fetch();
    assert.equal(result.status(), 200);
    await route.abort();
  }, { times: 1 });
  await selectFiles(owner, 1, 5);
  await paused();
  const before = uploads;
  assert.ok(before > 0);
  await owner.reload();
  await paused();
  await resume.click();
  await ready();
  assert.equal(uploads, before);
  assert.equal(declared, 1);
  assert.deepEqual(await journalCounts(owner), [1, 1, 1]);
  const api = '/api/v1/admin/galleries/';
  assert.equal((await request(owner, api + gallery.id + '/publication')).body.readyPhotos, 3);
  console.log('Lost acknowledgement: one declaration and no repeated transfers, second journal intact');

  await owner.goto('/admin/galleries/' + abandoned.id + '/import');
  await paused();
  await owner.locator('.admin-import__actions button').last().click();
  await ready();
  assert.deepEqual(await journalCounts(owner), [0, 0, 0], 'Confirmed cancellation erases local sources');
  assert.equal((await request(owner, api + abandoned.id + '/publication')).body.totalPhotos, 0);
  assert.equal((await studio.db.prepare("SELECT COUNT(*) AS n FROM maintenance_jobs WHERE kind='delete_photo_media'").first()).n, 2);

  await owner.route('**/finalize', (route) => route.abort(), { times: 1 });
  await selectFiles(owner, 1, 8);
  await paused();
  await owner.reload();
  await paused();
  await owner.locator('.admin-import__local button').first().click();
  await owner.locator('[role=dialog] .confirm-dialog__actions button').last().click();
  await owner.locator('.admin-import__recovery').waitFor();
  assert.deepEqual(await journalCounts(owner), [0, 0, 0]);
  assert.equal((await request(owner, api + abandoned.id + '/import-recovery')).body.photos.length, 1);
  await owner.locator('.admin-import__recovery button').click();
  await ready();
  assert.equal((await request(owner, api + abandoned.id + '/publication')).body.readyPhotos, 1);
  console.log('Confirmed cancellation, targeted local purge and server-only recovery verified');
}

buildStudio();
const studio = await openStudio();
try {
  await checkSession(studio, await studio.login());
  await checkDurability(studio, await studio.login());
  assert.deepEqual(studio.errors, []);
} finally {
  await studio.close();
}
