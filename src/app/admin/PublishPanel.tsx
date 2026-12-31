import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { galleryDeadline, galleryDeadlineLabel } from '../../shared/galleryLifecycle';
import { useDeadlineClock } from '../useDeadlineClock';
import { GallerySharePreview } from './GallerySharePreview';
import { getPublicSiteSettings } from '../public/api';

import type { Event, PublicationState, PublicationSummary, UpdatePublicationInput } from '../../shared/schemas';
import { Badge, Button, ConfirmDialog, Select } from '../components';
import { i18n } from '../i18n';
import { updatePublication } from './publicationApi';
import { installPublicationResources } from './publicationResources';
import './publish-panel.css';

installPublicationResources(i18n);

export interface PublishPanelProps {
  eventId: string;
  gallery?: Event;
  slug: string;
  onChanged?: (summary: PublicationSummary) => void;
  readOnly?: boolean;
  showSettingsLink?: boolean;
  summary: PublicationSummary;
}

function currentState(summary: PublicationSummary): PublicationState | 'draft' {
  return summary.offlineAt ? 'offline' : summary.visibility;
}

function defaultTarget(summary: PublicationSummary, gallery?: Event): PublicationState {
  if (summary.visibility === 'draft' && gallery?.access === 'protected' && !gallery.showOnGalleryPage) return 'unlisted';
  return summary.visibility === 'unlisted' ? 'unlisted' : 'published';
}

