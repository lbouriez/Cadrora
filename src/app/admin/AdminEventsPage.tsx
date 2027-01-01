import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';

import { galleryDateLabel } from '../../shared/galleryDate';
import { galleryDeadline, galleryDeadlineLabel, isGalleryAvailable, isGalleryExpired } from '../../shared/galleryLifecycle';
import type { Event } from '../../shared/schemas';
import { BackLink, Button, InfiniteLoadMore, Spinner } from '../components';
import { LockIcon } from '../components/Icons';
import { getPublicSiteSettings } from '../public/api';
import { useDeadlineClock } from '../useDeadlineClock';
import { useAdminAccess } from './AdminAccessContext';
import { getAdminEvent, getAdminEventPage, openAdminGallery } from './adminEventsApi';
import { formatMediaStorage } from './formatMediaStorage';
import { DeleteGalleryPanel, OriginalsCleanupPanel } from './GalleryCleanupPanels';
import { GalleryEditor } from './GalleryEditor';
import { GalleryFaceIndexPanel } from './GalleryFaceIndexPanel';
import { GalleryPhotosPanel } from './GalleryPhotosPanel';
import { PublishPanel } from './PublishPanel';
import { getPublicationSummary } from './publicationApi';

function gallerySharing(event: Event, directoryEnabled: boolean | undefined): 'unlisted' | 'private' | 'public' {
  if (event.visibility === 'unlisted' || !event.showOnGalleryPage || directoryEnabled === false) return 'unlisted';
  return event.access === 'protected' ? 'private' : 'public';
}

