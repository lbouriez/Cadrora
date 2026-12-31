import assert from 'node:assert/strict';
import { request } from './studio.mjs';

// Each newPage creates a separate Chromium context. Neither guest may inherit
// the owner's session or the other guest's future gallery grant.
export async function openPilotGuests(studio, owner, lang, width = 390, height = 844) {
  assert.equal((await request(owner, '/api/v1/admin/session')).status, 200);
  const guests = [];
  for (const [w, h] of [[width, height], [1280, 720]]) {
    const page = await studio.newPage(w, h, lang === 'fr' ? 'fr-FR' : 'en-US');
    await page.addInitScript((language) => localStorage.setItem('cadrora-language', language), lang);
    await page.goto('/' + lang + '/');
    assert.equal((await request(page, '/api/v1/admin/session')).status, 401, 'Guest must not be an administrator');
    guests.push(page);
  }
  assert.equal(new Set([owner, ...guests].map((page) => page.context())).size, 3);
  return guests;
}
