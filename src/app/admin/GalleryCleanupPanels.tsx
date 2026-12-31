import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import type { Event } from '../../shared/schemas';
import { IndexedDbImportJournal } from '../../browser/jobs/ImportJournal';
import { Button, ConfirmDialog, Input } from '../components';
import { useAdminAccess } from './AdminAccessContext';
import { abandonOriginalImports, deleteGallery, getOriginalsStatus, requestOriginalsCleanup } from './adminEventsApi';
import { formatMediaStorage } from './formatMediaStorage';

export function OriginalsCleanupPanel({ event }: { event: Event }) {
  const { i18n, t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [abandonOpen, setAbandonOpen] = useState(false);
  const [localError, setLocalError] = useState(false);
  const reconcile = async (ids?: string[]) => {
    if (readOnly || !ids?.length) return;
    try {
      const journal = await IndexedDbImportJournal.open();
      try {
        await journal.clearCancelled(event.id, ids, true);
      } finally {
        journal.close();
      }
      setLocalError(false);
    } catch {
      setLocalError(true);
    }
  };
  const status = useQuery({
    queryKey: ['admin-originals', event.id],
    queryFn: async () => {
      const result = await getOriginalsStatus(event.id);
      await reconcile(result.cancelledImportIds);
      return result;
    },
    refetchInterval: (query) => query.state.data?.cleanupState === 'pending' || query.state.data?.cleanupState === 'running' ? 5_000 : false,
  });
  const cleanup = useMutation({
    mutationFn: () => requestOriginalsCleanup(event.id),
    onSuccess: async () => {
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['admin-originals', event.id] });
    },
  });
  const abandon = useMutation({
    mutationFn: () => abandonOriginalImports(event.id),
    onSuccess: async (result) => {
      await reconcile(result.cancelledImportIds);
      queryClient.setQueryData(['admin-originals', event.id], result);
      setAbandonOpen(false);
    },
    onError: async () => {
      // Never repeat a destructive request automatically. A fresh read can
      // confirm the result after a lost acknowledgement, even after reload.
      const fresh = await status.refetch();
      if (fresh.isSuccess && fresh.data.activeImports === 0) setAbandonOpen(false);
    },
    onSettled: async () => {
      const keys = [['publication-summary', event.id],
        ['admin-event', event.id], ['admin-cover-photos', event.id], ['admin-events']];
      await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    },
  });
  const localWarning = localError ? <p role="alert">{t('admin.events.originalsLocalError')}</p> : null;
  if (event.allowDownloads && event.keepOriginals) return null;
  if (status.isPending) return null;
  if (status.isError) return <section className="admin-card admin-originals-warning"><p role="alert">{t('admin.events.originalsStatusError')}</p></section>;
  if (!status.data || (status.data.count === 0 && status.data.activeImports === 0)) return localWarning;
  const value = formatMediaStorage(status.data.bytes, i18n.language);
  const busy = status.data.cleanupState === 'pending' || status.data.cleanupState === 'running';
  return <section aria-labelledby="original-cleanup-title" className="admin-card admin-originals-warning">
    <h2 className="admin-card__title" id="original-cleanup-title">{t(status.data.count > 0 ? 'admin.events.originalsWarningTitle' : 'admin.events.originalsImportTitle')}</h2>
    {localWarning}
    {status.data.count > 0 ? <p>{t('admin.events.originalsWarningBody', { count: status.data.count, amount: value.amount, unit: t(`admin.settings.storageUnits.${value.unit}`) })}</p> : null}
    {busy ? <p role="status">{t('admin.events.originalsCleanupPending')}</p> : null}
    {status.data.activeImports > 0 ? <>
      <p>{t('admin.events.originalsImportsPending')}</p>
      <Button disabled={readOnly || busy} onClick={() => setAbandonOpen(true)} type="button" variant="secondary">{t('admin.events.originalsAbandonImports')}</Button>
    </> : null}
    {status.data.cleanupState === 'failed' ? <p role="alert">{t('admin.events.originalsCleanupFailed')}</p> : null}
    {status.data.count > 0 ? <Button disabled={readOnly || busy || status.data.activeImports > 0} onClick={() => setOpen(true)} type="button" variant="danger">{t('admin.events.originalsDelete')}</Button> : null}
    <ConfirmDialog
      cancelLabel={t('admin.events.originalsCancel')}
      closeLabel={t('admin.events.originalsCancel')}
      confirmLabel={t('admin.events.originalsDeleteConfirm')}
      isConfirming={cleanup.isPending}
      onCancel={() => { if (!cleanup.isPending) setOpen(false); }}
      onConfirm={() => cleanup.mutate()}
      open={open}
      title={t('admin.events.originalsDialogTitle')}
    >
      <p>{t('admin.events.originalsDialogBody')}</p>
      {cleanup.isError ? <p role="alert">{t('admin.events.originalsCleanupError')}</p> : null}
    </ConfirmDialog>
    <ConfirmDialog
      cancelLabel={t('admin.events.originalsCancel')}
      closeLabel={t('admin.events.originalsCancel')}
      confirmLabel={t('admin.events.originalsAbandonConfirm')}
      isConfirming={abandon.isPending}
      onCancel={() => { if (!abandon.isPending) setAbandonOpen(false); }}
      onConfirm={() => abandon.mutate()}
      open={abandonOpen}
      title={t('admin.events.originalsAbandonTitle')}
    >
      <p>{t('admin.events.originalsAbandonBody')}</p>
      {abandon.isError ? <p role="alert">{t('admin.events.originalsCleanupError')}</p> : null}
    </ConfirmDialog>
  </section>;
}

export function DeleteGalleryPanel({ event }: { event: Event }) {
  const { t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const deletion = useMutation({
    mutationFn: () => deleteGallery(event.id, confirmation),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-events'] });
      void navigate('/admin/galleries', { replace: true });
    },
  });
  const close = () => {
    if (deletion.isPending) return;
    setOpen(false);
    setConfirmation('');
  };
  return (
    <section aria-labelledby="delete-gallery-title" className="admin-card admin-danger-zone">
      <p className="admin-demo-intro__eyebrow">{t('admin.events.dangerEyebrow')}</p>
      <h2 className="admin-card__title" id="delete-gallery-title">{t('admin.events.deleteTitle')}</h2>
      <p className="admin-card__description">{t('admin.events.deleteDescription')}</p>
      {readOnly ? <p className="admin-card__description">{t('admin.demo.formPlayground')}</p> : null}
      <Button disabled={readOnly || Boolean(event.deletingAt)} onClick={() => setOpen(true)} type="button" variant="danger">
        {event.deletingAt ? t('admin.events.deletionPending') : t('admin.events.delete')}
      </Button>
      <ConfirmDialog
        cancelLabel={t('admin.events.deleteCancel')}
        closeLabel={t('admin.events.deleteCancel')}
        confirmDisabled={confirmation !== event.title}
        confirmLabel={deletion.isPending ? t('admin.events.deleting') : t('admin.events.deleteConfirm')}
        isConfirming={deletion.isPending}
        onCancel={close}
        onConfirm={() => deletion.mutate()}
        open={open}
        title={t('admin.events.deleteDialogTitle')}
      >
        <p>{t('admin.events.deleteDialogBody')}</p>
        <p><strong>{event.title}</strong></p>
        <Input
          autoComplete="off"
          {...(deletion.isError ? { error: t('admin.events.deleteError') } : {})}
          label={t('admin.events.deleteConfirmationLabel')}
          onChange={(changeEvent) => setConfirmation(changeEvent.target.value)}
          value={confirmation}
        />
      </ConfirmDialog>
    </section>
  );
}
