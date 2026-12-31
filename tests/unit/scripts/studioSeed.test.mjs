import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { initialSettingsSql } from '../../../scripts/instances/instanceConfig.mjs';
import { copyStudio } from '../../fixtures/instances/renderedSite.mjs';
import { createStudioProfile } from '../../../scripts/setup/siteProfile.mjs';
import { loadSiteProfile } from '../../../scripts/sites/loadProfile.mjs';
import { SITE_SETTINGS_SELECT, siteSettingsFromRow } from '../../../src/server/routes/siteSettings.ts';

const seed = readFileSync('sites/studio/initial-settings.sql', 'utf8');

function createDatabase() {
  const db = new DatabaseSync(':memory:');
  for (const name of readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync('migrations/' + name, 'utf8'));
  }
  return db;
}

describe('new Studio session placement', () => {
  it('seeds a hand-edited name up to the settings limit while keeping the wizard limit', () => {
    const root = mkdtempSync(join(tmpdir(), 'cadrora-profile-name-'));
    const db = createDatabase();
    try {
      copyStudio(root);
      const create = name => createStudioProfile(root, { id: 'lumen', name, language: 'en' });
      expect(() => create('A'.repeat(81))).toThrow('profileInvalid');
      const profile = create('A'.repeat(80));
      const edit = name => {
        writeFileSync(join(root, 'sites/lumen/profile.json'), JSON.stringify({ ...profile, name, deployment: undefined }));
        return loadSiteProfile('lumen', root);
      };
      const name = 'É'.repeat(120);
      db.exec(initialSettingsSql(edit(name), undefined, { workerExists: false }));
      expect(siteSettingsFromRow(db.prepare(SITE_SETTINGS_SELECT).get()).siteName).toBe(name);
      expect(() => edit(name + 'e')).toThrow('profileNameInvalid');
    } finally {
      db.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses the profile identity only for an unpublished site without a declared seed', () => {
    const profile = { name: "L'atelier $&; Portraits", defaultLanguage: 'en' };
    const db = createDatabase();
    try {
      const settings = db.prepare('SELECT site_name, default_language FROM site_settings WHERE id = 1');
      expect(settings.get()).toEqual({ site_name: 'Cadrora', default_language: 'fr' });
      expect(initialSettingsSql(profile, undefined, { workerExists: true })).toBeUndefined();
      expect(initialSettingsSql(profile, undefined, {})).toBeUndefined();
      expect(initialSettingsSql(profile, seed, { workerExists: true })).toBe(seed);
      const sql = initialSettingsSql(profile, undefined, { workerExists: false });
      db.exec(sql);
      expect(settings.get()).toEqual({ site_name: profile.name, default_language: 'en' });
      db.exec("UPDATE site_settings SET site_name='Cadrora', default_language='fr' WHERE id = 1");
      db.exec(sql);
      expect(settings.get()).toEqual({ site_name: 'Cadrora', default_language: 'fr' });
    } finally { db.close(); }
  });

  it('preserves a language choice even when the migration name and timestamp are unchanged', () => {
    const db = createDatabase();
    try {
      db.exec("UPDATE site_settings SET default_language = 'en' WHERE id = 1");
      const profile = { name: 'Portraits' };
      db.exec(initialSettingsSql(profile, undefined, { workerExists: false }));
      db.exec(seed);
      expect(db.prepare('SELECT site_name, default_language FROM site_settings WHERE id = 1').get())
        .toEqual({ site_name: 'Cadrora', default_language: 'en' });
      expect(db.prepare('SELECT id FROM site_services WHERE show_on_home = 1').all()).toHaveLength(8);
    } finally { db.close(); }
  });

  it('seeds the exact wizard name and language and preserves owner changes on update', () => {
    const root = mkdtempSync(join(tmpdir(), 'cadrora-generated-seed-'));
    const db = createDatabase();
    try {
      copyStudio(root);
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
