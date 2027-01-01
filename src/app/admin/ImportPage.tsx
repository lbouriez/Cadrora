import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { i18n } from '../i18n';
import { LightroomImport } from './LightroomImport';
import { LocalImportCleanup } from './LocalImportCleanup';
import { RecoverableBatches } from './RecoverableBatches';
import { Button, Dropzone, ProgressBar } from '../components';
import {
  FetchImportApi,
  ImportJournalWriteError,
  ImportPipeline,
  ImportRequestError,
  IndexedDbImportJournal,
  recoverPendingPhotos,
  type ImportJournalJob,
  type ImportPipelineSnapshot,
  type RejectedImportFile,
} from '../../browser/jobs';
import type { PublicationSummary, RecoverableBatch, RecoverablePhoto } from '../../shared/schemas';
import { replaceFavoritePhoto } from './adminEventsApi';

export interface ImportPageProps {
  eventId: string;
  onActivityChange?: (active: boolean) => void;
  onChunkDeclared?: () => void;
  galleryTitle: string;
  summary?: PublicationSummary | undefined;
  keepOriginals: boolean;
  faceSearchEnabled?: boolean;
  timezone: string;
  replacementPhotoId?: string;
}

const INITIAL_SNAPSHOT: ImportPipelineSnapshot = {
  completedPhotos: 0,
  failedPhotos: 0,
  state: 'idle',
  totalPhotos: 0,
};

