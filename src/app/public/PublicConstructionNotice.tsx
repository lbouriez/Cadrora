import { useTranslation } from 'react-i18next';

/** Shared visitor notice; PublicLayout renders it when the public site setting is enabled. */
export function PublicConstructionNotice({ reserve = false, message }: { reserve?: boolean; message?: string | undefined }) {
  const { t } = useTranslation();

  // Keep the translated notice in the same slot before and after owner resolution.
  return <div aria-hidden={reserve || undefined} className={reserve ? 'public-notice-space' : 'public-construction-notice'}
    role={reserve ? undefined : 'status'}>
    <p>{(!reserve && message) || t('gallery.constructionNotice')}</p>
  </div>;
}
