import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createStudioProfile } from '../../../scripts/setup/siteProfile.mjs';

const seed = readFileSync('sites/studio/initial-settings.sql', 'utf8');

function createDatabase() {
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync('migrations/' + name, 'utf8'));
  }
  return db;
}

describe('new Studio session placement', () => {
  it('seeds the exact wizard name and language and preserves owner changes on update', () => {
    const root = mkdtempSync(join(tmpdir(), 'cadrora-generated-seed-'));
    const db = createDatabase();
    try {
      cpSync('sites/studio', join(root, 'sites/studio'), { recursive: true });
      const name = "L'atelier $& $` $' $$";
      const profile = createStudioProfile(root, { id: 'lumen', language: 'en', name });
      const generated = readFileSync(join(root, profile.deployment.initialSettingsSql), 'utf8');
      db.exec(generated);
      const settings = db.prepare('SELECT site_name, default_language FROM site_settings WHERE id = 1');
      expect(settings.get()).toEqual({ site_name: name, default_language: 'en' });
      db.exec("UPDATE site_settings SET site_name='Owner', default_language='fr' WHERE id = 1");
      db.exec(generated);
      expect(settings.get()).toEqual({ site_name: 'Owner', default_language: 'fr' });
    } finally {
      db.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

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
