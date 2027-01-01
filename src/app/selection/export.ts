import type { SharedSelection } from '../../shared/schemas/selection';

/** Names stay in the order handed to the photographer. Do not normalise
 * accents, punctuation, case or duplicate names in the archival lists. */
export function selectionExport(board: SharedSelection) {
  const names = board.photos.map((photo) => photo.filename);
  const stems = names.map((name) => name.replace(/(?!^)\.[^.]+$/u, ''));
  const ambiguous = new Set(stems.map((stem) => stem.toLowerCase())).size !== names.length ||
    names.some((name) => /[,\r\n]/u.test(name) || name.trim() !== name);
  return {
    exact: names.join('\r\n') + '\r\n',
    receipt: JSON.stringify({ version: board.version, submittedAt: board.submittedAt, reopenedAt: board.reopenedAt,
      quota: board.quota, photos: board.photos }, null, 2) + '\n',
    search: stems.join(', '),
    ambiguous,
  };
}

export function saveSelection(contents: string, slug: string, version: number, kind: 'txt' | 'json') {
  const type = kind === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8';
  saveFile(new Blob([contents], { type }), slug + '-selection-v' + version + '.' + kind);
}

export function saveFile(blob: Blob, filename: string) {
  const download = document.createElement('a');
  const url = URL.createObjectURL(blob);
  download.href = url;
  download.download = filename;
  document.body.append(download);
  download.click();
  download.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
