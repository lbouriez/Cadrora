import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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
