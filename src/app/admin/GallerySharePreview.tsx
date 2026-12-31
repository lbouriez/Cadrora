import { useTranslation } from 'react-i18next';

import { galleryDateLabel, galleryDateValue } from '../../shared/galleryDate';
import type { Event } from '../../shared/schemas';
import { galleryText } from '../public/galleryText';

/** Mirror the public locked header with saved values only, without loading a photo or issuing a grant. */
export function GallerySharePreview({ gallery }: { gallery: Event }) {
  const { t, i18n } = useTranslation();
  const copy = galleryText(gallery, i18n.language);
  if (gallery.access !== 'protected') return null;
  return <aside aria-label={t('publication.preview')} className="publish-panel__preview">
    <h3>{t('publication.preview')}</h3>
    <strong>{copy.title}</strong>
    <time dateTime={galleryDateValue(gallery)}>
      {galleryDateLabel(gallery, i18n.language)}
    </time>
    {copy.description ? <p>{copy.description}</p> : null}
    <p className="publish-panel__note">{t('publication.previewPrivacy')}</p>
  </aside>;
}
