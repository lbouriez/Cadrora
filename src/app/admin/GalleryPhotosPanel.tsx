import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Event } from '../../shared/schemas';
import { Button, ConfirmDialog, ProgressivePhoto, Spinner } from '../components';
import { useAdminAccess } from './AdminAccessContext';
import { ReviewReplacement } from './ReviewReplacement';
import { AdminCoverPhotoPicker } from './AdminCoverPhotoPicker';
import { deleteGalleryPhoto, GalleryRevisionConflict, getCoverPhotos, updateEvent } from './adminEventsApi';

export function GalleryPhotosPanel({ event }: { event: Event }) {
  const { t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const queryClient = useQueryClient();
  const [previewId, setPreviewId] = useState<string | null>(event.coverPhotoId);
  const selectedId = readOnly ? previewId : event.coverPhotoId;
  const [deleteMode, setDeleteMode] = useState(false);
  const [target, setTarget] = useState<{ id: string; filename: string; thumbnailUrl: string } | null>(null);
  const candidates = useInfiniteQuery({
    queryKey: ['admin-cover-photos', event.id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => getCoverPhotos(event.id, pageParam),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
    refetchInterval: (query) => query.state.data?.pages.length === 1 && query.state.data.pages[0]?.cleanup?.pending ? 30_000 : false,
  });
  const cleanup = candidates.data?.pages[0]?.cleanup;
  const deletion = useMutation({
    mutationFn: deleteGalleryPhoto,
    onSuccess: async () => {
      setTarget(null);
      setDeleteMode(false);
      const keys = [['admin-cover-photos', event.id], ['admin-events'], ['admin-event', event.id],
        ['publication-summary', event.id], ['admin-originals', event.id], ['admin-favorites', event.id],
        ['admin-face-index', event.id], ['public-event'], ['public-photos'], ['public-events'], ['public-gallery-index']];
      await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    },
  });
  const update = useMutation({
    mutationFn: (coverPhotoId: string | null) => updateEvent(event.id, { coverPhotoId, expectedRevision: event.revision }),
    onError: async (error) => {
      if (error instanceof GalleryRevisionConflict) {
        await queryClient.invalidateQueries({ queryKey: ['admin-event', event.id] });
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-events'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-event', event.id] }),
        queryClient.invalidateQueries({ queryKey: ['publication-summary', event.id] }),
        queryClient.invalidateQueries({ queryKey: ['public-events'] }),
        queryClient.invalidateQueries({ queryKey: ['public-gallery-index'] }),
      ]);
    },
  });
  const photos = candidates.data?.pages.flatMap((page) => page.photos) ?? [];
  const select = (id: string | null) => {
    if (deleteMode && !readOnly) {
      deletion.reset();
      setTarget(photos.find((photo) => photo.id === id) ?? null);
    } else if (readOnly) setPreviewId(id);
    else update.mutate(id);
  };
  return (
    <section aria-labelledby="gallery-cover-title" className="admin-card admin-cover" data-mode={deleteMode ? 'delete' : 'cover'}>
      <h2 className="admin-card__title" id="gallery-cover-title">{t('admin.events.coverTitle')}</h2>
      {deleteMode ? <p role="status">{t('admin.events.photoDeletePick')}</p>
        : <p className="admin-card__description">{t('admin.events.coverDescription')}</p>}
      {!readOnly ? photos.map((photo) => photo.pendingReplacement
        ? <ReviewReplacement key={photo.id} eventId={event.id} target={photo} pending={photo.pendingReplacement} />
        : null) : null}
      {cleanup?.pending ? <p role="status">{t('admin.events.photoCleanupPending', { count: cleanup.pending })}</p> : null}
      {cleanup?.failed ? <p role="alert">{t('admin.events.photoCleanupFailed', { count: cleanup.failed })}</p> : null}
      {cleanup && (cleanup.pending || cleanup.failed) ? <Button disabled={candidates.isFetching}
        onClick={() => void candidates.refetch()} type="button" variant="secondary">{t('admin.events.photoCleanupRefresh')}</Button> : null}
      {cleanup?.completed ? <p className="field__hint">{t('admin.events.photoCleanupCompleted', { count: cleanup.completed })}</p> : null}
      {candidates.isPending ? <Spinner label={t('admin.events.coverLoading')} /> : null}
      {candidates.isError ? <p role="alert">{t('admin.events.coverError')}</p> : null}
      <AdminCoverPhotoPicker choices={photos.map((photo) => ({ id: photo.id, label: photo.filename, thumbnailUrl: photo.thumbnailUrl }))}
        currentThumbnailUrl={selectedId
          ? `/api/v1/admin/galleries/${encodeURIComponent(event.id)}/cover-photos/${encodeURIComponent(selectedId)}` : undefined}
        disabled={update.isPending || deletion.isPending} labels={{
          choose: (filename) => t(deleteMode ? 'admin.events.photoDeleteChoose' : 'admin.events.coverChoose', { filename }),
          clear: t('admin.events.coverClear'),
          current: t('admin.events.coverCurrent'), empty: t('admin.events.coverEmpty'),
        }} onSelect={select} selectedId={deleteMode ? null : selectedId} showEmpty={!candidates.isPending} />
      {candidates.hasNextPage ? <Button disabled={candidates.isFetchingNextPage} onClick={() => void candidates.fetchNextPage()} type="button" variant="secondary">{t('admin.events.coverMore')}</Button> : null}
      {update.isError ? <p role="alert">{t('admin.events.coverSaveError')}</p> : null}
      {!readOnly && photos.length > 0 ? <div className="admin-cover__mode">
        <Button aria-pressed={deleteMode} disabled={update.isPending || deletion.isPending}
          onClick={() => setDeleteMode(!deleteMode)} type="button" variant="secondary">
          {t(deleteMode ? 'admin.events.photoDeleteCancel' : 'admin.events.photoDeleteMode')}
        </Button>
      </div> : null}
      <ConfirmDialog cancelLabel={t('admin.events.deleteCancel')} closeLabel={t('admin.events.deleteCancel')}
        confirmLabel={t('admin.events.photoDeleteConfirm')} isConfirming={deletion.isPending}
        onCancel={() => { if (!deletion.isPending) setTarget(null); }}
        onConfirm={() => { if (target && !readOnly) deletion.mutate(target.id); }}
        open={target !== null} title={t('admin.events.photoDeleteTitle')}>
        {target ? <div className="admin-cover__current"><ProgressivePhoto alt="" fit="contain" height={3} immediate
          sizes="18rem" src={target.thumbnailUrl} width={4} /></div> : null}
        <p><strong>{target?.filename}</strong></p>
        <p>{t('admin.events.photoDeleteBody')}</p>
        {target && target.id === selectedId ? <p>{t('admin.events.photoDeleteCover')}</p> : null}
        {deletion.isError ? <p role="alert">{t('admin.events.photoDeleteError')}</p> : null}
      </ConfirmDialog>
      {readOnly ? <p className="admin-card__description">{t('admin.demo.formPlayground')}</p> : null}
    </section>
  );
}
