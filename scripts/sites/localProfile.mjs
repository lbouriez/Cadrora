import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initialSettingsSql, readInitialSettings } from '../instances/instanceConfig.mjs';
import { buildMetadata, loadSiteProfile, profileWorkerVars } from './loadProfile.mjs';

/** Resolve Vite preview from the built Worker, even without shell variables. */
export async function previewProfile(environment, preview = false) {
  const built = preview ? JSON.parse(await readFile('dist/cadrora/wrangler.json', 'utf8')).vars : null;
  const profile = loadSiteProfile(environment.CADRORA_SITE?.trim() || built?.CADRORA_SITE_ID || 'cadrora');
  const hostname = environment.CADRORA_HOSTNAME?.trim() || (built?.SITE_ORIGIN && new URL(built.SITE_ORIGIN).hostname);
  const metadata = buildMetadata(profile, hostname);
  const vars = { ...profileWorkerVars(profile), CADRORA_SITE_ID: profile.id, SITE_ORIGIN: metadata.origin ?? '' };
  if (built && Object.entries(vars).some(([key, value]) => value !== built[key])) {
    throw new Error('The selected profile or hostname differs from the built Worker. Rebuild before previewing.');
  }
  const browserState = environment.CADRORA_E2E_STATE;
  if (browserState && !new RegExp(`^\\.artifacts/browser-${profile.id}-[0-9]{1,5}$`, 'u').test(browserState)) {
    throw new Error('Invalid isolated browser test directory.');
  }
  // A profile can serve several independent instances. Keep their D1 and R2
  // data separate even when a developer changes only the deployment hostname.
  const key = createHash('sha256').update(vars.SITE_ORIGIN).digest('hex').slice(0, 16);
  const path = browserState || `.wrangler/profiles/${profile.id}-${key}`;
  return { profile, metadata, path, vars };
}

/** Local emulation only. The same migration and seed path serves setup, Vite and Playwright. */
export async function prepareLocalProfile({ profile, path }, fixture) {
  const seed = initialSettingsSql(profile, readInitialSettings(profile, process.cwd()), { workerExists: false });
  const { getPlatformProxy, unstable_splitSqlQuery: splitSql } = await import('wrangler');
  const proxy = await getPlatformProxy({
    configPath: 'wrangler.jsonc', envFiles: [], remoteBindings: false, persist: { path: join(path, 'v3') },
  });
  try {
    const db = proxy.env.DB;
    // Keep a dedicated, local-only marker with the seed in one transaction.
    // An owner may intentionally clear a value that a seed fills when null.
    await db.prepare('CREATE TABLE IF NOT EXISTS cadrora_local_profile (id INTEGER PRIMARY KEY CHECK (id = 1), profile TEXT NOT NULL)').run();
    const marker = await db.prepare('SELECT profile FROM cadrora_local_profile WHERE id = 1').first();
    if (marker && marker.profile !== profile.id) throw new Error('Local database belongs to another site profile.');
    const statements = sql => splitSql(sql).map(value => value.trim()).filter(Boolean).map(value => db.prepare(value));
    await db.prepare('CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY, name TEXT UNIQUE, applied_at TEXT DEFAULT CURRENT_TIMESTAMP)').run();
    const applied = new Set((await db.prepare('SELECT name FROM d1_migrations').all()).results.map(row => row.name));
    for (const file of (await readdir('migrations')).filter(file => /^\d+_.+\.sql$/u.test(file)).sort()) {
      if (applied.has(file)) continue;
      const sql = await readFile(join('migrations', file), 'utf8');
      await db.batch([...statements(sql), db.prepare('INSERT INTO d1_migrations(name) VALUES (?)').bind(file)]);
    }

    if (!marker) {
      const pristine = await db.prepare(`SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Cadrora'
        AND default_language = 'fr' AND updated_at = '2026-09-20T00:00:00.000Z'`).first();
      await db.batch([db.prepare('INSERT INTO cadrora_local_profile VALUES (1, ?)').bind(profile.id),
        ...(pristine && seed ? statements(seed) : [])]);
    }
    if (fixture) await fixture(db, statements);
    return !marker;
  } finally {
    await proxy.dispose();
  }
}
