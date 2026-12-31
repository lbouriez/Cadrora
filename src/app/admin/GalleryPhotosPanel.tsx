import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Event } from '../../shared/schemas';
import { Button, Spinner } from '../components';
import { useAdminAccess } from './AdminAccessContext';
import { AdminCoverPhotoPicker } from './AdminCoverPhotoPicker';
import { getCoverPhotos, updateEvent } from './adminEventsApi';

export function GalleryPhotosPanel({ event }: { event: Event }) {
  const { t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(event.coverPhotoId);
  const candidates = useInfiniteQuery({
    queryKey: ['admin-cover-photos', event.id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => getCoverPhotos(event.id, pageParam),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
  const update = useMutation({
    mutationFn: (coverPhotoId: string | null) => updateEvent(event.id, { coverPhotoId }),
    onSuccess: async (updated) => {
      setSelectedId(updated.coverPhotoId);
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
    if (readOnly) setSelectedId(id);
    else update.mutate(id);
  };
  return (
    <section aria-labelledby="gallery-cover-title" className="admin-card admin-cover">
      <h2 className="admin-card__title" id="gallery-cover-title">{t('admin.events.coverTitle')}</h2>
      <p className="admin-card__description">{t('admin.events.coverDescription')}</p>
      {candidates.isPending ? <Spinner label={t('admin.events.coverLoading')} /> : null}
      {candidates.isError ? <p role="alert">{t('admin.events.coverError')}</p> : null}
      <AdminCoverPhotoPicker choices={photos.map((photo) => ({ id: photo.id, label: photo.filename, thumbnailUrl: photo.thumbnailUrl }))}
        currentThumbnailUrl={selectedId
          ? `/api/v1/admin/galleries/${encodeURIComponent(event.id)}/cover-photos/${encodeURIComponent(selectedId)}` : undefined}
        disabled={update.isPending} labels={{
          choose: (filename) => t('admin.events.coverChoose', { filename }), clear: t('admin.events.coverClear'),
          current: t('admin.events.coverCurrent'), empty: t('admin.events.coverEmpty'),
        }} onSelect={select} selectedId={selectedId} showEmpty={!candidates.isPending} />
      {candidates.hasNextPage ? <Button disabled={candidates.isFetchingNextPage} onClick={() => void candidates.fetchNextPage()} type="button" variant="secondary">{t('admin.events.coverMore')}</Button> : null}
      {update.isError ? <p role="alert">{t('admin.events.coverSaveError')}</p> : null}
      {readOnly ? <p className="admin-card__description">{t('admin.demo.formPlayground')}</p> : null}
    </section>
  );
}
