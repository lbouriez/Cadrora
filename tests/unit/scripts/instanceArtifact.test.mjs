import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderSite } from '../../fixtures/instances/renderedSite.mjs';
import { prepareArtifact, applyBuiltWorker, verifyArtifact } from '../../../scripts/instances/artifact.mjs';
import { instanceResourceNames, instanceWranglerConfig } from '../../../scripts/instances/instanceConfig.mjs';
import { activeVersion, releaseMessage, verifyServing } from '../../../scripts/instances/releaseProof.mjs';
import { loadSiteProfile } from '../../../scripts/sites/loadProfile.mjs';

const folders = [];
const target = { hostname: 'studio.example.com', instance: 'studio' };
const site = loadSiteProfile('studio');
const base = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
const paths = ['client/index.html', 'cadrora/index.js', 'client/cadrora-release.json', 'cadrora/wrangler.json'];
const environment = { GITHUB_RUN_ID: '111', GITHUB_RUN_ATTEMPT: '2' };

async function fixture(edit, hero = site.heroImageUrl) {
  const root = mkdtempSync(join(tmpdir(), 'cadrora-output-'));
  folders.push(root);
  mkdirSync(join(root, 'dist/cadrora'), { recursive: true });
  mkdirSync(join(root, 'dist/client'), { recursive: true });
  renderSite(root, site, target.hostname);
  edit?.(root);
  writeFileSync(join(root, 'dist/cadrora/index.js'), 'export default {}');
  writeFileSync(join(root, 'dist/cadrora/wrangler.json'), JSON.stringify({ ...base,
    vars: { ...base.vars, SITE_HERO_IMAGE_URL: hero, CADRORA_LOCAL_PREVIEW: 'true' }, main: 'index.js', no_bundle: true, assets: { ...base.assets, directory: '../client' } }));
  const release = await prepareArtifact(root, target, site, false, environment);
  return { root, release, verify: () => verifyArtifact(root, target, site, false, environment) };
}

afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

