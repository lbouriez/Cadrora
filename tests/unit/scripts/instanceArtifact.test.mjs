import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cadrora-output-'));
  folders.push(root);
  mkdirSync(join(root, 'dist/cadrora'), { recursive: true });
  mkdirSync(join(root, 'dist/client'), { recursive: true });
  writeFileSync(join(root, 'dist/client/index.html'), '<html lang="fr"></html>');
  writeFileSync(join(root, 'dist/cadrora/index.js'), 'export default {}');
  writeFileSync(join(root, 'dist/cadrora/wrangler.json'), JSON.stringify({ ...base,
    main: 'index.js', no_bundle: true, assets: { ...base.assets, directory: '../client' } }));
  const release = await prepareArtifact(root, target, site, false, environment);
  return { root, release, verify: () => verifyArtifact(root, target, site, false, environment) };
}

afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

describe('tested release artifact', () => {
  it('uses the built Vite module and the same public profile in preview and deployment', async () => {
    const { root, release, verify } = await fixture();
    expect(await verify()).toEqual(release);
    const config = instanceWranglerConfig(base, instanceResourceNames('studio'), 'db-id', target.hostname, '../../..', site);
    await applyBuiltWorker(root, config, '../../..');
    expect(config).toMatchObject({ no_bundle: true, main: '../../../dist/cadrora/index.js',
      vars: { SITE_ORIGIN: 'https://studio.example.com', SITE_NAME: site.name } });
    expect(JSON.parse(readFileSync(join(root, 'dist/client/cadrora-release.json'), 'utf8'))).toEqual({ release: release.id });
    await expect(verifyArtifact(root, target, site, true, environment)).rejects.toThrow('changed');
    await expect(verifyArtifact(root, target, site, false, { ...environment, GITHUB_RUN_ID: '112' })).rejects.toThrow('changed');
  });
  it.each(paths)('detects a changed file before deployment %s', async (path) => {
    const { root, verify } = await fixture();
    writeFileSync(join(root, 'dist', path), 'changed');
    await expect(verify()).rejects.toThrow('changed');
  });
  it('refuses an old successful HTTPS response without sending credentials', async () => {
    const { release } = await fixture();
    const fetcher = vi.fn(async () => Response.json({ release: 'previous' }));
    const pause = vi.fn();
    await expect(verifyServing(release, { fetcher, pause })).rejects.toThrow('not serving');
    expect(fetcher.mock.calls.every(([url, opts]) => url.startsWith('https://' + target.hostname + '/cadrora-release.json')
      && opts.redirect === 'error' && opts.headers === undefined)).toBe(true);
    fetcher.mockResolvedValueOnce(Response.json({ release: release.id }));
    await verifyServing(release, { fetcher, pause });
  });
  it('requires a single active Cloudflare version carrying this artifact and commit', async () => {
    const { release } = await fixture();
    const versionId = '11111111-1111-1111-1111-111111111111';
    const deploymentId = '22222222-2222-2222-2222-222222222222';
    const current = { version_id: versionId, percentage: 100 };
    const annotations = { 'workers/tag': release.id, 'workers/message': releaseMessage(release) };
    const fetcher = vi.fn(async (url) => Response.json({ success: true, result: url.pathname.endsWith('deployments')
      ? { deployments: [{ id: deploymentId, versions: [current] }] } : { id: versionId, annotations } }));
    const check = () => activeVersion({ fetcher, accountId: 'account', token: 'fixture' }, 'cadrora-studio', release);
    expect(await check()).toEqual({ versionId, deploymentId });
    annotations['workers/tag'] = 'old';
    await expect(check()).rejects.toThrow('verified artifact');
    current.percentage = 50;
    await expect(check()).rejects.toThrow('split');
  });
});
