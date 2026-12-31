import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

/** Shared visitor notice; PublicLayout renders it when the public site setting is enabled. */
export function PublicConstructionNotice({ reserve = false, message }: { reserve?: boolean; message?: string | undefined }) {
  const { t } = useTranslation();
  const notice = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = notice.current;
    if (reserve || !element) return;
    const measure = () => {
      if (element.scrollHeight > element.clientHeight + 1) element.tabIndex = 0;
      else element.removeAttribute('tabindex');
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      element.removeAttribute('tabindex');
    };
  }, [reserve, message, t]);

  // Keep the translated notice in the same slot before and after owner resolution.
  return <div ref={notice} aria-hidden={reserve || undefined} className={reserve ? 'public-notice-space' : 'public-construction-notice'}
    role={reserve ? undefined : 'status'}>
    <p>{(!reserve && message) || t('gallery.constructionNotice')}</p>
  </div>;
}
