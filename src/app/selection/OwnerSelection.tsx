import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_SELECTION, type SharedSelection } from '../../shared/schemas/selection';
import type { Event } from '../../shared/schemas';
import { Button, ConfirmDialog, Input, Select } from '../components';
import { selectionFence, useSelection, useSelectionHistory } from './api';
import { saveSelection, selectionExport } from './export';
import { SelectionStatus } from './SelectionStatus';

function Delivery({ board, slug }: { board: SharedSelection; slug: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<boolean | null>(null);
  const data = selectionExport(board);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.search);
      setCopied(true);
    } catch { setCopied(false); }
  };
  return <div className="selection-board__body">
    <SelectionStatus board={board} />
    {board.submittedAt ? <>
      <div className="selection-board__actions">
        <Button onClick={() => void copy()}>{t('selection.copy')}</Button>
        <Button variant="secondary" onClick={() => saveSelection(data.exact, slug, board.version, 'txt')}>
          {t('selection.export')}
        </Button>
        <Button variant="secondary" onClick={() => saveSelection(data.receipt, slug, board.version, 'json')}>
          {t('selection.receipt')}
        </Button>
      </div>
      <p>{t('selection.lightroom')}</p>
      {copied !== null ? <p role="status">{t(copied ? 'selection.copied' : 'selection.copyError')}</p> : null}
      {data.ambiguous ? <p role="status">{t('selection.ambiguous')}</p> : null}
    </> : null}
    {board.photos.length > 0 ? <details className="selection-board__details">
      <summary>{t('selection.list')}</summary>
      <ul className="selection-board__list">{board.photos.map((photo) => <li key={photo.id}>
        <strong>{photo.filename}</strong>{photo.note ? <p>{photo.note}</p> : null}
      </li>)}</ul>
    </details> : null}
  </div>;
}

export function OwnerSelection({ event }: { event: Event }) {
  const { t } = useTranslation();
  const controls = useSelection('admin', event.id);
  const [confirm, setConfirm] = useState(false);
  const [version, setVersion] = useState<number | null>(null);
  const history = useSelectionHistory(event.id, version);
  const board = controls.board;
  const display = version === null ? board : history.data;
  const locked = !!board?.submittedAt;
  const disabled = controls.busy || controls.conflict;
  return <section className="selection-board" aria-labelledby="selection-owner">
    <div className="selection-board__heading">
      <h2 id="selection-owner" className="admin-card__title">{t('selection.ownerTitle')}</h2>
      <Button variant="secondary" disabled={controls.busy} onClick={() => {
        setVersion(null);
        controls.refresh();
      }}>{t('selection.refresh')}</Button>
    </div>
    {!event.retouchSelectionEnabled ? <p>{t('selection.closed')}</p> : !board?.quota ? <p>{t('selection.ownerHelp')}</p> : null}
    {controls.failed || history.isError ? <p role="alert">{t(controls.conflict ? 'selection.conflict' : 'selection.error')}</p> : null}
    {board ? <>
      {board.version > 0 ? <Select label={t('selection.versions')} value={version ?? ''}
        onChange={(e) => setVersion(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{t('selection.current')}</option>
        {Array.from({ length: board.version }, (_, index) => board.version - index).map((id) =>
          <option key={id} value={id}>{t('selection.version', { version: id })}</option>)}
      </Select> : null}
      {version === null && !locked && event.retouchSelectionEnabled ? <form
        key={board.quota ?? 'default'} className="selection-board__actions" onSubmit={(e) => {
          e.preventDefault();
          const quota = Number(new FormData(e.currentTarget).get('quota'));
          controls.change({ action: 'configure', ...selectionFence(board), quota });
        }}>
        <Input type="number" name="quota" disabled={disabled} min={Math.max(1, board.photos.length)}
          max={MAX_SELECTION} defaultValue={board.quota ?? 12} required
          label={t('selection.quota')} hint={t('selection.quotaHint', { max: MAX_SELECTION })} />
        <Button type="submit" disabled={disabled}>{t('selection.configure')}</Button>
        {board.quota ? <Button variant="secondary" disabled={disabled} onClick={() =>
          controls.change({ action: 'configure', ...selectionFence(board), quota: null })}>
          {t('selection.disable')}
        </Button> : null}
      </form> : null}
      {display?.quota ? <Delivery key={version ?? 'current'} board={display} slug={event.slug} /> : null}
      {version !== null && history.isPending ? <p role="status">{t('selection.loading')}</p> : null}
      {locked && version === null ? <div>
        <Button disabled={disabled} variant="secondary" onClick={() => setConfirm(true)}>{t('selection.reopen')}</Button>
        <ConfirmDialog open={confirm} title={t('selection.reopen')} cancelLabel={t('selection.cancel')}
          closeLabel={t('selection.cancel')} confirmLabel={t('selection.reopen')} confirmVariant="primary"
          isConfirming={controls.busy} confirmDisabled={disabled} onCancel={() => setConfirm(false)}
          onConfirm={() => controls.change({ action: 'reopen', ...selectionFence(board) },
            { onSettled: () => setConfirm(false) })}>
          <p>{t('selection.reopenHelp')}</p>
        </ConfirmDialog>
      </div> : null}
    </> : !controls.failed ? <p role="status">{t('selection.loading')}</p> : null}
  </section>;
}
