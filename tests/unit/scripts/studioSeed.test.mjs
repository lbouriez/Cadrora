import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

const seed = readFileSync('sites/studio/initial-settings.sql', 'utf8');

function createDatabase() {
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync('migrations/' + name, 'utf8'));
  }
  return db;
}

describe('new Studio session placement', () => {
  it('selects three examples, keeps the full catalog and never overwrites owner changes', () => {
    const db = createDatabase();
    try {
      db.exec(seed);
      const featured = db.prepare('SELECT id FROM site_services WHERE show_on_home = 1 ORDER BY sort_order');
      expect(featured.all().map(row => row.id)).toEqual(['wedding', 'family', 'portrait']);
      expect(db.prepare('SELECT id FROM site_services WHERE enabled = 1').all()).toHaveLength(8);
      db.exec("UPDATE site_services SET show_on_home = 1 WHERE id = 'couples'");
      db.exec(seed);
      expect(featured.all().map(row => row.id)).toEqual(['wedding', 'family', 'portrait', 'couples']);
    } finally { db.close(); }
  });

  it('preserves an adjusted catalog even with an untouched site name', () => {
    const db = createDatabase();
    try {
      db.exec("UPDATE site_services SET show_on_home = 0 WHERE id = 'wedding'");
      const catalog = db.prepare('SELECT id,show_on_home FROM site_services ORDER BY id');
      const before = catalog.all();
      db.exec(seed);
      expect(catalog.all()).toEqual(before);
    } finally { db.close(); }
  });
});
