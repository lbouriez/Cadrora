import { describe, expect, it } from 'vitest';

import { staticAssetHeaders } from '../../../scripts/build/cacheAssets.mjs';

describe('Cloudflare direct static asset caching', () => {
  const template = '/*\n  X-Content-Type-Options: nosniff\n';
  const policy = '\n  Cache-Control: public, max-age=31536000, immutable';
  it('preserves global rules and emits only sorted exact hashed asset paths', () => {
    expect(staticAssetHeaders(template, [
      'plain.js', 'malformed-1234567.js', 'index-aB12_4-d.js.map', 'x-12345678.html', 'unversioned.css',
      'ort.simd-YQBlEfD1.wasm', 'index-aB12_4-d.js', 'unsafe*/foo-12345678.js', 'admin-sW12d4_d.css',
    ])).toBe(template + '\n/assets/admin-sW12d4_d.css' + policy + '\n\n/assets/index-aB12_4-d.js' + policy
      + '\n\n/assets/ort.simd-YQBlEfD1.wasm' + policy + '\n');
  });
  it('counts existing rules towards the Cloudflare limit before writing', () => {
    const files = Array.from({ length: 99 }, (_, index) => 'app' + index + '-12345678.js');
    expect(staticAssetHeaders(template, files)).toContain('/assets/app98-12345678.js');
    expect(() => staticAssetHeaders(template, [...files, 'extra-12345678.css'])).toThrow('100-rule limit');
  });
});
