import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prepareLocalProfile, previewProfile } from '../../../scripts/sites/localProfile.mjs';
import { profileWorkerVars } from '../../../scripts/sites/loadProfile.mjs';

describe('isolated local previews', () => {
  it('uses the selected metadata and isolates profile and hostname changes', async () => {
    const atelier = await previewProfile({ CADRORA_SITE: 'atelier-giulia' });
    expect(atelier.vars).toMatchObject(profileWorkerVars(atelier.profile));
    expect(atelier.vars.SITE_ORIGIN).toBe(atelier.metadata.origin);
    const studio = await previewProfile({ CADRORA_SITE: 'studio', CADRORA_HOSTNAME: 'STUDIO.example.org' });
    const other = await previewProfile({ CADRORA_SITE: 'studio', CADRORA_HOSTNAME: 'other.example.org' });
    const fork = await previewProfile({ CADRORA_SITE: 'cadrora', CADRORA_HOSTNAME: 'other.example.org' });
    expect(studio.vars.SITE_ORIGIN).toBe('https://studio.example.org');
    expect(new Set([studio.path, other.path, fork.path, atelier.path]).size).toBe(4);
    await expect(previewProfile({ CADRORA_SITE: 'studio', CADRORA_E2E_STATE: '.artifacts/browser-cadrora-1234' }))
      .rejects.toThrow('isolated');
  });

  it('seeds real local D1 once and preserves the owner after restarting', { timeout: 45_000 }, async () => {
    const path = await mkdtemp(join(tmpdir(), 'cadrora-local-preview-'));
    const studio = { ...await previewProfile({ CADRORA_SITE: 'studio' }), path };
    try {
      const sql = 'SELECT site_name, default_language, site_copy FROM site_settings WHERE id = 1';
      expect(await prepareLocalProfile(studio, async db => {
        expect(await db.prepare(sql).first()).toMatchObject({
          site_name: studio.profile.name, default_language: studio.profile.defaultLanguage, site_copy: expect.any(String),
        });
        await db.prepare("UPDATE site_settings SET site_name = 'Owner', default_language = 'en', site_copy = NULL").run();
        await db.prepare('UPDATE site_services SET show_on_home = 0').run();
      })).toBe(true);
      expect(await prepareLocalProfile(studio, async db => {
        expect(await db.prepare(sql).first()).toEqual({ site_name: 'Owner', default_language: 'en', site_copy: null });
        expect(await db.prepare('SELECT COUNT(*) AS visible FROM site_services WHERE show_on_home = 1').first()).toEqual({ visible: 0 });
      })).toBe(false);
      const wrong = { ...await previewProfile({ CADRORA_SITE: 'atelier-giulia' }), path };
      await expect(prepareLocalProfile(wrong)).rejects.toThrow('another site profile');
    } finally { await rm(path, { recursive: true, force: true }); }
  });
});
