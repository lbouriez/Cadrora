import { useTranslation } from 'react-i18next';

import { GalleryServiceSchema } from '../../shared/schemas/event';
import type { Event } from '../../shared/schemas/event';
import { Select } from '../components';

/** Shared optional category selector for gallery creation and settings. */
export function GalleryServiceField({ value, onChange }: { value: Event['service']; onChange: (value: Event['service']) => void }) {
  const { t } = useTranslation();
  return <Select value={value ?? ''} hint={t('admin.events.serviceHint')} label={t('admin.events.service')} name="service"
    onChange={(change) => onChange(GalleryServiceSchema.safeParse(change.target.value).data ?? null)}>
    <option value="">{t('admin.events.serviceNone')}</option>
    {GalleryServiceSchema.options.map((service) => <option key={service} value={service}>{t(`gallery.category.${service}`)}</option>)}
  </Select>;
}
