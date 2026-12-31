import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { prepareRemoteConfig } from '../../../scripts/release/remoteConfig.mjs';
import { parseReleaseTarget } from '../../../scripts/release/target.mjs';

describe.each(['production', 'preview'])('showcase-only %s releases', (name) => {
  const target = parseReleaseTarget(name === 'production' ? ['--production', '--confirm'] : ['--env', name, '--confirm']);
  it('refuses a studio before resolving or writing remote settings', async () => {
    for (const env of [{ CADRORA_SITE: 'studio' }, { CADRORA_INSTANCE: 'custom' }, { CADRORA_HOSTNAME: 'studio.example.org' }]) {
      await expect(prepareRemoteConfig(target, env)).rejects.toThrow('only supports');
    }
  });
  it('keeps the official profile and never configures routes', async () => {
    const prefix = name === 'production' ? 'CADRORA_' : 'CADRORA_PREVIEW_';
    const release = await prepareRemoteConfig(target, {
      CADRORA_SITE: 'cadrora', [prefix + 'D1_DATABASE_ID']: 'fixture-id',
      [prefix + 'MEDIA_BUCKET_NAME']: 'test-media', [prefix + 'MODELS_BUCKET_NAME']: 'test-models',
    });
    try {
      const root = JSON.parse(await readFile(release.configPath));
      const config = name === 'production' ? root : root.env.preview;
      expect(config.vars).toMatchObject({ SITE_ORIGIN: 'https://cadrora.com', SITE_NAME: 'Cadrora', SITE_DEFAULT_LANG: 'fr' });
      expect(config).not.toHaveProperty('route');
      expect(config).not.toHaveProperty('routes');
    } finally { await release.cleanup(); }
  });
});
