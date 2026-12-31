import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkInstanceUpgrade, checkMigrationSafety, checkShowcaseUpgrade } from '../../../scripts/release/migrationSafety.mjs';

const databases = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

function fixture(version) {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  db.exec('CREATE TABLE _cf_KV (key TEXT PRIMARY KEY)');
  if (version) db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)');
  for (const name of readdirSync('migrations').filter((file) => file.endsWith('.sql')).sort()) {
    if (parseInt(name, 10) > version) break;
    db.exec(readFileSync('migrations/' + name, 'utf8'));
    db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name);
  }
  const query = vi.fn((sql) => {
    expect(sql).toMatch(/^SELECT [^;]+$/u);
    return [{ success: true, meta: { changes: 0 }, results: db.prepare(sql).all() }];
  });
  return { db, query };
}

describe('migration 021 release boundary', () => {
  it.each([0, 10, 20])('refuses an active Worker with a database at version %i', async (version) => {
    const { query } = fixture(version);
    await expect(checkMigrationSafety(query, { allowEmpty: false })).rejects.toThrow('021');
  });
  it('permits a first installation with no active Worker', async () => {
    const { query } = fixture(0);
    await checkMigrationSafety(query, { allowEmpty: true });
    const fetcher = vi.fn();
    await checkInstanceUpgrade({ fetcher }, { fresh: true });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([21, 49, 58])('checks the exact existing instance using D1 reads at version %i', async (version) => {
    const { db, query } = fixture(version);
    const auth = { accountId: 'account', token: 'fixture', fetcher: async (url, options) => {
      expect(url.pathname).toBe('/client/v4/accounts/account/d1/database/verified-id/query');
      expect(options.method).toBe('POST');
      return Response.json({ success: true, result: query(JSON.parse(options.body).sql) });
    } };
    const plan = { workerExists: true, databaseId: 'verified-id' };
    await checkInstanceUpgrade(auth, plan);
    db.exec("DELETE FROM d1_migrations WHERE name LIKE '021_%'");
    await expect(checkInstanceUpgrade(auth, plan)).rejects.toThrow('021');
  });
  it('refuses a recorded migration if the obsolete column is still present', async () => {
    const { db, query } = fixture(20);
    db.exec("INSERT INTO d1_migrations (name) VALUES ('021_remove_gallery_limit.sql')");
    await expect(checkMigrationSafety(query, { allowEmpty: true })).rejects.toThrow('021');
  });
  it.each([{ migrationArgs: ['--env', 'preview'] }, { migrationArgs: ['--env='] }])('uses the same showcase DB and environment %j', async (target) => {
    const { query } = fixture(49);
    await checkShowcaseUpgrade(target, 'verified-config.json', (args) => {
      expect(args).toEqual(['d1', 'execute', 'DB', '--remote', '--config', 'verified-config.json',
        ...target.migrationArgs, '--command', expect.any(String), '--json']);
      return query(args.at(-2));
    });
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('fails closed on incomplete D1 responses', async () => {
    for (const response of [null, [], [{ success: false, results: [{}] }], [{ success: true, results: [] }]]) {
      await expect(checkMigrationSafety(() => response, { allowEmpty: true })).rejects.toThrow('Unverified');
    }
  });
});
