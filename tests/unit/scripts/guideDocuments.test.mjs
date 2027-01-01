import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { guideArticle, serveGuides, writeGuides } from '../../../scripts/build/guides.mjs';
import paths from '../../../src/shared/guidePaths.json' with { type: 'json' };

const sources = [
  ['docs/demarrer-fr.md', paths.setup.fr, 'fr'], ['docs/deployment.md', paths.setup.en, 'en'],
  ['docs/livraison-privee.md', paths.delivery.fr, 'fr'], ['docs/after-deployment.md', paths.delivery.en, 'en'],
  ['docs/lightroom-fr.md', paths.lightroom.fr, 'fr'], ['docs/lightroom.md', paths.lightroom.en, 'en'],
  ['docs/deployment-advanced.md', paths.advanced, 'en'], ['docs/free-tier.md', paths.hosting, 'fr'],
  ['LICENSE.md', paths.license, 'en'],
];

describe('showcase reading guides', () => {
  it('checks all packaged guides, including both Lightroom beta pages, and every local link', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cadrora-guides-'));
    try {
      await writeGuides(dir, { home: { sections: ['services', 'work'] } });
      await expect(readFile(join(dir, paths.setup.fr, 'index.html'))).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readFile(join(dir, paths.lightroom.fr, 'index.html'))).rejects.toMatchObject({ code: 'ENOENT' });
      await writeGuides(dir, { home: { sections: ['stack'] } });
      const pages = new Map();
      for (const [file, path, lang] of sources) {
        const html = await readFile(join(dir, path, 'index.html'), 'utf8');
        const source = await readFile(file, 'utf8');
        const doc = new JSDOM(html, { url: 'https://showcase.example.test' + path }).window.document;
        pages.set(path, doc);
        expect(doc.documentElement.lang).toBe(lang);
        expect(doc.querySelector('h1')?.textContent).toBe(source.split('\n')[0].slice(2));
        expect(doc.querySelector('main article')?.textContent.length).toBeGreaterThan(source.length * 0.5);
        expect(doc.querySelectorAll('script, iframe, form, object, embed, img')).toHaveLength(0);
        expect(doc.querySelector('link[rel=stylesheet]').getAttribute('href')).toBe('/guides/reading.css');
        const ids = [...doc.querySelectorAll('[id]')].map(el => el.id);
        expect(new Set(ids).size).toBe(ids.length);
      }
      await expect(readFile(join(dir, 'guides/reading.css'), 'utf8')).resolves.toContain('--color-background');
      const budget = pages.get(paths.hosting);
      expect(budget.querySelector('#budget-en').lang).toBe('en');
      expect(budget.querySelector('nav[lang="en"] a').pathname).toBe(paths.setup.en);
      expect(budget.querySelectorAll('table').length).toBeGreaterThan(0);
      for (const table of budget.querySelectorAll('table')) {
        const region = table.closest('[role="region"]');
        expect(region.tabIndex).toBe(0);
        expect(budget.getElementById(region.getAttribute('aria-labelledby'))?.textContent).toBeTruthy();
      }
      for (const doc of pages.values()) {
        for (const link of doc.links) {
          const { href, origin, pathname, hash } = new URL(link.href);
          if (origin !== 'https://showcase.example.test') {
            expect(href).toMatch(/^https:\/\//u);
            for (const [file] of sources) expect(pathname).not.toBe('/lbouriez/Cadrora/blob/main/' + file);
          } else if (pathname !== '/en/' && pathname !== '/fr/') {
            expect(pages.has(pathname), href).toBe(true);
            if (hash) expect(pages.get(pathname).getElementById(decodeURIComponent(hash.slice(1))), href).not.toBeNull();
          }
        }
      }
      for (const lang of ['fr', 'en']) {
        const setup = pages.get(paths.setup[lang]);
        const delivery = pages.get(paths.delivery[lang]);
        const lightroom = pages.get(paths.lightroom[lang]);
        const wizard = JSON.parse(await readFile(`scripts/setup/desktop/${lang}.json`, 'utf8'));
        expect(setup.querySelector(`article a[href^="${paths.delivery[lang]}"]`)).not.toBeNull();
        const instructions = setup.querySelector('article').textContent;
        for (const action of ['Install Cadrora.cmd', wizard.start, wizard.diagnose, wizard.publish, wizard.pause, wizard.password, wizard.login]) {
          expect(instructions).toContain(action);
        }
        expect(instructions).not.toMatch(/powershell|setup\.ps1|-ExecutionPolicy|-PublishFromPC|-FaceSearch/iu);
        expect(setup.querySelector(`article a[href="${paths.advanced}#windows-console"]`)).not.toBeNull();
        expect(pages.get(paths.advanced).querySelector('article').textContent).toContain(`setup.ps1 -Language ${lang}`);
        expect(delivery.querySelector(`nav a[href="${paths.setup[lang]}"]`)).not.toBeNull();
        const beta = lang === 'fr' ? /bêta/iu : /beta/iu;
        for (const page of [setup, delivery, lightroom]) {
          expect(page.querySelector(`nav a[href="${paths.lightroom[lang]}"]`)?.textContent).toMatch(beta);
        }
        expect(delivery.querySelector(`article a[href="${paths.lightroom[lang]}"]`)?.textContent).toMatch(beta);
        expect(delivery.querySelector('article').textContent).toContain('.cadrora');
        expect(lightroom.querySelector('h1')?.textContent).toMatch(beta);
        expect(lightroom.querySelector('blockquote')?.textContent).toMatch(beta);
        expect(lightroom.querySelector('nav [aria-current=page]')?.pathname).toBe(paths.lightroom[lang]);
        for (const step of ['Cadrora.lrplugin', 'Cadrora.txt', '.cadrora', 'IMG_42.CR3']) {
          expect(lightroom.querySelector('article').textContent).toContain(step);
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it('rejects unknown markup or active destinations and keeps command samples as text', () => {
    const render = text => guideArticle('docs/deployment.md', text);
    expect(() => render('<iframe src="https://example.org/"></iframe>')).toThrow('Unexpected HTML');
    expect(() => render('![Demo](image.jpg)')).toThrow('Unexpected embedded image');
    expect(() => render('[Action](javascript:void)')).toThrow('Unsupported guide link');
    expect(render('`<example>`')).toContain('&lt;example&gt;');
  });

  it('only handles the listed guide paths on the development server', async () => {
    const middleware = serveGuides();
    let continued = 0;
    const next = error => { if (error) throw error; continued++; };
    await middleware({ method: 'GET', url: '/fr/guides/arbitrary.md' }, {}, next);
    await middleware({ method: 'POST', url: paths.setup.fr }, {}, next);
    expect(continued).toBe(2);
  });

  it('keeps generic release commands outside the isolated studio example and prompts for private inputs', async () => {
    const text = await readFile('docs/deployment-advanced.md', 'utf8');
    const studio = text.split('## Additional isolated domain or subdomain\n')[1].split('## Cloudflare permissions')[0];
    expect(studio).toContain('npm run deploy:instance -- --instance luna --hostname photos.example.org --confirm');
    expect(studio).not.toMatch(/npm run (?:deploy\s|release:)/u);
    expect(studio.match(/-AsSecureString/gu)).toHaveLength(2);
    expect(studio).not.toMatch(/\$env:(?:CLOUDFLARE_API_TOKEN|TURNSTILE_SECRET_KEY)\s*=\s*['"]/u);
    for (const file of [text, await readFile('docs/operations.md', 'utf8')]) {
      const release = file.indexOf('npm run release:migrate');
      expect(release).toBeGreaterThan(0);
      expect(file.slice(0, release).trim().split('\n').filter(line => line.startsWith('#')).at(-1))
        .toMatch(/Official Cadrora showcase only/iu);
    }
  });
});
