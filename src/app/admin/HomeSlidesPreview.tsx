import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { AdminSiteSettings } from '../../shared/schemas';
import { Select, Spinner } from '../components';
import { serviceText } from '../public/serviceCatalog';
import { usePublicServiceCatalog } from '../public/usePublicServiceCatalog';
import { SessionPhonePreview } from './SessionPhonePreview';

/** Use the same published cards and order as Home, including Home-only sessions. */
export function HomeSlidesPreview({ settings }: { settings: AdminSiteSettings }) {
  const { i18n, t } = useTranslation();
  const [selected, setSelected] = useState<string>();
  const catalog = usePublicServiceCatalog({ data: settings, isPending: false });
  const sessions = catalog.cards.filter(card => card.showOnHome);
  const slide = sessions.find(card => card.id === selected) ?? sessions[0];
  const language = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';

  return <div className="admin-home-slides">
    <div>
      <h2 className="admin-settings-section__subheading">{t('admin.homeHero.slides.title')}</h2>
      <p>{t('admin.homeHero.slides.hint')}</p>
      <a className="button button--primary" href="#admin-settings-services">{t('admin.homeHero.slides.edit')}</a>
      {slide && sessions.length > 1 ? <Select label={t('admin.homeHero.slides.choose')}
        onChange={event => setSelected(event.target.value)} value={slide.id}>
        {sessions.map(card => <option key={card.id} value={card.id}>
          {serviceText(card, language, key => t(key)).title}
        </option>)}
      </Select> : null}
    </div>
    {catalog.isPending ? <Spinner label={t('admin.serviceEditor.loading')} />
      : slide ? <SessionPhonePreview card={slide} />
      : <p role="status">{t(catalog.usingFallback ? 'gallery.sessionsUnavailable' : 'admin.homeHero.slides.empty')}</p>}
  </div>;
}
