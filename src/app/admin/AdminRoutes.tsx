import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { Button, Spinner } from '../components';
import { i18n } from '../i18n';
import { TurnstileChallenge } from '../security';
import type { TurnstileChallengeHandle } from '../security';
import { siteProfile } from '../public/siteProfile';
import { installPublicResources } from '../public/i18n';
import { ImportPage } from './Import';
import { adminImportResources } from './ImportResources';
import { AdminEventsPage, AdminEventSettingsPage } from './AdminEventsPage';
import { GalleryStatisticsPage } from './GalleryStatisticsPage';
import { statisticsResources } from './statisticsResources';
import { AdminFavoritesPage } from './AdminFavoritesPage';
import { AdminAccessProvider, useAdminAccess } from './AdminAccessContext';
import { getAdminEvent } from './adminEventsApi';
import { AdminLayout } from './AdminLayout';
import { getSession, logoutSession } from './adminSession';
import { AdminLoginPage } from './AdminLoginPage';
import { AdminSiteSettingsPage } from './AdminSiteSettingsPage';
import { AdminPortfolioPage } from './AdminPortfolioPage';
import { AdminAboutPage } from './AdminAboutPage';
import { MaintenancePage } from './maintenance/MaintenancePage';
import { maintenanceResources } from './maintenance/resources';
import { mediaResources } from './maintenance/mediaResources';
import { PublishPanel } from './PublishPanel';
import { getPublicationSummary } from './publicationApi';
import { adminResourceFragment } from './resources';
import { serviceEditorResources } from './serviceEditorResources';
import { homeHeroResources } from './homeHeroResources';
import { portfolioResources } from './portfolioResources';
import { aboutResources } from './aboutResources';
import { syncAdminDraftSession } from './useAdminDraft';
import './admin.css';

// Session previews use the same localized copy as the public Home slides.
installPublicResources(i18n);

for (const language of ['en', 'fr'] as const) {
  i18n.addResourceBundle(language, 'translation', statisticsResources[language], true, true);
  i18n.addResourceBundle(language, 'translation', adminResourceFragment[language], true, true);
  i18n.addResourceBundle(language, 'translation', adminImportResources[language].translation, true, true);
  i18n.addResourceBundle(language, 'translation', serviceEditorResources[language], true, true);
  i18n.addResourceBundle(language, 'translation', homeHeroResources[language], true, true);
  i18n.addResourceBundle(language, 'translation', portfolioResources[language], true, true);
  i18n.addResourceBundle(language, 'translation', aboutResources[language], true, true);
  i18n.addResourceBundle(language, 'translation', mediaResources[language], true, true);
  i18n.addResourceBundle(language, 'translation', maintenanceResources[language], true, true);
}

function forgetOwnerData(client: ReturnType<typeof useQueryClient>) {
  syncAdminDraftSession(null);
  client.removeQueries({ predicate: ({ queryKey }) => {
    const name = queryKey[0];
    return typeof name === 'string' && (name.startsWith('admin-') || name === 'publication-summary');
  } });
}

function AdminFrame({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [logoutFailed, setLogoutFailed] = useState(false);
  const session = useQuery({ queryFn: getSession, queryKey: ['admin-session'], retry: false });

  useEffect(() => {
    if (session.data === null) void navigate('/admin/login', { replace: true });
  }, [navigate, session.data]);

  if (session.isPending) return <main className="admin-login"><Spinner label="Cadrora" /></main>;
  if (session.isError) return (
    <main className="admin-login">
      <div className="admin-card">
        <h1 className="admin-card__title">{i18n.t('admin.session.unavailable')}</h1>
        <p role="alert">{i18n.t('admin.session.explanation')}</p>
        <Button disabled={session.isFetching} onClick={() => void session.refetch()}>{i18n.t('admin.session.retry')}</Button>
      </div>
    </main>
  );
  if (!session.data) return <main className="admin-login"><Spinner label="Cadrora" /></main>;

  const logout = session.data.authMode === 'password' || session.data.authMode === 'demo' ? async () => {
    try {
      const response = await logoutSession();
      if (!response.ok && response.status !== 401) { setLogoutFailed(true); return; }
      forgetOwnerData(client);
      await navigate('/admin/login', { replace: true });
    } catch {
      setLogoutFailed(true);
    }
  } : undefined;
  const layoutProps = {
    readOnly: session.data.access === 'read-only',
    subject: session.data.subject,
    ...(logout ? { onLogout: () => { void logout(); } } : {}),
  };

  return (
    <AdminAccessProvider key={`${session.data.id}:${session.data.subject}:${session.data.access}`} readOnly={session.data.access === 'read-only'}>
      <AdminLayout {...layoutProps}>
        {logoutFailed ? <p role="alert">{i18n.t('admin.session.logoutFailed')}</p> : null}
        {children}
      </AdminLayout>
    </AdminAccessProvider>
  );
}

export function AdminLoginRoute() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const challenge = useRef<TurnstileChallengeHandle>(null);
  return (
    <>
      <AdminLoginPage
        demoMode={siteProfile.demo.enabled && new URLSearchParams(window.location.search).get('demo') === '1'}
        onAuthenticated={() => { forgetOwnerData(client); void navigate('/admin/galleries', { replace: true }); }}
        requestTurnstileToken={() => challenge.current?.requestToken() ?? Promise.reject(new Error('TURNSTILE_UNAVAILABLE'))}
      />
      <TurnstileChallenge ref={challenge} />
    </>
  );
}

