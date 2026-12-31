import { describe, expect, it } from 'vitest';

import {
  assertManifestTarget,
  assertSiteTarget,
  instanceResourceNames,
  instanceWranglerConfig,
  parseInstanceArguments,
} from '../../../scripts/instances/instanceConfig.mjs';
import { loadSiteProfile } from '../../../scripts/sites/loadProfile.mjs';

describe('isolated instance deployment configuration', () => {
  it('accepts an exact root domain or subdomain and rejects URL syntax', () => {
    expect(parseInstanceArguments([
      '--instance', 'alice', '--hostname', 'alice.cadrora.com', '--confirm',
    ])).toEqual({ hostname: 'alice.cadrora.com', instance: 'alice' });
    expect(parseInstanceArguments([
      '--instance', 'studio', '--hostname', 'photographer.example', '--confirm',
    ])).toEqual({ hostname: 'photographer.example', instance: 'studio' });
    expect(() => parseInstanceArguments([
      '--instance', 'alice', '--hostname', 'https://alice.cadrora.com', '--confirm',
    ])).toThrow('Hostname');
  });

  it('derives isolated resources and leaves all hostname changes outside unattended Wrangler', () => {
    const names = instanceResourceNames('alice');
    const base = {
      $schema: './node_modules/wrangler/config-schema.json',
      main: './src/server/app.ts',
      assets: { directory: './dist/client', binding: 'ASSETS' },
      d1_databases: [{ binding: 'DB', database_name: 'cadrora', migrations_dir: 'migrations' }],
      env: { preview: {} },
      route: 'unwanted.example/*',
      routes: [{ custom_domain: true, pattern: 'unwanted.example' }],
      name: 'cadrora',
      r2_buckets: [{ binding: 'MEDIA_BUCKET' }, { binding: 'MODELS_BUCKET' }],
      vars: { DEMO_SHOWCASE_ENABLED: 'true', FEATURE_PUBLIC_MEDIA_CACHE: 'false' },
      vectorize: [{ binding: 'FACE_INDEX', index_name: 'cadrora-face-index' }],
    };
    const site = { name: 'Alice Photography', document: { description: 'Photographs for families.' }, defaultLanguage: 'en' };
    const config = instanceWranglerConfig(base, names, 'database-uuid', 'alice.cadrora.com', '../../..', site);

    expect(names).toEqual({
      database: 'cadrora-alice',
      faceIndex: 'cadrora-alice-face-index',
      mediaBucket: 'cadrora-alice-media',
      modelsBucket: 'cadrora-alice-models',
      worker: 'cadrora-alice',
    });
    expect(config).toMatchObject({
      $schema: '../../../node_modules/wrangler/config-schema.json',
      main: '../../../src/server/app.ts',
      assets: { directory: '../../../dist/client' },
      d1_databases: [{ database_id: 'database-uuid', database_name: 'cadrora-alice', migrations_dir: '../../../migrations' }],
      name: 'cadrora-alice',
      workers_dev: false, preview_urls: false,
      vars: { SITE_ORIGIN: 'https://alice.cadrora.com', DEMO_SHOWCASE_ENABLED: 'false', FEATURE_PUBLIC_MEDIA_CACHE: 'false', SITE_NAME: site.name, SITE_DESCRIPTION: site.document.description, SITE_DEFAULT_LANG: 'en' },
    });
    expect(config.r2_buckets).toEqual([{ binding: 'MEDIA_BUCKET', bucket_name: names.mediaBucket }]);
    expect(config).not.toHaveProperty('vectorize');
    const enabled = instanceWranglerConfig(base, names, 'database-uuid', 'alice.cadrora.com', '../../..', site, {},
      { faces: true, resourceId: 'proof' });
    expect(enabled.vectorize).toEqual([{ binding: 'FACE_INDEX', index_name: names.faceIndex }]);
    expect(enabled.r2_buckets[1]).toEqual({ binding: 'MODELS_BUCKET', bucket_name: names.modelsBucket });
    expect(enabled.vars.CADRORA_RESOURCE_ID).toBe('proof');
    expect(config).not.toHaveProperty('env');
    expect(config).not.toHaveProperty('route');
    expect(config).not.toHaveProperty('routes');
    expect(base).toHaveProperty('env.preview');
    expect(instanceWranglerConfig(base, names, 'database-uuid', 'alice.cadrora.com', '../../..', site, { FEATURE_PUBLIC_MEDIA_CACHE: 'true' }).vars.FEATURE_PUBLIC_MEDIA_CACHE).toBe('true');
  });

  it('reserves preview before generating resource names', () => {
    expect(() => parseInstanceArguments(['--instance', 'PREVIEW', '--hostname', 'site.example.com', '--confirm'])).toThrow('reserved');
    expect(() => instanceResourceNames('preview')).toThrow('reserved');
    expect(() => assertSiteTarget({ id: 'studio' }, { instance: 'preview' })).toThrow('reserved');
  });

  it('prevents an instance name from being silently moved to another hostname', () => {
    expect(() => assertManifestTarget(
      { hostname: 'alice.cadrora.com', instance: 'alice' },
      { hostname: 'bob.cadrora.com', instance: 'alice' },
    )).toThrow('already recorded for alice.cadrora.com');
    expect(() => assertManifestTarget(
      { hostname: 'alice.cadrora.com', instance: 'alice' },
      { hostname: 'alice.cadrora.com', instance: 'alice' },
    )).not.toThrow();
  });

  it('pins the Atelier Giulia profile to its own instance and exact hostname', () => {
    const target = { instance: 'atelier-giulia', hostname: 'ateliergiulia.com' };
    const profile = { id: 'atelier-giulia', deployment: target };
    expect(() => assertSiteTarget(profile, target)).not.toThrow();
    expect(() => assertSiteTarget(profile, { ...target, hostname: 'cadrora.com' })).toThrow('only');
    expect(() => assertSiteTarget({ id: 'cadrora' }, target, false, [profile])).toThrow('reserved');
    expect(() => assertSiteTarget(profile, target, true)).toThrow('must never be seeded');
  });

  it('accepts the neutral studio profile on any non-reserved hostname despite its seed SQL', () => {
    const studio = loadSiteProfile('studio');
    const atelier = loadSiteProfile('atelier-giulia');
    expect(() => assertSiteTarget(studio, { instance: 'alice', hostname: 'alice.example.com' }, false, [studio, atelier])).not.toThrow();
    expect(() => assertSiteTarget(studio, { instance: 'atelier-giulia', hostname: 'ateliergiulia.com' }, false, [studio, atelier])).toThrow('reserved');
    expect(() => assertSiteTarget(studio, { instance: 'alice', hostname: 'ATELIERGIULIA.COM' }, false, [studio, atelier])).toThrow('Hostname');
    const mixed = { ...atelier, deployment: { ...atelier.deployment, hostname: 'AtelierGiulia.COM' } };
    expect(() => assertSiteTarget(studio, { instance: 'alice', hostname: 'ateliergiulia.com' }, false, [studio, mixed])).toThrow('reserved');
    expect(() => assertSiteTarget({ id: 'partial', deployment: { instance: 'partial' } }, { instance: 'partial', hostname: 'example.com' })).toThrow('both');
  });
});
