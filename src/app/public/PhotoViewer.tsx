import useEmblaCarousel from 'embla-carousel-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { galleryDateTimeFormat } from '../../shared/galleryDate';
import { Button, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, FavoriteButton, IconButton, InfoIcon, Modal, ProgressivePhoto, RetouchButton, ZoomIcon } from '../components';
import { usePhotoZoom } from './usePhotoZoom';

export interface ViewerPhoto {
  id: string;
  filename: string;
  width: number;
  height: number;
  revision: number;
  sources: { url: string; width: number; height: number }[];
  capturedAt?: string | null;
  downloadUrl?: string | null;
  liked?: boolean;
  selectedForRetouch?: boolean;
}

interface PhotoViewerProps<Photo extends ViewerPhoto> {
  favoriteEnabled: boolean;
  retouchEnabled: boolean;
  favoritePending: boolean;
  retouchPending: boolean;
  onClose: () => void;
  onSelect: (photo: Photo) => void;
  onToggleFavorite: (photo: Photo) => void;
  onToggleRetouch: (photo: Photo) => void;
  photo: Photo;
  photos: Photo[];
  /** A missing prop means a complete collection. Null means an older paginated response. */
  total?: number | null;
  position?: number | undefined;
  onRailEnd?: (() => void) | undefined;
  onRetryPage?: (() => void) | undefined;
  showMetadata: boolean;
  timezone: string;
}

function formatCapturedAt(value: string | null, language: string, timezone: string): string | null {
  if (!value) return null;
  return galleryDateTimeFormat(language, timezone, { dateStyle: 'long', timeStyle: 'long' }).format(new Date(value));
}