/** Shared reversible availability control used by gallery settings and import workflows. */
export function PublishPanel({ eventId, gallery, slug, onChanged, readOnly = false, showSettingsLink = false, summary }: PublishPanelProps) {
  const { t, i18n: translation } = useTranslation();
  const queryClient = useQueryClient();
  const state = currentState(summary);
  const deadline = gallery ? galleryDeadline(gallery) : summary.accessEndsAt ? Date.parse(summary.accessEndsAt) : null;
  const now = useDeadlineClock([deadline]);
  const expired = deadline !== null && deadline <= now;
  const site = useQuery({ queryKey: ['public-site-settings'], queryFn: getPublicSiteSettings, enabled: gallery?.showOnGalleryPage === true });
  const listingOff = gallery?.showOnGalleryPage === false || site.data?.galleryDirectoryEnabled === false;
  const [choice, setChoice] = useState<{ from: typeof state; to: PublicationState } | null>(null);
  const target = choice?.from === state ? choice.to : defaultTarget(summary, gallery);
  const [confirmingOffline, setConfirmingOffline] = useState(false);
  const [copyState, setCopyState] = useState<'copied' | 'failed' | null>(null);
  const mutation = useMutation({
    mutationFn: ({ state: nextState, additions }: UpdatePublicationInput) => updatePublication(eventId, nextState, additions),
    onError: (error) => {
      if (error.message === 'PUBLICATION_CHANGED') {
        setChoice(null);
        void queryClient.invalidateQueries({ queryKey: ['publication-summary', eventId] });
        void queryClient.invalidateQueries({ queryKey: ['admin-event', eventId] });
      }
    },
    onSuccess: (updated) => {
      setConfirmingOffline(false);
      setChoice(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-events'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-event', eventId] });
      void queryClient.invalidateQueries({ queryKey: ['admin-face-index', eventId] });
      void queryClient.invalidateQueries({ queryKey: ['public-event'] });
      void queryClient.invalidateQueries({ queryKey: ['public-events'] });
      void queryClient.invalidateQueries({ queryKey: ['protected-gallery-preview'] });
      void queryClient.invalidateQueries({ queryKey: ['public-photos'] });
      void queryClient.invalidateQueries({ queryKey: ['public-gallery-index'] });
      onChanged?.(updated);
    },
  });

  const ready = summary.totalPhotos > 0 && summary.readyPhotos === summary.totalPhotos;
  const additions = summary.readyPhotos - summary.publishedPhotos;
  const canAdd = additions > 0 && (state === 'published' || state === 'unlisted');
  const unchanged = target === state;
  const invalidOfflineDraft = target === 'offline' && state === 'draft';
  const disabled = readOnly || mutation.isPending || unchanged || invalidOfflineDraft || (target !== 'offline' && (!ready || expired));
  const actionKey = target === 'offline'
    ? 'publication.takeOffline'
    : state === 'offline'
      ? 'publication.republish'
      : state === 'draft'
        ? 'publication.publish'
        : 'publication.saveAvailability';
  const badgeVariant = state === 'published' ? 'success' : state === 'unlisted' ? 'warning' : state === 'offline' ? 'danger' : 'neutral';
  const shareUrl = new URL(`/e/${encodeURIComponent(slug)}`, window.location.origin).href;

  const apply = () => {
    if (target === 'offline' && state !== 'offline') {
      setConfirmingOffline(true);
      return;
    }
    mutation.mutate({ state: target });
  };

  return (
    <section aria-labelledby="publication-title" className="publish-panel">
      <div className="publish-panel__heading">
        <div>
          <h2 id="publication-title" tabIndex={-1}>{t('publication.title')}</h2>
          <p>{t('publication.description')}</p>
        </div>
        <Badge variant={expired ? 'danger' : badgeVariant}>{expired ? t('admin.events.expired') : t(`publication.state.${state}`)}</Badge>
      </div>
      {deadline !== null && Number.isFinite(deadline) ? <p className="publish-panel__note">
        {t('admin.events.accessEndsAt', { date: galleryDeadlineLabel(deadline, translation.language, gallery?.timezone ?? 'UTC') })}
      </p> : null}
      {expired ? <p role="alert">{t('admin.events.expiredWarning')}</p> : null}
      <progress aria-label={t('publication.variantsReady')} max={1} value={summary.totalPhotos === 0 ? 0 : summary.readyPhotos / summary.totalPhotos} />
      <dl className="publish-panel__status">
        <div><dt>{t('publication.photosSent')}</dt><dd>{summary.totalPhotos}</dd></div>
        <div><dt>{t('publication.variantsReady')}</dt><dd>{summary.readyPhotos}</dd></div>
        <div><dt>{t('publication.publishedPhotos')}</dt><dd>{summary.publishedPhotos}</dd></div>
        <div><dt>{t('publication.indexing')}</dt><dd>{summary.indexingPhotos}</dd></div>
      </dl>
      {canAdd && !expired ? <div className="publish-panel__additions">
        <p>{t(ready ? 'publication.additionsHint' : 'publication.incomplete')}</p>
        <Button disabled={readOnly || mutation.isPending || !ready}
          onClick={() => mutation.mutate({
            state, additions: { totalPhotos: summary.totalPhotos, publishedPhotos: summary.publishedPhotos, revision: summary.revision },
          })}
          type="button">
          {mutation.isPending && mutation.variables.additions
            ? t('publication.saving') : t('publication.publishAdditions', { count: additions })}
        </Button>
      </div> : null}
      {mutation.isSuccess && mutation.variables.additions
        ? <p role="status">{t('publication.additionsPublished', { count: mutation.data.publishedPhotos })}</p> : null}
      <div className="publish-panel__share">
        {gallery ? <GallerySharePreview gallery={gallery} /> : null}
        <label htmlFor={`gallery-share-${eventId}`}>{t('publication.shareLink')}</label>
        <p className="publish-panel__link-state" id={`gallery-link-state-${eventId}`}>
          {t(expired ? 'publication.linkExpired' : `publication.shareHint.${state}`)}
          {gallery ? ' · ' + t(`publication.password.${gallery.access}`) : null}
        </p>
        <div className="publish-panel__share-controls">
          <input aria-describedby={`gallery-link-state-${eventId}`} id={`gallery-share-${eventId}`} onFocus={(event) => event.currentTarget.select()} readOnly type="url" value={shareUrl} />
          <Button aria-describedby={`gallery-link-state-${eventId}`} onClick={() => {
            setCopyState(null);
            if (!navigator.clipboard?.writeText) { setCopyState('failed'); return; }
            void navigator.clipboard.writeText(shareUrl).then(() => setCopyState('copied')).catch(() => setCopyState('failed'));
          }} type="button" variant="secondary">{t('publication.copyLink')}</Button>
        </div>
        {copyState ? <p role="status">{t(`publication.${copyState}`)}</p> : null}
      </div>
      <Select
        hint={listingOff && target === 'published'
          ? t('publication.listingOff') : t(`publication.targetHint.${target}`)}
        label={t('publication.availability')}
        onChange={(event) => setChoice({ from: state, to: event.target.value as PublicationState })}
        value={target}
      >
        <option value="published">{t('publication.target.published')}</option>
        <option value="unlisted">{t('publication.target.unlisted')}</option>
        <option disabled={state === 'draft'} value="offline">{t('publication.target.offline')}</option>
      </Select>
      {readOnly ? <p className="publish-panel__note">{t('publication.readOnly')}</p> : null}
      {mutation.isError ? <p role="alert">{t(mutation.error.message === 'PUBLICATION_CHANGED' ? 'publication.changed'
        : mutation.error.message === 'GALLERY_ACCESS_EXPIRED' ? 'admin.events.expiredWarning'
        : mutation.error.message === 'PUBLIC_GALLERIES_DISABLED' ? 'publication.publicDisabled' : 'publication.error')}</p> : null}
      <div className="publish-panel__actions">
        <Button disabled={disabled} onClick={apply} variant={target === 'offline' ? 'danger' : 'primary'}>
          {mutation.isPending && !mutation.variables.additions ? t('publication.saving') : t(actionKey)}
        </Button>
        {showSettingsLink ? <Link className="button button--secondary" to={`/admin/galleries/${encodeURIComponent(eventId)}`}>
          {t('publication.gallerySettings')}
        </Link> : null}
      </div>
      <ConfirmDialog
        cancelLabel={t('publication.cancel')}
        closeLabel={t('publication.close')}
        confirmLabel={t('publication.confirmOffline')}
        isConfirming={mutation.isPending}
        onCancel={() => setConfirmingOffline(false)}
        onConfirm={() => mutation.mutate({ state: 'offline' })}
        open={confirmingOffline}
        title={t('publication.offlineTitle')}
      >
        <p>{t('publication.offlineBody')}</p>
      </ConfirmDialog>
    </section>
  );
}
