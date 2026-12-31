import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { prepareModels, syncModels } from '../../../scripts/instances/modelObjects.mjs';
import { buildEnvironment } from '../../../scripts/release/buildEnvironment.mjs';

const { models } = JSON.parse(readFileSync('scripts/models/manifest.json', 'utf8'));
const objects = models.map((model) => ({ key: model.storageKey, size: model.byteSize, etag: model.id, last_modified: '2026-12-01' }));
const modelSignature = createHash('sha256').update(JSON.stringify(models.map((model, i) =>
  [model.storageKey, model.sha256, objects[i].etag, objects[i].last_modified, model.byteSize]))).digest('hex');
const resources = { faces: true, names: { modelsBucket: 'photo-models' }, modelSignature };

describe('optional model preparation', () => {
  it('performs no model or Vectorize operations without opt-in', async () => {
    const fetcher = vi.fn();
    const plan = { faces: false };
    await prepareModels({ fetcher }, plan, fetcher);
    await syncModels({ fetcher }, plan, [], fetcher);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('requires the pinned download before provisioning', async () => {
    const fetcher = vi.fn();
    const failure = () => { throw new Error('download failed'); };
    await expect(prepareModels({ fetcher }, { ...resources, fresh: true }, failure)).rejects.toThrow('download failed');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('skips an unchanged verified object set and rejects unverified bytes', async () => {
    const fetcher = vi.fn(async (url) => String(url).includes('?prefix=')
      ? Response.json({ success: true, result: objects }) : new Response('corrupt object'));
    const auth = { accountId: 'test', token: 'fixture', fetcher };
    const transfer = vi.fn();
    const prepared = await prepareModels(auth, resources, transfer);
    expect(await syncModels(auth, resources, prepared, transfer)).toBe(modelSignature);
    expect(transfer).not.toHaveBeenCalled();
    expect(fetcher.mock.calls.every(([url]) => String(url).includes('?prefix='))).toBe(true);
    await expect(syncModels(auth, { ...resources, modelSignature: 'stale' }, prepared, transfer)).rejects.toThrow('checksum');
  });
  it('passes only explicitly public build inputs', () => {
    const safe = buildEnvironment({ PATH: 'path', HOME: 'home', VITE_TURNSTILE_SITE_KEY: 'public', CADRORA_SITE: 'studio',
      CLOUDFLARE_API_TOKEN: 'private', ADMIN_SECRET_HASH: 'private', AUTH_PEPPER: 'private', TURNSTILE_SECRET_KEY: 'private',
      GH_TOKEN: 'private', GITHUB_TOKEN: 'private', UNRELATED: 'private' });
    expect(JSON.stringify(safe)).not.toContain('private');
    expect(safe).toMatchObject({ PATH: 'path', CADRORA_SITE: 'studio', VITE_TURNSTILE_SITE_KEY: 'public' });
  });
});
