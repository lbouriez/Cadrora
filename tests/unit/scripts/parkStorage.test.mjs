import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parkState, parkVariants, readParkCatalog, seedParkGallery } from '../../../scripts/demo/parks.mjs';
import { parkCredentials, synchronizeParks, uploadParkObject } from '../../../scripts/demo/parkStorage.mjs';

const accountId = 'a'.repeat(32);
const state = { occupied: 0, active: 0, retired: 0, photos: 0, variants: 0 };
const skip = () => Promise.resolve();

describe('large showcase gallery', () => {
  it('has 500 different local photographs and individual Commons credits', async () => {
    const catalog = await readParkCatalog();
    const credits = readFileSync('demo/seed/parks/CREDITS.md', 'utf8');
    for (const entry of catalog) {
      expect(credits.includes(entry.source)).toBe(true);
      const bytes = readFileSync('demo/seed/parks/' + entry.id + '.webp');
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
    }
  }, 25000);
  it('refuses account ambiguity and never asks Wrangler for credentials when the environment supplies them', () => {
    const run = vi.fn(() => ({ loggedIn: true, accounts: [{ id: accountId }, { id: 'b'.repeat(32) }] }));
    expect(parkCredentials({ CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: 'test' }, [], run))
      .toEqual({ accountId, token: 'test' });
    expect(run).not.toHaveBeenCalled();
    expect(() => parkCredentials({}, [], run)).toThrow('ACCOUNT_ID');
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('never recreates retired galleries or takes over an occupied slug', async () => {
    expect(parkState(state)).toBe('create');
    expect(parkState({ ...state, occupied: 1, active: 1, photos: 500, variants: 1500 })).toBe('installed');
    expect(parkState({ ...state, retired: 1 })).toBe('preserve');
    expect(() => parkState({})).toThrow('Unverified');
    const synchronize = vi.fn();
    const execute = vi.fn(() => [{ success: true, results: [{ ...state, occupied: 1 }] }]);
    await seedParkGallery({ execute, synchronize });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(synchronize).not.toHaveBeenCalled();
  });
  it('requires final R2 inventory confirmation and never replaces unexpected bytes', async () => {
    const item = (await readParkCatalog())[0];
    const variants = await parkVariants(item);
    const objects = variants.slice(1).map(({ key, size }) => ({ key, size }));
    const uploads = [];
    const fetcher = vi.fn((url, options) => {
      expect(options.redirect).toBe('error');
      if (options.method === 'PUT') {
        uploads.push(url);
        return Promise.resolve(new Response(''));
      }
      return Promise.resolve(Response.json({ success: true, result: objects }));
    });
    const run = () => synchronizeParks({ accountId, token: 'test', fetcher }, 'test', [item], variants, skip);
    await expect(run()).rejects.toThrow('Incomplete');
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatch(/\/1\/thumb\.webp$/u);
    objects.push({ key: variants[0].key, size: 1 });
    await expect(run()).rejects.toThrow('changed');
    expect(uploads).toHaveLength(1);
  });
  it('delays retryable writes, never follows redirects, and excludes raw provider errors', async () => {
    const file = { key: 'park', data: Buffer.from('fixture') };
    const pause = vi.fn(skip);
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '8' } }))
      .mockResolvedValueOnce(new Response('private details', { status: 403 }));
    await expect(uploadParkObject({ token: 'secret', fetcher }, 'objects', file, pause))
      .rejects.toThrow(/^Park upload failed \(403\)\. Re-run to resume missing objects\.$/u);
    expect(pause).toHaveBeenCalledWith(8000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][1].redirect).toBe('error');
  });
});
