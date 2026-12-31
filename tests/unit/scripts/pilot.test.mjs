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

  it('separates interrupted or partial recall, demo and delivery observations without scoring missing answers as no', () => {
    const rows = observations();
    Object.assign(rows[1], { site: '', gallery: '', host: '' });
    expect(model.complete(rows[1])).toBe(true);
    expect(model.restore({ format: model.format, rows })).toEqual(rows);
    expect(model.count(rows)).toMatchObject({ completed: 5, exposures: 4, demos: 5, verified: 5, recall: 4,
      guide: 5, comprehension: 'pending', autonomy: 'met', median: 90, waiting: 42 });
    rows[1].site = 'no';
    expect(model.complete(rows[1])).toBe(false);
    rows[2].guide = '';
    expect(model.count(rows)).toMatchObject({ completed: 5, exposures: 4, demos: 4, guide: 4, autonomy: 'met' });
    Object.assign(rows[1], { gallery: 'no', host: 'no' });
    rows[3].active = '';
    expect(model.count(rows)).toMatchObject({ completed: 4, verified: 4, exposures: 5, recall: 4,
      comprehension: 'met', autonomy: 'pending', median: null });
    Object.assign(rows[3], { privacyStop: 'yes', verified: 'no', host: '' });
    expect(model.count(rows)).toMatchObject({ privacyStops: 1, comprehension: 'pending', autonomy: 'review' });
    rows[2].consent = '';
    expect(model.count(rows)).toMatchObject({ completed: 3, exposures: 3, demos: 4 });
  });

  it('keeps later help separate and never counts an unverified setup or an early stop', () => {
    const rows = observations();
    rows[0].help = 'technical';
    rows[1].followupHelp = 'technical';
    rows[2].followupHelp = 'clarification';
    rows[3].followupHelp = 'unobserved';
    rows[3].stoppedAt = 'choices';
    expect(model.count(rows)).toMatchObject({
      verified: 4, helped: 1, helpedAfter: 1, cycles: 2, autonomy: 'met',
    });
    for (const stage of ['auth', 'settings', 'upload', 'publish', 'link', 'unlock', 'other']) {
      rows[3].stoppedAt = stage;
      expect(model.count(rows)).toMatchObject({ verified: 3, cycles: 2, autonomy: 'review' });
    }
    for (const stage of ['choices', 'addition', 'withdrawal']) {
      rows[3].stoppedAt = stage;
      expect(model.count(rows)).toMatchObject({ verified: 4, cycles: 2, autonomy: 'met' });
    }
    rows[3].stoppedAt = 'none';
    expect(model.count(rows)).toMatchObject({ verified: 4, cycles: 2 });
    for (const configured of ['no', 'unobserved']) {
      rows[3].configured = configured;
      expect(model.count(rows)).toMatchObject({ verified: 3, autonomy: 'review' });
    }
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
      for (const key of ['followupHelp', 'privacyStop', 'configured', 'ownerChoices', 'fourth', 'withdrawn', 'requests', 'mismatches', 'stoppedAt']) {
        delete row[key];
      }
    }
    const study = model.restore({ format: 'cadrora-pilot-1', rows });
    expect(study[0]).toMatchObject({ site: 'yes', verified: 'yes', privacyStop: '', stoppedAt: '' });
    expect(model.count(study)).toMatchObject({ completed: 0, autonomy: 'pending' });
    expect(model.restore({ format: model.format, rows: study })).toEqual(study);
    rows[0].extra = 'hidden field';
    expect(model.restore({ format: 'cadrora-pilot-1', rows })).toBeNull();
  });

  it('retains a v2 observation and privacy stop across v3 saves without guessing when help was given', () => {
    const rows = observations();
    for (const row of rows) delete row.followupHelp;
    rows[0].help = 'technical';
    rows[1].help = 'clarification';
    rows[2].help = '';
    rows[3].privacyStop = 'yes';
    rows[3].verified = 'no';
    const original = structuredClone(rows);
    const study = model.restore({ format: 'cadrora-pilot-2', rows });
    expect(rows).toEqual(original);
    expect(model.format).toBe('cadrora-pilot-3');
    for (const [index, { help, ...record }] of original.entries()) {
      expect(study[index]).toEqual({ ...record, help: '', followupHelp: '', ...(help ? { previousHelp: help } : {}) });
    }
    expect(model.count(study)).toMatchObject({ completed: 0, verified: 0, privacyStops: 1, autonomy: 'review' });
    study[0].help = 'none';
    study[0].followupHelp = 'technical';
    expect(model.restore({ format: model.format, rows: study })).toEqual(study);
    expect(model.count(study)).toMatchObject({ completed: 1, verified: 1, cycles: 0, autonomy: 'review' });
    study[0].previousHelp = 'private note';
    expect(model.accept(study)).toBe(false);
    rows[0].help = 'unknown';
    expect(model.restore({ format: 'cadrora-pilot-2', rows })).toBeNull();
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
    for (const text of Object.values(labels)) {
      for (const [, fields] of model.sectionsByName) {
        for (const [key, choices] of Object.entries(fields)) {
          expect(text[key]).toBeTruthy();
          if (typeof choices[0] === 'string') for (const choice of choices) expect(text.options[choice]).toBeTruthy();
        }
      }
      for (const key of Object.keys(text.metrics)) expect(model.count(model.blank())).toHaveProperty(key);
    }
    const html = await pilotDocument();
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/https?:\/\/|localStorage|sessionStorage|fetch\(/u);
  });
});
