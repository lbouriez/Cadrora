import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_SELECTION_NOTE, type SharedSelection } from '../../shared/schemas/selection';
import { Button, ConfirmDialog, ProgressivePhoto, Textarea } from '../components';
import { selectionFence, type SelectionControls } from './api';
import { SelectionList } from './SelectionList';
import { SelectionStatus } from './SelectionStatus';

interface Props {
  controls: SelectionControls;
  galleryId: string;
}

function Review({ controls, galleryId, board }: Props & { board: SharedSelection }) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const [notes, setNotes] = useState<Record<string, { base: string; draft: string }>>({});
  // A grid toggle or a refresh can remove a photo outside this form. Discard
  // only its draft so a later choice starts clean without losing other edits.
  const selected = new Set(board.photos.map(photo => photo.id));
  const drafts = Object.entries(notes);
  if (drafts.some(([id]) => !selected.has(id))) {
    setNotes(Object.fromEntries(drafts.filter(([id]) => selected.has(id))));
  }
  const annotated = board.photos.filter(photo => photo.note);
  const locked = !!board.submittedAt;
  const pending = !locked && board.photos.some((photo) => notes[photo.id] && notes[photo.id]?.draft !== photo.note);
  const incomplete = board.capacity !== undefined && board.quota !== null && board.quota > board.capacity;
  const full = !incomplete && board.photos.length === board.quota;
  const disabled = controls.busy || controls.conflict;
  const discard = (id: string) => setNotes((previous) => {
    const next = { ...previous };
    delete next[id];
    return next;
  });
  const fence = selectionFence(board);
  return <>
    <SelectionStatus board={board} />
    {!locked && incomplete ? <p role="status" className="selection-board__notice">
      {t('selection.published', { count: board.capacity })} {t('selection.incomplete')}
    </p> : null}
    {locked ? <p>{t('selection.frozen')}</p> : null}
    {board.photos.length > 0 ? <details className="selection-board__details">
      <summary>{t(locked ? 'selection.list' : 'selection.review')}</summary>
      <p>{t('selection.privacy')}</p>
      <ul className="selection-board__list">
        {board.photos.map((photo) => {
          const local = notes[photo.id];
          const value = local?.draft ?? photo.note;
          const dirty = value !== photo.note;
          const changedElsewhere = dirty && local?.base !== photo.note;
          return <li className="selection-board__item" key={photo.id}>
            {!locked ? <ProgressivePhoto
              alt="" className="selection-board__preview" lazyPreview sizes="80px"
              src={`/media/${encodeURIComponent(galleryId)}/${encodeURIComponent(photo.id)}/${photo.revision}/thumb`}
            /> : null}
            <div className="selection-board__body">
              {locked ? <><strong>{photo.filename}</strong>{photo.note ? <p>{photo.note}</p> : null}</> :
                <Textarea rows={2} disabled={disabled} maxLength={MAX_SELECTION_NOTE} value={value}
                  label={t('selection.addNote', { filename: photo.filename })}
                  onChange={(event) => {
                    const draft = event.target.value;
                    if (draft === photo.note) discard(photo.id);
                    else setNotes({ ...notes, [photo.id]: { base: local?.base ?? photo.note, draft } });
                  }} />}
              {!locked && changedElsewhere ? <div className="selection-board__conflict" role="alert">
                <strong>{t('selection.noteChanged')}</strong>
                <p>{photo.note || t('selection.noteCleared')}</p>
              </div> : null}
              {!locked ? <div className="selection-board__actions">
                {dirty ? <>
                  <Button disabled={disabled} onClick={() => controls.change({
                    ...fence, action: 'note', note: value, photoId: photo.id,
                  }, { onSuccess: () => discard(photo.id) })}>{t(changedElsewhere ? 'selection.replaceNote' : 'selection.saveNote')}</Button>
                  <Button disabled={disabled} variant="secondary" onClick={() => discard(photo.id)}>{t(changedElsewhere ? 'selection.keepReceived' : 'selection.cancel')}</Button>
                </> : null}
                <Button disabled={disabled || dirty} variant="secondary" onClick={() => controls.change({
                  ...fence, action: 'choose', selected: false, photoId: photo.id,
                })}>{t('selection.undo', { filename: photo.filename })}</Button>
              </div> : null}
            </div>
          </li>;
        })}
      </ul>
    </details> : null}
    {pending ? <p role="status">{t('selection.unsaved')}</p> : null}
    {!locked && full ? <p>{t('selection.full')}</p> : null}
    {!locked ? <div className="selection-board__actions">
      <Button className="selection-board__submit" disabled={disabled || !full || pending}
        onClick={() => setConfirm(true)}>{t('selection.submit')}</Button>
    </div> : null}
    <ConfirmDialog open={confirm} title={t('selection.verify', { count: board.photos.length })}
      cancelLabel={t('selection.cancel')} closeLabel={t('selection.cancel')} confirmVariant="primary"
      confirmLabel={t('selection.submit')} isConfirming={controls.busy}
      confirmDisabled={disabled || locked || !full || pending}
      onCancel={() => setConfirm(false)}
      onConfirm={() => controls.change({ action: 'submit', ...fence }, { onSettled: () => setConfirm(false) })}>
      <p>{t('selection.verifyHelp')}</p>
      {annotated.length ? <>
        <strong>{t('selection.verifyNotes')}</strong>
        <SelectionList photos={annotated} />
      </> : <p>{t('selection.noNotes')}</p>}
    </ConfirmDialog>
  </>;
}

export function GuestSelection({ controls, galleryId }: Props) {
  const { t } = useTranslation();
  return <section aria-labelledby="client-selection" className="selection-board selection-board--guest">
    <div className="selection-board__heading">
      <h2 id="client-selection">{t('selection.title')}</h2>
      <Button disabled={controls.busy} onClick={controls.refresh} variant="secondary">{t('selection.refresh')}</Button>
    </div>
    <p>{t('selection.help')}</p>
    {controls.failed ? <p role="alert">{t(controls.conflict ? 'selection.conflict' : 'selection.error')}</p> : null}
    {controls.board ? <Review key={galleryId + ':' + controls.board.version} controls={controls} galleryId={galleryId} board={controls.board} />
      : !controls.failed ? <p role="status">{t('selection.loading')}</p> : null}
  </section>;
}
