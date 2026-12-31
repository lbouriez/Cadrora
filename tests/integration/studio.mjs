import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';
import { convertV4MiniflareOptions, Miniflare, Response as ProviderResponse } from 'miniflare';
import { unstable_splitSqlQuery as splitSql } from 'wrangler';
import { installTurnstileStub } from '../e2e/fixtures.ts';
import { loadSiteProfile, profileWorkerVars } from '../../scripts/sites/loadProfile.mjs';

const testKey = '1x00000000000000000000AA';
export const buildStudio = () => buildLocalSite('studio');
export const buildShowcase = () => buildLocalSite('cadrora');

function buildLocalSite(name) {
  const profile = loadSiteProfile(name);
  const demo = name === 'cadrora';
  if (!process.argv.includes('--built')) {
    execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], {
      env: { ...process.env, CADRORA_SITE: name, CADRORA_SEED_DEMO: String(demo),
        CADRORA_HOSTNAME: demo ? 'cadrora.com' : 'studio.example.org',
        VITE_TURNSTILE_SITE_KEY: testKey, VITE_APP_NAME: profile.name, WRANGLER_SEND_METRICS: 'false' },
      stdio: 'inherit',
    });
  }
  assert.ok(readFileSync('dist/client/index.html', 'utf8').includes('data-site="' + name + '"'), 'Build the ' + name + ' profile first');
}

export function testIdentity() {
  const random = () => randomBytes(32).toString('base64url');
  const password = random();
  const pepper = random();
  const salt = random();
  const signature = createHmac('sha256', 'cadrora-password-admin-v1:' + pepper)
    .update(salt + ':' + password).digest('base64url');
  return { password, pepper, verifier: ['hmac-sha256', salt, signature].join('$') };
}

async function provider(request) {
  if (request.url !== 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
    return new ProviderResponse('External providers disabled', { status: 503 });
  }
  const success = new URLSearchParams(await request.text()).get('response') === 'e2e-turnstile-token';
  return ProviderResponse.json({ success });
}

export const openStudio = (options = {}) => openLocalSite('studio', options);
export const openDemoSite = (headless = true) => openLocalSite('cadrora', { headless });

// Only the delivery and selection exercises opt in. Other exercises rely
// on Chromium-specific capabilities such as the DevTools heap counters.
export function openDeliveryStudio() {
  const args = process.argv.slice(2).filter(arg => arg.startsWith('--browser='));
  const target = args[0]?.slice('--browser='.length) ?? 'chromium';
  const engine = [chromium, firefox, webkit].find(candidate => candidate.name() === target);
  if (args.length > 1 || !engine) throw new Error('Select one of --browser=chromium, --browser=firefox or --browser=webkit.');
  console.log('Studio browser', engine.name());
  return openStudio({ engine });
}

