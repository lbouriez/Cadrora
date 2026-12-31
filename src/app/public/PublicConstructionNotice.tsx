import { useTranslation } from 'react-i18next';

/** Shared visitor notice; PublicLayout renders it when the public site setting is enabled. */
export function PublicConstructionNotice({ reserve = false, message }: { reserve?: boolean; message?: string | undefined }) {
  const { t } = useTranslation();

  // Layout the translated text with the actual font and wrapping. The spacer
  // sits below the header when the notice is absent, preserving its top margin.
  return <div aria-hidden={reserve || undefined} className={reserve ? 'public-notice-space' : 'public-construction-notice'}
    role={reserve ? undefined : 'status'}>
    <p>{message || t('gallery.constructionNotice')}</p>
  </div>;
}
