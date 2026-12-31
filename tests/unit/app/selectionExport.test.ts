import { describe, expect, it } from 'vitest';
import { selectionExport } from '../../../src/app/selection/export';
import type { SharedSelection } from '../../../src/shared/schemas/selection';

const submission = (files: string[]): SharedSelection => ({
  photos: files.map((filename, id) => ({ revision: 1, id: 'photo-' + id, filename, note: 'Été n°' + id })),
  quota: files.length, revision: 12, eventRevision: 4, version: 2,
  submittedAt: '2026-12-22T20:45:00.000Z', reopenedAt: null,
});

describe('selection delivery', () => {
  it('keeps case, Unicode, file extensions, full stems, punctuation, order and the timestamp', () => {
    const board = submission(['Zoé.№2.JPG', 'École 09.jpeg', 'DSC_0001.png']);
    const output = selectionExport(board);
    expect(output.exact).toBe('Zoé.№2.JPG\r\nÉcole 09.jpeg\r\nDSC_0001.png\r\n');
    expect(output.search).toBe('Zoé.№2, École 09, DSC_0001');
    expect(output.ambiguous).toBe(false);
    expect(JSON.parse(output.receipt)).toMatchObject({
      photos: board.photos, submittedAt: board.submittedAt, version: 2, quota: 3,
    });
  });

  it.each([
    ['DSC_0001.jpg', 'dsc_0001.png'], ['photo.tif', 'photo.tif'], ['un, deux.jpg'], [' espace.jpeg'],
  ])('reports ambiguity in Lightroom without losing any names including %s', (...names) => {
    const output = selectionExport(submission(names));
    expect(output.ambiguous).toBe(true);
    expect(output.exact).toBe(names.join('\r\n') + '\r\n');
  });
});
