import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import startupCopy from '../../shared/i18n/publicStartup.json';
import { Button, Spinner } from '../components';
import { getPublicServices, getPublicSiteSettings } from './api';
import { PublicLayout } from './PublicLayout';
import { PublicPageIntro } from './PublicPageIntro';
import { ServiceAreaMap } from './ServiceAreaMap';
import { siteProfile } from './siteProfile';
import { localizedMarketingPath } from './localizedMarketingPath';
import { sessionFromQuery } from './useSessionDetails';
import { uniqueTariff } from './sessionTariffs';
import { publicContact } from './studioLinks';
import { serviceText } from './serviceCatalog';

export function PrivacyPage() {
  const Override = siteProfile.pages?.privacy;
  return Override ? <Override /> : <DefaultPrivacyPage />;
}

export function DefaultPrivacyPage() {
  const { i18n, t } = useTranslation();
  const settings = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'], retry: false, staleTime: 60_000 });
  const contact = publicContact(settings.data, settings.isPending);
  const canContactOperator = !siteProfile.demo.enabled && contact.reachable;
  const sections = ['operator', 'overview', 'gallery', 'security', 'ai', 'analytics', 'retention', 'rights'] as const;
  return (
    <PublicLayout>
      <article className="privacy-page">
        <PublicPageIntro eyebrow={t('gallery.privacyPage.eyebrow')}
          lead={t('gallery.privacyPage.lead')} title={t('gallery.privacyPage.title')}>
          <p className="privacy-page__updated">{t(siteProfile.demo.enabled
            ? 'gallery.privacyPage.updatedDemo'
            : 'gallery.privacyPage.updated')}</p>
        </PublicPageIntro>
        <div className="privacy-page__layout">
          <nav aria-label={t('gallery.privacyPage.onThisPage')} className="privacy-page__nav">
            <strong>{t('gallery.privacyPage.onThisPage')}</strong>
            {sections.map((section) => (
              <a href={`#privacy-${section}`} key={section}>{t(`gallery.privacyPage.${section}.title`)}</a>
            ))}
          </nav>
          <div className="privacy-page__content">
            {sections.map((section) => (
              <section id={`privacy-${section}`} key={section}>
                <h2>{t(`gallery.privacyPage.${section}.title`)}</h2>
                <p>{t(section === 'overview' && siteProfile.demo.enabled
                  ? 'gallery.privacyPage.overview.demoBody'
                  : `gallery.privacyPage.${section}.body`, { siteName: settings.data?.siteName ?? siteProfile.siteName })}</p>
                {section === 'gallery' ? <p>{t('gallery.privacyPage.gallery.counters')}</p> : null}
              </section>
            ))}
          </div>
        </div>
        {canContactOperator ? <div className="privacy-page__contact">
          <h2>{t('gallery.privacyPage.questionsTitle')}</h2>
          <p>{t('gallery.privacyPage.questionsBody')}</p>
          <Link className="button button--primary" to={localizedMarketingPath('/contact', i18n.language)}>{t('gallery.contact')}</Link>
        </div> : null}
      </article>
    </PublicLayout>
  );
}

export function ContactPage() {
  const Override = siteProfile.pages?.contact;
  return Override ? <Override /> : <DefaultContactPage />;
}

