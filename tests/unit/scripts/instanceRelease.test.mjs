import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyStudio, renderSite } from '../../fixtures/instances/renderedSite.mjs';
import { createStudioProfile } from '../../../scripts/setup/siteProfile.mjs';

const folders = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

function publish(scenario, change) {
  const root = mkdtempSync(join(tmpdir(), 'cadrora-cli-test-'));
  folders.push(root);
  for (const path of ['scripts/instances', 'scripts/config', 'scripts/release', 'scripts/models/manifest.json',
    'scripts/sites', 'scripts/setup/instancePreflight.mjs', 'src/shared/i18n/studioMetadata.json',
    'src/shared/brand-photo-dimensions.json', 'wrangler.jsonc']) cpSync(path, join(root, path), { recursive: true });
  copyStudio(root);
  for (const path of ['dist/client', 'dist/cadrora', 'node_modules/wrangler/bin']) mkdirSync(join(root, path), { recursive: true });
  const write = (path, value) => writeFileSync(join(root, path), value);
  if (scenario === 'missing-seed') rmSync(join(root, 'sites/studio/initial-settings.sql'));
  if (scenario === 'seedless' || scenario === 'seedless-live') {
    const profile = JSON.parse(readFileSync(join(root, 'sites/studio/profile.json'), 'utf8'));
    delete profile.deployment;
    write('sites/studio/profile.json', JSON.stringify({ ...profile, name: "L'atelier", defaultLanguage: 'en' }));
  }
  write('node_modules/wrangler/bin/wrangler.js', 'throw new Error("offline only")');

  write('dist/cadrora/index.js', 'export default {}');
  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  config.vars.SITE_HERO_IMAGE_URL = JSON.parse(readFileSync(join(root, 'sites/studio/profile.json'), 'utf8')).heroImageUrl;
  write('dist/cadrora/wrangler.json', JSON.stringify({ ...config, main: 'index.js', no_bundle: true,
    assets: { ...config.assets, directory: '../client' } }));
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), TMP: tmpdir(),
    GITHUB_ACTIONS: 'true', GITHUB_SHA: 'a'.repeat(40), GITHUB_OUTPUT: join(root, 'output'),
    GITHUB_RUN_ID: '17', GITHUB_RUN_ATTEMPT: '2', GITHUB_STEP_SUMMARY: join(root, 'summary'),
    CADRORA_INSTANCE: 'fixture', CADRORA_HOSTNAME: 'photos.example.org', CADRORA_SITE: 'studio',
    CADRORA_FACE_SEARCH: String(scenario === 'download'), VITE_TURNSTILE_SITE_KEY: 'public', SCENARIO: scenario };
  if (scenario === 'legacy') delete env.CADRORA_FACE_SEARCH;
  if (scenario === 'missing-attempt') delete env.GITHUB_RUN_ATTEMPT;
  const run = (name, ...args) => spawnSync(process.execPath,
    ['--import', new URL('../../../tests/fixtures/instances/offlineCloudflare.mjs', import.meta.url).href,
      'scripts/instances/' + name + '.mjs', ...args], { cwd: root, encoding: 'utf8', env, timeout: 20_000 });
  if (scenario === 'interrupt') {
    const profile = createStudioProfile(root, { id: 'nova', name: 'Nova Studio', language: 'en' });
    renderSite(root, profile, env.CADRORA_HOSTNAME);
    Object.assign(env, { GITHUB_ACTIONS: 'false', CADRORA_SITE: profile.id, CLOUDFLARE_API_TOKEN: 'fixture-token',
      CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), TURNSTILE_SECRET_KEY: 'private-key' });
    const directory = join(root, '.artifacts/instances/fixture');
    const generate = () => {
      const result = spawnSync(process.execPath, [resolve('scripts/setup/adminCredentials.mjs'),
        '--output', join(directory, 'admin-credentials.env'), '--force'], { cwd: root, encoding: 'utf8', env: {} });
      expect(result.status, result.stderr).toBe(0);
    };
    generate();
    const deploy = () => run('deploy', '--instance', env.CADRORA_INSTANCE, '--hostname', env.CADRORA_HOSTNAME, '--confirm');
    const first = deploy();
    expect(first.status, first.stderr).toBe(2);
    expect(first.stdout).toContain('offline d1-execute');
    expect(first.stdout).not.toContain('offline publish');
    const read = (file) => readFileSync(join(directory, file), 'utf8');
    const saved = read('manifest.json');
    expect(JSON.parse(saved)).toMatchObject({ profile: 'nova', pending: true, pendingIdentity: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    expect(saved).not.toMatch(/ADMIN_PASSWORD|AUTH_PEPPER|ADMIN_SECRET_HASH|hmac-sha256/u);
    expect(read('initial-settings.sql')).toContain("site_name = 'Nova Studio', default_language = 'en'");
    env.SCENARIO = 'resume';
    if (change === 'profile') delete env.CADRORA_SITE;
    if (change === 'credentials') generate();
    if (change === 'settings') write('sites/nova/initial-settings.sql', 'SELECT 1;');
    const second = deploy();
    if (change !== 'same') expect(read('manifest.json')).toBe(saved);
    return { ...second, manifest: JSON.parse(read('manifest.json')), vars: JSON.parse(read('wrangler.json')).vars };
  }
  renderSite(root, JSON.parse(readFileSync(join(root, 'sites/studio/profile.json'), 'utf8')), env.CADRORA_HOSTNAME);
  const preparation = run('artifact');
  if (scenario === 'missing-attempt') return preparation;
  expect(preparation.status, preparation.stderr).toBe(0);
  if (scenario === 'assets-change' || scenario === 'config-change') {
    cpSync(join(root, 'dist/client'), join(root, 'another-client'), { recursive: true });
    write('another-client/index.html', '<html>unchecked</html>');
    if (scenario === 'assets-change') {
      config.assets.directory = './another-client';
      write('wrangler.jsonc', JSON.stringify(config));
    }
  }
  if (scenario === 'tamper') write('dist/client/index.html', 'changed after tests');
  Object.assign(env, { CADRORA_VERIFIED_ARTIFACT: readFileSync(join(root, 'output'), 'utf8').trim().split('=')[1],
    CLOUDFLARE_API_TOKEN: 'fixture-token', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
    ADMIN_SECRET_HASH: scenario === 'credentials' ? 'invalid' : 'hmac-sha256$' + 's'.repeat(43) + '$' + 'a'.repeat(43), AUTH_PEPPER: 'p'.repeat(40), TURNSTILE_SECRET_KEY: 'private-key' });
  const result = run('deploy', '--instance', env.CADRORA_INSTANCE, '--hostname', env.CADRORA_HOSTNAME, '--confirm');
  expect(result.stdout + result.stderr).not.toMatch(/fixture-token|private-key|hmac-sha256|p{40}/u);
  return { ...result, root, receipt: resolve(root, '.artifacts/instances/fixture/release.json') };
}

