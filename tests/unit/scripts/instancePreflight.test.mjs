import { createHmac } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pendingIdentity, readInitialSettings } from '../../../scripts/instances/instanceConfig.mjs';
import { copyStudio } from '../../fixtures/instances/renderedSite.mjs';
import { createStudioProfile } from '../../../scripts/setup/siteProfile.mjs';
import { checkInstallation, validateSavedCredentials } from '../../../scripts/setup/instancePreflight.mjs';

const accountId = 'a'.repeat(32);
const target = { instance: 'example', hostname: 'photos.example.com' };
const environment = { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: 'test-token', TURNSTILE_SECRET_KEY: 'private-test-fixture' };
const folders = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
function workspace() {
  const folder = mkdtempSync(join(tmpdir(), 'cadrora-preflight-test-'));
  folders.push(folder);
  copyStudio(folder);
  mkdirSync(join(folder, '.artifacts/instances/example'), { recursive: true });
  return folder;
}
function credentials(saltLength = 43) {
  const pepper = 'p'.repeat(43);
  const salt = 's'.repeat(saltLength);
  const hash = createHmac('sha256', `cadrora-password-admin-v1:${pepper}`).update(`${salt}:fixture-password`).digest('base64url');
  return `ADMIN_PASSWORD=fixture-password\nAUTH_PEPPER=${pepper}\nADMIN_SECRET_HASH=hmac-sha256$${salt}$${hash}\n`;
}
function provider({ existing = false, r2Status = 200, active = true } = {}) {
  return vi.fn(async (url) => {
    const address = String(url);
    if (address.includes('/zones?')) return Response.json({ success: true, result: address.includes('name=example.com')
      ? [{ name: 'example.com', account: { id: accountId }, status: active ? 'active' : 'pending', type: 'full', paused: false, id: 'zone-id' }] : [] });
    if (address.includes('/workers/domains?') || address.includes('/dns_records?') || address.endsWith('/workers/routes')) {
      return Response.json({ success: true, result: [] });
    }
    if (address.includes('/d1/database?')) return Response.json({ success: true, result: [] });
    if (address.endsWith('/r2/buckets')) return Response.json({ success: true, result: { buckets: [] } }, { status: r2Status });
    if (address.endsWith('/workers/scripts')) return Response.json({ success: true, result: existing ? [{ id: 'cadrora-example' }] : [] });
    throw new Error('Unexpected provider request');
  });
}

describe('guided installation preflight', () => {
  it.each([
    ['studio', 'other', 'photos.example.com'],
    ['studio', 'example', 'other.example.com'],
    ['studio', 'example', 'photos.example.com'],
    ['pinned', 'other', 'photos.example.com'],
    ['pinned', 'example', 'other.example.com'],
    ['pinned', 'other', 'other.example.com'],
  ])('refuses %s as %s on %s before Cloudflare reads', async (profile, instance, hostname) => {
    const root = workspace();
    const site = createStudioProfile(root, { id: 'pinned', language: 'en', name: 'Example' });
    writeFileSync(join(root, 'sites/pinned/profile.json'), JSON.stringify({ ...site, deployment: target }));
    const fetcher = provider();
    await expect(checkInstallation({ target: { instance, hostname }, environment: { ...environment, CADRORA_SITE: profile },
      workspace: root, fetcher })).rejects.toThrow(/reserved|only/u);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('checks a new target using only reads and sends the token only in authorization', async () => {
    const fetcher = provider();
    await checkInstallation({ target, environment, workspace: workspace(), fetcher });
    for (const [url, options] of fetcher.mock.calls) {
      expect(String(url)).not.toContain(environment.CLOUDFLARE_API_TOKEN);
      expect(options.method ?? 'GET').toBe('GET');
      expect(options.headers.Authorization).toBe('Bearer test-token');
    }
  });
  it('refuses to replace a live Worker credential when the original file is missing', async () => {
    await expect(checkInstallation({ target, environment, workspace: workspace(), fetcher: provider({ existing: true }) })).rejects.toThrow('local credentials are missing');
  });
  it('permits a retry before provisioning with the original matching credentials', async () => {
    const folder = workspace();
    writeFileSync(join(folder, '.artifacts/instances/example/admin-credentials.env'), credentials());
    await checkInstallation({ target, environment, workspace: folder, fetcher: provider() });
  });
  it.each(['profile', 'credentials'])('rejects a changed pending %s before the wizard contacts Cloudflare', async (change) => {
    const folder = workspace();
    const site = createStudioProfile(folder, { id: 'nova', language: 'en', name: 'Nova Studio' });
    const directory = join(folder, '.artifacts/instances/example');
    const resourceId = 'a'.repeat(64);
    const proof = pendingIdentity(validateSavedCredentials(credentials()), site, readInitialSettings(site, folder), resourceId);
    writeFileSync(join(directory, 'admin-credentials.env'), credentials(change === 'credentials' ? 64 : 43));
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify({ ...target, resourceId,
      profile: site.id, pending: true, pendingIdentity: proof }));
    const fetcher = provider();
    const env = change === 'profile' ? environment : { ...environment, CADRORA_SITE: site.id };
    await expect(checkInstallation({ target, environment: env, workspace: folder, fetcher })).rejects.toThrow('Pending installation');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('fails before remote checks when a saved password no longer matches its verifier', async () => {
    const folder = workspace();
    writeFileSync(join(folder, '.artifacts/instances/example/admin-credentials.env'), credentials().replace('fixture-password', 'changed'));
    const fetcher = provider();
    await expect(checkInstallation({ target, environment, workspace: folder, fetcher })).rejects.toThrow('do not match');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('accepts longer salts supported by the Worker and rejects malformed base64url lengths', () => {
    expect(validateSavedCredentials(credentials(64)).adminHash).toContain('s'.repeat(64));
    expect(() => validateSavedCredentials(credentials(45))).toThrow('incomplete');
    expect(() => validateSavedCredentials(credentials(42))).toThrow('incomplete');
  });
  it('rejects incomplete credentials without exposing their values', () => {
    expect(() => validateSavedCredentials('ADMIN_PASSWORD=do-not-print')).toThrow('incomplete');
  });
  it('refuses a manifest for another hostname before contacting Cloudflare', async () => {
    const folder = workspace();
    writeFileSync(join(folder, '.artifacts/instances/example/manifest.json'), JSON.stringify({ ...target, hostname: 'other.example.com' }));
    const fetcher = provider();
    await expect(checkInstallation({ target, environment, workspace: folder, fetcher })).rejects.toThrow('original hostname');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([{ r2Status: 403 }, { active: false }])('stops on inaccessible prerequisites: %j', async (options) => {
    const fetcher = provider(options);
    await expect(checkInstallation({ target, environment, workspace: workspace(), fetcher })).rejects.toThrow();
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/workers/scripts'))).toBe(false);
  });
  it.each([
    { TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' },
    { VITE_TURNSTILE_SITE_KEY: '2x00000000000000000000AB' },
  ])('rejects Turnstile test credentials before remote calls', async (testKeys) => {
    const fetcher = provider();
    await expect(checkInstallation({ target, environment: { ...environment, ...testKeys }, workspace: workspace(), fetcher })).rejects.toThrow('test credentials');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
