import { describe, expect, it } from 'vitest';
import { previewIdentity } from '../../../src/server/http/previewIdentity';

const initial = { site_name: 'Cadrora', default_language: 'fr', updated_at: '2026-09-20T00:00:00.000Z' };
const local = { SITE_NAME: 'Moon Studio', SITE_DEFAULT_LANG: 'en', CADRORA_LOCAL_PREVIEW: 'true' } as CloudflareBindings;

describe('raw Worker preview', () => {
  it('reflects the compiled profile only for a local migration placeholder without a write', () => {
    const row = Object.freeze({ ...initial, contact_email: null });
    expect(previewIdentity(row, local)).toEqual({ ...row, site_name: local.SITE_NAME, default_language: 'en' });
    expect(row).toMatchObject(initial);
    expect(previewIdentity(null, local)).toBeNull();
    const published = { ...local };
    delete published.CADRORA_LOCAL_PREVIEW;
    expect(previewIdentity(initial, published)).toBe(initial);
  });

  it.each([{ site_name: 'Owner' }, { default_language: 'en' }, { updated_at: '2026-10-01T00:00:00.000Z' }])(
    'retains even a partial edit %j', (saved) => {
      const row = { ...initial, ...saved };
      expect(previewIdentity(row, local)).toBe(row);
    });
});
