import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import type { PublicPhoto } from '../../shared/schemas/gallery';
import { Button, Modal, ProgressivePhoto } from '../components';

/**
 * No browser favorites, private selections, identities or dashboard API calls.
 * These sample lists use displayed public image variants from this gallery.
 */
export function DemoSelections({ photos, title }: { photos: readonly PublicPhoto[]; title: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (photos.length < 2) return null;
  const samples = [
    { label: 'favorites', items: photos.slice(0, 2) },
    { label: 'retouch', items: photos.slice(1, 2) },
  ] as const;
  return <>
    <Button aria-haspopup="dialog" onClick={() => setOpen(true)} variant="secondary">
      {t('gallery.demo.photographer')}
    </Button>
    <Modal className="demo-selections" closeLabel={t('gallery.demo.close')} onClose={() => setOpen(false)}
      open={open} title={title}>
      <p className="site-eyebrow">{t('gallery.demo.readOnly')}</p>
      <p>{t('gallery.demo.shared')}</p>
      {samples.map(({ label, items }) => <section key={label}>
        <h3>{t(`gallery.demo.${label}`)} <span>{items.length}</span></h3>
        <ul>{items.map(photo => <li key={photo.id}>
          <ProgressivePhoto alt="" height={photo.height} immediate sizes="80px" sources={photo.sources} width={photo.width} />
          <span>{photo.filename}</span>
        </li>)}</ul>
      </section>)}
      <p>{t('gallery.demo.local')}</p>
      <Link className="button button--primary" to="/admin/login?demo=1">{t('gallery.demo.adminAction')}</Link>
    </Modal>
  </>;
}
