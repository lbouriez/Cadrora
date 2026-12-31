import type { CSSProperties } from 'react';
import { useEffect } from 'react';

import type { ServiceCard } from '../../shared/schemas/services';
import { ProgressivePhoto } from '../components';
import { BrandPhoto } from './BrandPhoto';
import { defaultServiceImage } from './serviceCatalog';

/** Shared service-card image selection for Home and Services. */
export function ServicePhoto({ card, className, sizes, measureCover = false, immediate = false, onVisualReady, visualReadyAt = 'preview', priority = false, framing }: {
  card: ServiceCard; className: string; sizes: string; measureCover?: boolean; immediate?: boolean; priority?: boolean;
  framing?: 'desktop' | 'mobile'; onVisualReady?: (() => void) | undefined;
  visualReadyAt?: 'preview' | 'display';
}) {
  const desktop = card.photoAlignment;
  const mobile = card.mobilePhotoAlignment ?? desktop;
  const focus = framing === 'desktop' ? null : card.mobilePhotoFocus;
  const style: (CSSProperties & { '--phone-focus': string }) | undefined = focus
    ? { '--phone-focus': `${focus.x}% ${focus.y}%` } : undefined;
  const photoClass = `service-photo ${className} service-photo--${framing === 'mobile' ? mobile : desktop}`
    + (framing ? '' : ` service-photo--mobile-${mobile}`)
    + (focus ? framing === 'mobile' ? ' service-photo--focus' : ' service-photo--mobile-focus' : '');
  const first = card.imageSources[0];
  const source = defaultServiceImage(card.id);
  useEffect(() => {
    if (!first && !source) onVisualReady?.();
  }, [first, onVisualReady, source]);
  if (first) return <ProgressivePhoto alt="" className={photoClass} style={style} height={first.height} immediate={immediate}
    lazyPreview measureCover={measureCover} onVisualReady={onVisualReady} visualReadyAt={visualReadyAt} priority={priority} sizes={sizes} sources={card.imageSources} width={first.width} />;
  return source ? <BrandPhoto alt="" className={photoClass} style={style} measureCover={measureCover} immediate={immediate} onVisualReady={onVisualReady} visualReadyAt={visualReadyAt} priority={priority} sizes={sizes} src={source} /> : null;
}
