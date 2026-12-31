import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { registerSearchIndexRoutes } from '../../../src/server/routes/searchIndex';
import { createPublicSiteRoutes } from '../../../src/server/routes/public/site';
import { adminLoginDocument } from '../../../src/server/http/adminLoginDocument';
import type { AppEnv } from '../../../src/server/types';
import { describe, expect, it } from 'vitest';
import { previewIdentity } from '../../../src/server/http/previewIdentity';

const initial = { site_name: 'Cadrora', default_language: 'fr', updated_at: '2026-09-20T00:00:00.000Z' };
const local = { SITE_NAME: 'Moon Studio', SITE_DEFAULT_LANG: 'en', CADRORA_LOCAL_PREVIEW: 'true' } as CloudflareBindings;

describe('raw Worker preview', () => {
  it('reflects the compiled profile only for a local migration placeholder without a write', () => {
    const row = Object.freeze({ ...initial, contact_email: null });
    expect(previewIdentity(row, local)).toEqual({ ...row, site_name: local.SITE_NAME, default_language: 'en' });
    expect(row).toMatchObject(initial);
    expect(previewIdentity(null, local)).toBeNull();
    const published = { ...local };
    delete published.CADRORA_LOCAL_PREVIEW;
    expect(previewIdentity(initial, published)).toBe(initial);
  });

  it('keeps settings, login, robots, sitemap and the reading guide consistent with migrations alone', async () => {
    const db = new DatabaseSync(':memory:');
    const app = new Hono<AppEnv>();
    app.route('/api/v1', createPublicSiteRoutes());
    registerSearchIndexRoutes(app);
    const env = { ...local, SITE_ORIGIN: 'https://moon.example.org', SITE_DESCRIPTION: 'Portraits',
      DB: { prepare: (sql: string) => ({
        first: () => Promise.resolve(db.prepare(sql).get()), all: () => Promise.resolve({ results: db.prepare(sql).all() }),
      }) } as unknown as D1Database };
    try {
      for (const file of readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) {
        db.exec(readFileSync('migrations/' + file, 'utf8'));
      }
      const read = (path: string) => app.request(path, undefined, env);
      const check = async (name: string, language: string) => {
        expect(await (await read('/api/v1/site')).json()).toMatchObject({ siteName: name, defaultLanguage: language });
        expect(await adminLoginDocument('<html lang="fr"><title>Login</title>', env)).toContain(' | ' + name);
        expect(await (await read('/robots.txt')).text()).toContain(env.SITE_ORIGIN + '/sitemap.xml');
        expect(await (await read('/sitemap.xml')).text()).toContain(`hreflang="x-default" href="${env.SITE_ORIGIN}/${language}/"`);
        const guide = await (await read('/llms.txt')).text();
        expect(guide).toContain('# ' + name);
        expect(guide).toContain(`${env.SITE_ORIGIN}/${language}/contact/`);
      };
      await check(local.SITE_NAME, 'en');
      await check(local.SITE_NAME, 'en');
      expect(db.prepare('SELECT site_name, default_language, updated_at FROM site_settings').get()).toEqual(initial);
      db.exec("UPDATE site_settings SET site_name='Owner', updated_at='2026-12-01T00:00:00.000Z'");
      await check('Owner', 'fr');
    } finally { db.close(); }
  });

  it.each([{ site_name: 'Owner' }, { default_language: 'en' }, { updated_at: '2026-10-01T00:00:00.000Z' }])(
    'retains even a partial edit %j', (saved) => {
      const row = { ...initial, ...saved };
      expect(previewIdentity(row, local)).toBe(row);
    });
});
