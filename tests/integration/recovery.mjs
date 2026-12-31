import assert from 'node:assert/strict';
import { buildStudio, createGallery, importBatch, journalCounts, openStudio, publish, request, selectFiles } from './studio.mjs';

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
  // Pause the first refresh before the Worker sees it. The second tab must
  // wait for the shared cookie to change instead of rotating the same token.
  let other;
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  try {
    await owner.route('**/admin/session', async (route) => {
      await blocked;
      await route.continue();
    }, { times: 1 });
    await owner.clock.setFixedTime(new Date(Date.now() + 45_000));
    await Promise.all([owner.waitForRequest('**/admin/session'),
      owner.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))]);
    other = await owner.context().newPage();
    await other.goto('/admin/about');
    await other.waitForFunction(async () =>
      (await navigator.locks.query()).pending.some((lock) => lock.name === 'cadrora-admin-session'));
    const responses = [owner, other].map((page) => page.waitForResponse('**/admin/session'));
    release();
    const id = (await first.json()).id;
    for (const renewed of await Promise.all(responses)) {
      assert.equal(renewed.status(), 200);
      assert.equal((await renewed.json()).id, id);
    }
    await other.locator('.admin-about textarea').first().waitFor();
  } finally {
    release();
    await other?.close();
  }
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
  // Both browser workers must reach their first finalization before either
  // response. Check the actual D1 count against the prepared photo rows.
  let releaseBoth;
  const bothPending = new Promise((resolve) => { releaseBoth = resolve; });
  const pending = new Set();
  let timedOut = false;
  let guard;
  await owner.route('**/finalize', async (route) => {
    pending.add(route.request().url());
    if (pending.size === 1) guard = setTimeout(() => { timedOut = true; releaseBoth(); }, 30_000);
    else { clearTimeout(guard); releaseBoth(); }
    await bothPending;
    await route.continue();
  }, { times: 2 });
  try {
    await importBatch(owner, 2);
    assert.equal(timedOut, false);
    assert.equal(pending.size, 2, 'Two different photos finalized together');
    const result = await studio.db.prepare(`SELECT i.completed_photos, COUNT(p.id) AS ready
      FROM imports i JOIN photos p ON p.import_id=i.id
      WHERE i.event_id=? AND p.state='variants_ready' GROUP BY i.id`).bind(gallery.id).first();
    assert.deepEqual(result, { completed_photos: 2, ready: 2 });
  } finally { clearTimeout(guard); releaseBoth(); }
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

async function checkMissingChunk(owner) {
  const gallery = await createGallery(owner, { title: 'Interruption entre deux blocs' });
  const pause = owner.getByRole('button', { name: /Resume import|Reprendre l.importation/iu });
  const confirm = owner.locator('[role=dialog] .confirm-dialog__actions button').last();
  const interrupt = (route) => route.request().postDataJSON().chunkNumber === 1 ? route.abort() : route.continue();
  await owner.route('**/imports/*/photos', interrupt);
  await selectFiles(owner, 51);
  await pause.waitFor({ timeout: 300_000 });
  await owner.unroute('**/imports/*/photos', interrupt);
  assert.deepEqual(await journalCounts(owner), [1, 2, 1]);
  await owner.reload();
  await pause.waitFor();
  await owner.locator('.admin-import__local button').first().click();
  await confirm.click();
  const closeBatch = owner.getByRole('button', { name: /Conserver les photos prêtes|Keep the ready photos/iu });
  await closeBatch.waitFor();
  assert.deepEqual(await journalCounts(owner), [0, 0, 0]);
  const api = '/api/v1/admin/galleries/' + gallery.id;
  const { photos, batches } = (await request(owner, api + '/import-recovery?batches=1')).body;
  assert.deepEqual(photos, []);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].completedPhotos, 50);
  assert.equal(batches[0].totalPhotos, 51);
  await closeBatch.click();
  await owner.keyboard.press('Escape');
  assert.equal((await request(owner, api + '/publication')).body.readyPhotos, 0);
  await closeBatch.click();
  const [response] = await Promise.all([owner.waitForResponse('**/imports/*/finish'), confirm.click()]);
  assert.equal(response.status(), 200);
  await closeBatch.waitFor({ state: 'detached' });
  assert.equal((await request(owner, api + '/publication')).body.readyPhotos, 50);
  await importBatch(owner, 1, 51);
  assert.equal((await publish(owner, 'unlisted')).publishedPhotos, 51);
  assert.deepEqual(await journalCounts(owner), [0, 0, 0]);
  console.log('Lost journal between chunks, owner kept 50 of 51, sent the remaining file and published all 51');
}

async function checkSettingsCancellation(owner, loseReply) {
  const gallery = await createGallery(owner, { title: loseReply ? 'Annulation interrompue' : 'Originaux interrompus', originals: true });
  const resume = owner.getByRole('button', { name: /Resume import|Reprendre l.importation/iu });
  // The second attempt replays each existing object through the R2 precondition.
  await owner.route('**/finalize', (route) => route.abort(), { times: 2 });
  await selectFiles(owner, 1);
  await resume.waitFor();
  await Promise.all([owner.waitForRequest('**/finalize'), resume.click()]);
  await resume.waitFor();
  assert.deepEqual(await journalCounts(owner), [1, 1, 1]);
  await owner.goto('/admin/galleries/' + gallery.id);
  const form = owner.locator('form.admin-event-form');
  await form.locator('[name=keepOriginals]').uncheck();
  await form.locator('button[type=submit]').click();
  const abandon = owner.getByRole('button', { name: /Annuler les imports inachevés|Cancel unfinished imports/iu });
  await abandon.click();
  if (loseReply) {
    await owner.route('**/originals/abandon-imports', async (route) => {
      const result = await route.fetch();
      assert.equal(result.status(), 200);
      await route.abort();
    }, { times: 1 });
  }
  const [response] = await Promise.all([owner.waitForResponse(loseReply ? '**/originals' : '**/originals/abandon-imports'),
    owner.locator('[role=dialog] .confirm-dialog__actions button').last().click()]);
  assert.equal(response.status(), 200);
  assert.equal((await response.json()).cancelledImportIds.length, 1);
  await abandon.waitFor({ state: 'detached' });
  assert.deepEqual(await journalCounts(owner), [0, 0, 0]);
  assert.equal((await request(owner, '/api/v1/admin/galleries/' + gallery.id + '/publication')).body.totalPhotos, 0);
  console.log('Replayed prepared media and cancelled retained originals through gallery settings');
}

buildStudio();
const studio = await openStudio();
try {
  await checkSession(studio, await studio.login());
  const owner = await studio.login();
  await checkDurability(studio, owner);
  await checkMissingChunk(owner);
  await checkSettingsCancellation(owner, false);
  await checkSettingsCancellation(owner, true);
  assert.deepEqual(studio.errors, []);
} finally {
  await studio.close();
}
