import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyStudio } from '../../fixtures/instances/renderedSite.mjs';
import { createStudioProfile } from '../../../scripts/setup/siteProfile.mjs';
import { applyStudioChoice, reviewStudio } from '../../../scripts/setup/reviewStudio.mjs';

const folders = [];
afterEach(() => { for (const root of folders.splice(0)) rmSync(root, { recursive: true, force: true }); });
const owner = { id: 'moon', name: 'Moon Studio', language: 'en' };

function fixture({ old = true, layout = false, dynamic = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'profile-review-'));
  folders.push(root);
  copyStudio(root);
  const directory = join(root, 'sites', owner.id);
  const file = name => join(directory, name);
  const snapshot = () => Object.fromEntries(readdirSync(directory).map(name => [name, readFileSync(file(name), 'utf8')]));
  const profile = createStudioProfile(root, owner);
  expect(profile.setupTemplate).toBe('studio-v2');
  if (!old) return { root, file, snapshot };
  profile.setupTemplate = 'studio-v1';
  profile.heroImageUrl = '/brand/moon.webp';
  profile.document.shareImage = profile.heroImageUrl;
  writeFileSync(join(root, 'public/brand/moon.webp'), 'photograph');
  writeFileSync(file('profile.json'), JSON.stringify(profile));
  const content = snapshot()['site.ts']
    .replace("    layout: 'studio',\n", layout ? '$&' : '')
    .replace("['work', 'services', 'approach', 'contact']", dynamic ? "['contact', ...['approach']]" : "['contact', 'approach', 'services']")
    .replace("heroTitle: 'Les photos entre deux poses.'", "heroTitle: 'À moi' /* kept */")
    .replace("heroTitle: 'The moments between poses.'", "heroTitle: 'My title'")
    .replaceAll("href: '#services'", "href: '/portfolio'")
    .replace(/^ +(?:selectedWork|serviceDetails):.+\n/gmu, '')
    .replaceAll('\n', '\r\n');
  writeFileSync(file('site.ts'), content);
  for (const name of ['theme.css', 'initial-settings.sql', 'README.md']) appendFileSync(file(name), '\n/* owner */');
  return { root, file, snapshot };
}

describe('local Studio comparison', () => {
  it('stamps fresh profiles and identifies both generations that already used studio-v1', async () => {
    const fresh = fixture({ old: false });
    expect((await reviewStudio(fresh.root, owner.id)).report).toContain('studio-v2 → studio-v2');
    const { root, snapshot } = fixture({ layout: true });
    const original = snapshot();
    const review = await reviewStudio(root, owner.id);
    expect(review.report).toContain('home.layout = studio');
    expect(review.report).not.toContain('--layout ');
    await applyStudioChoice(root, owner.id, '--with-work', review.code);
    expect(snapshot()).toEqual({ ...original, 'site.ts': original['site.ts'].replace("['contact'", "['work', 'contact'") });
  });

  it('resumes and compares by section in both languages, then offers a no-op', async () => {
    const { root, snapshot } = fixture();
    const original = snapshot();
    expect(Object.keys(original)).toHaveLength(5);
    expect(createStudioProfile(root, owner).setupTemplate).toBe('studio-v1');
    const { report, code } = await reviewStudio(root, owner.id);
    for (const text of ['studio-v1 → studio-v2', 'home.layout = classique / classic', 'FR gallery.heroTitle   "À moi"',
      'EN gallery.heroTitle   "My title"', 'Accueil et navigation / Home and navigation', 'Bouton principal / Primary button',
      'Séances et tarifs / Sessions and pricing', '/portfolio', '/brand/moon.webp', '/home-hero-image/large',
      'texte commun / shared copy', 'initial-settings.sql', '--keep', '--layout ' + code, '--with-work ' + code]) {
      expect(report).toContain(text);
    }
    await applyStudioChoice(root, owner.id, '--keep');
    expect(snapshot()).toEqual(original);
  });

  it.each(['--layout', '--with-work'])('only inserts the requested literal properties for %s', async choice => {
    const { root, snapshot } = fixture();
    const original = snapshot();
    const { code } = await reviewStudio(root, owner.id);
    await applyStudioChoice(root, owner.id, choice, code);
    const expected = original['site.ts'].replace('presentation:', "layout: 'studio',\r\n    presentation:")
      .replace("['contact'", choice === '--with-work' ? "['work', 'contact'" : '$&');
    expect(snapshot()).toEqual({ ...original, 'site.ts': expected });
    expect(readFileSync(join(root, 'public/brand/moon.webp'), 'utf8')).toBe('photograph');
    await expect(applyStudioChoice(root, owner.id, choice, code)).rejects.toThrow('Run the comparison again');
  });

  it('stops when a reviewed file changes and leaves unsupported syntax alone', async () => {
    const { root, file, snapshot } = fixture();
    const { code } = await reviewStudio(root, owner.id);
    appendFileSync(file('initial-settings.sql'), '\n-- changed');
    const changed = snapshot();
    await expect(applyStudioChoice(root, owner.id, '--layout', code)).rejects.toThrow('Run the comparison again');
    expect(snapshot()).toEqual(changed);
    const custom = fixture({ dynamic: true });
    const original = custom.snapshot();
    const report = await reviewStudio(custom.root, owner.id);
    expect(report.report).toContain('manual review');
    await expect(applyStudioChoice(custom.root, owner.id, '--with-work', report.code)).rejects.toThrow('manual review');
    expect(custom.snapshot()).toEqual(original);
  });
});
