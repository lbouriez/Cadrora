import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { copyStudio } from '../../fixtures/instances/renderedSite.mjs';
import { createStudioProfile } from '../../../scripts/setup/siteProfile.mjs';
import { buildMetadata, loadSiteProfile } from '../../../scripts/sites/loadProfile.mjs';

describe('studio documents before JavaScript', () => {
  it('renders the instance identity, language links and share data for all twelve pages', { timeout: 30_000 }, () => {
    const cwd = mkdtempSync(join(tmpdir(), 'studio-build-'));
    try {
      const name = 'Studio $& <Lumen> & Co.';
      copyStudio(cwd);
      const profile = createStudioProfile(cwd, { id: 'lumen', name, language: 'en' });
      const metadata = buildMetadata(profile, 'photos.example.test');
      const output = join(cwd, 'dist/client');
      mkdirSync(output, { recursive: true });
      cpSync('index.html', join(output, 'index.html'));
      execFileSync(process.execPath, [resolve('scripts/build/generateLocalizedPages.mjs')], {
        cwd, env: { CADRORA_SITE: 'lumen', CADRORA_HOSTNAME: 'photos.example.test' },
      });
      const titles = new Set();
      const descriptions = new Set();
      for (const lang of ['fr', 'en']) {
        for (const page of ['home', 'services', 'portfolio', 'contact', 'about', 'privacy']) {
          const path = page === 'home' ? '' : page + '/';
          const html = readFileSync(join(output, lang, path, 'index.html'), 'utf8');
          const { document } = new JSDOM(html).window;
          const attr = (selector, key = 'content') => document.querySelector(selector)?.getAttribute(key);
          const url = (language) => 'https://photos.example.test/' + language + '/' + path;
          const copy = metadata.pages[page][lang];
          expect(document.documentElement.lang).toBe(lang);
          expect(document.querySelector('a[href*="/contact"], a[href*="/portfolio"]')).toBeNull();
          expect(document.title).toBe(copy.title);
          expect(document.title).toContain(name);
          expect(attr('meta[name=description]')).toBe(copy.description);
          expect(attr('link[rel=canonical]', 'href')).toBe(url(lang));
          for (const alternate of ['fr', 'en', 'x-default']) {
            expect(attr('link[hreflang="' + alternate + '"]', 'href')).toBe(url(alternate === 'x-default' ? 'en' : alternate));
          }
          expect(attr('meta[property="og:url"]')).toBe(url(lang));
          expect(attr('meta[property="og:locale"]')).toBe(lang + '_CA');
          for (const [attribute, prefix] of [['property', 'og'], ['name', 'twitter']]) {
            const meta = (key) => attr('meta[' + attribute + '="' + prefix + ':' + key + '"]');
            expect(meta('title')).toBe(document.title);
            expect(meta('description')).toBe(copy.description);
            expect(meta('image')).toBe('https://photos.example.test/home-hero-image/large');
          }
          titles.add(document.title);
          descriptions.add(copy.description);
        }
      }
      expect(titles.size).toBe(12);
      expect(descriptions.size).toBe(12);
      expect(readFileSync(join(output, 'index.html'), 'utf8')).toBe(readFileSync(join(output, 'en/index.html'), 'utf8'));
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  it('preserves declared profile origins and rejects malformed deployment hosts', () => {
    expect(buildMetadata(loadSiteProfile('atelier-giulia')).origin).toBe('https://ateliergiulia.com');
    const studio = loadSiteProfile('studio');
    expect(buildMetadata(studio).origin).toBeNull();
    for (const invalid of ['http://invalid.test', 'user@site.test', 'site.test/path', '-site.test', 'site..test']) {
      expect(() => buildMetadata(studio, invalid)).toThrow(/CADRORA_HOSTNAME/u);
    }
  });
});