describe('tested release artifact', () => {
  it('retains the full instance, commit, run and attempt inside the 100-byte Worker limit', () => {
    const release = { instance: 'x'.repeat(30), commit: 'a'.repeat(40), digest: 'b'.repeat(64),
      run: '9007199254740991', attempt: '1234567890' };
    const message = releaseMessage(release);
    expect(Buffer.byteLength(message)).toBeLessThanOrEqual(100);
    expect(message).toEqual(release.instance + ' ' + release.commit + ' 9007199254740991.1234567890');
    expect(releaseMessage({ instance: 'studio' })).toBe('studio archive local.1');
    expect(() => releaseMessage({ ...release, attempt: '1'.repeat(14) })).toThrow('100 bytes');
  });
  it('uses the built Vite module and the same public profile in preview and deployment', async () => {
    const { root, release, verify } = await fixture();
    expect(await verify()).toEqual(release);
    expect(JSON.parse(readFileSync(join(root, 'dist/cadrora/wrangler.json'), 'utf8')).vars).not.toHaveProperty('CADRORA_LOCAL_PREVIEW');
    const config = instanceWranglerConfig(base, instanceResourceNames('studio'), 'db-id', target.hostname, '../../..', site);
    await applyBuiltWorker(root, config, '../../..');
    expect(config).toMatchObject({ no_bundle: true, main: '../../../dist/cadrora/index.js',
      vars: { SITE_ORIGIN: 'https://studio.example.com', SITE_NAME: site.name } });
    expect(JSON.parse(readFileSync(join(root, 'dist/client/cadrora-release.json'), 'utf8'))).toEqual({ release: release.id });
    await expect(verifyArtifact(root, target, site, true, environment)).rejects.toThrow('changed');
    await expect(verifyArtifact(root, target, site, false, { ...environment, GITHUB_RUN_ID: '112' })).rejects.toThrow('changed');
  });
  it.each([
    ['index.html', 'data-site="studio"', 'data-site="another"'],
    ['index.html', 'Studio photo', 'Wrong name'],
    ['index.html', 'lang="fr"', 'lang="en"'],
    ['fr/contact/index.html', 'studio.example.com/fr/contact/', 'another.example.com/fr/contact/'],
    ['en/index.html', '/en/', '/fr/'],
  ])('rejects an inconsistent %s (%s) before preparing a receipt', async (path, original, replacement) => {
    await expect(fixture((root) => {
      const file = join(root, 'dist/client', path);
      writeFileSync(file, readFileSync(file, 'utf8').replace(original, replacement));
    })).rejects.toThrow('profile, language and origin');
  });
  it.each(['brand/studio-icon.svg', 'brand/service-couples.webp', 'brand/responsive/service-couples-640.webp'])(
    'refuses a missing compiled source or fallback %s before preparing a receipt', async (path) => {
      await expect(fixture((root) => rmSync(join(root, 'dist/client', path)))).rejects.toThrow('site profile asset');
    });
  it.each(['#38594d', '/brand/studio-icon.svg', '/home-hero-image/large'])(
    'checks the compiled HTML reference %s before accepting a candidate', async (reference) => {
      await expect(fixture((root) => {
        const file = join(root, 'dist/client/index.html');
        writeFileSync(file, readFileSync(file, 'utf8').replace(reference, 'different'));
      })).rejects.toThrow('profile theme');
    });
  it('rejects a client symlink or junction even when it resolves to the original bytes', async () => {
    const { root, verify } = await fixture();
    const path = join(root, 'dist/client');
    renameSync(path, join(root, 'copy'));
    symlinkSync(join(root, 'copy'), path, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(verify()).rejects.toThrow('symbolic link');
  });
  it('refuses a different compiled Worker fallback before writing preview variables', async () => {
    await expect(fixture(undefined, '/brand/other.webp')).rejects.toThrow('Home photo');
  });
  it('rejects another publication directory even with the same Worker', async () => {
    const { root } = await fixture();
    const config = instanceWranglerConfig(base, instanceResourceNames('studio'), 'db-id', target.hostname, '../../..', site);
    config.assets.directory = '../../../another-client';
    await expect(applyBuiltWorker(root, config, '../../..')).rejects.toThrow('differs');
  });
  it.each(paths)('detects a changed file before deployment %s', async (path) => {
    const { root, verify } = await fixture();
    writeFileSync(join(root, 'dist', path), 'changed');
    await expect(verify()).rejects.toThrow('changed');
  });
  it('refuses an old successful HTTPS response without sending credentials', async () => {
    const { root, release } = await fixture();
    const fetcher = vi.fn(async () => Response.json({ release: 'previous' }));
    const pause = vi.fn();
    await expect(verifyServing(release, { fetcher, pause })).rejects.toThrow('not serving');
    expect(fetcher.mock.calls.every(([url, opts]) => url.startsWith('https://' + target.hostname + '/cadrora-release.json')
      && opts.redirect === 'error' && opts.headers === undefined)).toBe(true);
    fetcher.mockResolvedValueOnce(Response.json({ release: release.id }))
      .mockResolvedValueOnce(new Response(readFileSync(join(root, 'dist/client/index.html')), { headers: { 'content-type': 'text/html' } }));
    await verifyServing(release, { fetcher, pause });
    expect(fetcher.mock.calls.at(-1)).toEqual(['https://' + target.hostname + '/?release=' + release.id,
      expect.objectContaining({ redirect: 'error', cache: 'no-store' })]);
  });
  it('requires a single active Cloudflare version carrying this artifact and commit', async () => {
    const { release } = await fixture();
    const versionId = '11111111-1111-1111-1111-111111111111';
    const deploymentId = '22222222-2222-2222-2222-222222222222';
    const current = { version_id: versionId, percentage: 100 };
    const annotations = { 'workers/tag': release.id, 'workers/message': releaseMessage(release) };
    const deployments = [{ id: deploymentId, versions: [current] }, { id: 'previous' }];
    const fetcher = vi.fn(async (url) => Response.json({ success: true, result: url.pathname.endsWith('deployments')
      ? { deployments } : { id: versionId, annotations } }));
    const check = () => activeVersion({ fetcher, accountId: 'account', token: 'fixture' }, 'cadrora-studio', release);
    expect(await check()).toEqual({ versionId, deploymentId });
    fetcher.mockResolvedValueOnce(Response.json({ success: true, result: { deployments }, result_info: null }));
    expect(await check()).toEqual({ versionId, deploymentId });
    const history = { page: 1, per_page: 2, count: 2, total_count: 25, total_pages: 13 };
    fetcher.mockResolvedValueOnce(Response.json({ success: true, result: { deployments }, result_info: history }));
    expect(await check()).toEqual({ versionId, deploymentId });
    for (const change of [{ page: 2 }, { count: 1 }, { total_count: 28 }]) {
      fetcher.mockResolvedValueOnce(Response.json({ success: true, result: { deployments }, result_info: { ...history, ...change } }));
      await expect(check()).rejects.toThrow('incomplete list');
    }
    await expect(activeVersion({ fetcher }, 'cadrora-sibling', release)).rejects.toThrow('Worker target');
    fetcher.mockResolvedValueOnce(Response.json({ success: true, result: { deployments: { 0: deployments[0] } } }));
    await expect(check()).rejects.toThrow('invalid response');
    fetcher.mockResolvedValueOnce(Response.json({ success: true, result: { deployments }, result_info: { page: 2 } }));
    await expect(check()).rejects.toThrow('incomplete list');
    annotations['workers/message'] = releaseMessage({ ...release, attempt: '8' });
    await expect(check()).rejects.toThrow('verified artifact');
    annotations['workers/message'] = releaseMessage(release);
    annotations['workers/tag'] = 'old';
    await expect(check()).rejects.toThrow('verified artifact');
    current.percentage = 50;
    await expect(check()).rejects.toThrow('split');
  });
});
