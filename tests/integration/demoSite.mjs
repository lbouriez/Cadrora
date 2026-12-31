import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { unstable_splitSqlQuery as splitSql } from 'wrangler';
import { demoMediaUploads } from '../../scripts/demo/seed.mjs';
import { buildPortfolioSeed } from '../../scripts/demo/portfolioSeed.mjs';
import { openDemoSite } from './studio.mjs';

// Rehearse the checked-in showcase only. Neither the remote seed procedure nor
// the model and portrait-index preparation runs in this disposable environment.
async function seedMedia({ db, bucket }) {
  const directory = 'demo/seed/media';
  const files = demoMediaUploads(await readdir(directory)).map(({ file, key }) => [key, join(directory, file)]);
  const portfolio = await buildPortfolioSeed();
  const statements = splitSql(portfolio.sql).map(s => s.trim()).filter(Boolean);
  await db.batch(statements.map(s => db.prepare(s)));
  const paths = new Map([...files, ...portfolio.uploads.map(({ key, file }) => [key, file])]);
  const columns = 'storage_key, byte_size, checksum_sha256';
  const variants = await db.prepare('SELECT ' + columns + ' FROM photo_variants UNION ALL SELECT '
    + columns + ' FROM portfolio_variants').all();
  for (const { storage_key: key, byte_size: size, checksum_sha256: digest } of variants.results) {
    // The five download permission examples use separate objects with the large WebP bytes.
    const source = key.replace(/^(demo\/ai-face-search\/0[1-5]\/1\/)download\.webp$/u, '$1large.webp');
    const path = paths.get(source);
    assert.ok(path, 'No checked-in media for ' + key);
    const bytes = await readFile(path);
    assert.equal(bytes.length, size, key);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, key);
    await bucket.put(key, bytes, { httpMetadata: { contentType: 'image/webp' } });
  }
  assert.equal(variants.results.length, paths.size + 5);
  assert.equal((await bucket.list()).objects.length, variants.results.length);
  return variants.results.length;
}

// Keep the production link destinations so the check detects a translation
// pointing at the wrong guide. Only these exact files can be displayed offline.
async function localReading(context, language) {
  const prefix = 'https://github.com/lbouriez/Cadrora/blob/main/';
  const label = language === 'fr' ? 'Copie locale du guide · Hors ligne' : 'Local guide copy · Offline';
  for (const file of ['docs/demarrer-fr.md', 'docs/deployment.md', 'docs/deployment-advanced.md', 'docs/free-tier.md', 'LICENSE.md']) {
    const body = label + '\n\n' + await readFile(file, 'utf8');
    await context.route(prefix + file, route => {
      const request = route.request();
      return request.method() === 'GET' && request.isNavigationRequest() && request.url() === prefix + file
        ? route.fulfill({ body, contentType: 'text/plain; charset=utf-8', headers: { 'Cache-Control': 'no-store' } })
        : route.abort();
    });
  }
}

export async function openShowcase({ headless = true } = {}) {
  const site = await openDemoSite(headless);
  try {
    const mediaCount = await seedMedia(site);
    async function firstVisit(language, width, height) {
      const page = await site.newPage(width, height, language);
      await localReading(page.context(), language);
      await page.goto('/' + language + '/');
      await page.locator('html[lang="' + language + '"][data-site="cadrora"]').waitFor();
      await page.locator('.site-startup--overlay').waitFor({ state: 'detached' });
      await page.locator('.site-hero__art .progressive-photo--ready').waitFor();
      await page.locator('.site-hero a[href="/e/lumiere-et-promesses"]').first().waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.querySelectorAll('.site-hero__art img')].map(img => img.decode()));
        window.scrollTo({ top: 0, behavior: 'instant' });
      });
      return page;
    }
    return { firstVisit, mediaCount, errors: site.errors, close: site.close };
  } catch (error) {
    await site.close();
    throw error;
  }
}