export function PhotoViewer<Photo extends ViewerPhoto>({ favoriteEnabled, retouchEnabled, favoritePending, retouchPending, onClose, onSelect, onToggleFavorite, onToggleRetouch, photo, photos, showMetadata, timezone, total = photos.length, position, onRailEnd, onRetryPage }: PhotoViewerProps<Photo>) {
  const { i18n, t } = useTranslation();
  const metadataId = useId();
  const railId = useId();
  const counter = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState<'visible' | 'hidden' | 'rail' | { metadata: string }>('visible');
  const metadataOpen = typeof panel === 'object' && panel.metadata === photo.id;
  const railOpen = panel === 'rail';
  const hidden = panel === 'hidden';
  const index = photos.findIndex((candidate) => candidate.id === photo.id);
  const current = position ?? index + 1;
  const label = total === null ? t('gallery.photoNumber', { current }) : t('gallery.photoOf', { current, total });
  const activeThumbnail = useRef<HTMLButtonElement>(null);
  const previous = index > 0 ? photos[index - 1] : undefined;
  const next = index >= 0 ? photos[index + 1] : undefined;
  // A deep link can open far from the only slides with images. Position the
  // strip before Embla measures it, then let Embla own the transform. Keep the
  // initial option stable so a swipe doesn't rebuild the carousel.
  const [startIndex] = useState(() => Math.max(0, index));
  const [carouselRef, carousel] = useEmblaCarousel({
    align: 'center', loop: false, startIndex,
    watchDrag: (api, event) => !api.rootNode().hasAttribute('data-zoomed') && (!('touches' in event) || event.touches.length === 1),
    breakpoints: { '(prefers-reduced-motion: reduce)': { duration: 0 } },
  });
  const capturedAt = formatCapturedAt(photo.capturedAt ?? null, i18n.language, timezone);
  const toggleControls = () => {
    carousel?.rootNode().focus({ preventScroll: true });
    setPanel(hidden || railOpen || metadataOpen ? 'visible' : 'hidden');
  };
  const { zoomed, toggleZoom } = usePhotoZoom(carousel?.rootNode(), `${photo.id}:${photo.revision}`, toggleControls);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      // Tab is trapped on the photo itself when all other controls are hidden.
      if (event.key === 'Tab' && hidden) setPanel('visible');
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
      if (event.key === 'ArrowLeft' && previous) onSelect(previous);
      if (event.key === 'ArrowRight' && next) onSelect(next);
      if ((!zoomed && event.key === '+') || (zoomed && (event.key === '-' || event.key === '0'))) toggleZoom();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [hidden, next, onClose, onSelect, previous, toggleZoom, zoomed]);

  useLayoutEffect(() => {
    const button = activeThumbnail.current;
    const rail = button?.parentElement;
    if (!button || !rail) return;
    const reveal = () => {
      const bounds = rail.getBoundingClientRect();
      const thumbnail = button.getBoundingClientRect();
      if (thumbnail.left < bounds.left || thumbnail.right > bounds.right) {
        rail.scrollLeft += thumbnail.left - bounds.left + (thumbnail.width - bounds.width) / 2;
      }
    };
    reveal();
    if (rail.contains(document.activeElement)) button.focus({ preventScroll: true });
    const observer = new ResizeObserver(reveal);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [index, photo.id, railOpen]);

  useLayoutEffect(() => {
    if (!carousel) return undefined;
    const selectPhoto = () => {
      const selected = photos[carousel.selectedScrollSnap()];
      if (selected && selected.id !== photo.id) onSelect(selected);
    };
    // The route may resolve before Embla has measured newly appended slides.
    const sync = () => {
      if (carousel.selectedScrollSnap() !== index) carousel.scrollTo(index, true);
    };
    sync();
    carousel.on('reInit', sync);
    carousel.on('select', selectPhoto);
    return () => {
      carousel.off('reInit', sync);
      carousel.off('select', selectPhoto);
    };
  }, [carousel, index, onSelect, photo.id, photos]);

  const header = (
    <>
      <div className="photo-viewer__tools">
        <button aria-controls={railId} aria-expanded={railOpen}
          aria-label={t(railOpen ? 'gallery.hideThumbnails' : 'gallery.showThumbnails', { position: label })}
          className="photo-viewer__counter" onClick={() => setPanel(railOpen ? 'visible' : 'rail')} ref={counter} type="button">
          <span aria-live="polite" aria-atomic="true">
            <strong>{current}</strong>{total !== null ? <> {t('gallery.viewerCount', { total })}</> : null}
          </span>
          <ChevronRightIcon />
        </button>
        <div className="photo-viewer__extra">
          {showMetadata ? (
            <IconButton aria-controls={metadataId} aria-expanded={metadataOpen}
              aria-label={metadataOpen ? t('gallery.metadata.hide') : t('gallery.metadata.show')}
              className="photo-viewer__info"
              onClick={() => setPanel(metadataOpen ? 'visible' : { metadata: photo.id })}>
              <InfoIcon />
            </IconButton>
          ) : null}
          {retouchEnabled ? <RetouchButton className="photo-viewer__retouch" disabled={retouchPending}
            label={t(photo.selectedForRetouch ? 'gallery.retouch.remove' : 'gallery.retouch.add', { filename: photo.filename })}
            onToggle={() => onToggleRetouch(photo)} selected={Boolean(photo.selectedForRetouch)} /> : null}
          {photo.downloadUrl ? <a aria-label={t('gallery.download')} className="icon-button icon-button--secondary photo-viewer__download" download href={photo.downloadUrl} title={t('gallery.download')}><DownloadIcon /></a> : null}
        </div>
      </div>
      <IconButton aria-label={t(zoomed ? 'gallery.zoomOut' : 'gallery.zoomIn')} className="photo-viewer__zoom" onClick={toggleZoom}>
        <ZoomIcon zoomed={zoomed} />
      </IconButton>
      {showMetadata && metadataOpen ? (
        <aside className="photo-viewer__metadata" id={metadataId}>
          <h3>{t('gallery.metadata.title')}</h3>
          <dl>
            <div><dt>{t('gallery.metadata.filename')}</dt><dd>{photo.filename}</dd></div>
            {capturedAt ? <div><dt>{t('gallery.metadata.capturedAt')}</dt><dd>{capturedAt}</dd></div> : null}
            <div><dt>{t('gallery.metadata.dimensions')}</dt><dd>{t('gallery.metadata.dimensionsValue', { width: photo.width, height: photo.height })}</dd></div>
          </dl>
        </aside>
      ) : null}
      <div aria-label={label} className="photo-viewer__rail" hidden={!railOpen} id={railId} role="group" onScroll={({ currentTarget: rail }) => {
        if (rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1) onRailEnd?.();
      }}>
        {railOpen ? photos.map((candidate) => {
          const selected = candidate.id === photo.id;
          return (
            <button ref={selected ? activeThumbnail : undefined} aria-current={selected ? 'true' : undefined}
              aria-label={t('gallery.selectPhoto', { filename: candidate.filename })} key={candidate.id}
              onClick={() => {
                onSelect(candidate);
                setPanel('visible');
                counter.current?.focus({ preventScroll: true });
              }} tabIndex={selected ? 0 : -1} type="button">
              <ProgressivePhoto alt="" height={candidate.height} lazyPreview maxQuality="preview" sizes="44px" sources={candidate.sources} width={candidate.width} />
            </button>
          );
        }) : null}
      </div>
    </>
  );

  return (
    <Modal backdropClassName="modal-backdrop--photo-viewer"
      className={hidden ? 'modal--photo-viewer photo-viewer--hidden' : 'modal--photo-viewer'}
      closeLabel={t('gallery.closeViewer')} headerContent={header} onClose={onClose} open title={label}>
      <div className="photo-viewer">
        <button aria-label={t(hidden ? 'gallery.showControls' : 'gallery.hideControls', { filename: photo.filename })}
          className="photo-viewer__viewport" onClick={(event) => { if (event.detail === 0) toggleControls(); }}
          ref={carouselRef} type="button">
          <span className="photo-viewer__container" style={{ transform: `translate3d(${-100 * startIndex}%, 0, 0)` }}>
            {photos.map((candidate, candidateIndex) => {
              const selected = candidate.id === photo.id;
              const nearby = Math.abs(candidateIndex - index) <= 1;
              return (
                <span aria-hidden={!selected} className="photo-viewer__slide" key={`${candidate.id}:${candidate.revision}`}>
                  {nearby ? <ProgressivePhoto alt={selected ? candidate.filename : ''} className="photo-viewer__image" fit="contain"
                    height={candidate.height} immediate maxQuality={selected ? 'full' : 'medium'} priority={selected}
                    responsiveSizes={selected && zoomed ? `${candidate.width}px` : undefined} sizes="100vw"
                    sources={candidate.sources} style={{ width: `min(100%, ${100 * candidate.width / candidate.height}dvh)` }}
                    visualReadyAt="display" width={candidate.width} /> : null}
                </span>
              );
            })}
          </span>
        </button>
        {onRetryPage ? <div className="photo-viewer__retry" role="alert">
          <Button onClick={onRetryPage}>{t('gallery.retryPhotos')}</Button>
        </div> : null}
        <div className="photo-viewer__controls">
          <IconButton aria-label={t('gallery.previousPhoto')} className="photo-viewer__arrow photo-viewer__arrow--previous" disabled={!previous} onClick={() => carousel?.scrollPrev()}><ChevronLeftIcon /></IconButton>
          {favoriteEnabled ? <FavoriteButton
            className="photo-viewer__favorite"
            disabled={favoritePending}
            label={t(photo.liked ? 'gallery.favorite.remove' : 'gallery.favorite.add', { filename: photo.filename })}
            liked={Boolean(photo.liked)}
            onToggle={() => onToggleFavorite(photo)}
          /> : null}
          <IconButton aria-label={t('gallery.nextPhoto')} className="photo-viewer__arrow photo-viewer__arrow--next" disabled={!next} onClick={() => carousel?.scrollNext()}><ChevronRightIcon /></IconButton>
        </div>
      </div>
    </Modal>
  );
}
