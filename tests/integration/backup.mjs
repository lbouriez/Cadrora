import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createArchive, objectPath, verifyArchive } from '../../scripts/backup/archive.mjs';
import { localReader, readSnapshot } from '../../scripts/backup/data.mjs';
import { persistence, restoreArchive, restoreLocal } from '../../scripts/backup/restore.mjs';
import { editHome, editPortfolio, verifyConcurrentCatalog, verifyHome, verifyPortfolio } from './branding.mjs';
import { buildStudio, createGallery, importBatch, openStudio, publish, request, testIdentity, visit } from './studio.mjs';

async function board(page, root, prior, action) {
  const result = await request(page, root + '/selection', action ? 'PUT' : 'GET',
    action ? { revision: prior.revision, eventRevision: prior.eventRevision, ...action } : undefined);
  assert.equal(result.status, 200, 'Selection operation failed');
  return result.body;
}

async function recoverEmptyBatches(studio, owner, gallery, photo) {
  const imports = '/api/v1/admin/galleries/' + gallery.id + '/imports';
  const reader = localReader(studio.db, studio.bucket);
  // Simulate two interruptions after the server accepted creation but before the first declaration.
  const batches = [{ id: 'empty-batch', totalPhotos: 3 },
    { id: 'empty-replacement', totalPhotos: 1, replacementPhotoId: photo.id }];
  for (const batch of batches) {
    // The idempotent create/resume endpoint returns 200 for both outcomes.
    const created = await request(owner, imports, 'POST', batch);
    assert.equal(created.status, 200);
    const { id, eventId, state, totalPhotos, completedPhotos } = created.body.import;
    assert.deepEqual([id, eventId, state, totalPhotos, completedPhotos], [batch.id, gallery.id, 'pending', batch.totalPhotos, 0]);
    const replay = await request(owner, imports, 'POST', batch);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, created.body);
  }
  await owner.goto('/admin/galleries/' + gallery.id + '/import');
  for (const { id } of batches) {
    await assert.rejects(readSnapshot(reader), /Finish or cancel imports/u);
    const section = owner.locator('.admin-import article').filter({ hasText: id });
    await section.getByRole('button', { name: 'Annuler ce lot', exact: true }).click();
    const dialog = owner.getByRole('dialog');
    assert.ok((await dialog.innerText()).includes(id));
    const [reply] = await Promise.all([owner.waitForResponse('**/imports/' + id + '/cancel'),
      dialog.getByRole('button', { name: 'Arrêter ce lot vide', exact: true }).click()]);
    assert.equal(reply.status(), 200);
    await section.waitFor({ state: 'detached' });
  }
  const snapshot = await readSnapshot(reader);
  assert.equal(snapshot.imports.filter((row) => row.state === 'cancelled').length, 2);
  assert.equal(snapshot.photos.filter((row) => row.state === 'published').length, 3);
  console.log('Empty ordinary and replacement uploads cancelled separately before backup.');
}

async function sourceGallery(studio, password) {
  const owner = await studio.login('fr');
  const collectionId = await editPortfolio(owner);
  await verifyConcurrentCatalog(studio, owner, collectionId);
  await editHome(owner);
  const session = await request(owner, '/api/v1/admin/services', 'POST', {
    fr: { title: 'Séance privée', description: 'En studio.', shortDescription: 'Duo', points: [] },
    en: { title: 'Private session', description: 'At the studio.', shortDescription: 'Pair', points: [] },
    bookingUrl: 'https://booking.example.test/session',
  });
  assert.equal(session.status, 201);
  assert.equal(session.body.bookingUrl, 'https://booking.example.test/session');
  assert.deepEqual(Object.keys(session.body.copy).sort(), ['en', 'fr']);
  const gallery = await createGallery(owner, { title: 'Été à la mer', password, listed: false, originals: true });
  await importBatch(owner, 3);
  await publish(owner, 'unlisted');
  const guest = await studio.newPage(390, 844);
  await visit(guest, gallery, password);
  const root = '/api/v1/galleries/' + gallery.slug;
  const admin = '/api/v1/admin/galleries/' + gallery.id;
  const photos = (await request(guest, root + '/photos')).body.photos;
  assert.equal(photos.length, 3);
  const photo = photos[0];
  const favorite = await request(guest, root + '/photos/' + photo.id + '/favorite', 'PUT', { liked: true });
  assert.equal(favorite.body.liked, true);
  let state = await board(owner, admin, await board(owner, admin), { action: 'configure', quota: 1 });
  state = await board(guest, root, state, { action: 'choose', photoId: photo.id, selected: true });
  state = await board(guest, root, state, { action: 'note', photoId: photo.id, note: 'Un tirage papier' });
  state = await board(guest, root, state, { action: 'submit' });
  assert.equal(state.version, 1);
  await recoverEmptyBatches(studio, owner, gallery, photo);

  // Synthetic references only. A copy must neither export a face nor resume a job against the old account.
  const { db } = studio;
  await db.batch([
    db.prepare("UPDATE site_settings SET gallery_directory_enabled=1"),
    db.prepare(`INSERT INTO events (id,slug,title,starts_at,timezone,visibility,access,created_at,updated_at)
      SELECT 'unlisted-public','unlisted-public','Second',starts_at,timezone,'unlisted','public',created_at,updated_at
        FROM events WHERE id=?`).bind(gallery.id),
    db.prepare("UPDATE site_settings SET site_name='Atelier de la mer',contact_email='studio@example.org',gallery_directory_enabled=0"),
    db.prepare('UPDATE events SET face_search_enabled=1,nearby_search_enabled=1 WHERE id=?').bind(gallery.id),
    db.prepare("UPDATE photos SET face_state='ready' WHERE id=?").bind(photo.id),
    db.prepare(`INSERT INTO face_partitions (id,event_id,generation,partition_number,face_count,created_at)
      VALUES ('synthetic',?,1,1,1,CURRENT_TIMESTAMP)`).bind(gallery.id),
    db.prepare(`INSERT INTO faces (id,event_id,photo_id,face_number,partition_id,vector_id,model_id,created_at)
      VALUES ('synthetic',?,?,0,'synthetic','never-copy-vector','fake-model',CURRENT_TIMESTAMP)`).bind(gallery.id, photo.id),
  ]);
  return { gallery, root, admin, photo, state, collectionId,
    session: session.body, oldGuest: await guest.context().cookies(), oldOwner: await owner.context().cookies() };
}

