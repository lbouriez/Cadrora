import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PendingReplacement, ReplacementDecision } from '../../shared/schemas/gallery';
import { Button, ConfirmDialog, ProgressivePhoto } from '../components';
import { useAdminAccess } from './AdminAccessContext';
import { replaceFavoritePhoto } from './adminEventsApi';

interface Props {
  eventId: string;
  target: { id: string; filename: string; thumbnailUrl: string };
  pending: PendingReplacement;
}

export function ReviewReplacement({ eventId, target, pending }: Props) {
  const { t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const client = useQueryClient();
  // Pin the displayed pair even if a background query refreshes the list.
  const [review, setReview] = useState<Props | null>(null);
  const [choice, setChoice] = useState<ReplacementDecision['action']>();
  const save = useMutation({
    mutationFn: ({ review, action }: { review: Props; action: ReplacementDecision['action'] }) =>
      replaceFavoritePhoto(review.eventId, review.target.id, review.pending.importId, {
        action, expectedRevision: review.pending.expectedRevision, stagedPhotoId: review.pending.stagedPhotoId,
      }),
    onSuccess: () => setReview(null),
    onSettled: async () => {
      const keys = [['admin-cover-photos', eventId], ['admin-events'], ['admin-event', eventId],
        ['publication-summary', eventId], ['admin-originals', eventId], ['admin-favorites', eventId],
        ['admin-face-index', eventId], ['public-event'], ['public-photos'], ['public-events'], ['public-gallery-index']];
      await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
    },
  });
  if (readOnly) return null;
  const cancel = t('admin.events.deleteCancel');
  return <>
    <Button type="button" variant="secondary" onClick={() => {
      setChoice(undefined);
      save.reset();
      setReview({ eventId, target, pending });
    }}>{t('admin.events.reviewEdit', { filename: target.filename })}</Button>
    <ConfirmDialog open={review !== null} title={t('admin.events.editTitle')} cancelLabel={cancel} closeLabel={cancel}
      confirmLabel={t('admin.events.confirmEdit')} confirmDisabled={!choice || save.isError} isConfirming={save.isPending}
      onCancel={() => { if (!save.isPending) setReview(null); }}
      onConfirm={() => { if (choice && review) save.mutate({ review, action: choice }); }}>
      {review ? <>
        <p>{t('admin.events.editDescription')}</p>
        <div className="admin-edit-review">
          {(['discard', 'apply'] as const).map((action) => {
            const current = action === 'discard';
            const photo = current ? review.target : review.pending;
            return <div key={action}>
              <ProgressivePhoto alt="" fit="contain" height={3} immediate sizes="15rem" src={photo.thumbnailUrl} width={4} />
              <p className="admin-favorites__filename">{photo.filename}</p>
              <Button type="button" aria-pressed={choice === action}
                disabled={save.isPending || (!current && !review.pending.canApply)}
                onClick={() => setChoice(action)} variant={choice === action ? 'primary' : 'secondary'}>
                {t(current ? 'admin.events.keepCurrent' : 'admin.events.useEdit')}
              </Button>
            </div>;
          })}
        </div>
        {!review.pending.canApply ? <p>{t('admin.events.editUnavailable')}</p> : null}
        {choice ? <p role="status">{t(choice === 'apply' ? 'admin.events.applyWarning' : 'admin.events.discardWarning')}</p> : null}
        {save.isError ? <p role="alert">{t('admin.events.editError')}</p> : null}
      </> : null}
    </ConfirmDialog>
  </>;
}
