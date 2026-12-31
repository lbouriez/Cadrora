import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyStudio, renderSite } from '../../fixtures/instances/renderedSite.mjs';
import { loadSiteProfile } from '../../../scripts/sites/loadProfile.mjs';
import { removeUnusedImages } from '../../../scripts/build/checkBrandAssets.mjs';
import { profilePhotos } from '../../../scripts/build/siteDefinition.mjs';
import { literalSitePhotos } from '../../../scripts/setup/literalSitePhotos.mjs';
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

describe('profile image inventory', () => {
  it('finds the same static pictures as the build for each maintained profile', async () => {
    const sites = [await import('../../../sites/studio/site.ts'), await import('../../../sites/atelier-giulia/site.ts'),
      await import('../../../sites/cadrora/site.ts')];
    for (const { default: site } of sites) {
      const source = readFileSync(join('sites', site.id, 'site.ts'), 'utf8');
      const images = literalSitePhotos(source);
      images.push(loadSiteProfile(site.id).heroImageUrl);
      expect(new Set(images)).toEqual(new Set(profilePhotos(site, false)));
    }
  });

  it('limits the check to literal image fields of the exported object and enabled sections', () => {
    const source = `
      const example = { logoUrl: '/brand/example.png' };
      throw new Error('Do not run profile code');
      export default {
        // logoUrl: '/brand/comment.png',
        /* additionalImages: ['/brand/unused.webp'] */
        description: { fr: "logoUrl: '/brand/quoted.png'", en: '/brand/example.webp' },
        "logoUrl": "/brand/wordmark.png",
        mapPreviewUrl: dynamic ? '/brand/other.webp' : '/brand/dynamic.webp',
        serviceImages: { family: '/brand/portrait.jpg' },
        home: { sections: ['services'], featuredSites: [{ logoUrl: '/brand/disabled.png' }] },
        additionalImages: ['/brand/custom.svg', \`/demo/face-search/sample.webp\`],
      } as const;
    `;
    expect(new Set(literalSitePhotos(source))).toEqual(new Set([
      '/brand/wordmark.png', '/brand/portrait.jpg', '/brand/custom.svg', '/demo/face-search/sample.webp',
      '/brand/service-brand.webp', '/brand/cadrora-credit.webp',
    ]));
  });

  it('keeps shared credits, cross-profile examples, custom pictures and enabled demo portraits', async () => {
    const { default: studio } = await import('../../../sites/studio/site.ts');
    const { default: atelier } = await import('../../../sites/atelier-giulia/site.ts');
    const { default: product } = await import('../../../sites/cadrora/site.ts');
    const photographer = profilePhotos(studio, false);
    expect(photographer).toContain('/brand/cadrora-credit.webp');
    expect(photographer).not.toContain('/brand/studio-preview-fr.webp');
    expect(photographer).not.toContain('/brand/atelier-giulia-logo.png');
    expect(photographer.some(url => url.startsWith('/demo/'))).toBe(false);
    expect(profilePhotos(atelier, false)).not.toContain('/brand/atelier-giulia-logo.png');
    expect(loadSiteProfile(atelier.id).document.icon).toBe('/brand/atelier-giulia-logo.png');
    const showcase = profilePhotos(product, true);
    expect(showcase).toContain('/brand/atelier-giulia-logo.png');
    expect(showcase).toContain('/brand/studio-preview-fr.webp');
    expect(showcase).toContain('/brand/studio-preview-en.webp');
    expect(showcase.filter(url => url.startsWith('/demo/'))).toHaveLength(3);
    expect(showcase).not.toContain('/brand/cadrora-credit.webp');
    const custom = profilePhotos({ ...studio, additionalImages: ['/brand/extra.webp'],
      logoUrl: '/brand/custom-logo.png', home: { ...studio.home, sections: ['featuredSites'],
        featuredSites: [{ previewUrl: '/brand/friend.webp' }] } }, false);
    expect(custom).toEqual(expect.arrayContaining(['/brand/extra.webp', '/brand/custom-logo.png',
      '/brand/friend.webp', '/brand/studio-preview-fr.webp']));
  });

  it('prunes stale output variants without removing a static icon, share original or source', async () => {
    const { root, profile, output } = fixture();
    profile.document.shareImage = '/brand/service-family.webp';
    renderSite(root, profile, 'example.org');
    mkdirSync(join(output, 'demo/face-search'), { recursive: true });
    const required = checkCompiledAssets(profile, output);
    const stale = ['brand/responsive/other-logo-32.webp', 'demo/face-search/other.webp', 'brand/unrelated.png'];
    for (const path of stale) writeFileSync(join(output, path), 'fixture');
    await removeUnusedImages(output, required);
    for (const path of stale) expect(existsSync(join(output, path))).toBe(false);
    rmSync(join(output, 'demo'), { recursive: true });
    await removeUnusedImages(output, required);
    expect(checkCompiledAssets(profile, output)).toEqual(required);
    expect(existsSync(join(root, 'public', profile.heroImageUrl))).toBe(true);
  });
});