// The real Windows ACL subprocess is exercised by remoteSecrets.test.mjs.
// This fixture forbids every external process, including Windows PowerShell.
describe.skipIf(process.platform === 'win32')('isolated CLI and offline Cloudflare', () => {
  it('deploys exactly the verified build once, then records the active release', () => {
    const result = publish('ready');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.match(/offline publish/gu)).toHaveLength(1);
    expect(result.stdout).toContain('offline public-check');
    expect(result.stdout).toContain('offline public-home');
    expect(JSON.parse(readFileSync(result.receipt, 'utf8'))).toMatchObject({
      instance: 'fixture', commit: 'a'.repeat(40), run: '17', attempt: '2', domainId: 'domain',
    });
    expect(readFileSync(join(result.root, 'summary'), 'utf8')).toContain('Worker version');
  }, 40_000);
  it('resumes an interrupted local setup with the original profile and credentials', () => {
    const result = publish('interrupt', 'same');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('offline publish');
    expect(result.manifest).toMatchObject({ pending: false, profile: 'nova' });
    expect(result.manifest.pendingIdentity).toBeUndefined();
    expect(result.vars).toMatchObject({ SITE_NAME: 'Nova Studio', SITE_DEFAULT_LANG: 'en', CADRORA_SITE_ID: 'nova' });
  }, 40_000);
  it.each(['profile', 'credentials', 'settings'])('stops before writes if pending %s changed', (change) => {
    const result = publish('interrupt', change);
    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('Pending installation');
    expect(result.stdout).not.toMatch(/offline (build|write|d1-|publish)/u);
  }, 40_000);
  it.each(['partial', 'paused'])('refuses a %s zone before all Cloudflare writes', (scenario) => {
    const result = publish(scenario);
    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('full, active');
    expect(result.stdout).not.toMatch(/offline (write|d1-|publish)/u);
  });
  it.each(['assets-change', 'config-change'])('refuses a substituted client with a copied marker (%s)', (scenario) => {
    const result = publish(scenario);
    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('static assets directory');
    expect(result.stdout).not.toContain('offline publish');
    if (scenario === 'assets-change') expect(result.stdout).not.toMatch(/offline (write|d1-)/u);
    expect(existsSync(result.receipt)).toBe(false);
  }, 40_000);
  it('rejects a matching marker with a different live site', () => {
    const result = publish('wrong-home');
    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('not serving');
    expect(result.stdout).toContain('offline public-home');
    expect(existsSync(result.receipt)).toBe(false);
  }, 40_000);
  it('refuses to prepare a GitHub release without its attempt', () => {
    const result = publish('missing-attempt');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('run ID and attempt');
  });
  it('initializes a fresh database after migrations for a custom profile without a SQL file', () => {
    const result = publish('seedless');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('offline d1-migrations\noffline d1-execute');
    expect(readFileSync(join(result.root, '.artifacts/instances/fixture/initial-settings.sql'), 'utf8'))
      .toContain("site_name = 'L''atelier', default_language = 'en'");
  }, 40_000);
  it('updates a live custom profile without a SQL file and leaves its D1 identity alone', () => {
    const result = publish('seedless-live');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('offline d1-migrations');
    expect(result.stdout).toContain('offline publish');
    expect(result.stdout).not.toMatch(/offline (d1-execute|write records)/u);
  }, 40_000);
  it.each(['credentials', 'download', 'legacy', 'missing-seed', 'tamper', 'stale', 'version', 'attempt'])('refuses %s and never reports success', (scenario) => {
    const result = publish(scenario);
    expect(result.status, result.stderr).toBe(2);
    expect(existsSync(result.receipt)).toBe(false);
    if (['credentials', 'download', 'legacy', 'missing-seed', 'tamper'].includes(scenario)) expect(result.stdout).not.toMatch(/offline (write|d1-|publish)/u);
    if (scenario === 'missing-seed') expect(result.stderr).toContain('sites/studio/initial-settings.sql');
    if (scenario === 'legacy') expect(result.stderr).toContain('CADRORA_FACE_SEARCH=false');
    if (scenario === 'download') expect(result.stdout).toContain('offline download');
    if (scenario === 'stale') expect(result.stderr).toContain('not serving');
    if (['version', 'attempt'].includes(scenario)) {
      expect(result.stderr).toContain('verified artifact');
      expect(result.stdout).not.toContain('offline write records');
    }
  }, 40_000);
});
