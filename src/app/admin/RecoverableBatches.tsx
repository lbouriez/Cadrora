import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { RecoverableBatch } from '../../shared/schemas';
import { Button, ConfirmDialog } from '../components';

type Action = 'finish' | 'cancel';

function isReplacement(batch: RecoverableBatch) {
  return 'replacementPhotoId' in batch && batch.replacementPhotoId !== null;
}

interface Props {
  batches: RecoverableBatch[];
  busy: boolean;
  localAvailable: boolean;
  resolve: (batch: RecoverableBatch, action: Action) => Promise<void>;
}

/** An open server batch can outlive this device's local recovery files. */
export function RecoverableBatches({ batches, busy, localAvailable, resolve }: Props) {
  const { t, i18n } = useTranslation();
  const [choice, setChoice] = useState<{ batch: RecoverableBatch; action: Action }>();
  const describe = (batch: RecoverableBatch) => <div className="admin-import__batch">
    {'replacementPhotoId' in batch && batch.replacementPhotoId ?
      <strong>{t('adminImport.replacementBatch', { target: batch.replacementFilename ?? batch.replacementPhotoId })}</strong> : null}
    <p>{t(batch.declaredPhotos ? 'adminImport.batchProgress' : 'adminImport.emptyBatch', {
      date: new Date(batch.updatedAt).toLocaleString(i18n.language),
      file: batch.firstFilename, ready: batch.completedPhotos, total: batch.totalPhotos,
    })}</p>
    {'variantCount' in batch ? <p>{t('adminImport.batchReference', { id: batch.id, copies: batch.variantCount })}</p> : null}
  </div>;
  const finishing = choice?.action === 'finish';
  const empty = choice?.batch.declaredPhotos === 0;
  return <section className="admin-card">
    <h2 className="admin-card__title">{t('adminImport.openBatches')}</h2>
    <p>{t('adminImport.openBatchesHelp')}</p>
    {batches.map((batch) => <article key={batch.id}>
      {describe(batch)}
      {isReplacement(batch) ? <p>{t('adminImport.replacementHelp')}</p> : null}
      <div className="admin-import__actions">
        {!isReplacement(batch) && batch.declaredPhotos > 0 && batch.declaredPhotos === batch.completedPhotos && batch.totalPhotos > batch.declaredPhotos ?
          <Button disabled={busy} onClick={() => setChoice({ batch, action: 'finish' })}>
            {t('adminImport.closeBatch', { ready: batch.completedPhotos })}
          </Button> : null}
        <Button variant="danger" disabled={busy} onClick={() => setChoice({ batch, action: 'cancel' })}>
          {t('adminImport.cancelBatch')}
        </Button>
      </div>
    </article>)}
    {choice ? <ConfirmDialog open title={t(finishing ? 'adminImport.closeTitle' : 'adminImport.cancelBatch')}
      isConfirming={busy} confirmVariant={finishing ? 'primary' : 'danger'}
      confirmLabel={t(finishing ? 'adminImport.confirmClose' : empty ? 'adminImport.confirmEmpty' : 'adminImport.confirmCancel')}
      closeLabel={t('adminImport.goBack')} cancelLabel={t('adminImport.goBack')}
      onConfirm={() => void resolve(choice.batch, choice.action).finally(() => setChoice(undefined))}
      onCancel={() => { if (!busy) setChoice(undefined); }}>
      {describe(choice.batch)}
      <p>{t(finishing ? 'adminImport.closeWarning' : empty ? 'adminImport.emptyWarning'
        : isReplacement(choice.batch) ? 'adminImport.cancelReplacement' : 'adminImport.cancelWarning', {
        remaining: choice.batch.totalPhotos - choice.batch.declaredPhotos, declared: choice.batch.declaredPhotos,
      })}</p>
      {!finishing ? <p>{t(localAvailable ? 'adminImport.cancelLocalWarning' : 'adminImport.journalUnavailable')}</p> : null}
    </ConfirmDialog> : null}
  </section>;
}