/** Admin import screen; mount from the PA admin route at `/admin/galleries/:eventId/import`. */
export function ImportPage({ eventId, onActivityChange, onChunkDeclared, galleryTitle, summary, keepOriginals, faceSearchEnabled = false, timezone, replacementPhotoId }: ImportPageProps) {
  const { t } = useTranslation();
  const pipeline = useRef<ImportPipeline | undefined>(undefined);
  // undefined while opening, null if this device cannot use IndexedDB.
  // Server recovery remains available even on a device without local storage.
  const [localJournal, setLocalJournal] = useState<IndexedDbImportJournal | null>();
  const api = useRef<FetchImportApi | undefined>(undefined);
  const [snapshot, setSnapshot] = useState<ImportPipelineSnapshot>(INITIAL_SNAPSHOT);
  const [rejected, setRejected] = useState<RejectedImportFile[]>([]);
  const [resumableJob, setResumableJob] = useState<ImportJournalJob>();
  const [recoverable, setRecoverable] = useState<RecoverablePhoto[]>([]);
  const [batches, setBatches] = useState<RecoverableBatch[]>();
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<string | { completed: number; total: number }>();
  const [setupError, setSetupError] = useState<string>();
  const [replacementDone, setReplacementDone] = useState(false);
  const [replacementError, setReplacementError] = useState(false);
  const [replacementBusy, setReplacementBusy] = useState(false);
  const replacementAttempted = useRef<string | null>(null);

  const isRunning = snapshot.state === 'preparing' || snapshot.state === 'processing';
  const active = isRunning || snapshot.state === 'cancelling' || recoveryBusy || replacementBusy;
  useEffect(() => { onActivityChange?.(active); }, [active, onActivityChange]);

  useEffect(() => {
    let mounted = true;
    const importApi = new FetchImportApi();
    api.current = importApi;
    void importApi.getRecovery(eventId)
      .then((data) => {
        if (!mounted) return;
        setRecoverable(data.photos);
        setBatches(data.batches ?? []);
      })
      .catch(() => { if (mounted) setSetupError(i18n.t('adminImport.refreshFailed')); });
    void IndexedDbImportJournal.open()
      .then(async (journal) => {
        if (!mounted) return;
        pipeline.current = new ImportPipeline({
          api: importApi,
          journal,
          onChange: (state) => { if (mounted) setSnapshot(state); },
          onChunkDeclared: () => { if (mounted) onChunkDeclared?.(); },
        });
        const resumable = await journal.getResumable(eventId, replacementPhotoId);
        if (mounted) {
          setLocalJournal(journal);
          setResumableJob(resumable);
        }
      })
      .catch(() => { if (mounted) setLocalJournal(null); });
    return () => {
      mounted = false;
    };
  }, [eventId, onChunkDeclared, replacementPhotoId]);

  const finishReplacement = useCallback((id: string) => {
    if (!replacementPhotoId) return;
    replacementAttempted.current = id;
    setReplacementError(false);
    setReplacementBusy(true);
    void replaceFavoritePhoto(eventId, replacementPhotoId, id)
      .then(() => setReplacementDone(true))
      .catch(() => setReplacementError(true))
      .finally(() => setReplacementBusy(false));
  }, [eventId, replacementPhotoId]);

  useEffect(() => {
    if (snapshot.state === 'completed' && snapshot.importId && replacementAttempted.current !== snapshot.importId) {
      finishReplacement(snapshot.importId);
    }
  }, [finishReplacement, snapshot.importId, snapshot.state]);

  const start = (files: File[]) => {
    if (!pipeline.current) return;
    if (replacementPhotoId && files.length !== 1) {
      setSetupError(t('adminImport.replacementSinglePhoto'));
      return;
    }
    setSetupError(undefined);
    setRejected([]);
    void pipeline.current
      .start(eventId, files, timezone, keepOriginals, replacementPhotoId)
      .then((result) => {
        setRejected(result.rejected);
        setResumableJob(undefined);
      })
      .catch((error: unknown) => {
        setSetupError(t(importErrorKey(error)));
      });
  };

  const resume = () => {
    const importId = snapshot.importId ?? resumableJob?.id;
    if (!pipeline.current || !importId) return;
    setSetupError(undefined);
    void pipeline.current.resume(importId).then(() => setResumableJob(undefined)).catch((error: unknown) => setSetupError(t(importErrorKey(error))));
  };

  const refreshRecovery = async () => {
    if (!api.current) return;
    const data = await api.current.getRecovery(eventId);
    setRecoverable(data.photos);
    setBatches(data.batches ?? []);
  };

  const resolveBatch = async (batch: RecoverableBatch, action: 'finish' | 'cancel') => {
    if (!api.current || recoveryBusy) return;
    setSetupError(undefined);
    setRecoveryStatus(undefined);
    setRecoveryBusy(true);
    try {
      const result = await api.current.resolveBatch(batch, action);
      setRecoveryStatus(t(action === 'finish' ? 'adminImport.batchClosed'
        : batch.declaredPhotos ? 'adminImport.batchCancelled' : 'adminImport.emptyCancelled'));
      if (action === 'cancel' && localJournal) {
        await localJournal.clearCancelled(eventId, [result.id]).catch(() => setSetupError(t('adminImport.localCleanupFailed')));
      }
    } catch (error) {
      setSetupError(t(error instanceof ImportRequestError && error.code === 'IMPORT_CHANGED'
        ? 'adminImport.batchChanged' : 'adminImport.batchFailed'));
    } finally {
      await refreshRecovery().catch(() => setSetupError(t('adminImport.refreshFailed')));
      setRecoveryBusy(false);
    }
  };

  const recover = (files: File[]) => {
    if (!api.current || recoveryBusy) return;
    setSetupError(undefined);
    setRecoveryStatus({ completed: 0, total: recoverable.length });
    setRecoveryBusy(true);
    void recoverPendingPhotos(api.current, eventId, files, {
      onProgress: (completed, total) => setRecoveryStatus({ completed, total }),
    }).then((result) => {
      setRecoverable(result.remaining);
      setRecoveryStatus(t(result.remaining.length === 0 ? 'adminImport.recoveryComplete' :
        result.recovered === 0 ? 'adminImport.recoveryNoMatch' : 'adminImport.recoveryPartial', {
        count: result.remaining.length,
      }));
    }).catch((error: unknown) => {
      setRecoveryStatus(undefined);
      setSetupError(t(error instanceof ImportRequestError ? importErrorKey(error) : 'adminImport.recoveryFailed'));
    }).finally(async () => {
      await refreshRecovery().catch(() => setSetupError(t('adminImport.refreshFailed')));
      setRecoveryBusy(false);
    });
  };

  const canPause = snapshot.state === 'processing';
  const canUseSavedJob = snapshot.state === 'idle' && Boolean(resumableJob);
  const canResume = snapshot.state === 'paused' || snapshot.state === 'failed' || canUseSavedJob;
  const canCancel = isRunning || canResume;
  const recoveryMode = !replacementPhotoId && !resumableJob && snapshot.state === 'idle' && recoverable.length > 0;
  const openBatches = (batches ?? []).filter((batch) => batch.id !== snapshot.importId
    && (!replacementPhotoId || ('replacementPhotoId' in batch && batch.replacementPhotoId === replacementPhotoId)));
  const replacementPending = Boolean(replacementPhotoId && (!batches || openBatches.length));
  const recoveryNeedsFiles = recoveryMode && recoverable.some((photo) => photo.missingVariants.length > 0);
  const completed = !replacementPhotoId && snapshot.state === 'completed' && snapshot.completedPhotos > 0;
  const draft = summary?.visibility === 'draft' && !summary.offlineAt;
  const progressText = `${snapshot.completedPhotos}/${snapshot.totalPhotos}`;

  return (
    <section aria-labelledby="import-title" className="admin-import">
      <h1 id="import-title">{replacementPhotoId ? t('adminImport.replacementTitle')
        : completed ? galleryTitle : t('adminImport.start', { gallery: galleryTitle })}</h1>
      {completed ? <div className="admin-import__complete">
        <p role="status">{t('adminImport.ready', { count: snapshot.completedPhotos })}{draft ? ' · ' + t('publication.state.draft') : ''}</p>
        {draft ? <a className="button button--primary" href="#publication-title">{t('adminImport.review')}</a> : null}
      </div> : null}
      {replacementPhotoId ? <p>{t('adminImport.replacementDescription')}</p> : null}
      {replacementPhotoId && faceSearchEnabled ? <p className="admin-card__description">{t('adminImport.replacementFaceWarning')}</p> : null}
      {localJournal === null ? <p role="alert">{t('adminImport.journalUnavailable')}</p>
        : <p className="admin-card__description">{t('adminImport.localNotice')}</p>}
      {canUseSavedJob && resumableJob && localJournal ? (
        <LocalImportCleanup journal={localJournal} job={resumableJob} key={resumableJob.id}
          onRefresh={async () => {
            setResumableJob(await localJournal.getResumable(eventId, replacementPhotoId));
            await refreshRecovery();
          }} />
      ) : null}
      {snapshot.state === 'cancelling' ? <p role="status">{t('adminImport.cancelling')}</p> : null}
      {snapshot.state === 'cancelled' ? <p role="status">{t('adminImport.cancelled')}</p> : null}
      {snapshot.state === 'completed' && faceSearchEnabled && !replacementPhotoId ? (
        <Link className="button button--secondary" to={`/admin/galleries/${encodeURIComponent(eventId)}#face-index`}>
          {t('adminImport.prepareSearch')}
        </Link>
      ) : null}
      {recoveryMode ? (
        <div className="admin-card admin-import__recovery">
          <h2 className="admin-card__title">{t('adminImport.recoveryTitle', { count: recoverable.length })}</h2>
          <p className="admin-card__description">{t('adminImport.recoveryDescription')}</p>
          <ul>{recoverable.map((photo) => <li key={photo.id}>{photo.filename}</li>)}</ul>
          {!recoveryNeedsFiles ? <Button disabled={recoveryBusy} onClick={() => recover([])}>{t('adminImport.recoveryFinalize')}</Button> : null}
        </div>
      ) : null}
      {!resumableJob && !isRunning && !canResume && localJournal !== undefined && openBatches.length > 0 ?
        <RecoverableBatches batches={openBatches} busy={active} localAvailable={!!localJournal} resolve={resolveBatch} /> : null}
      {recoveryStatus ? <p role="status">{typeof recoveryStatus === 'string'
        ? recoveryStatus : t('adminImport.recoveryProgress', recoveryStatus)}</p> : null}
      {!recoveryMode || recoveryNeedsFiles ? (
        <Dropzone
          accept="image/jpeg,image/png,image/webp"
          description={t(recoveryMode ? 'adminImport.recoveryDropzoneDescription' : keepOriginals ? 'adminImport.dropzoneOriginalDescription' : 'adminImport.dropzoneDescription')}
          disabled={recoveryMode ? recoveryBusy : !localJournal || active || canResume || replacementPending || replacementDone || replacementError}
          label={t(recoveryMode ? 'adminImport.recoveryDropzone' : replacementPhotoId ? 'adminImport.replacementDropzone' : completed ? 'adminImport.more' : 'adminImport.dropzoneLabel')}
          onFiles={recoveryMode ? recover : start}
        />
      ) : null}
      {!replacementPhotoId && !recoveryMode && localJournal && !active && !canResume
        ? <LightroomImport gallery={galleryTitle} keepOriginals={keepOriginals} key={eventId} onFiles={start} /> : null}
      {snapshot.state !== 'idle' ? (
        <div className="admin-import__progress">
          <ProgressBar label={t('adminImport.progress')} max={snapshot.totalPhotos} value={snapshot.completedPhotos} valueText={progressText} />
          <p>{progressText}</p>
          {snapshot.etaSeconds !== undefined ? <p>{t('adminImport.eta', { seconds: snapshot.etaSeconds })}</p> : null}
        </div>
      ) : null}
      <div className="admin-import__actions">
        {canPause ? <Button onClick={() => void pipeline.current?.pause().catch((error: unknown) => setSetupError(t(importErrorKey(error))))}>{t('adminImport.pause')}</Button> : null}
        {canResume ? <Button onClick={resume}>{t('adminImport.resume')}</Button> : null}
        {canCancel ? (
          <Button onClick={() => void pipeline.current?.cancel(canUseSavedJob ? resumableJob : undefined).then(() => { setResumableJob(undefined); setSetupError(undefined); }).catch((error: unknown) => {
            reportImportFailure('cancel', error);
            setSetupError(t('adminImport.cancelFailed'));
          })} variant="danger">
            {t('adminImport.cancel')}
          </Button>
        ) : null}
      </div>
      {setupError ? <p role="alert">{setupError}</p> : null}
      {replacementBusy ? <p role="status">{t('adminImport.replacementFinishing')}</p> : null}
      {replacementDone ? <p role="status">{t('adminImport.replacementDone')} <Link to={`/admin/galleries/${eventId}/selections`}>{t('adminImport.replacementBack')}</Link></p> : null}
      {replacementError && snapshot.importId ? <div><p role="alert">{t('adminImport.replacementError')}</p><Button onClick={() => { if (snapshot.importId) finishReplacement(snapshot.importId); }} variant="secondary">{t('adminImport.replacementRetry')}</Button></div> : null}
      {rejected.length > 0 ? (
        <ul>
          {rejected.map((item) => (
            <li key={`${item.file.name}-${item.file.lastModified}`}>
              {item.file.name}: {t(item.code === 'CORRUPT_IMAGE' ? 'adminImport.corruptFile' : item.code === 'DUPLICATE_IMAGE' ? 'adminImport.duplicateFile' : item.code === 'ORIGINAL_TOO_LARGE' ? 'adminImport.originalTooLarge' : 'adminImport.unsupportedFile')}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function importErrorKey(error: unknown): 'adminImport.browserFull' | 'adminImport.localSaveFailed' | 'adminImport.authExpired' | 'adminImport.galleryUnavailable' | 'adminImport.quota' | 'adminImport.storageQuota' | 'adminImport.d1DailyQuota' | 'adminImport.resourceLimit' | 'adminImport.duplicateConflict' | 'adminImport.failed' {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'adminImport.browserFull';
  if (error instanceof ImportJournalWriteError) return 'adminImport.localSaveFailed';
  if (!(error instanceof ImportRequestError)) return 'adminImport.failed';
  if (error.code === 'ADMIN_AUTH_REQUIRED') return 'adminImport.authExpired';
  if (error.code === 'EVENT_NOT_FOUND') return 'adminImport.galleryUnavailable';
  if (error.code === 'PHOTO_QUOTA_EXCEEDED') return 'adminImport.quota';
  if (error.code === 'STORAGE_QUOTA_EXCEEDED') return 'adminImport.storageQuota';
  if (error.code === 'D1_DAILY_QUOTA_EXCEEDED') return 'adminImport.d1DailyQuota';
  if (error.code === 'WORKER_RESOURCE_LIMIT') return 'adminImport.resourceLimit';
  if (error.code === 'PHOTO_DUPLICATE_CONFLICT') return 'adminImport.duplicateConflict';
  return 'adminImport.failed';
}

function reportImportFailure(operation: 'cancel', error: unknown): void {
  // Never log the exception message: browser/provider errors can include filenames or request details.
  console.warn('cadrora_import_operation_failed', JSON.stringify({
    operation,
    category: error instanceof Error ? error.name : 'unknown',
    ...(error instanceof ImportRequestError ? { code: error.code, status: error.status } : {}),
  }));
}
