import type { CSSProperties } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface PhotoSource {
  url: string;
  width: number;
}

interface CommonPhotoProps {
  alt: string;
  className?: string;
  /** Keep the reserved frame without requesting images until their owner-managed sources resolve. */
  enabled?: boolean;
  fit?: 'cover' | 'contain';
  /** Account for the cropped width of a full-bleed cover in a tall frame. */
  measureCover?: boolean;
  style?: CSSProperties | undefined;
  immediate?: boolean;
  lazyPreview?: boolean;
  maxQuality?: 'preview' | 'medium' | 'full';
  /** Notify a photo-backed hero after its first image decodes, or after every source fails. */
  onVisualReady?: (() => void) | undefined;
  /** Keep the preview visible until the display image decodes, then report the first frame. */
  visualReadyAt?: 'preview' | 'display';
  priority?: boolean;
  sizes: string;
  /** Exact known responsive layout; also used by its server preload. Other images stay measured. */
  responsiveSizes?: string | undefined;
}

export type ProgressivePhotoProps = CommonPhotoProps & (
  | { sources: readonly PhotoSource[]; src?: never; width: number; height: number }
  | { src: string; sources?: never; width?: number; height?: number }
);

/** Select a display-sized source after the preview, or render one unblurred local/static source. */
export function ProgressivePhoto({ alt, className, enabled = true, fit = 'cover', height, immediate = false, lazyPreview = false, maxQuality = 'full', measureCover = false, onVisualReady, visualReadyAt = 'preview', priority = false, sizes, responsiveSizes, sources, src, style, width }: ProgressivePhotoProps) {
  const frame = useRef<HTMLSpanElement>(null);
  const previewFailed = useRef(false);
  const optimizedFailed = useRef(false);
  const previewDecoded = useRef(false);
  const visualReported = useRef(false);
  const [nearby, setNearby] = useState(() => typeof window !== 'undefined' && !('IntersectionObserver' in window));
  const [previewReady, setPreviewReady] = useState(false);
  const [optimizedReady, setOptimizedReady] = useState(false);
  const [displayWidth, setDisplayWidth] = useState<number | null>(null);
  const [pixelRatio, setPixelRatio] = useState(() => typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  const ordered = [...(sources ?? [])].sort((left, right) => left.width - right.width);
  const previewUrl = src ?? ordered[0]?.url;
  const candidates = maxQuality === 'preview' ? ordered.slice(0, 1)
    : maxQuality === 'medium' ? ordered.filter((source) => source.width <= 1600) : ordered;
  const responsiveSources = candidates.length > 0 ? candidates : ordered.slice(0, 1);
  // Published widths can be far apart. Accept at most 5% fewer physical pixels rather
  // than downloading the next variant at almost twice the required width.
  const targetWidth = (displayWidth ?? 0) * pixelRatio;
  const displaySource = responsiveSources.find((source) => source.width >= targetWidth * 0.95) ?? responsiveSources.at(-1);
  const displaySources = displayWidth && !responsiveSizes ? responsiveSources.filter((source) => source.width <= (displaySource?.width ?? 0)) : responsiveSources;
  const sourceCount = responsiveSources.length;
  const measureEnabled = enabled && !responsiveSizes && sourceCount > 1 && (nearby || immediate || priority);
  const observeNearby = !immediate && !priority && (lazyPreview || sourceCount > 1);

  useLayoutEffect(() => {
    // Only responsive images need a measured size. Offscreen frames can wait for
    // the existing 500px approach margin; first-frame photos still measure now.
    if (!measureEnabled) return;
    const target = frame.current;
    if (!target) return;
    const measure = () => {
      // Let the browser account for DPR; sizes describes CSS pixels, not physical pixels.
      const coveredWidth = measureCover && fit === 'cover' && width && height
        ? target.clientHeight * width / height : 0;
      setDisplayWidth(Math.ceil(Math.max(target.clientWidth, coveredWidth)));
      setPixelRatio(window.devicePixelRatio || 1);
    };
    measure();
    window.addEventListener('resize', measure);
    if (typeof ResizeObserver !== 'function') {
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [measureEnabled, measureCover, fit, height, width]);

  useEffect(() => {
    if (!observeNearby) return;
    const target = frame.current;
    if (!target) return;
    if (!('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setNearby(true);
        observer.disconnect();
      }
    }, { rootMargin: '500px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [observeNearby]);

  // Priority photos start both layers together, after owner-managed sources and frame sizing resolve.
  const revealOptimized = enabled && (displayWidth !== null || Boolean(responsiveSizes)) && (nearby || immediate || priority)
    && (previewReady || priority) && responsiveSources.length > 1;
  const ready = optimizedReady || (previewReady && responsiveSources.length <= 1);
  const reportVisualReady = useCallback(() => {
    if (!onVisualReady || visualReported.current) return;
    visualReported.current = true;
    onVisualReady?.();
  }, [onVisualReady]);
  const settleImage = useCallback((image: HTMLImageElement, optimized: boolean, failed = false) => {
    const fail = () => {
      if (optimized) {
        optimizedFailed.current = true;
        setOptimizedReady(false);
        if (previewFailed.current || previewDecoded.current) reportVisualReady();
      } else {
        previewFailed.current = true;
        setPreviewReady(true);
        if (sourceCount <= 1 || optimizedFailed.current) reportVisualReady();
      }
    };
    if (failed) { fail(); return; }
    // "load" may precede the first paint by several frames. Hiding the
    // preview immediately would briefly expose the empty viewer underneath.
    const waitForDisplay = optimized && visualReadyAt === 'display';
    if (optimized) {
      optimizedFailed.current = false;
      if (!waitForDisplay) setOptimizedReady(true);
    } else {
      previewFailed.current = false;
      setPreviewReady(true);
    }
    if (!waitForDisplay && (!onVisualReady || visualReported.current)) return;
    const source = image.currentSrc;
    const current = () => image.isConnected && image.currentSrc === source;
    const decoded = () => {
      if (!current() || (optimized ? optimizedFailed.current : previewFailed.current)) return;
      if (waitForDisplay) setOptimizedReady(true);
      if (!optimized) previewDecoded.current = true;
      if (visualReadyAt === 'preview' || optimized || sourceCount <= 1 || optimizedFailed.current) reportVisualReady();
    };
    if (typeof image.decode !== 'function') { decoded(); return; }
    void image.decode().then(decoded, () => { if (current()) fail(); });
  }, [onVisualReady, reportVisualReady, sourceCount, visualReadyAt]);

  useEffect(() => {
    // A cached image may complete before its load handler runs. Settle the same
    // DOM node, preserving the display decode gate and all-sources-failed escape.
    frame.current?.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
      if (image.complete && image.currentSrc) settleImage(image,
        image.classList.contains('progressive-photo__optimized'), image.naturalWidth === 0);
    });
  }, [previewUrl, revealOptimized, settleImage]);

  return <span className={`progressive-photo${src !== undefined ? ' progressive-photo--single' : ''}${priority ? ' progressive-photo--priority' : ''}${fit === 'contain' ? ' progressive-photo--contain' : ''}${ready ? ' progressive-photo--ready' : ''}${className ? ` ${className}` : ''}`} ref={frame} style={width && height ? { ...style, aspectRatio: `${width} / ${height}` } : style}>
    {enabled && previewUrl && (!lazyPreview || nearby || immediate || priority) ? <img alt={alt} className="progressive-photo__preview" decoding="async" fetchPriority={priority ? 'high' : undefined} height={height} loading={immediate ? 'eager' : 'lazy'} onError={(event) => settleImage(event.currentTarget, false, true)} onLoad={(event) => settleImage(event.currentTarget, false)} src={previewUrl} width={width} /> : null}
    {revealOptimized ? <img
      alt=""
      aria-hidden="true"
      className="progressive-photo__optimized"
      decoding="async"
      fetchPriority={priority ? 'high' : undefined}
      loading="eager"
      onError={(event) => settleImage(event.currentTarget, true, true)}
      onLoad={(event) => settleImage(event.currentTarget, true)}
      sizes={responsiveSizes ?? (displayWidth ? `${displayWidth}px` : sizes)}
      src={displaySources.at(-1)?.url}
      srcSet={displaySources.map((source) => `${source.url} ${source.width}w`).join(', ')}
    /> : null}
  </span>;
}
