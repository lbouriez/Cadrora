import assert from 'node:assert/strict';
import { attachPhotos, request } from './studio.mjs';

const fr = 'Les lumières de la côte';
const en = 'Light on the coast';
const description = 'Description de collection en cours de rédaction.';

export async function publishHomePhoto(owner, editor, cover) {
  const input = editor.locator('input[type=file]');
  const [upload] = await Promise.all([
    owner.waitForResponse(/\/admin\/services\/home-hero\/image\/\d+\/publish$/u),
    cover ? input.setInputFiles(cover) : attachPhotos(input, 1, 400, 2560, 1700),
  ]);
  assert.ok(upload.ok(), 'Home image upload');
  const site = await request(owner, '/api/v1/site');
  assert.equal(site.status, 200);
  assert.ok(site.body.homeHeroImageRevision > 0);
  return site.body;
}

export async function editHome(owner, cover) {
  await owner.goto('/admin/settings');
  const editor = owner.locator('details.admin-service-editor').filter({ has: owner.locator('.admin-home-hero-buttons') });
  const title = editor.locator('.admin-localized-field').nth(1);
  await editor.locator('summary').click();
  await title.locator('input').first().fill(fr);
  const published = await publishHomePhoto(owner, editor, cover);
  await editor.getByText('Photo de l’introduction publiée.', { exact: true }).waitFor();
  await editor.getByText(/restent à enregistrer/u).waitFor();
  assert.equal(await editor.getByText('Introduction enregistrée.', { exact: true }).count(), 0);
  assert.equal(await title.locator('input').first().inputValue(), fr);
  assert.notEqual(published.homeHeroCopy?.fr?.title, fr);

  await title.locator('button').first().click();
  const translations = owner.locator('.admin-localized-field__translations input');
  assert.equal(await translations.first().inputValue(), fr);
  await translations.last().fill(en);
  await owner.keyboard.press('Escape');
  await owner.locator('[role=dialog]').waitFor({ state: 'hidden' });
  // A public settings save cannot publish or discard the independent bilingual draft.
  const [general] = await Promise.all([
    owner.waitForResponse((r) => r.url().endsWith('/api/v1/admin/site') && r.request().method() === 'PATCH'),
    owner.getByRole('button', { name: 'Enregistrer les réglages publics', exact: true }).click(),
  ]);
  assert.equal(general.status(), 200);
  await owner.getByText('Réglages publics enregistrés.', { exact: true }).waitFor();
  const afterSettings = (await request(owner, '/api/v1/site')).body;
  assert.notEqual(afterSettings.homeHeroCopy?.fr?.title, fr);
  assert.notEqual(afterSettings.homeHeroCopy?.en?.title, en);
  assert.equal(await title.locator('input').first().inputValue(), fr);
  await title.locator('button').first().click();
  assert.equal(await translations.last().inputValue(), en);
  await owner.keyboard.press('Escape');
  await owner.locator('[role=dialog]').waitFor({ state: 'hidden' });

  const [saved] = await Promise.all([
    owner.waitForResponse('**/api/v1/admin/site/home-hero'),
    editor.getByRole('button', { name: 'Enregistrer l’introduction', exact: true }).click(),
  ]);
  assert.equal(saved.status(), 200);
  await editor.getByText('Introduction enregistrée.', { exact: true }).waitFor();
  await owner.reload();
  await editor.locator('summary').click();
  assert.equal(await title.locator('input').first().inputValue(), fr);
  await title.locator('button').first().click();
  assert.equal(await translations.last().inputValue(), en);
  await owner.keyboard.press('Escape');
  await verifyHome(owner);
  console.log('Home image and public settings saved independently. Both localized titles verified after reload.');
}

export async function verifyHome(page) {
  const published = (await request(page, '/api/v1/site')).body;
  assert.ok(published.homeHeroImageRevision > 0);
  assert.equal(published.homeHeroCopy.fr.title, fr);
  assert.equal(published.homeHeroCopy.en.title, en);
}

export async function editPortfolio(owner) {
  await owner.goto('/admin/portfolio');
  const create = owner.locator('form.admin-event-form').filter({ has: owner.locator('textarea') });
  await create.locator('input').nth(0).fill('Promenades en famille');
  await create.locator('input').nth(1).fill('Family walks');
  const [added] = await Promise.all([
    owner.waitForResponse((reply) => reply.url().endsWith('/portfolio/collections') && reply.request().method() === 'POST'),
    create.locator('button[type=submit]').click(),
  ]);
  assert.ok(added.ok(), 'Portfolio collection');
  const collection = await added.json();
  await owner.waitForURL('**/admin/portfolio/' + collection.id);
  const editor = owner.locator('.admin-portfolio-workspace form.admin-event-form').first();
  const field = editor.locator('textarea').first();
  await field.fill(description);
  const [upload] = await Promise.all([
    owner.waitForResponse(/\/admin\/portfolio\/[^/]+\/publish$/u),
    attachPhotos(owner.locator('.admin-portfolio-workspace input[type=file]').first(), 1, 500, 2560, 1700),
  ]);
  assert.ok(upload.ok(), 'Portfolio photo upload');
  await owner.locator('.admin-portfolio-list article').first().waitFor();
  assert.equal(await field.inputValue(), description);
  const api = '/api/v1/admin/portfolio/collections/' + collection.id;
  assert.notEqual((await request(owner, api)).body.copy.fr.description, description);
  await editor.locator('input[type=checkbox]').last().check();
  const [saved] = await Promise.all([
    owner.waitForResponse((r) => r.url().endsWith(api) && r.request().method() === 'PATCH'),
    editor.locator('button[type=submit]').click(),
  ]);
  assert.ok(saved.ok(), 'Collection save');
  await owner.reload();
  assert.equal(await field.inputValue(), description);
  await verifyPortfolio(owner, collection.id);
  console.log('Collection draft preserved during upload and saved with its first published photo.');
  return collection.id;
}

export async function verifyPortfolio(owner, id) {
  const read = await request(owner, '/api/v1/admin/portfolio/collections/' + id);
  assert.equal(read.status, 200);
  assert.equal(read.body.published, true);
  assert.equal(read.body.copy.fr.description, description);
  assert.equal(read.body.photos.length, 1);
  assert.equal(read.body.photos[0].state, 'published');
}
