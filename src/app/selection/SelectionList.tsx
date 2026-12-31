import type { SelectionPhoto } from '../../shared/schemas/selection';

/** Read-only filenames and saved notes in submission order. */
export function SelectionList({ photos }: { photos: SelectionPhoto[] }) {
  return <ul className="selection-board__list">{photos.map((photo) => <li key={photo.id}>
    <strong>{photo.filename}</strong>{photo.note ? <p>{photo.note}</p> : null}
  </li>)}</ul>;
}
