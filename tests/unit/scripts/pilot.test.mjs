import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { SERVICE_VARIANT_WIDTHS } from '../../../src/shared/constants/index.ts';
import { pilotPhoto } from '../../../scripts/pilot/photos.mjs';
import { pilotModel } from '../../../scripts/pilot/metrics.mjs';
import { pilotDocument } from '../../../scripts/pilot/build.mjs';

const model = pilotModel();
function observations() {
  return model.blank().map((row, i) => {
    for (const [, fields] of model.sectionsByName) {
      for (const [key, choice] of Object.entries(fields)) row[key] = String(choice[0]);
    }
    row.active = String([25, 120, 48, 100, 90][i]);
    row.waiting = String([100, 15, 42, 60, 23][i]);
    return row;
  });
}

it('provides an actual kit photo wide enough for the owner homepage uploader', async () => {
  const cover = await sharp(await pilotPhoto(0)).metadata();
  expect(cover.format).toBe('jpeg');
  expect(cover.width).toBeGreaterThanOrEqual(SERVICE_VARIANT_WIDTHS.large);
  expect(cover.width / cover.height).toBe(1.5);
});

describe('independent studio pilot scoring', () => {
  it('starts blank and cannot classify a partial study', () => {
    expect(model.count(model.blank())).toMatchObject({ completed: 0, autonomy: 'pending', median: null });
    const rows = observations();
    rows[0].consent = '';
    expect(model.count(rows)).toMatchObject({ completed: 4, verified: 4, autonomy: 'pending' });
  });

  it('scores comprehension, guide use and unaided verification separately, including stops', () => {
    const rows = observations();
    rows[1].help = 'technical';
    rows[2].help = 'clarification';
    rows[3].host = 'no';
    rows[4].guide = 'no';
    expect(model.count(rows)).toMatchObject({ completed: 5, guide: 4, verified: 4, helped: 1, median: 90,
      waiting: 42, recall: 4, comprehension: 'met', autonomy: 'met' });
    rows[4].verified = 'no';
    expect(model.count(rows)).toMatchObject({ verified: 3, comprehension: 'met', autonomy: 'review' });
    rows[0].gallery = 'no';
    expect(model.count(rows)).toMatchObject({ recall: 3, comprehension: 'review' });
  });

  it('stops on any disclosure even if the link is later fixed and four others deliver', () => {
    const rows = observations();
    rows[1].privacyStop = 'yes';
    expect(model.accept(rows)).toBe(false);
    expect(model.count(rows)).toMatchObject({ verified: 4, cycles: 4, privacyStops: 1, autonomy: 'review', comprehension: 'met' });
    rows[1].verified = 'no';
    rows[1].stoppedAt = 'publish';
    rows[1].withdrawn = 'unobserved';
    rows[1].requests = '2';
    rows[1].mismatches = '1';
    expect(model.accept(rows)).toBe(true);
    expect(model.count(rows)).toMatchObject({ completed: 5, verified: 4, requests: 2, mismatches: 1, autonomy: 'review' });
    rows[1].active = '';
    expect(model.count(rows)).toMatchObject({ completed: 4, privacyStops: 1, autonomy: 'review' });
  });

  it('reopens previous results without inventing privacy answers or counting an incomplete study', () => {
    const rows = observations();
    for (const row of rows) {
      for (const key of ['privacyStop', 'configured', 'ownerChoices', 'fourth', 'withdrawn', 'requests', 'mismatches', 'stoppedAt']) {
        delete row[key];
      }
    }
    const study = model.restore({ format: 'cadrora-pilot-1', rows });
    expect(study[0]).toMatchObject({ site: 'yes', verified: 'yes', privacyStop: '', stoppedAt: '' });
    expect(model.count(study)).toMatchObject({ completed: 0, autonomy: 'pending' });
    expect(model.restore({ format: 'cadrora-pilot-2', rows: study })).toEqual(study);
    rows[0].extra = 'hidden field';
    expect(model.restore({ format: 'cadrora-pilot-1', rows })).toBeNull();
  });

  it('rejects identities and impossible times instead of loading extra fields', () => {
    const rows = observations();
    expect(model.accept(rows)).toBe(true);
    expect(model.accept(rows.slice(1))).toBe(false);
    rows[0].waiting = '-1';
    expect(model.accept(rows)).toBe(false);
    rows[0].waiting = '20';
    rows[0].name = 'unexpected';
    expect(model.accept(rows)).toBe(false);
  });

  it('ships a self-contained bilingual document with no external account or tracking', async () => {
    const labels = JSON.parse(readFileSync('scripts/pilot/labels.json', 'utf8'));
    for (const packageName of ['metrics', 'options']) {
      expect(Object.keys(labels.fr[packageName])).toEqual(Object.keys(labels.en[packageName]));
    }
    expect(Object.keys(labels.fr)).toEqual(Object.keys(labels.en));
    const html = await pilotDocument();
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/https?:\/\/|localStorage|sessionStorage|fetch\(/u);
  });
});
