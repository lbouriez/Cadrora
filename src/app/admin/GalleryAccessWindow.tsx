import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DAY_MS, MAX_GALLERY_INSTANT, galleryDeadline, galleryDeadlineLabel } from '../../shared/galleryLifecycle';
import type { Event } from '../../shared/schemas';
import { Input } from '../components';
import { useDeadlineClock } from '../useDeadlineClock';
import { galleryStart, galleryWindow } from './galleryStart';
import type { GalleryWindow } from './galleryStart';

export function GalleryAccessWindow({ event, value, onChange }: {
  event?: Event | undefined;
  value?: GalleryWindow;
  onChange?: (next: GalleryWindow) => void;
}) {
  const { t, i18n } = useTranslation();
  const [local, setLocal] = useState(() => galleryWindow(event));
  const { date, unlimited, days } = value ?? local;
  const update = (change: Partial<GalleryWindow>) => (onChange ?? setLocal)({ date, unlimited, days, ...change });
  const start = date && date.length === 10 ? galleryStart(date, event) : null;
  const max = start ? Math.floor((MAX_GALLERY_INSTANT - Date.parse(start.startsAt)) / DAY_MS) : undefined;
  const deadline = start && !unlimited ? galleryDeadline({ ...start, retentionDays: Number(days) }) : null;
  const now = useDeadlineClock([deadline]);
  return <>
    <Input label={t('admin.events.date')} max="9999-12-31" name="startsAt"
      onChange={(change) => update({ date: change.target.value })} required type="date" value={date} />
    <label><input checked={unlimited} onChange={(change) => update({ unlimited: change.target.checked })}
      type="checkbox" /> {t('admin.events.retentionUnlimited')}</label>
    <Input disabled={unlimited} hint={t('admin.events.retentionHint')} label={t('admin.events.retention')}
      max={max} min={1} name="retentionDays" onChange={(change) => update({ days: change.target.value })}
      required={!unlimited} step={1} type="number" value={days} />
    {start && deadline !== null && Number.isFinite(deadline) ? <p className="field__hint" role="status">
      {t('admin.events.accessEndsAt', { date: galleryDeadlineLabel(deadline, i18n.language, start.timezone) })}
      {deadline <= now ? <strong> {t('admin.events.expiredWarning')}</strong> : null}
    </p> : null}
  </>;
}
