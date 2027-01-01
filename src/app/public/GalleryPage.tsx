import { galleryDateLabel } from '../../shared/galleryDate';
import { galleryDeadlineLabel } from '../../shared/galleryLifecycle';
import { useDeadlineClock } from '../useDeadlineClock';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useState } from 'react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { BackLink, Button, FavoriteButton, IconButton, InfiniteLoadMore, InfoIcon, Input, ProgressivePhoto, RetouchButton, Spinner } from '../components';
import { TurnstileChallenge } from '../security';
import type { TurnstileChallengeHandle } from '../security';
import { GalleryApiError, getProtectedGalleryPreview, getPublicEvent, getPublicSiteSettings, setPhotoFavorite, setPhotoRetouchSelection, unlockEvent } from './api';
import { localizedMarketingPath } from './localizedMarketingPath';
import { coverPhotoSources } from './coverPhotoSources';
import { galleryText } from './galleryText';
import { getPublicGalleryConfiguration } from './config';
import { galleryUnlockErrorKey, retryPublicGalleryRead } from './galleryErrors';
import { readFaceSearchResults } from './faceSearchSession';
import { useGalleryPhotos } from './useGalleryPhotos';
import { useFaceSearchAccess } from './useFaceSearchAccess';
import {
  choosePhotoDirectory,
  createPhotoZip,
  MAX_ZIP_PHOTOS,
  photoZipFilename,
  PhotoDownloadError,
  savePhotosSeparately,
  supportsSeparatePhotoDownloads,
} from './downloadPhotos';
import { PhotoViewer } from './PhotoViewer';
import { selectionFence, useSelection } from '../selection/api';
import { GuestSelection } from '../selection/GuestSelection';
import { browserFavoritesKey, readBrowserFavorites, writeBrowserFavorites } from './browserFavorites';
import { PublicLayout } from './PublicLayout';
import { studioLayout, useStudioLinks } from './studioLinks';
import { siteProfile } from './siteProfile';
import { DemoSelections } from './DemoSelections';
import { usePhotoColumns } from './usePhotoColumns';
import type { PublicPhoto } from '../../shared/schemas/gallery';

interface GalleryPhotoGridProps {
  downloadHelpId: string;
  favoritesEnabled: boolean;
  imagesEnabled: boolean;
  retouchEnabled: boolean;
  favoritePendingId: string | null;
  onToggleFavorite: (photo: PublicPhoto) => void;
  onToggleRetouch: (photo: PublicPhoto) => void;
  retouchPendingId: string | null;
  onToggleSelection: (id: string, shiftKey: boolean) => void;
  onUnavailablePhoto: () => void;
  photos: PublicPhoto[];
  selectedIds: Set<string>;
  selectionMode: boolean;
  slug: string;
  viewerQuery: string;
}

function GalleryPhotoGrid({ downloadHelpId, favoritesEnabled, imagesEnabled, retouchEnabled, favoritePendingId, onToggleFavorite, onToggleRetouch, retouchPendingId, onToggleSelection, onUnavailablePhoto, photos, selectedIds, selectionMode, slug, viewerQuery }: GalleryPhotoGridProps) {
  const { t } = useTranslation();
  const { columns, columnWidths, gridRef } = usePhotoColumns(photos);
  return (
    <div className="photo-grid" ref={gridRef} style={{ gridTemplateColumns: columnWidths.map((width) => `minmax(0, ${width}fr)`).join(' ') }}>
      {columns.map((column, columnIndex) => <div className="photo-grid__column" key={columnIndex}>
      {column.map((photo, photoIndex) => {
        const image = <ProgressivePhoto
          alt={photo.filename}
          enabled={imagesEnabled}
          height={photo.height}
          immediate={photoIndex === 0}
          lazyPreview
          priority={columnIndex === 0 && photoIndex === 0}
          key={`${photo.id}:${photo.revision}`}
          sizes="(max-width: 45rem) 100vw, (max-width: 82rem) 50vw, 33vw"
          sources={photo.sources}
          width={photo.width}
        />;
        return (
          <div className="photo-tile-shell" key={photo.id}>
          {selectionMode ? <button
            aria-label={t(photo.downloadUrl ? 'gallery.downloadSelection.photo' : 'gallery.downloadSelection.unavailablePhoto', { filename: photo.filename })}
            aria-pressed={photo.downloadUrl ? selectedIds.has(photo.id) : undefined}
            aria-controls={photo.downloadUrl ? undefined : downloadHelpId}
            className={`photo-tile photo-tile--selectable${photo.downloadUrl ? '' : ' photo-tile--unavailable'}`}
            onClick={(clickEvent) => photo.downloadUrl ? onToggleSelection(photo.id, clickEvent.shiftKey) : onUnavailablePhoto()}
            type="button"
          >
            {image}
            <span aria-hidden="true" className="photo-tile__check">{photo.downloadUrl ? '✓' : <InfoIcon />}</span>
          </button> : <Link aria-label={t('gallery.openPhoto', { filename: photo.filename })} className="photo-tile" to={`/e/${slug}/photo/${photo.id}${viewerQuery}`}>
            {image}
          </Link>}
          {!selectionMode && favoritesEnabled ? <FavoriteButton
            className="photo-tile__favorite"
            disabled={favoritePendingId !== null}
            label={t(photo.liked ? 'gallery.favorite.remove' : 'gallery.favorite.add', { filename: photo.filename })}
            liked={photo.liked}
            onToggle={() => onToggleFavorite(photo)}
          /> : null}
          {!selectionMode && retouchEnabled ? <RetouchButton
            className="photo-tile__retouch"
            disabled={retouchPendingId !== null}
            label={t(photo.selectedForRetouch ? 'gallery.retouch.remove' : 'gallery.retouch.add', { filename: photo.filename })}
            onToggle={() => onToggleRetouch(photo)}
            selected={photo.selectedForRetouch}
          /> : null}
          </div>
        );
      })}
      </div>)}
    </div>
  );
}

