import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyStudio, renderSite } from '../../fixtures/instances/renderedSite.mjs';
import { loadSiteProfile } from '../../../scripts/sites/loadProfile.mjs';
import { checkCompiledAssets } from '../../../scripts/sites/profileAssets.mjs';

const folders = [];
afterEach(() => { for (const directory of folders.splice(0)) rmSync(directory, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'profile-assets-'));
  folders.push(root);
  copyStudio(root);
  const source = join(root, 'sites/studio/profile.json');
  const profile = JSON.parse(readFileSync(source, 'utf8'));
  const load = () => {
    writeFileSync(source, JSON.stringify(profile));
    return loadSiteProfile('studio', root);
  };
  return { root, profile, load, output: join(root, 'dist/client') };
}

describe('first-visit and share media', () => {
  it.each([42, [], null, '#12345', '#gggggg', 'red" />', 'var(--owner)'])('refuses invalid theme color %j', (color) => {
    const { profile, load } = fixture();
    profile.document.themeColor = color;
    expect(load).toThrow('themeColor');
  });

  it.each([
    ['icon', 42], ['icon', '/brand/../logo.svg'], ['icon', '/brand/missing.png'],
    ['shareImage', '/brand/missing.jpg'], ['shareImage', '/home-hero-image/large?source=other'],
    ['shareImage', ['https://other.example.org/image.jpg']], ['fonts', ['/sites/studio/fonts/absent.woff2']],
  ])('rejects an unsafe or missing %s before building (%j)', (key, value) => {
    const { profile, load } = fixture();
    profile.document[key] = value;
    expect(load).toThrow('site profile');
  });

  it('requires nonempty local image files and rejects a missing hero', () => {
    const { root, profile, load } = fixture();
    profile.heroImageUrl = '/brand/intro.webp';
    expect(load).toThrow('intro.webp');
    writeFileSync(join(root, 'public/brand/intro.webp'), '');
    expect(load).toThrow('intro.webp');
    rmSync(join(root, 'public/brand/intro.webp'));
    mkdirSync(join(root, 'public/brand/intro.webp'));
    expect(load).toThrow('intro.webp');
  });

  it.each(['/home-hero-image/large', '/home-hero-image/large?source=first-session'])(
    'allows the Worker route %s without inventing a static route or a responsive custom image', (shareImage) => {
      const { root, profile, load, output } = fixture();
      profile.document.shareImage = shareImage;
      profile.document.icon = null;
      profile.heroImageUrl = '/brand/intro.webp';
      for (const base of ['public', 'dist/client']) {
        cpSync('public/brand/service-couples.webp', join(root, base, 'brand/intro.webp'));
      }
      expect(checkCompiledAssets(load(), output)).toEqual(new Set(['/brand/intro.webp']));
    });

  it('checks static share and other site definition photos independently of the Home hero', () => {
    const { root, profile, load, output } = fixture();
    profile.document.shareImage = '/brand/service-family.webp';
    cpSync('public/brand/service-family.webp', join(root, 'public/brand/service-family.webp'));
    renderSite(root, load(), 'example.org');
    expect(checkCompiledAssets(profile, output)).toContain(profile.document.shareImage);
    expect(() => checkCompiledAssets(profile, output, ['/brand/missing.webp'])).toThrow('missing.webp');
    rmSync(join(output, profile.document.shareImage));
    expect(() => checkCompiledAssets(profile, output)).toThrow('service-family.webp');
  });
});
