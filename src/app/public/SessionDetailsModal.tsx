import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Modal } from '../components';
import type { ServiceCard } from '../../shared/schemas/services';
import { localizedMarketingPath } from './localizedMarketingPath';
import { serviceText } from './serviceCatalog';
import { uniqueTariff } from './sessionTariffs';
import { studioLayout } from './studioLinks';
import { siteProfile } from './siteProfile';

// Keep the package in view on keyboard entry, including backwards navigation.
// An enlarged or unusually long card must give priority to the focused action.
function revealPackage(link: HTMLAnchorElement) {
  const card = link.closest('li');
  const body = link.closest('.service-details-modal__body');
  const dialog = link.closest('[role="dialog"]');
  if (!card || !body || !dialog) return;
  const height = Math.min(body.clientHeight, dialog.clientHeight);
  const target = card.offsetHeight <= height ? card : link;
  target.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
}

/** One session-detail experience for Home cards, Home slides, and the full catalog. */
export function SessionDetailsModal({ card, onClose, contactAvailable }: { card: ServiceCard | null; contactAvailable: boolean; onClose: () => void }) {
  const { i18n, t } = useTranslation();
  const language = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';
  const copy = card ? serviceText(card, language, (key) => t(key)) : null;
  const sample = card?.isBuiltin && !card.copy && (studioLayout || (!contactAvailable && !siteProfile.demo.enabled));
  const duration = sample ? '' : copy?.duration;
  const price = sample ? contactAvailable ? t('gallery.priceOnRequest') : '' : copy?.priceRange;
  const contactPath = (tariff?: string) => `${localizedMarketingPath('/contact', language)}?${new URLSearchParams({
    session: card?.id ?? '', ...(tariff === undefined ? {} : { tariff }),
  })}`;
  const contactLabel = t(siteProfile.demo.enabled ? 'gallery.sampleContact' : 'gallery.servicesPage.contactAction');
  const packageLabel = t(siteProfile.demo.enabled ? 'gallery.sampleContact' : 'gallery.servicesPage.tariffContact');
  return <Modal backdropClassName="modal-backdrop--session-details" className="service-details-modal"
    closeLabel={t('gallery.servicesPage.closeDetails')} onClose={onClose} open={Boolean(copy)} title={copy?.title ?? ''}>
    {copy && card ? <div className="service-details-modal__body" tabIndex={contactAvailable || card.bookingUrl ? -1 : 0}>
      <div className="service-details-modal__summary">
        <p>{copy.shortDescription}</p>
        {duration || price ? <dl className="service-details-modal__facts">
          {duration ? <div><dt>{t('gallery.servicesPage.durationLabel')}</dt><dd>{duration}</dd></div> : null}
          {price ? <div><dt>{t('gallery.servicesPage.priceLabel')}</dt><dd>{price}</dd></div> : null}
        </dl> : null}
        {card.bookingUrl ? <>
          <a className="button button--primary" href={card.bookingUrl} rel="noopener noreferrer" referrerPolicy="no-referrer">
            {t('gallery.servicesPage.booking')}
          </a>
          <small>{t('gallery.servicesPage.bookingSite', { host: new URL(card.bookingUrl).hostname })}</small>
        </> : contactAvailable ? <Link className="button button--primary" to={contactPath()}>{contactLabel}</Link> : null}
      </div>
      {copy.illustrativeExample && !sample ? <p className="service-details-modal__example-note">{t('gallery.servicesPage.exampleNotice')}</p> : null}
      {copy.tariffs.length ? <section className="service-details-modal__pricing" aria-label={t('gallery.servicesPage.tariffsLabel')}>
          <h3>{t('gallery.servicesPage.tariffsLabel')}</h3>
          <ul className="service-details-modal__tariffs">
            {copy.tariffs.map((tariff, index) => <li key={index}>
              <h4>{tariff.name}</h4>
              <p className="service-details-modal__price">{tariff.price}</p>
              <p>{tariff.summary}</p>
              {contactAvailable ? <Link aria-label={`${packageLabel} — ${tariff.name}`}
                onFocus={event => revealPackage(event.currentTarget)}
                className="button button--secondary" to={contactPath(uniqueTariff(copy.tariffs, tariff.id)?.id ?? 'confirm')}>
                {packageLabel}
              </Link> : null}
            </li>)}
          </ul>
        </section> : null}
      {copy.goodToKnow ? <section className="service-details-modal__good-to-know" aria-label={t('gallery.servicesPage.goodToKnowLabel')}>
        <h3>{t('gallery.servicesPage.goodToKnowLabel')}</h3>
        <p className="service-details-modal__details">{copy.goodToKnow}</p>
      </section> : null}
      {copy.points.length ? <section><h3>{t('gallery.servicesPage.includedLabel')}</h3>
        <ul>{copy.points.map((point, index) => <li key={index}>{point}</li>)}</ul></section> : null}
      {copy.description !== copy.shortDescription || copy.details ? <details className="service-details-modal__story">
        <summary>{t('gallery.servicesPage.descriptionLabel')}</summary>
        {copy.description !== copy.shortDescription ? <p>{copy.description}</p> : null}
        {copy.details ? <p className="service-details-modal__details">{copy.details}</p> : null}
      </details> : null}
    </div> : null}
  </Modal>;
}
