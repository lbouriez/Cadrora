import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { HomeHeroCopySchema } from '../../../src/shared/schemas/site';
import { readIntroduction, storeIntroduction } from '../../../src/server/routes/homeHeroStorage';
import { SITE_SETTINGS_SELECT, siteSettingsFromRow } from '../../../src/server/routes/siteSettings';
import type { SiteSettingsRow } from '../../../src/server/routes/siteSettings';

const language = { label: 'Photos', title: 'Studio', description: 'Photos', caption: '', imageAlt: 'Camera' };
const labels = { fr: 'Ouvrir la galerie démo', en: 'Open demo gallery' };
const button = { href: '#demo', labels, variant: 'primary' } as const;
const title = { fr: language, en: language, buttons: [button] };
const migration = '061_home_presentation.sql';

describe('presentation choices do not change the legacy introduction document', () => {
  let db: DatabaseSync;
  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    for (const name of readdirSync('migrations').filter(file => file.endsWith('.sql') && file < migration).sort()) {
      db.exec(readFileSync('migrations/' + name, 'utf8'));
    }
  });
  afterEach(() => db.close());
  const migrate = () => {
    // The current Worker reads the fully upgraded settings schema.
    for (const name of readdirSync('migrations').filter(file => file.endsWith('.sql') && file >= migration).sort()) {
      db.exec(readFileSync('migrations/' + name, 'utf8'));
    }
  };
  const query = () => db.prepare(SITE_SETTINGS_SELECT).get() as unknown as SiteSettingsRow;
  const previousSave = (copy: object) => db.prepare('UPDATE site_settings SET home_hero_copy = ?').run(JSON.stringify(copy));

  it.each(['left', 'center', 'right', 'top', 'bottom'])('keeps the %s mobile choice after upgrade, export and a second save', mobilePhotoAlignment => {
    previousSave({ ...title, mobilePhotoAlignment });
    migrate();
    const current = siteSettingsFromRow(query()).homeHeroCopy!;
    expect(current).toMatchObject({ mobilePhotoAlignment, buttons: [{ ...button, href: '#demo-gallery' }] });
    expect(JSON.parse(query().home_hero_copy!)).toEqual(title);
    const stored = storeIntroduction(current);
    expect(JSON.parse(stored.copy)).toEqual(title);
    expect(stored.mobile).toBe(mobilePhotoAlignment);
    expect(stored.galleries).toBe('[0]');
    previousSave({ ...title, mobilePhotoAlignment: 'top' });
    expect(siteSettingsFromRow(query()).homeHeroCopy?.mobilePhotoAlignment).toBe('top');
    expect(JSON.parse(query().home_hero_copy!)).toEqual(title);
  });

  it('leaves explicitly edited anchors alone and keeps the chosen destination when either label changes', () => {
    const translated = { ...button, labels: { ...labels, en: 'Our demo' } };
    previousSave({ ...title, buttons: [translated] });
    migrate();
    expect(siteSettingsFromRow(query()).homeHeroCopy?.buttons[0]).toEqual(translated);
    for (const language of ['fr', 'en']) {
      const buttons = [button, { ...button, labels: { ...labels, [language]: 'Photos' }, href: '#demo-gallery' }];
      const copy = HomeHeroCopySchema.parse({ ...title, buttons });
      const stored = storeIntroduction(copy);
      expect(readIntroduction({ home_hero_copy: stored.copy, home_hero_demo_buttons: stored.galleries })).toEqual(copy);
      expect(JSON.parse(stored.copy)).toMatchObject({ buttons: [{ href: '#demo' }, { href: '#demo' }] });
    }
  });

  it('upgrades a restored pre-migration document and accepts an untouched empty introduction', () => {
    migrate();
    expect(siteSettingsFromRow(query()).homeHeroCopy).toBeNull();
    db.exec('CREATE TEMP TABLE original AS SELECT * FROM site_settings');
    db.exec('DELETE FROM site_settings');
    db.prepare('UPDATE original SET home_hero_copy = ?').run(JSON.stringify({ ...title, mobilePhotoAlignment: 'left' }));
    db.exec('INSERT INTO site_settings SELECT * FROM original');
    expect(siteSettingsFromRow(query()).homeHeroCopy?.mobilePhotoAlignment).toBe('left');
    expect(JSON.parse(query().home_hero_copy!)).toEqual(title);
  });
});