export function GalleryPage() {
  const { slug = '', photoId } = useParams<{ slug: string; photoId?: string }>();
  const { i18n, t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const turnstile = useRef<TurnstileChallengeHandle>(null);
  const [password, setPassword] = useState('');
  const [browserFavorites, setBrowserFavorites] = useState<{ galleryId: string; ids: Set<string> } | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [showDownloadHelp, setShowDownloadHelp] = useState(false);
  const downloadHelpId = useId();
  const lastSelectedId = useRef<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadComplete, setDownloadComplete] = useState(false);
  const [zipResult, setZipResult] = useState<{ filename: string; url: string } | null>(null);
  const downloadAbort = useRef<AbortController | null>(null);
  const selectionToolbar = useRef<HTMLElement | null>(null);
  const siteSettings = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'], retry: false, staleTime: 60_000 });
  const links = useStudioLinks(siteSettings.data);
  const showDirectory = studioLayout ? links.galleries : siteSettings.data?.galleryDirectoryEnabled !== false;
  const backDestination = showDirectory ? '/galleries' : localizedMarketingPath(links.portfolio ? '/portfolio' : '/', i18n.language);
  const backLabel = t(showDirectory ? 'gallery.backGalleries' : links.portfolio ? 'gallery.backPortfolio' : 'gallery.backHome');
  const event = useQuery({ queryKey: ['public-event', slug], queryFn: () => getPublicEvent(slug), enabled: slug.length > 0,
    retry: retryPublicGalleryRead });
  const parksDemo = siteProfile.demo.enabled && event.data?.id === 'demo-parks'
    && event.data.slug === siteProfile.demo.parksGallerySlug && event.data.access === 'public';
  const lockedGalleryPreview = useQuery({
    queryKey: ['protected-gallery-preview', slug], queryFn: () => getProtectedGalleryPreview(slug),
    enabled: event.error instanceof GalleryApiError && event.error.status === 401,
    retry: retryPublicGalleryRead,
  });
  const photos = useGalleryPhotos(slug, event.data?.revision);
  const boardEnabled = !!event.data?.selectionQuota && event.data.access === 'protected' && event.data.retouchSelectionEnabled;
  const controls = useSelection('guest', slug, boardEnabled && !event.isError && !photos.isError);
  const board = controls.board;
  const boardBusy = boardEnabled && (!board || controls.busy || controls.conflict);
  const retouchEnabled = event.data?.access === 'protected' && event.data.retouchSelectionEnabled && !board?.submittedAt;
  const favorite = useMutation({
    mutationFn: ({ photo, liked }: { photo: PublicPhoto; liked: boolean }) => setPhotoFavorite(slug, photo.id, liked),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['public-photos', slug] });
    },
  });
  const retouch = useMutation({
    mutationFn: ({ photo, selected }: { photo: PublicPhoto; selected: boolean }) => setPhotoRetouchSelection(slug, photo.id, selected),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['public-photos', slug] }); },
  });
  const onToggleFavorite = (photo: PublicPhoto) => {
    if (event.data?.access === 'public') {
      const ids = new Set(browserFavorites?.galleryId === event.data.id ? browserFavorites.ids : readBrowserFavorites(event.data.id));
      if (ids.has(photo.id)) ids.delete(photo.id);
      else ids.add(photo.id);
      writeBrowserFavorites(event.data.id, ids);
      setBrowserFavorites({ galleryId: event.data.id, ids });
      return;
    }
    if (favorite.isPending || event.data?.access !== 'protected') return;
    favorite.mutate({ photo, liked: !photo.liked });
  };
  const onToggleRetouch = (photo: PublicPhoto) => {
    if (retouch.isPending || event.data?.access !== 'protected' || !event.data.retouchSelectionEnabled) return;
    if (boardEnabled) {
      if (!board || boardBusy || board.submittedAt) return;
      if (!photo.selectedForRetouch && board.photos.length === board.quota) {
        document.getElementById('client-selection')?.scrollIntoView({ block: 'center' });
        return;
      }
      controls.change({ ...selectionFence(board), action: 'choose', photoId: photo.id, selected: !photo.selectedForRetouch });
      return;
    }
    retouch.mutate({ photo, selected: !photo.selectedForRetouch });
  };
  const { fetchNextPage, hasNextPage, isFetching } = photos;
  // A failed refresh of the loaded pages also leaves the next cursor untrusted.
  const pageError = photos.isFetchNextPageError || (photos.isRefetchError && hasNextPage);
  const unlock = useMutation({
    mutationFn: async () => {
      const token = turnstile.current
        ? await turnstile.current.requestToken()
        : await getPublicGalleryConfiguration().getTurnstileToken();
      if (!token) throw new Error('Turnstile is unavailable');
      await unlockEvent(slug, password, token);
    },
    onSuccess: () => {
      setPassword('');
      // A successful password exchange must remain successful even if the
      // following protected refetch detects an expired or rejected cookie.
      void queryClient.invalidateQueries({ queryKey: ['public-event', slug] });
      void queryClient.invalidateQueries({ queryKey: ['public-photos', slug] });
    },
  });
  const galleryId = event.data?.id;
  const localFavoriteIds = useMemo(() => galleryId
    ? browserFavorites?.galleryId === galleryId ? browserFavorites.ids : readBrowserFavorites(galleryId)
    : new Set<string>(), [galleryId, browserFavorites]);
  const allPhotos = useMemo(() => {
    const loaded = photos.data?.pages.flatMap((page) => page.photos) ?? [];
    if (board) {
      const chosen = new Set(board.photos.map((photo) => photo.id));
      return loaded.map((photo) => ({ ...photo, selectedForRetouch: chosen.has(photo.id) }));
    }
    return event.data?.access === 'public'
      ? loaded.map((photo) => ({ ...photo, liked: localFavoriteIds.has(photo.id) }))
      : loaded;
  }, [photos.data, event.data?.access, localFavoriteIds, board]);
  useEffect(() => {
    if (!galleryId || event.data?.access !== 'public') return;
    const key = browserFavoritesKey(galleryId);
    const onStorage = (change: StorageEvent) => {
      if (change.key === key || change.key === null) {
        setBrowserFavorites({ galleryId, ids: readBrowserFavorites(galleryId) });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [galleryId, event.data?.access]);
  const searchResults = useMemo(() => readFaceSearchResults(slug), [slug]);
  const faceSearchActive = useFaceSearchAccess(event.data);
  const matchedPhotoIds = useMemo(() => faceSearchActive ? searchResults.matchedPhotoIds : [],
    [faceSearchActive, searchResults.matchedPhotoIds]);
  const nearbyPhotoIds = useMemo(() => {
    if (!faceSearchActive || !event.data?.nearbySearchEnabled) return [];
    const matched = new Set(matchedPhotoIds);
    return searchResults.nearbyPhotoIds.filter((id) => !matched.has(id));
  }, [event.data?.nearbySearchEnabled, faceSearchActive, matchedPhotoIds, searchResults.nearbyPhotoIds]);
  const foundPhotoIds = useMemo(() => [...matchedPhotoIds, ...nearbyPhotoIds], [matchedPhotoIds, nearbyPhotoIds]);
  const matchesView = searchParams.get('view') === 'matches' && foundPhotoIds.length > 0
    && (!photoId || foundPhotoIds.includes(photoId));
  const photosById = useMemo(() => new Map(allPhotos.map((photo) => [photo.id, photo])), [allPhotos]);
  const matchedPhotos = useMemo(() => matchedPhotoIds.flatMap((id) => {
    const photo = photosById.get(id);
    return photo ? [photo] : [];
  }), [matchedPhotoIds, photosById]);
  const nearbyPhotos = useMemo(() => nearbyPhotoIds.flatMap((id) => {
    const photo = photosById.get(id);
    return photo ? [photo] : [];
  }), [nearbyPhotoIds, photosById]);
  const visiblePhotos = useMemo(() => matchesView ? [...matchedPhotos, ...nearbyPhotos] : allPhotos,
    [allPhotos, matchedPhotos, matchesView, nearbyPhotos]);
  const published = photos.data?.pages[0]?.totalPublished;
  const galleryTotal = !hasNextPage ? allPhotos.length
    : published !== undefined && published > allPhotos.length ? published : null;
  const pendingMatches = matchesView && hasNextPage && visiblePhotos.length < foundPhotoIds.length;
  const returnToFind = searchParams.get('return') === 'find';
  const viewerSearch = new URLSearchParams();
  if (matchesView) viewerSearch.set('view', 'matches');
  if (returnToFind) viewerSearch.set('return', 'find');
  const viewerQuery = viewerSearch.size > 0 ? `?${viewerSearch.toString()}` : '';
  const selected = photoId ? photosById.get(photoId) : undefined;
  const selectedPhotos = useMemo(() => allPhotos.filter((photo) => selectedIds.has(photo.id) && photo.downloadUrl), [allPhotos, selectedIds]);
  const downloadablePhotos = useMemo(() => visiblePhotos.filter((photo) => photo.downloadUrl), [visiblePhotos]);
  const supportsFolder = supportsSeparatePhotoDownloads();
  const gridFavorites = { favoritesEnabled: Boolean(event.data), imagesEnabled: !selected, retouchEnabled, favoritePendingId: favorite.isPending ? favorite.variables.photo.id : null, onToggleFavorite,
    retouchPendingId: boardBusy ? 'busy' : retouch.isPending ? retouch.variables.photo.id : null, onToggleRetouch };

  useEffect(() => { lastSelectedId.current = null; }, [matchesView]);

  useEffect(() => () => {
    if (zipResult) URL.revokeObjectURL(zipResult.url);
  }, [zipResult]);

  useEffect(() => () => downloadAbort.current?.abort(), []);

  useEffect(() => {
    const toolbar = selectionToolbar.current;
    const main = toolbar?.closest<HTMLElement>('.public-main');
    const masthead = toolbar?.closest('.public-shell')?.querySelector<HTMLElement>('.public-masthead');
    if (!toolbar || !main) return;
    const measure = () => {
      const position = masthead ? getComputedStyle(masthead).position : '';
      const offset = masthead && (position === 'sticky' || position === 'fixed') ? masthead.offsetHeight : 0;
      main.style.setProperty('--gallery-toolbar-top', `${offset}px`);
      main.style.setProperty('--gallery-toolbar-height', `${toolbar.offsetHeight}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    if (masthead) observer.observe(masthead);
    return () => {
      observer.disconnect();
      main.style.removeProperty('--gallery-toolbar-top');
      main.style.removeProperty('--gallery-toolbar-height');
    };
  }, [selectionMode]);

  const resetDownloadResult = () => {
    setZipResult(null);
    setDownloadError(null);
    setDownloadComplete(false);
  };

  const toggleSelection = (id: string, shiftKey: boolean) => {
    if (downloadAbort.current) return;
    const targetIndex = visiblePhotos.findIndex((photo) => photo.id === id && photo.downloadUrl);
    if (targetIndex < 0) return;
    resetDownloadResult();
    const anchorIndex = shiftKey && lastSelectedId.current
      ? visiblePhotos.findIndex((photo) => photo.id === lastSelectedId.current && photo.downloadUrl)
      : -1;
    setSelectedIds((current) => {
      const next = new Set(current);
      if (anchorIndex >= 0) {
        for (const photo of visiblePhotos.slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1)) {
          if (photo.downloadUrl) next.add(photo.id);
        }
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastSelectedId.current = id;
  };

  useEffect(() => {
    if (!selectionMode || photoId) return;
    const onSelectAll = (keyEvent: KeyboardEvent) => {
      if (keyEvent.defaultPrevented || keyEvent.altKey || !(keyEvent.ctrlKey || keyEvent.metaKey) || keyEvent.key.toLowerCase() !== 'a') return;
      const target = keyEvent.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;
      if (downloadAbort.current || downloadablePhotos.length === 0) return;
      keyEvent.preventDefault();
      setZipResult(null);
      setDownloadError(null);
      setDownloadComplete(false);
      setSelectedIds((current) => new Set([...current, ...downloadablePhotos.map((photo) => photo.id)]));
      lastSelectedId.current = null;
    };
    document.addEventListener('keydown', onSelectAll);
    return () => document.removeEventListener('keydown', onSelectAll);
  }, [downloadablePhotos, photoId, selectionMode]);

  const beginDownload = async (mode: 'folder' | 'zip') => {
    if (selectedPhotos.length < 2 || downloadAbort.current) return;
    resetDownloadResult();
    const controller = new AbortController();
    downloadAbort.current = controller;
    setDownloadProgress(0);
    try {
      if (mode === 'folder') {
        // The picker runs before any network await so it retains the click's user activation.
        const directory = await choosePhotoDirectory();
        await savePhotosSeparately(selectedPhotos, directory, controller.signal, setDownloadProgress);
        setDownloadComplete(true);
      } else {
        const blob = await createPhotoZip(selectedPhotos, controller.signal, setDownloadProgress);
        if (!controller.signal.aborted) setZipResult({ filename: photoZipFilename(slug), url: URL.createObjectURL(blob) });
      }
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof DOMException && error.name === 'AbortError')) {
        setDownloadError(error instanceof PhotoDownloadError ? error.code : 'network');
      }
    } finally {
      downloadAbort.current = null;
      setDownloadProgress(null);
    }
  };
  const accessRequired = (event.error instanceof GalleryApiError && event.error.status === 401)
    || (photos.error instanceof GalleryApiError && photos.error.status === 401);
  const lockedPreview = lockedGalleryPreview.data;
  const isPrivateDemo = siteProfile.demo.enabled && slug === siteProfile.demo.privateGallerySlug;
  const accessError = event.error instanceof GalleryApiError
    ? event.error
    : photos.error instanceof GalleryApiError
      ? photos.error
      : null;
  const accessSessionError = accessError?.code === 'EVENT_GRANT_INVALID'
    || accessError?.code === 'EVENT_GRANT_STALE';
  const unlockErrorKey = galleryUnlockErrorKey(unlock.error);
  const unlockForm = (
    <form className="unlock-card" onSubmit={(submitEvent) => { submitEvent.preventDefault(); unlock.mutate(); }}>
      <h2>{t('gallery.protectedTitle')}</h2>
      <p>{t('gallery.protectedHelp')}</p>
      {accessSessionError ? <p role="alert">{t('gallery.accessSessionError')}</p> : null}
      {isPrivateDemo ? (
        <p className="demo-credential">
          <span>{t('gallery.demo.password')}</span>
          <code>{siteProfile.demo.privateGalleryPassword}</code>
        </p>
      ) : null}
      <Input autoComplete="current-password" label={t('gallery.password')} onChange={(changeEvent) => setPassword(changeEvent.target.value)} required type="password" value={password} />
      <TurnstileChallenge ref={turnstile} />
      {unlock.isError ? <p role="alert">{t(unlockErrorKey)}</p> : null}
      <Button disabled={unlock.isPending} type="submit">{t('gallery.unlock')}</Button>
    </form>
  );

  // A failed automatic page stays paused until an explicit retry. A cursor
  // from an older gallery revision must be replaced by rereading page one.
  const loadMore = () => {
    if (isFetching) return;
    if (photos.isRefetchError || (photos.error instanceof GalleryApiError && photos.error.status === 409)) {
      void event.refetch({ cancelRefetch: false });
      void photos.refetch({ cancelRefetch: false });
      return;
    }
    void fetchNextPage({ cancelRefetch: false });
  };
  const needsViewerPage = Boolean(photoId) && (!selected || (!matchesView && allPhotos.slice(-3).includes(selected)));
  const canLoadPage = hasNextPage && !isFetching && !photos.isError && !event.isError;
  useEffect(() => {
    if (canLoadPage && (needsViewerPage || pendingMatches)) void fetchNextPage({ cancelRefetch: false });
  }, [canLoadPage, fetchNextPage, needsViewerPage, pendingMatches, photos.data]);

  const lockedCopy = lockedPreview ? galleryText(lockedPreview, i18n.language) : null;
  const eventCopy = event.data ? galleryText(event.data, i18n.language) : null;
  const end = event.data?.accessEndsAt ?? lockedPreview?.accessEndsAt;
  const deadline = end ? Date.parse(end) : null;
  const now = useDeadlineClock([deadline]);
  if (deadline !== null && now >= deadline) return <PublicLayout><p role="alert">{t('gallery.unavailable')}</p></PublicLayout>;
  if (event.isPending) return <PublicLayout wide><Spinner label={t('gallery.loading')} /></PublicLayout>;
  if (accessRequired) return <PublicLayout wide>
    {lockedPreview ? <header className="gallery-heading">
      <BackLink to={backDestination}>{backLabel}</BackLink>
      <div className="gallery-heading__hero gallery-heading__hero--compact">
        <div className="gallery-heading__copy">
          <p className="gallery-heading__eyebrow">{t('gallery.headingPrivate')}</p>
           <h1>{lockedCopy?.title}</h1>
          <p className="gallery-heading__date">{galleryDateLabel(lockedPreview, i18n.language)}</p>
           {lockedCopy?.description ? <p className="gallery-heading__description">{lockedCopy.description}</p> : null}
        </div>
      </div>
    </header> : null}
    {unlockForm}
  </PublicLayout>;
  if (event.isError || !event.data || (photos.error instanceof GalleryApiError && [403, 404].includes(photos.error.status))) return <PublicLayout><p role="alert">{t('gallery.unavailable')}</p></PublicLayout>;
  // A direct link may span several pages. Avoid mounting cards, loading
  // their previews and reflowing the grid for each intermediate response.
  if (photoId && !selected && !photos.isError && (photos.isPending || hasNextPage)) {
    return <PublicLayout wide>
      <BackLink to={`/e/${event.data.slug}`}>{t('gallery.browsePhotos')}</BackLink>
      <Spinner label={t('gallery.loading')} />
    </PublicLayout>;
  }

  return (
    <PublicLayout wide>
      <header className="gallery-heading">
        <BackLink to={backDestination}>{backLabel}</BackLink>
        <div className={`gallery-heading__hero gallery-heading__hero--compact${parksDemo && event.data.coverPhotoUrl ? ' gallery-heading__hero--parks' : ''}`}>
          {parksDemo && event.data.coverPhotoUrl ? <ProgressivePhoto alt="" className="gallery-heading__park-cover"
            width={3} height={2} immediate priority sizes="(max-width: 48rem) 100vw, 50vw" sources={coverPhotoSources(event.data.coverPhotoUrl)} /> : null}
          <div className="gallery-heading__copy">
            <p className="gallery-heading__eyebrow">{t(parksDemo ? 'gallery.demo.parksEyebrow' : event.data.access === 'protected' ? 'gallery.headingPrivate' : 'gallery.headingEyebrow')}</p>
             <h1>{eventCopy?.title}</h1>
            {!parksDemo ? <p className="gallery-heading__date">{galleryDateLabel(event.data, i18n.language)}</p> : null}
             {eventCopy?.description ? <p className="gallery-heading__description">{eventCopy.description}</p> : null}
            <div className="gallery-heading__actions">
              <a className="button button--primary" href="#gallery-photos">{t('gallery.browsePhotos')}</a>
              {parksDemo ? <a className="gallery-heading__credits" href="https://github.com/lbouriez/Cadrora/blob/main/demo/seed/parks/CREDITS.md"
                rel="noopener noreferrer" target="_blank">{t('gallery.demo.parksCredits')}</a> : null}
              {siteProfile.demo.enabled && event.data.access === 'public' && event.data.slug === siteProfile.demo.publicGallerySlug
                ? <DemoSelections photos={allPhotos} title={eventCopy?.title ?? event.data.title} /> : null}
              {faceSearchActive ? <Link className="button button--secondary" to={`/e/${event.data.slug}/find`}>{t('faceFind.open')}</Link> : null}
              {event.data.allowDownloads && allPhotos.some((photo) => photo.downloadUrl) ? (
                <Button disabled={downloadProgress !== null} onClick={() => { setSelectionMode((current) => !current); setSelectedIds(new Set()); setShowDownloadHelp(false); lastSelectedId.current = null; resetDownloadResult(); }} variant="secondary">
                  {selectionMode ? t('gallery.downloadSelection.done') : t('gallery.downloadSelection.start')}
                </Button>
              ) : null}
            </div>
            {!boardEnabled ? <p className="gallery-heading__hint">{t(event.data.access === 'protected'
              ? event.data.retouchSelectionEnabled ? 'gallery.retouch.help' : 'gallery.favorite.shared'
              : 'gallery.favorite.local')}</p> : null}
          </div>
        </div>
        {event.data.visibility === 'unlisted' ? <p className="gallery-notice">{t('gallery.unlisted')}</p> : null}
        {deadline !== null ? <p className="gallery-meta">{t('gallery.retention', { date: galleryDeadlineLabel(deadline, i18n.language, event.data.timezone) })}</p> : null}
        {foundPhotoIds.length > 0 ? (
          <div aria-label={t('gallery.photoFilter.label')} className="gallery-filter" role="group">
            <button aria-pressed={!matchesView} onClick={() => setSearchParams({})} type="button">{t('gallery.photoFilter.all')}</button>
            <button aria-pressed={matchesView} onClick={() => setSearchParams({ view: 'matches' })} type="button">
              {t('gallery.photoFilter.matches', { count: foundPhotoIds.length })}
            </button>
          </div>
        ) : null}
      </header>

      {boardEnabled && !photos.isError ? (
        <GuestSelection key={event.data.id} galleryId={event.data.id} controls={controls} />
      ) : null}
      {favorite.isError ? <p role="alert">{t('gallery.favorite.error')}</p> : null}
      {retouch.isError ? <p role="alert">{t('gallery.retouch.error')}</p> : null}

      {photos.isPending ? <Spinner label={t('gallery.loading')} /> : null}
      {photos.isError && !pageError ? <p role="alert">{t('gallery.unavailable')}</p> : null}
      {photos.isSuccess && allPhotos.length === 0 ? <p>{t('gallery.empty')}</p> : null}
      {selectionMode && event.data.allowDownloads ? (
        <section aria-label={t('gallery.downloadSelection.label')} className="gallery-download-selection" ref={selectionToolbar}>
          <p aria-live="polite" aria-atomic="true">{t('gallery.downloadSelection.count', { count: selectedPhotos.length })}</p>
          <div className="gallery-download-selection__actions">
            {selectedPhotos.length === 1 ? <a className="button button--primary" download href={selectedPhotos[0]?.downloadUrl ?? undefined}>{t('gallery.download')}</a> : null}
            {selectedPhotos.length > 1 && supportsFolder ? (
              <Button disabled={downloadProgress !== null} onClick={() => void beginDownload('folder')} variant={downloadError === 'folder' ? 'secondary' : 'primary'}>
                {t('gallery.downloadSelection.saveSeparate', { count: selectedPhotos.length })}
              </Button>
            ) : null}
            {selectedPhotos.length > 1 ? (
              <Button disabled={downloadProgress !== null || selectedPhotos.length > MAX_ZIP_PHOTOS} onClick={() => void beginDownload('zip')} variant={supportsFolder && downloadError !== 'folder' ? 'secondary' : 'primary'}>
                {t('gallery.downloadSelection.makeZip', { count: selectedPhotos.length })}
              </Button>
            ) : null}
            {downloadProgress !== null ? <Button onClick={() => downloadAbort.current?.abort()} variant="secondary">{t('gallery.downloadSelection.cancel')}</Button> : null}
            {zipResult ? <a className="button button--primary" download={zipResult.filename} href={zipResult.url}>{t('gallery.downloadSelection.saveZip')}</a> : null}
            <div className="gallery-download-selection__select-all">
              <Button disabled={downloadProgress !== null || downloadablePhotos.length === 0} onClick={() => { resetDownloadResult(); setSelectedIds((current) => new Set([...current, ...downloadablePhotos.map((photo) => photo.id)])); lastSelectedId.current = null; }} variant="secondary">
                {t('gallery.downloadSelection.selectVisible')}
              </Button>
              <IconButton aria-controls={downloadHelpId} aria-expanded={showDownloadHelp} aria-label={t('gallery.downloadSelection.helpLabel')} onClick={() => setShowDownloadHelp((current) => !current)}><InfoIcon /></IconButton>
            </div>
            <Button disabled={downloadProgress !== null || selectedPhotos.length === 0} onClick={() => { setSelectedIds(new Set()); lastSelectedId.current = null; resetDownloadResult(); }} variant="secondary">
              {t('gallery.downloadSelection.clear')}
            </Button>
          </div>
          <p className="gallery-download-selection__help" hidden={!showDownloadHelp} id={downloadHelpId}>{t('gallery.downloadSelection.help', { available: downloadablePhotos.length, total: visiblePhotos.length })}</p>
          {downloadProgress !== null ? <p role="status">{t('gallery.downloadSelection.progress', { current: downloadProgress, total: selectedPhotos.length })}</p> : null}
          {downloadComplete ? <p role="status">{t('gallery.downloadSelection.complete', { count: selectedPhotos.length })}</p> : null}
          {downloadError ? <p role="alert">{t(`gallery.downloadSelection.errors.${downloadError}`)}</p> : null}
          {selectedPhotos.length > MAX_ZIP_PHOTOS ? <p>{t('gallery.downloadSelection.zipLimit')}</p> : null}
        </section>
      ) : null}
      <section aria-label={t('gallery.browsePhotos')} id="gallery-photos">
      {matchesView ? (
        <>
          <p className="gallery-filter__summary">{t('gallery.photoFilter.summary', { matchCount: matchedPhotoIds.length, nearbyCount: nearbyPhotoIds.length })}</p>
          <section aria-labelledby="gallery-matches-heading" className="gallery-found-group">
            <div className="gallery-found-group__heading">
              <h2 id="gallery-matches-heading">{t('gallery.photoFilter.matchesHeading')}</h2>
              <span>{matchedPhotoIds.length}</span>
            </div>
            <p>{t('gallery.photoFilter.matchesHelp')}</p>
            <GalleryPhotoGrid {...gridFavorites} downloadHelpId={downloadHelpId} onToggleSelection={toggleSelection} onUnavailablePhoto={() => setShowDownloadHelp(true)} photos={matchedPhotos} selectedIds={selectedIds} selectionMode={selectionMode} slug={event.data.slug} viewerQuery={viewerQuery} />
          </section>
          {nearbyPhotoIds.length > 0 ? (
            <section aria-labelledby="gallery-nearby-heading" className="gallery-found-group gallery-found-group--nearby">
              <div className="gallery-found-group__heading">
                <h2 id="gallery-nearby-heading">{t('gallery.photoFilter.nearbyHeading')}</h2>
                <span>{nearbyPhotoIds.length}</span>
              </div>
              <p>{t('gallery.photoFilter.nearbyHelp')}</p>
              <GalleryPhotoGrid {...gridFavorites} downloadHelpId={downloadHelpId} onToggleSelection={toggleSelection} onUnavailablePhoto={() => setShowDownloadHelp(true)} photos={nearbyPhotos} selectedIds={selectedIds} selectionMode={selectionMode} slug={event.data.slug} viewerQuery={viewerQuery} />
            </section>
          ) : null}
        </>
      ) : <GalleryPhotoGrid {...gridFavorites} downloadHelpId={downloadHelpId} onToggleSelection={toggleSelection} onUnavailablePhoto={() => setShowDownloadHelp(true)} photos={allPhotos} selectedIds={selectedIds} selectionMode={selectionMode} slug={event.data.slug} viewerQuery={viewerQuery} />}
      {pendingMatches && !photos.isError ? <Spinner label={t('gallery.photoFilter.loading')} /> : null}
      {parksDemo && photos.isSuccess && galleryTotal !== null ? <p className="gallery-park-count">{t('gallery.demo.parksCount', { shown: allPhotos.length, total: galleryTotal })}</p> : null}
      {!selected && (!matchesView || pageError) ? <InfiniteLoadMore error={pageError} hasMore={Boolean(photos.hasNextPage)}
        errorLabel={t('gallery.partialLoad')} loadLabel={t('gallery.loadMore')} loading={isFetching} loadingLabel={t('gallery.loading')}
        onLoadMore={loadMore} /> : null}
      {matchesView && !photos.hasNextPage && visiblePhotos.length === 0 ? <p>{t('gallery.photoFilter.empty')}</p> : null}
      </section>
      {photoId && !selected && !photos.hasNextPage && !photos.isPending ? <p role="alert">{t('gallery.unavailable')}</p> : null}
      {photoId && selected ? (
        <PhotoViewer
          onClose={() => {
            void navigate(returnToFind ? `/e/${event.data.slug}/find#face-search-results` : `/e/${event.data.slug}${matchesView ? '?view=matches' : ''}`);
          }}
          onSelect={(photo) => { void navigate(`/e/${event.data.slug}/photo/${photo.id}${viewerQuery}`); }}
          photo={selected}
          photos={visiblePhotos}
          total={matchesView ? pendingMatches ? foundPhotoIds.length : visiblePhotos.length : galleryTotal}
          position={pendingMatches ? foundPhotoIds.indexOf(selected.id) + 1 : undefined}
          onRailEnd={canLoadPage && !matchesView ? loadMore : undefined}
          onRetryPage={pageError && !isFetching ? loadMore : undefined}
          favoriteEnabled
          retouchEnabled={retouchEnabled}
          favoritePending={favorite.isPending}
          retouchPending={retouch.isPending || boardBusy}
          onToggleFavorite={onToggleFavorite}
          onToggleRetouch={onToggleRetouch}
          showMetadata={event.data.showPhotoMetadata}
          timezone={event.data.timezone}
        />
      ) : null}
    </PublicLayout>
  );
}
