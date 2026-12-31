import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy, unstable_splitSqlQuery as splitSql } from 'wrangler';

// Use the same local D1 binding as Vite, in a directory reserved for this
// Playwright server. No remote bindings or development credentials are needed.
const path = process.env.CADRORA_E2E_STATE;
if (!/^\.artifacts\/browser-[a-z0-9-]+-\d{1,5}$/u.test(path ?? '')) throw new Error('Missing isolated test state');
const proxy = await getPlatformProxy({
  configPath: 'wrangler.jsonc', envFiles: [], remoteBindings: false, persist: { path: path + '/v3' },
});
try {
  const db = proxy.env.DB;
  const statements = sql => splitSql(sql).map(value => value.trim()).filter(Boolean).map(value => db.prepare(value));
  await db.prepare('CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY, name TEXT UNIQUE, applied_at TEXT DEFAULT CURRENT_TIMESTAMP)').run();
  const applied = new Set((await db.prepare('SELECT name FROM d1_migrations').all()).results.map(row => row.name));
  for (const file of (await readdir('migrations')).filter(file => file.endsWith('.sql')).sort()) {
    if (applied.has(file)) continue;
    const sql = await readFile('migrations/' + file, 'utf8');
    await db.batch([...statements(sql), db.prepare('INSERT INTO d1_migrations(name) VALUES (?)').bind(file)]);
  }

  if (process.env.CADRORA_SITE === 'studio') {
    await db.batch(statements(await readFile('sites/studio/initial-settings.sql', 'utf8')));
  }

  // The portfolio document resolves in D1 before browser API interception.
  // Keep its initial metadata consistent with the public-website fixture.
  if ((process.env.CADRORA_SITE || 'cadrora') === 'cadrora') await db.batch(statements(`
  INSERT INTO portfolio_collections
    (id,slug,category_id,copy_json,sort_order,published,cover_photo_id,created_at,updated_at)
  VALUES ('collection-1','mariages','wedding',
    '{"fr":{"title":"Mariages","description":"Une histoire en images."},"en":{"title":"Weddings","description":"A story in images."}}',
    0,1,'portfolio-1',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
  ON CONFLICT(id) DO UPDATE SET slug=excluded.slug,copy_json=excluded.copy_json,
    published=excluded.published,cover_photo_id=excluded.cover_photo_id;
  INSERT INTO portfolio_photos (id,collection_id,alt_json,sort_order,state,created_at,updated_at)
  VALUES ('portfolio-1','collection-1','{"fr":"Un couple souriant","en":"A smiling couple"}',0,'published',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
  ON CONFLICT(id) DO UPDATE SET state=excluded.state;
  `));
} finally {
  await proxy.dispose();
}