async function checkRestored(studio, source, password) {
  const { oldOwner, oldGuest, root, admin, photo, state, gallery } = source;
  const stale = await studio.newPage();
  assert.ok(oldGuest.length > 0 && oldOwner.length > 0);
  await stale.context().addCookies([...oldGuest, ...oldOwner]);
  await stale.goto('/');
  assert.equal((await request(stale, root + '/photos')).status, 401);
  assert.equal((await request(stale, admin + '/selection')).status, 401);
  assert.equal((await request(stale, photo.downloadUrl)).status !== 200, true);
  const guest = await studio.newPage(320, 667, 'en-US');
  await visit(guest, gallery, password);
  const { photos } = (await request(guest, root + '/photos')).body;
  assert.equal(photos.length, 3);
  assert.equal(photos.find((entry) => entry.id === photo.id)?.liked, true);
  const media = await request(guest, photo.downloadUrl);
  assert.match(photo.downloadUrl, /\/original$/u);
  assert.ok(media.status === 200 && media.bytes > 0);
  const current = await board(guest, root);
  assert.deepEqual(current.photos, state.photos);
  assert.equal(current.submittedAt, state.submittedAt);
  const owner = await studio.login();
  await verifyHome(owner);
  await verifyPortfolio(owner, source.collectionId);
  const sessions = (await request(owner, '/api/v1/admin/services')).body;
  const session = sessions.find((card) => card.id === source.session.id);
  assert.deepEqual(session, source.session);
  const removed = await request(owner, '/api/v1/admin/services/' + session.id, 'PATCH', {
    bookingUrl: null, expectedRevision: session.revision,
  });
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body, { ...session, revision: session.revision + 1, bookingUrl: null });
  console.log('Session booking link restored, then removed without altering bilingual content.');
  assert.deepEqual((await request(owner, admin + '/selection?version=1')).body.photos, state.photos);
  const record = await studio.db.prepare(`SELECT site_name,contact_email,gallery_directory_enabled,visibility,access,show_on_gallery_page,
    face_search_enabled,nearby_search_enabled,face_state FROM site_settings,events,photos WHERE photos.id=? AND events.id=photos.event_id`).bind(photo.id).first();
  assert.deepEqual(record, { site_name: 'Atelier de la mer', contact_email: 'studio@example.org', visibility: 'unlisted',
    access: 'protected', gallery_directory_enabled: 0, show_on_gallery_page: 0, face_search_enabled: 0, nearby_search_enabled: 0, face_state: 'disabled' });
  assert.deepEqual(await studio.db.prepare("SELECT access,visibility FROM events WHERE id='unlisted-public'").first(),
    { access: 'public', visibility: 'unlisted' });
  assert.deepEqual(studio.errors, []);
}

buildStudio();
const workspace = await mkdtemp(join(tmpdir(), 'cadrora-restore-'));
const dir = join(workspace, 'backup');
const target = join(workspace, 'restored');
const identity = testIdentity();
const password = randomBytes(24).toString('base64url');
try {
  let source;
  const studio = await openStudio({ identity });
  try {
    source = await sourceGallery(studio, password);
    const reader = localReader(studio.db, studio.bucket);
    const manifest = await createArchive(reader, dir, 'studio');
    assert.ok(manifest.objects >= 3 && manifest.bytes > 0);
    const payload = await readFile(join(dir, 'studio.json'), 'utf8');
    for (const excluded of [identity.password, identity.pepper, identity.verifier, password, 'never-copy-vector']) {
      assert.equal(payload.includes(excluded), false, 'Sensitive data should stay out of the archive');
    }
    await assert.rejects(restoreArchive(dir, studio), /empty/u);
    assert.deepEqual(studio.errors, []);
    console.log('Backup verified', manifest.objects, 'objects. Refused restoring over existing data.');
  } finally { await studio.close(); }
  const restored = await restoreLocal(dir, target);
  assert.deepEqual([restored.galleries, restored.photos, restored.grantsRotated, restored.submissions], [2, 3, 1, 1]);
  await assert.rejects(restoreLocal(dir, target), /fresh name/u);
  const copy = await openStudio({ identity, initialize: false, storage: persistence(target) });
  try { await checkRestored(copy, source, password); } finally { await copy.close(); }
  const { objects } = await verifyArchive(dir);
  await writeFile(objectPath(dir, objects[0]), 'bad');
  await assert.rejects(verifyArchive(dir), /checksum|length|archive file/u);
  console.log('Restored studio verified after restart. Settings, permissions, choices and originals recovered.',
    'Old cookies, sessions, biometric data and damaged copy rejected.');
} finally { await rm(workspace, { force: true, recursive: true }); }