async function openLocalSite(name, { identity = testIdentity(), initialize = true, storage, headless = true, engine = chromium }) {
  const profile = loadSiteProfile(name);
  const demo = name === 'cadrora';
  // WebKit requires HTTPS to store a Secure cookie, even on loopback.
  const localTls = engine === webkit;
  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: resolve('dist/cadrora/index.js'), compatibilityDate: config.compatibility_date,
    host: '127.0.0.1', port: 0, https: localTls, cf: false, outboundService: provider,
    bindings: { ...config.vars, ...profileWorkerVars(profile), DEMO_SHOWCASE_ENABLED: String(demo),
      ADMIN_SECRET_HASH: identity.verifier, AUTH_PEPPER: identity.pepper,
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' },
    ratelimits: Object.fromEntries(config.ratelimits.map(({ name, ...options }) => [name, options])),
    d1Databases: ['DB'], r2Buckets: ['MEDIA_BUCKET'], ...storage,
    assets: { directory: resolve('dist/client'), binding: 'ASSETS', run_worker_first: config.assets.run_worker_first,
      assetConfig: { not_found_handling: '404-page' },
      routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true } },
  }));
  let browser;
  const close = async () => {
    try { await browser?.close(); } finally { await runtime.dispose(); }
  };
  try {
    const { origin } = await runtime.ready;
    const db = await runtime.getD1Database('DB');
    const bucket = await runtime.getR2Bucket('MEDIA_BUCKET');
    if (initialize) {
      const ddl = readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort().map((name) => 'migrations/' + name);
      for (const path of [...ddl, demo ? 'demo/seed/demo.sql' : 'sites/studio/initial-settings.sql']) {
        const sql = splitSql(readFileSync(path, 'utf8')).map((s) => s.trim()).filter(Boolean);
        await db.batch(sql.map((s) => db.prepare(s)));
      }
    }
    const executablePath = engine === chromium && process.env.CADRORA_TEST_CHROMIUM;
    browser = await engine.launch({
      headless, ...(executablePath ? { executablePath } : {}),
      ...(headless ? {} : { handleSIGINT: false, handleSIGTERM: false }),
    });
    const errors = [];
    async function newPage(width = 1440, height = 900, locale = 'fr-FR') {
      // Each actor has an isolated context. The owner can open another tab
      // with the same cookies, storage, network boundary and error reporting.
      // Accept Miniflare's local certificate only in this isolated context.
      // The route below blocks all requests to other origins.
      const context = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: localTls, locale, timezoneId: 'Europe/Paris', reducedMotion: 'reduce',
        viewport: { width, height }, serviceWorkers: 'block' });
      context.setDefaultTimeout(40_000);
      context.on('page', (tab) => tab.on('pageerror', (error) => errors.push(error.name)));
      await context.route(/^https?:\/\//u, (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      await installTurnstileStub(page);
      return page;
    }
    async function login(language) {
      const owner = await newPage();
      if (language) await owner.addInitScript((lang) => localStorage.setItem('cadrora-language', lang), language);
      await owner.goto('/admin/login');
      const form = owner.locator('.admin-login__form');
      await form.locator('[name=password]').fill(identity.password);
      const response = owner.waitForResponse((r) => r.url().endsWith('/admin/login') && r.request().method() === 'POST');
      await form.locator('button[type=submit]').click();
      assert.equal((await response).status(), 200, 'Owner sign-in');
      await owner.locator('form.admin-event-form').waitFor();
      return owner;
    }
    return { origin, db, bucket, runtime, errors, newPage, login, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// Use browser cookies and real same-origin checks. Do not return image bodies, cookies or tokens.
export async function request(page, path, method = 'GET', data = undefined) {
  return page.evaluate(async ({ path, method, data }) => {
    const response = await fetch(path, {
      cache: 'no-store', method, headers: { 'X-Cadrora-Format': '2', ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    if (response.headers.get('Content-Type')?.includes('json')) {
      return { status: response.status, body: await response.json() };
    }
    return { status: response.status, bytes: (await response.blob()).size };
  }, { path, method, data });
}

export async function createGallery(owner, { title, password, listed, downloads = true, originals = false }) {
  await owner.goto('/admin/galleries');
  const form = owner.locator('form.admin-event-form');
  await form.locator('[name=title]').fill(title);
  await form.locator('[name=startsAt]').fill(new Date().toISOString().slice(0, 10));
  if (password) await form.locator('input[name=password]').fill(password);
  else await form.locator('select').filter({ has: owner.locator('option[value=public]') }).selectOption('public');
  const directory = form.locator('[name=showOnGalleryPage]');
  if (listed !== undefined && await directory.count()) await directory.setChecked(listed);
  await form.locator('[name=allowDownloads]').setChecked(downloads);
  if (originals) await form.locator('[name=keepOriginals]').check();
  const ready = owner.waitForResponse((r) => r.url().endsWith('/admin/galleries') && r.request().method() === 'POST');
  await form.locator('button[type=submit]').click();
  const response = await ready;
  assert.equal(response.status(), 201, 'Gallery creation');
  const gallery = await response.json();
  await owner.locator('a[href$="/' + gallery.id + '/import"]').first().click();
  await owner.locator('.admin-import input[type=file]').first().waitFor({ state: 'attached' });
  return gallery;
}

export async function selectFiles(owner, count, start = 1) {
  const input = owner.locator('.admin-import input[type=file]:enabled').first();
  await attachPhotos(input, count, start);
}

export async function attachPhotos(input, count, start, width = 640, height = 480) {
  await input.waitFor({ state: 'attached' });
  // Construct the files inside the browser. Large batches must not allocate a duplicate buffer in Node.
  await input.evaluate(async (element, { count, start, width, height }) => {
    const files = new DataTransfer();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    for (let i = start; i < start + count; i++) {
      ctx.fillStyle = 'hsl(' + ((i * 71) % 360) + ',45%,31%)';
      ctx.fillRect(0, 0, width, height);
      ctx.font = 'bold 68px sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText('Studio ' + i, 40, 255);
      const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
      files.items.add(new File([jpeg], 'Photo ' + i + '.jpg', { type: jpeg.type }));
    }
    element.files = files.files;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, { count, start, width, height }, { timeout: 300_000 });
}

export async function importBatch(owner, count, start = 1) {
  const [complete] = await Promise.all([
    owner.waitForResponse((r) => r.url().endsWith('/finalize') && r.request().method() === 'POST', { timeout: 600_000 }),
    selectFiles(owner, count, start),
  ]);
  assert.equal(complete.status(), 200, 'Finalize first photograph');
  await owner.waitForFunction((n) => {
    const progress = document.querySelector('.admin-import__progress p')?.textContent;
    return (progress === n + '/' + n && document.querySelector('.admin-import input[type=file]:enabled')) ||
      document.querySelector('.admin-import [role="alert"]');
  }, count, { timeout: Math.max(600_000, count * 10_000) });
  assert.equal(await owner.locator('.admin-import__progress p').first().textContent(), count + '/' + count);
}

export async function journalCounts(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('cadrora-import-journal');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const stores = ['jobs', 'chunks', 'files'];
      const tx = database.transaction(stores, 'readonly');
      const counts = stores.map((store) => tx.objectStore(store).count());
      tx.oncomplete = () => { database.close(); resolve(counts.map((request) => request.result)); };
      tx.onabort = () => reject(tx.error);
    };
  }));
}

export async function publish(owner, state) {
  const panel = owner.locator('.publish-panel');
  await panel.locator('select').selectOption(state);
  const response = owner.waitForResponse((r) => r.url().endsWith('/publication') && r.request().method() === 'PUT');
  await panel.locator('.publish-panel__actions button:enabled').first().click();
  const result = await response;
  assert.equal(result.status(), 200, 'Publication');
  return result.json();
}

export async function visit(page, gallery, password) {
  await page.goto('/e/' + gallery.slug);
  if (password) {
    const api = '/api/v1/galleries/' + gallery.slug;
    assert.equal((await request(page, api + '/photos')).status, 401);
    await page.locator('.unlock-card input[type=password]').fill(password);
    const response = page.waitForResponse((r) => r.url().endsWith('/unlock'));
    await page.locator('.unlock-card button[type=submit]').first().click();
    assert.equal((await response).status(), 200, 'Unlock gallery');
  }
  await page.locator('.photo-tile-shell').first().waitFor();
}