function ViewGalleryButton({ event, readOnly }: { event: Event; readOnly: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  if (event.access === 'public' || readOnly) {
    return <Link className="button button--secondary" to={`/e/${event.slug}`}>{t('admin.events.view')}</Link>;
  }
  return <>
    <Button disabled={pending} onClick={() => {
      setFailed(false);
      setPending(true);
      void openAdminGallery(event.id)
        .then((slug) => { void navigate(`/e/${slug}`); })
        .catch(() => setFailed(true))
        .finally(() => setPending(false));
    }} type="button" variant="secondary">{t('admin.events.view')}</Button>
    {failed ? <span role="alert">{t('admin.events.viewError')}</span> : null}
  </>;
}

export function AdminEventsPage() {
  const { i18n, t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const events = useInfiniteQuery({
    queryFn: ({ pageParam }) => getAdminEventPage(pageParam ?? undefined),
    queryKey: ['admin-events'], initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
  const listedEvents = events.data?.pages.flatMap((page) => page.events) ?? [];
  const now = useDeadlineClock(listedEvents.map(galleryDeadline));
  const siteSettings = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'] });
  return (
    <div className="admin-events">
      {readOnly ? (
        <section className="admin-card admin-demo-intro" aria-labelledby="admin-demo-title">
          <p className="admin-demo-intro__eyebrow">{t('admin.demo.eyebrow')}</p>
          <h1 className="admin-card__title" id="admin-demo-title">{t('admin.demo.dashboardTitle')}</h1>
          <p className="admin-card__description">{t('admin.demo.dashboardBody')}</p>
        </section>
      ) : null}
      <section aria-labelledby="event-list-title" className="admin-card admin-events__list">
        {readOnly
          ? <h2 className="admin-card__title" id="event-list-title">{t('admin.events.listTitle')}</h2>
          : <h1 className="admin-card__title" id="event-list-title">{t('admin.events.listTitle')}</h1>}
        {events.isPending ? <Spinner label={t('admin.events.loading')} /> : null}
        {events.isError ? <p role="alert">{t('admin.events.listError')}</p> : null}
        {events.data && listedEvents.length === 0 ? <p>{t('admin.events.empty')}</p> : null}
        <div className="admin-event-list">
          {listedEvents.map((event) => {
            const deadline = galleryDeadline(event);
            const storage = formatMediaStorage(event.storageBytes, i18n.language);
            return <article className="admin-event-row" key={event.id}>
              <div>
                <div className="admin-event-row__meta">
                  <span className="admin-event-row__state">{event.deletingAt
                    ? t('admin.events.deletionPending')
                    : isGalleryExpired(event, now) ? t('admin.events.expired')
                    : t(`admin.events.visibility.${event.offlineAt ? 'offline' : event.visibility}`)}</span>
                  {event.service ? <span className="admin-event-row__badge">{t(`gallery.category.${event.service}`)}</span> : null}
                  <span className="admin-event-row__sharing">
                    <span className="admin-event-row__badge">{t(`admin.events.sharing.${gallerySharing(event, siteSettings.data?.galleryDirectoryEnabled)}`)}</span>
                    {event.access === 'protected' ? <span aria-label={t('admin.events.passwordProtected')} className="admin-event-row__access-lock" role="img"><LockIcon /></span> : null}
                  </span>
                  <span className="admin-event-row__badge">{t('admin.events.storageUsed', {
                    amount: storage.amount, unit: t(`admin.settings.storageUnits.${storage.unit}`),
                  })}</span>
                  <span className="admin-event-row__badge">{t('admin.events.photoCount', { count: event.photoCount })}</span>
                </div>
                <h3>{event.title}</h3>
                <p>{galleryDateLabel(event, i18n.language)}</p>
                {deadline !== null && Number.isFinite(deadline) ? <p>{t('admin.events.accessEndsAt', { date: galleryDeadlineLabel(deadline, i18n.language, event.timezone) })}</p> : null}
                {event.access === 'protected' && event.retouchSelectionCount ? <p className="admin-event-row__favorites">{t('admin.favorites.count', { count: event.retouchSelectionCount })}</p> : null}
              </div>
              <div className="admin-event-row__actions">
                {!event.deletingAt ? <Link className="button button--secondary" to={`/admin/galleries/${event.id}`}>
                  {t(readOnly ? 'admin.demo.inspect' : 'admin.events.settings')}
                </Link> : null}
                {!readOnly && !event.deletingAt ? <Link className="button button--primary" to={`/admin/galleries/${event.id}/import`}>{t('admin.events.import')}</Link> : null}
                {event.access === 'protected' && !event.deletingAt ? <Link className="button button--secondary" to={`/admin/galleries/${event.id}/selections`}>{t('admin.favorites.open')}</Link> : null}
                {!readOnly && !event.deletingAt ? <Link className="button button--secondary"
                  to={`/admin/galleries/${encodeURIComponent(event.id)}/statistics`}>{t('admin.stats.title')}</Link> : null}
                {isGalleryAvailable(event, now) ? <ViewGalleryButton event={event} readOnly={readOnly} /> : null}
              </div>
            </article>;
          })}
        </div>
        <InfiniteLoadMore error={events.isFetchNextPageError} errorLabel={t('admin.events.listError')}
          hasMore={Boolean(events.hasNextPage)} loadLabel={t('admin.events.loadMore')}
          loading={events.isFetchingNextPage} loadingLabel={t('admin.events.loading')}
          onLoadMore={() => void events.fetchNextPage()} />
      </section>
      <GalleryEditor faceSearchAvailable={events.data?.pages[0]?.faceSearchAvailable} />
    </div>
  );
}

export function AdminEventSettingsPage({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const { readOnly } = useAdminAccess();
  const queryClient = useQueryClient();
  const eventQuery = useQuery({ queryFn: () => getAdminEvent(eventId), queryKey: ['admin-event', eventId] });
  const publication = useQuery({ queryFn: () => getPublicationSummary(eventId), queryKey: ['publication-summary', eventId] });
  if (eventQuery.isPending || publication.isPending) return <Spinner label={t('admin.events.loading')} />;
  const event = eventQuery.data;
  if (eventQuery.isError || publication.isError || !event || !publication.data) return <p role="alert">{t('admin.events.notFound')}</p>;
  return (
    <div className="admin-workspace admin-workspace--gallery">
      <header className="admin-workspace__heading">
        <BackLink to="/admin/galleries">{t('admin.events.back')}</BackLink>
        <h1>{t('admin.events.settingsTitle', { title: event.title })}</h1>
        {!readOnly && !event.deletingAt ? <Link className="button button--primary"
          to={`/admin/galleries/${encodeURIComponent(event.id)}/import`}>{t('admin.events.import')}</Link> : null}
      </header>
      <PublishPanel
        eventId={eventId}
        gallery={event}
        slug={event.slug}
        onChanged={(updated) => queryClient.setQueryData(['publication-summary', eventId], updated)}
        readOnly={readOnly}
        summary={publication.data}
      />
      <GalleryPhotosPanel event={event} key={`photos-${event.id}`} />
      <GalleryEditor event={event} faceSearchAvailable={event.faceSearchAvailable} key={event.id} />
      <GalleryFaceIndexPanel event={event} key={`index-${event.id}`} />
      {event.access === 'protected' ? <section className="admin-card"><h2 className="admin-card__title">{t('admin.favorites.sectionTitle')}</h2><p className="admin-card__description">{t('admin.favorites.sectionDescription')}</p><Link className="button button--secondary" to={`/admin/galleries/${event.id}/selections`}>{t('admin.favorites.open')}</Link></section> : null}
      <OriginalsCleanupPanel event={event} />
      <DeleteGalleryPanel event={event} />
    </div>
  );
}
