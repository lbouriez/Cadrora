import useEmblaCarousel from 'embla-carousel-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { galleryDateTimeFormat } from '../../shared/galleryDate';
import { Button, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, FavoriteButton, IconButton, InfoIcon, Modal, ProgressivePhoto, RetouchButton } from '../components';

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
  const [metadataState, setMetadataState] = useState({ open: false, photoId: photo.id });
  const metadataOpen = metadataState.photoId === photo.id && metadataState.open;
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
  const [carouselRef, carousel] = useEmblaCarousel({ align: 'center', loop: false, startIndex });
  const capturedAt = formatCapturedAt(photo.capturedAt ?? null, i18n.language, timezone);
  const aspectRatio = photo.width / photo.height;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
      if (event.key === 'ArrowLeft' && previous) onSelect(previous);
      if (event.key === 'ArrowRight' && next) onSelect(next);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [next, onClose, onSelect, previous]);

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
    const observer = new ResizeObserver(reveal);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [index, photo.id]);

  useLayoutEffect(() => {
    if (!carousel) return undefined;
    const selectPhoto = () => {
      const selected = photos[carousel.selectedScrollSnap()];
      if (selected && selected.id !== photo.id) onSelect(selected);
    };
    // The route may resolve before Embla has measured newly appended slides.
    const sync = () => carousel.scrollTo(index, true);
    sync();
    carousel.on('reInit', sync);
    carousel.on('select', selectPhoto);
    return () => {
      carousel.off('reInit', sync);
      carousel.off('select', selectPhoto);
    };
  }, [carousel, index, onSelect, photo.id, photos]);

  return (
    <Modal backdropClassName="modal-backdrop--photo-viewer" className="modal--photo-viewer" closeLabel={t('gallery.closeViewer')} onClose={onClose} open
      style={{
        width: `min(var(--photo-viewer-max-width), calc(var(--photo-viewer-max-height) * ${aspectRatio}))`,
        height: `min(var(--photo-viewer-max-height), calc(var(--photo-viewer-max-width) / ${aspectRatio}))`,
      }}
      title={label}>
      <div className="photo-viewer">
        <div className="photo-viewer__viewport" ref={carouselRef}>
          <div className="photo-viewer__container" style={{ transform: `translate3d(${-100 * startIndex}%, 0, 0)` }}>
            {photos.map((candidate, candidateIndex) => {
              const selected = candidate.id === photo.id;
              const nearby = Math.abs(candidateIndex - index) <= 1;
              return (
                <div aria-hidden={!selected} className="photo-viewer__slide" key={`${candidate.id}:${candidate.revision}`}>
                  {nearby ? <ProgressivePhoto alt={selected ? candidate.filename : ''} className="photo-viewer__image"
                    height={candidate.height} immediate maxQuality={selected ? 'full' : 'medium'} priority={selected}
                    sizes="100vw" sources={candidate.sources} visualReadyAt="display" width={candidate.width} /> : null}
                </div>
              );
            })}
          </div>
        </div>
        <IconButton aria-label={t('gallery.previousPhoto')} className="photo-viewer__arrow photo-viewer__arrow--previous" disabled={!previous} onClick={() => carousel?.scrollPrev()}><ChevronLeftIcon /></IconButton>
        <IconButton aria-label={t('gallery.nextPhoto')} className="photo-viewer__arrow photo-viewer__arrow--next" disabled={!next} onClick={() => carousel?.scrollNext()}><ChevronRightIcon /></IconButton>
        {onRetryPage ? <div className="photo-viewer__retry" role="alert">
          <Button onClick={onRetryPage}>{t('gallery.retryPhotos')}</Button>
        </div> : null}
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
        <div className="photo-viewer__controls">
          {total !== null ? <div aria-label={label} className="photo-viewer__progress" role="progressbar"
            aria-valuemin={1} aria-valuemax={total} aria-valuenow={current}>
            <span style={{ width: `${(current / total) * 100}%` }} />
          </div> : null}
          {showMetadata ? (
            <IconButton
              aria-controls={metadataId}
              aria-expanded={metadataOpen}
              aria-label={metadataOpen ? t('gallery.metadata.hide') : t('gallery.metadata.show')}
              className="photo-viewer__info"
              onClick={() => setMetadataState({ open: !metadataOpen, photoId: photo.id })}
            >
              <InfoIcon />
            </IconButton>
          ) : null}
          {favoriteEnabled ? <FavoriteButton
            className="photo-viewer__favorite"
            disabled={favoritePending}
            label={t(photo.liked ? 'gallery.favorite.remove' : 'gallery.favorite.add', { filename: photo.filename })}
            liked={Boolean(photo.liked)}
            onToggle={() => onToggleFavorite(photo)}
          /> : null}
          {retouchEnabled ? <RetouchButton className="photo-viewer__retouch" disabled={retouchPending}
            label={t(photo.selectedForRetouch ? 'gallery.retouch.remove' : 'gallery.retouch.add', { filename: photo.filename })}
            onToggle={() => onToggleRetouch(photo)} selected={Boolean(photo.selectedForRetouch)} /> : null}
          {photo.downloadUrl ? <a aria-label={t('gallery.download')} className="icon-button icon-button--secondary photo-viewer__download" download href={photo.downloadUrl} title={t('gallery.download')}><DownloadIcon /></a> : null}
          <div aria-label={label} className="photo-viewer__rail" role="group" onScroll={({ currentTarget: rail }) => {
            if (rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1) onRailEnd?.();
          }}>
            {photos.map((candidate) => {
              return (
                <button ref={candidate.id === photo.id ? activeThumbnail : undefined} aria-current={candidate.id === photo.id ? 'true' : undefined} aria-label={t('gallery.selectPhoto', { filename: candidate.filename })} key={candidate.id} onClick={() => onSelect(candidate)} type="button">
                  <ProgressivePhoto alt="" height={candidate.height} lazyPreview maxQuality="preview" sizes="44px" sources={candidate.sources} width={candidate.width} />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
}