export function DefaultContactPage() {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyEmail = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setCopyState('copied'); }
    catch { setCopyState('failed'); }
  };
  const { i18n, t } = useTranslation();
  const [searchParams] = useSearchParams();
  const selectedSession = sessionFromQuery(searchParams);
  const tariffIds = searchParams.getAll('tariff');
  const settings = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'], retry: false, staleTime: 60_000 });
  // Optional context never blocks the direct contact methods and never trusts URL-supplied labels.
  const services = useQuery({ queryFn: getPublicServices, queryKey: ['public-services'], enabled: Boolean(selectedSession),
    retry: false, staleTime: 60_000 });
  const card = selectedSession ? services.data?.find(item => (item.enabled || item.showOnHome) && item.id === selectedSession) : undefined;
  const language = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';
  const session = card ? serviceText(card, language, key => t(key)) : null;
  const tariff = session && tariffIds.length === 1 ? uniqueTariff(session.tariffs, tariffIds[0]) : undefined;
  const confirm = selectedSession && !services.isPending && tariffIds.length > 0 && !tariff;
  const subject = session ? [session.title, tariff?.name].filter(Boolean).join(' — ') : '';
  const contact = publicContact(settings.data, settings.isPending);
  const { reachable } = contact;
  const unavailable = settings.isError && !settings.data;
  const sample = siteProfile.home.layout === 'product';
  const map = settings.data?.map;
  const contactCopy = settings.data?.contactCopy?.[language];
  const waitingForSession = Boolean(selectedSession) && services.isPending;
  const emailHref = contact.email ? `mailto:${contact.email}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}` : null;
  const contactItems = [
    contact.email ? {
      key: 'email',
      label: t('gallery.contactEmail'),
      value: contact.email,
      href: emailHref,
    } : null,
    contact.phone ? {
      key: 'phone',
      label: t('gallery.contactPhone'),
      value: contact.phone,
      href: contact.phoneHref,
    } : null,
    contact.address ? {
      key: 'address',
      label: t('gallery.contactAddress'),
      value: contact.address,
      href: null,
    } : null,
    contact.serviceArea ? {
      key: 'serviceArea',
      label: t('gallery.contactServiceArea'),
      value: contact.serviceArea,
      href: null,
    } : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <PublicLayout>
      <article className="contact-page">
        <PublicPageIntro eyebrow={t(sample ? 'gallery.contact' : 'gallery.contactTitle')}
          title={t(sample ? 'gallery.contactTitle' : 'gallery.contact')}>
          {settings.isPending ? <Spinner label={t('gallery.contactLoading')} /> : null}
          {unavailable ? <>
            <p role="status">{t('gallery.contactLoadFailed')}</p>
            <Button onClick={() => { void settings.refetch(); }} variant="secondary">{startupCopy[language].retry}</Button>
          </> : null}
          {reachable ? <p>{contactCopy?.introduction || t('gallery.contactBody')}</p>
            : settings.data ? <p role="status">{t('gallery.contactUnavailable')}</p> : null}
        </PublicPageIntro>
        {reachable && contactCopy?.emailAction && emailHref ? (
          waitingForSession
            ? <Button aria-busy="true" className="contact-page__action" disabled>{contactCopy.emailAction}</Button>
            : <a className="button button--primary contact-page__action" href={emailHref}>{contactCopy.emailAction}</a>
        ) : null}
        {session && reachable ? <p className="contact-page__session">{t('gallery.servicesPage.contactContext', { session: subject })}</p> : null}
        {confirm && reachable ? <p role="status">{t('gallery.servicesPage.confirmTariff')}</p> : null}
        <div className={settings.isPending ? 'public-data-region--pending' : undefined}>
        {contactItems.length > 0 ? (
          <dl className="contact-list">
            {contactItems.map((item) => (
              <div className="contact-list__item" key={item.key}>
                <dt>{item.label}</dt>
                <dd>{item.href ? <a href={item.href}>{item.value}</a> : item.value}
                  {item.key === 'email' ? <div className="contact-list__copy">
                    <button className="button button--secondary" type="button" onClick={() => { void copyEmail(item.value); }}>
                      {t('gallery.contactCopyEmail')}
                    </button>
                    <span role="status">{copyState !== 'idle' ? t(copyState === 'copied' ? 'gallery.contactCopied' : 'gallery.contactCopyFailed') : ''}</span>
                  </div> : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        {!reachable && settings.data ? <Link className="product-link" to={localizedMarketingPath('/', language)}>{t('gallery.backHome')}</Link> : null}
        {!settings.isPending && map && map.centerLatitude !== null && map.centerLongitude !== null && map.radiusKm !== null ? (
          <ServiceAreaMap centerLatitude={map.centerLatitude} centerLongitude={map.centerLongitude} radiusKm={map.radiusKm} />
        ) : null}
        </div>
        {reachable ? <section className="contact-page__expectations">
          <div>
            <p className="site-eyebrow">{t('gallery.contactExpectationEyebrow')}</p>
            <h2>{t('gallery.contactExpectationTitle')}</h2>
          </div>
          <ol>
            <li><strong>01</strong><span>{t('gallery.contactExpectation1')}</span></li>
            <li><strong>02</strong><span>{t('gallery.contactExpectation2')}</span></li>
            <li><strong>03</strong><span>{t('gallery.contactExpectation3')}</span></li>
          </ol>
        </section> : null}
      </article>
    </PublicLayout>
  );
}
