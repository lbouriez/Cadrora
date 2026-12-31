import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { buildStudio, openStudio } from './studio.mjs';

// Render only a new local Studio with its bundled examples. Never point this at
// an owner's deployment, profile or storage. The English and French captures
// are used by the Cadrora showcase, independently of its own session catalog.
buildStudio();
const studio = await openStudio();
const captures = [];
try {
  for (const language of ['fr', 'en']) {
    const page = await studio.newPage(1366, 768, language);
    await page.goto('/' + language + '/');
    await page.locator('html[lang="' + language + '"][data-site="studio"]').waitFor();
    await page.locator('.site-startup').waitFor({ state: 'detached' });
    await page.locator('.site-hero__art .progressive-photo--ready').waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.querySelectorAll('.site-hero__art img')].map(image => image.decode()));
    });
    assert.equal(await page.locator('.site-hero h1').isVisible(), true);
    const session = await page.context().newCDPSession(page);
    const { data } = await session.send('Page.captureScreenshot', { format: 'webp', quality: 93 });
    const bytes = Buffer.from(data, 'base64');
    assert.ok(bytes.length > 0 && bytes.length <= 350_000);
    captures.push({ language, bytes });
    await page.close();
  }
  assert.deepEqual(studio.errors, []);
  for (const { language, bytes } of captures) {
    const path = 'public/brand/studio-preview-' + language + '.webp';
    await writeFile(path, bytes);
    console.log(path, bytes.length, 'bytes');
  }
} finally { await studio.close(); }