function AdminImportContent({ eventId, replacementPhotoId }: { eventId: string; replacementPhotoId?: string }) {
  const { readOnly } = useAdminAccess();
  const queryClient = useQueryClient();
  // Only a declaration or a state transition changes the gallery totals. Individual progress stays local.
  const refreshSummary = useCallback(() => {
    const filters = { queryKey: ['publication-summary', eventId] };
    // Even a late, initial zero-photo response must not replace the completed batch.
    void queryClient.cancelQueries(filters).then(() => queryClient.invalidateQueries(filters));
  }, [eventId, queryClient]);
  const wasActive = useRef(false);
  const onActivityChange = useCallback((inProgress: boolean) => {
    if (wasActive.current && !inProgress) {
      refreshSummary();
      // Mark inactive views stale before the owner follows the return link.
      // Only active observers refetch. There is no idle or per-photo polling.
      const keys = [['admin-event', eventId], ['admin-events'], ['admin-originals', eventId],
        ['admin-cover-photos', eventId], ['admin-favorites', eventId], ['admin-face-index', eventId]];
      if (replacementPhotoId) keys.push(['public-event'], ['public-photos'], ['public-gallery-index'], ['public-events']);
      for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
    }
    wasActive.current = inProgress;
  }, [eventId, queryClient, refreshSummary, replacementPhotoId]);
  const summary = useQuery({
    queryFn: ({ signal }) => getPublicationSummary(eventId, signal),
    queryKey: ['publication-summary', eventId],
  });
  const event = useQuery({ queryFn: () => getAdminEvent(eventId), queryKey: ['admin-event', eventId] });
  if (event.isPending) return <Spinner label={i18n.t('admin.events.loading')} />;
  const gallery = event.data;
  if (event.isError || !gallery) return <p role="alert">{i18n.t('admin.events.notFound')}</p>;
  if (readOnly) {
    return <div className="admin-workspace">
      <section className="admin-card">
        <h1 className="admin-card__title">{i18n.t('admin.demo.importTitle')}</h1>
        <p className="admin-card__description">{i18n.t('admin.demo.importBody')}</p>
      </section>
      {summary.data ? <PublishPanel eventId={eventId} gallery={gallery} readOnly showSettingsLink slug={gallery.slug} summary={summary.data} /> : null}
    </div>;
  }
  return (
    <div className="admin-workspace">
      <ImportPage onActivityChange={onActivityChange} onChunkDeclared={refreshSummary}
        summary={summary.data} eventId={eventId} galleryTitle={gallery.title} keepOriginals={gallery.keepOriginals} faceSearchEnabled={gallery.faceSearchEnabled} timezone={gallery.timezone} {...(replacementPhotoId ? { replacementPhotoId } : {})} />
      {summary.data ? (
        <PublishPanel
          gallery={gallery}
          eventId={eventId}
          slug={gallery.slug}
          onChanged={(published) => queryClient.setQueryData(['publication-summary', eventId], published)}
          showSettingsLink
          summary={summary.data}
        />
      ) : null}
    </div>
  );
}

export function AdminGalleriesRoute() {
  return <AdminFrame><AdminEventsPage /></AdminFrame>;
}

export function AdminImportRoute() {
  const { eventId = '' } = useParams<{ eventId: string }>();
  const [searchParams] = useSearchParams();
  const replacementPhotoId = searchParams.get('replace') ?? undefined;
  return (
    <AdminFrame>
      <AdminImportContent key={eventId + (replacementPhotoId ?? '')} eventId={eventId} {...(replacementPhotoId ? { replacementPhotoId } : {})} />
    </AdminFrame>
  );
}

function AdminFavoritesContent({ eventId }: { eventId: string }) {
  const event = useQuery({ queryFn: () => getAdminEvent(eventId), queryKey: ['admin-event', eventId] });
  if (event.isPending) return <Spinner label={i18n.t('admin.events.loading')} />;
  const gallery = event.data;
  if (event.isError || !gallery || gallery.access !== 'protected' || gallery.deletingAt) return <p role="alert">{i18n.t('admin.events.notFound')}</p>;
  return <AdminFavoritesPage event={gallery} />;
}

export function AdminStatisticsRoute() {
  const { eventId = '' } = useParams<{ eventId: string }>();
  return <AdminFrame><GalleryStatisticsPage key={eventId} eventId={eventId} /></AdminFrame>;
}

export function AdminFavoritesRoute() {
  const { eventId = '' } = useParams<{ eventId: string }>();
  return <AdminFrame><AdminFavoritesContent eventId={eventId} /></AdminFrame>;
}

export function AdminEventSettingsRoute() {
  const { eventId = '' } = useParams<{ eventId: string }>();
  return <AdminFrame><AdminEventSettingsPage eventId={eventId} /></AdminFrame>;
}

export function AdminSiteSettingsRoute() {
  return <AdminFrame><AdminSiteSettingsPage /></AdminFrame>;
}

export function AdminPortfolioRoute() {
  return <AdminFrame><AdminPortfolioPage /></AdminFrame>;
}

export function AdminAboutRoute() {
  return <AdminFrame><AdminAboutPage /></AdminFrame>;
}

export function AdminWorkerErrorsRoute() {
  return <Navigate to="/admin/maintenance?section=logs" replace />;
}

export function AdminMaintenanceRoute() {
  return <AdminFrame><MaintenancePage /></AdminFrame>;
}
