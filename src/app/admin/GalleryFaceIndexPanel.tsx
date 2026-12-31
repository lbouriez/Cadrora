import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DAY_MS, MAX_GALLERY_INSTANT, galleryDeadline, galleryDeadlineLabel } from '../../shared/galleryLifecycle';
import type { AdminEvent } from '../../shared/schemas/gallery';
import { Button, ConfirmDialog, Input } from '../components';
import { i18n as appI18n } from '../i18n';
import { useDeadlineClock } from '../useDeadlineClock';
import { useAdminAccess } from './AdminAccessContext';
import { getOwnerFaceIndex, indexGalleryFaces, purgeGalleryFaces } from './faceIndexApi';
import type { FaceProgress } from './faceIndexApi';
import { faceIndexResources } from './faceIndexResources';

for (const language of ['en', 'fr'] as const) {
  appI18n.addResourceBundle(language, 'translation', { admin: { faceIndex: faceIndexResources[language] } }, true, true);
}

export function GalleryFaceIndexPanel({ event }: { event: AdminEvent }) {
  const { t, i18n } = useTranslation();
  const { readOnly } = useAdminAccess();
  const client = useQueryClient();
  const panel = useRef<HTMLElement>(null);
  const current = useRef<AbortController | null>(null);
  const [confirmedExpiry, setConfirmedExpiry] = useState<number | null>(null);
  const [purging, setPurging] = useState(false);
  const [days, setDays] = useState('30');
  const [start] = useState(Date.now);
  const [progress, setProgress] = useState<FaceProgress | null>(null);
  const index = useQuery({
    queryKey: ['admin-face-index', event.id, event.faceSearchEnabled],
    queryFn: ({ signal }) => getOwnerFaceIndex(event.id, signal),
    enabled: !readOnly && (event.faceSearchEnabled || event.faceSearchAvailable !== undefined),
    // A short import can finish while the previous index is still in the query cache.
    refetchOnMount: 'always',
    retry: false,
    refetchInterval: ({ state }) => {
      if (state.error || !state.data) return false;
      if (state.data.purge === 'pending' || state.data.purge === 'running') return 30_000;
      return state.data.state === 'indexing' ? 15_000 : false;
    },
  });
  const status = index.data;
  useEffect(() => () => { current.current?.abort(); }, [event.faceSearchEnabled]);
  useEffect(() => {
    if (window.location.hash === '#face-index' && panel.current) panel.current.focus();
  }, [index.isPending]);
  const refresh = async () => {
    const keys = [['admin-face-index', event.id], ['admin-events'], ['admin-event', event.id],
      ['publication-summary', event.id], ['public-event']];
    await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
  };
  const indexing = useMutation({
    mutationFn: async (expiresAt: string) => {
      if (!status || confirmedExpiry !== Date.parse(expiresAt) || readOnly) return;
      const controller = new AbortController();
      current.current = controller;
      setProgress(status);
      try {
        await indexGalleryFaces(event.id, status, expiresAt, controller.signal, setProgress);
      } finally {
        current.current = null;
      }
    },
    onSettled: async () => { setProgress(null); setConfirmedExpiry(null); await refresh(); },
  });
  const purge = useMutation({
    mutationFn: () => purgeGalleryFaces(event.id),
    onSuccess: async () => { indexing.reset(); setPurging(false); setConfirmedExpiry(null); await refresh(); },
  });
  const deadline = galleryDeadline(event);
  useEffect(() => {
    if (deadline !== null && indexing.variables && Date.parse(indexing.variables) > deadline) current.current?.abort();
  }, [deadline, indexing.variables]);
  const expires = status?.expiresAt ? Date.parse(status.expiresAt)
    : Math.min(deadline ?? Infinity, start + Number(days) * DAY_MS);
  const confirmed = confirmedExpiry === expires;
  const now = useDeadlineClock([expires, deadline]);
  const valid = Number.isFinite(expires) && expires > now && expires <= MAX_GALLERY_INSTANT
    && (deadline === null || expires <= deadline)
    && (Boolean(status?.expiresAt) || (Number.isSafeInteger(Number(days)) && Number(days) > 0));
  const purgePending = status?.purge === 'pending' || status?.purge === 'running';
  const busy = indexing.isPending || purge.isPending || purgePending;
  if (!event.faceSearchEnabled && (!status || (!status.storedFaces && status.purge === 'idle'))) return null;
  const demo = readOnly || status?.source === 'demo';
  const expired = (deadline !== null && now >= deadline) || Boolean(status?.expiresAt && now >= expires);
  const shorterWindow = !demo && Boolean(status?.expiresAt) && deadline !== null && Number.isFinite(deadline)
    && expires > deadline && expires > now;
  const available = status && !demo && !expired && !shorterWindow && !purgePending && !index.isFetching && !index.isError
    && event.faceSearchEnabled && status.state === 'pending' && status.candidates.length > 0;
  const currentProgress = progress ?? status;
  return <section aria-labelledby="face-index-heading" className="admin-card admin-face-index" id="face-index" ref={panel} tabIndex={-1}>
    <h2 className="admin-card__title" id="face-index-heading">{t('admin.faceIndex.title')}</h2>
    {demo ? <p>{t('admin.faceIndex.demo')}</p> : null}
    {!readOnly && index.isError ? <p role="alert">{t('admin.faceIndex.failed')}</p> : null}
    {!readOnly && index.isPending ? <p role="status">{t('admin.events.loading')}</p> : null}
    {status && currentProgress ? <>
      {shorterWindow && status.state === 'pending' ? null :
        <p role="status">{t(`admin.faceIndex.${expired ? 'expired' : indexing.isPending ? 'indexing' : status.state}`)}</p>}
      <progress aria-label={t('admin.faceIndex.title')} max={Math.max(1, currentProgress.total)} value={currentProgress.scanned} />
      <p>{t('admin.faceIndex.progress', { scanned: currentProgress.scanned, total: currentProgress.total,
        faces: status.publishedFaces, stored: status.storedFaces })}</p>
      {status.purge !== 'idle' && (!event.faceSearchEnabled || purgePending || status.purge === 'failed') ?
        <p role={status.purge === 'failed' ? 'alert' : 'status'}>{t(`admin.faceIndex.purgeState.${status.purge}`)}</p> : null}
      {available && !status.expiresAt ? <Input disabled={busy} label={t('admin.faceIndex.days')} min={1}
        onChange={(e) => { setDays(e.target.value); setConfirmedExpiry(null); }} required step={1} type="number" value={days} /> : null}
      {shorterWindow && !purgePending ? <p role="alert">{t(expired ? 'admin.faceIndex.closedWindow' : 'admin.faceIndex.shorterWindow', {
        deadline: galleryDeadlineLabel(deadline, i18n.language, event.timezone),
        expiry: galleryDeadlineLabel(expires, i18n.language, event.timezone),
        purge: t('admin.faceIndex.purge'),
      })}</p> : null}
      {!shorterWindow && (available || status.expiresAt) && Number.isFinite(expires) && expires <= MAX_GALLERY_INSTANT ? <p>{t('admin.faceIndex.expiry', {
        date: galleryDeadlineLabel(expires, i18n.language, event.timezone),
      })}</p> : null}
      {available ? <>
        <p className="field__hint">{t('admin.faceIndex.notice')}</p>
        <label><input checked={confirmed} disabled={busy} onChange={(e) => setConfirmedExpiry(e.target.checked ? expires : null)} type="checkbox" />
          {' '}{t('admin.faceIndex.confirm')}</label>
        {!valid ? <p role="alert">{t('admin.faceIndex.invalidExpiry')}</p> : null}
        <Button disabled={busy || !valid || !confirmed} onClick={() => indexing.mutate(new Date(expires).toISOString())} type="button">
          {t(status.scanned ? 'admin.faceIndex.continue' : 'admin.faceIndex.start')}
        </Button>
      </> : null}
      {indexing.isPending ? <Button onClick={() => current.current?.abort()} type="button" variant="secondary">{t('admin.faceIndex.stop')}</Button> : null}
      {indexing.isError && !shorterWindow ? <p role="alert">{t(indexing.error.name === 'AbortError' ? 'admin.faceIndex.stopped'
        : indexing.error.message === 'FACE_QUOTA' ? 'admin.faceIndex.quota'
        : indexing.error.message === 'FACE_COUNT' ? 'admin.faceIndex.tooMany' : 'admin.faceIndex.failed')}</p> : null}
      {!demo && (status.storedFaces > 0 || event.faceSearchEnabled) ? <Button disabled={busy}
        onClick={() => setPurging(true)} type="button" variant="danger">{t('admin.faceIndex.purge')}</Button> : null}
    </> : null}
    {!readOnly ? <Button disabled={index.isFetching || indexing.isPending} onClick={() => void index.refetch()}
      type="button" variant="secondary">{t('admin.faceIndex.refresh')}</Button> : null}
    <ConfirmDialog cancelLabel={t('admin.events.deleteCancel')} closeLabel={t('admin.events.deleteCancel')}
      confirmLabel={t('admin.faceIndex.purge')} isConfirming={purge.isPending}
      onCancel={() => { if (!purge.isPending) setPurging(false); }}
      onConfirm={() => { if (!readOnly && !demo) purge.mutate(); }}
      open={purging} title={t('admin.faceIndex.purgeTitle')}>
      <p>{t('admin.faceIndex.purgeDetail')}</p>
      {purge.isError ? <p role="alert">{t('admin.faceIndex.failed')}</p> : null}
    </ConfirmDialog>
  </section>;
}
