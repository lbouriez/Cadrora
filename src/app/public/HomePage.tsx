import { useQuery } from '@tanstack/react-query';
import { Fragment, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { Button, MotionReveal, ProgressivePhoto, Spinner } from '../components';
import { getPublicEvents, getPublicSiteSettings } from './api';
import { DemoExperienceCards } from './DemoExperienceCards';
import { FeaturedSites } from './FeaturedSites';
import { FirstFrameReveal } from './FirstFrameReveal';
import { useAvailableGalleries } from './useGalleryDirectory';
import { PublicEventCards } from './PublicEventCards';
import { PublicLayout } from './PublicLayout';
import { serviceText } from './serviceCatalog';
import { ServicePhotoHeader } from './ServicePhotoHeader';
import { SessionScrollStory } from './SessionScrollStory';
import { SessionDetailsModal } from './SessionDetailsModal';
import { useSessionDetails } from './useSessionDetails';
import { homeHasGalleries, homePresentation, siteProfile } from './siteProfile';
import { StudioWork } from './StudioWork';
import { studioActions, studioLayout, useStudioLinks } from './studioLinks';
import { usePublicServiceCatalog } from './usePublicServiceCatalog';
import { ChevronRightIcon } from '../components/Icons';
import { BrandPhoto } from './BrandPhoto';
import { localizedMarketingPath } from './localizedMarketingPath';
import { ProductFaq, ProductHosting, ProductInstallation, ProductWorkflow } from './ProductSections';
import type { HomeSection, SiteAction } from '../site/types';
import { homeHeroSizes, homeHeroSources, homePhoneFocus } from '../../shared/homeHeroPhoto';

export function HomePage() {
  const Override = siteProfile.pages?.home;
  return Override ? <Override /> : homePresentation === 'slides'
    ? <SessionScrollStory /> : <DefaultHomePage />;
}

function SiteActionLink({ action, variant, label, href, onFocus }: { onFocus: () => void; action?: SiteAction; variant: 'primary' | 'secondary'; label: string; href: string }) {
  const { i18n, t } = useTranslation();
  const content = <><span className="site-actions__full">{label}</span><span aria-hidden="true" className="site-actions__short">{action ? t(action.shortLabelKey) : label}</span></>;
  const className = `button button--${variant}`;
  const destination = localizedMarketingPath(href, i18n.resolvedLanguage ?? i18n.language);
  return destination.startsWith('#')
    ? <a onFocus={onFocus} aria-label={label} className={className} data-marketing-action={destination === '#demo' ? 'demo_section' : destination === '#installation' ? 'setup_section' : undefined} href={destination}>{content}</a>
    : <Link onFocus={onFocus} aria-label={label} className={className} data-marketing-action={siteProfile.demo.enabled
      && destination === `/e/${siteProfile.demo.publicGallerySlug}` ? 'demo_public' : undefined} to={destination}>{content}</Link>;
}

export function DefaultHomePage() {
  const { t, i18n } = useTranslation();
  const [heroPhotoReady, setHeroPhotoReady] = useState(false);
  const [focusedAction, setFocusedAction] = useState<string | null>(null);
  const markHeroPhotoReady = useCallback(() => setHeroPhotoReady(true), []);
  const settings = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'], retry: false, staleTime: 60_000 });
  const services = usePublicServiceCatalog(settings);
  const galleryDirectoryEnabled = settings.data?.galleryDirectoryEnabled === true;
  const links = useStudioLinks(settings.data, settings.isPending);
  const product = siteProfile.home.layout === 'product';
  const demoGallery = siteProfile.demo.enabled && galleryDirectoryEnabled
    ? `/e/${siteProfile.demo.publicGallerySlug}` : null;
  const showHomeGalleries = homeHasGalleries && galleryDirectoryEnabled && (settings.data?.homeGalleries.enabled ?? true);
  const events = useQuery({ queryKey: ['public-events'], queryFn: getPublicEvents, enabled: !settings.isPending && showHomeGalleries });
  const { publicGalleries } = useAvailableGalleries(events.data ?? []);
  const stories = publicGalleries.filter(event => !product || !siteProfile.demo.enabled ||
    ![siteProfile.demo.publicGallerySlug, siteProfile.demo.privateGallerySlug, siteProfile.demo.parksGallerySlug, 'find-your-photos'].includes(event.slug));
  const displayStories = showHomeGalleries && (!product || !siteProfile.demo.enabled || Boolean(stories.length) || events.isError);
  const eligibleServices = services.cards.filter((card) => card.showOnHome);
  // Never truncate Home-only offers, custom sessions or the sole available list.
  const preview = product && settings.data?.sessionsPageEnabled === true
    && eligibleServices.every(card => card.enabled && card.isBuiltin && !card.copy && !card.imageRevision);
  const featuredServices = preview ? eligibleServices.slice(0, 3) : eligibleServices;
  const details = useSessionDetails(featuredServices);
  const language = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';
  const hero = settings.data?.homeHeroCopy;
  const editorial = siteProfile.home.presentation === 'editorial';
  const heroText = hero?.[language];
  const title = heroText?.title ?? t('gallery.heroTitle');
  const emphasis = !heroText && siteProfile.home.layout ? t('gallery.heroEmphasis') : '';
  const caption = heroText?.caption ?? t('gallery.heroArtCaption');
  const defaultCaption = product && caption === t('gallery.heroArtCaption');
  const galleryActionHidden = (href: string) => !galleryDirectoryEnabled
    && (href === '#galleries' || href === '/galleries' || href.startsWith('/e/'));
  const sections = siteProfile.home.sections;
  const showServices = sections.includes('services') && (!studioLayout || services.isPending || featuredServices.length > 0);
  const demoActionHidden = (href: string) => (href === '#demo' && (!demoGallery || !sections.includes('demo')))
    || (href === '#demo-gallery' && !demoGallery);
  const resolveAction = (href: string) => {
    if (demoActionHidden(href)) return '#installation';
    if (href === '#demo-gallery' && demoGallery) return demoGallery;
    if (galleryActionHidden(href)) return '/portfolio';
    if (href === '/services' && !links.sessions) return '#services';
    if (href === '#services' && !showServices && links.sessions) return '/services';
    if (href === '#galleries' && !displayStories) return '/galleries';
    return href;
  };
  const portfolioLabel = t('gallery.portfolioPage.homeAction');
  const approachTitle = studioLayout && links.about ? settings.data?.aboutCopy?.[language].title : null;
  const homeSessions = showServices && featuredServices.length > 0;
  let heroActions: { action?: SiteAction; href: string; label: string; variant: 'primary' | 'secondary' }[] = studioLayout
    ? studioActions(links, homeSessions, hero, language, key => t(key)) : (hero
    ? hero.buttons.flatMap((button) => {
      // Never let a fallback overwrite an owner's explicit setup link.
      if (demoActionHidden(button.href) && hero.buttons.some(item => item.href === '#installation')) return [];
      return [{
        href: resolveAction(button.href),
        label: demoActionHidden(button.href) ? t('gallery.installCadrora') : galleryActionHidden(button.href) ? portfolioLabel : button.labels[language],
        variant: button.variant,
      }];
    })
    : [siteProfile.home.primaryAction, siteProfile.home.secondaryAction].map((action, index) => ({
      action: galleryActionHidden(action.href) || demoActionHidden(action.href) ? undefined : action,
      href: resolveAction(action.href),
      label: demoActionHidden(action.href) ? t('gallery.installCadrora') : galleryActionHidden(action.href) ? portfolioLabel : t(action.labelKey),
      variant: index === 0 ? 'primary' as const : 'secondary' as const,
    }))).filter(({ href }, index, actions) => {
      if (href === '#services' && !showServices) return false;
      if (href === '#installation' && !sections.includes('stack')) return false;
      if (href === '/contact' && !links.contact) return false;
      if (href === '/portfolio' && !links.portfolio) return false;
      return (href !== '/portfolio' && href !== '#installation') || actions.findIndex(item => item.href === href) === index;
    });
  // A new story can displace the default Sessions action. Keep the previous
  // choices while that action has focus, still applying current page switches.
  if (studioLayout && focusedAction && links.portfolio && !heroActions.some(item => item.href === focusedAction)) {
    const previous = studioActions({ ...links, work: [], portfolio: false }, homeSessions, hero, language, key => t(key));
    if (previous.some(item => item.href === focusedAction)) heroActions = previous;
  }
  // Resolve optional section visibility before exposing the layout. Inserting the
  // demo above an already painted stack section caused a reproducible layout shift.
  if (settings.isPending) return <div className="session-home"><FirstFrameReveal ready={false} /></div>;
  return (
    <div className={`session-home${heroPhotoReady || editorial ? '' : ' session-home--pending'}`}>
      <FirstFrameReveal contentReady={editorial} mediaReveal={editorial} ready={heroPhotoReady}>
        <PublicLayout>
          <section className={`site-hero${editorial ? ' site-hero--editorial' : ''}${siteProfile.home.layout ? ' site-hero--split site-hero--' + siteProfile.home.layout : ''}`}>
            <div className="site-hero__copy">
              <p className="site-eyebrow">{heroText?.label ?? t('gallery.heroEyebrow')}
                {studioLayout && !heroText && settings.data?.serviceArea ? <> · {settings.data.serviceArea}</> : null}</p>
              <h1>{emphasis && title.endsWith(emphasis)
                ? <>{title.slice(0, -emphasis.length)}<em>{emphasis}</em></> : title}</h1>
              <p className="site-hero__lead">{heroText?.description ?? t('gallery.heroLead')}</p>
              {heroActions.length ? <div className="site-actions" onBlur={() => setFocusedAction(null)}>
                {heroActions.map((action, index) => {
                  // Owners may repeat a destination. Unrelated arrivals must never reuse its DOM node.
                  const occurrence = heroActions.slice(0, index).filter(item => item.href === action.href).length;
                  return <SiteActionLink {...action} key={`${action.href}:${occurrence}`}
                    onFocus={() => setFocusedAction(action.href)} />;
                })}
              </div> : null}
              {siteProfile.home.showProof ? <div className="site-hero__proof" aria-label={t('gallery.productProofLabel')}>
                <span>{t('gallery.productProof.private')}</span>
                <span>{t('gallery.productProof.free')}</span>
                <span>{t('gallery.productProof.open')}</span>
              </div> : null}
            </div>
            <figure className="site-hero__art" data-phone-focus={studioLayout
              ? homePhoneFocus(hero?.mobilePhotoAlignment, settings.data?.homeHeroImageRevision) : undefined}>
              <ProgressivePhoto alt={heroText?.imageAlt ?? t('gallery.heroImageAlt')} enabled={!settings.isPending}
                height={853} immediate onVisualReady={markHeroPhotoReady} visualReadyAt="display" priority sizes={editorial ? '100vw' : '(max-width: 48rem) 100vw, 42vw'} width={1280}
                responsiveSizes={editorial ? homeHeroSizes(Boolean(siteProfile.home.layout)) : undefined}
                sources={homeHeroSources(settings.data)} />
              {defaultCaption && demoGallery && heroActions.some(action => action.href === demoGallery) ? <figcaption>
                <Link data-marketing-action="demo_public" to={demoGallery}>
                  <span>{caption}</span>
                  <strong>{t('gallery.heroCollection')}</strong>
                  <ChevronRightIcon />
                </Link>
              </figcaption> : caption && !defaultCaption ? <figcaption className={siteProfile.home.layout ? 'home-photo-caption' : undefined}>{caption}</figcaption> : null}
              {siteProfile.heroAccentImageUrl && !editorial ? <div className="site-hero__ai-card">
                <BrandPhoto alt="" className="site-hero__accent-photo" immediate sizes="56px" src={siteProfile.heroAccentImageUrl} />
                <div><span>{t('gallery.heroAiLabel')}</span><strong>{t('gallery.heroAiValue')}</strong></div>
              </div> : null}
            </figure>
          </section>

          {siteProfile.home.sections.map((section: HomeSection) => <Fragment key={section}>{section === 'demo' && siteProfile.demo.enabled && galleryDirectoryEnabled ? <MotionReveal as="section" id="demo" labelledBy="demo-title" className="site-section site-section--demo">
            <div className="site-section__heading site-section__heading--row">
              <div>
                <p className="site-eyebrow">{t('gallery.demo.eyebrow')}</p>
                <h2 id="demo-title">{t('gallery.demo.sectionTitle')}</h2>
              </div>
              <p>{t('gallery.demo.sectionLead')}</p>
            </div>
            <DemoExperienceCards />
          </MotionReveal> : null}

          {section === 'hosting' ? <ProductHosting /> : null}
          {section === 'stack' ? <ProductInstallation /> : null}
          {section === 'workflow' ? <ProductWorkflow /> : null}
          {section === 'faq' ? <ProductFaq gallery={demoGallery} /> : null}

          {section === 'work' ? <StudioWork collections={links.work} pending={links.workPending} /> : null}

          {section === 'services' && showServices ? <MotionReveal as="section" labelledBy="services-title" className="site-section" id="services">
            <div className="site-section__heading">
              <p className="site-eyebrow">{t('gallery.servicesEyebrow')}</p>
              <h2 id="services-title">{t('gallery.servicesTitle')}</h2>
              <p>{t('gallery.servicesLead')}</p>
            </div>
            <div aria-busy={services.isPending} className="service-grid">
              {services.isPending ? <Spinner label={t('gallery.servicesLoading')} /> : null}
              {featuredServices.map((card, index) => {
                const copy = serviceText(card, language, (key) => t(key));
                return <MotionReveal as="article" className="service-card" delay={(index % 3) as 0 | 1 | 2} key={card.id}>
                  <ServicePhotoHeader card={card} className="service-card__visual" heading="h3"
                    sizes="(max-width: 48rem) 100vw, 33vw" title={copy.title} />
                  <div className="service-card__copy"><p>{copy.shortDescription}</p>
                    <Button aria-haspopup="dialog" data-session-trigger={card.id} onClick={() => details.open(card.id)} variant="secondary">{studioLayout ? t('gallery.serviceDetails', { name: copy.title }) : t('gallery.servicesPage.moreInfo')}</Button>
                  </div>
                </MotionReveal>;
              })}
            </div>
            <div className="site-actions">
              {links.sessions
                ? <Link className="button button--secondary" to={localizedMarketingPath('/services', language)}>{t('gallery.servicesPage.viewAll')}</Link> : null}
              {!siteProfile.home.layout && links.portfolio ? <Link className="button button--secondary" to={localizedMarketingPath('/portfolio', language)}>{t('gallery.portfolioPage.homeAction')}</Link> : null}
            </div>
          </MotionReveal> : null}

          {section === 'approach' ? <MotionReveal as="section" labelledBy="approach-title" className="site-statement">
            <p className="site-eyebrow">{t('gallery.approachEyebrow')}</p>
            <h2 id="approach-title">{approachTitle ?? t('gallery.approachTitle')}</h2>
            <p>{t('gallery.approachBody')}</p>
            {studioLayout && links.about ? <Link className="product-link" to={localizedMarketingPath('/about', language)}>
              {t('gallery.about')} · {settings.data?.siteName ?? siteProfile.siteName}
            </Link> : null}
          </MotionReveal> : null}

          {section === 'galleries' && displayStories ? <MotionReveal as="section" labelledBy="galleries-title" className="site-section" id="galleries">
            <div className="site-section__heading site-section__heading--row">
              <div>
                <p className="site-eyebrow">{t('gallery.galleryEyebrow')}</p>
                <h2 id="galleries-title">{t('gallery.events')}</h2>
              </div>
              <p>{t('gallery.galleryLead')}</p>
            </div>
            {events.isPending ? <Spinner label={t('gallery.loading')} /> : null}
            {events.isError ? <p className="gallery-notice" role="status">{t('gallery.eventsUnavailable')}</p> : null}
            {events.data && stories.length === 0 ? <p className="gallery-notice">{t('gallery.noEvents')}</p> : null}
            <PublicEventCards events={stories} language={i18n.language} limit={settings.data?.homeGalleries.limit ?? 6} prioritizeFirstRow={false} />
          </MotionReveal> : null}

          {section === 'featuredSites' && siteProfile.home.featuredSites?.length ? <FeaturedSites sites={siteProfile.home.featuredSites}
            links={{ contact: links.contact, about: settings.data?.aboutEnabled === true, sessions: settings.data?.sessionsPageEnabled === true, directory: galleryDirectoryEnabled }} /> : null}

          {section === 'contact' && links.contact ? <MotionReveal as="section" className="site-contact-callout">
            <div>
              <p className="site-eyebrow">{t('gallery.contactEyebrow')}</p>
              <h2>{t('gallery.contactCalloutTitle')}</h2>
            </div>
            <Link className="button button--primary" to={localizedMarketingPath('/contact', language)}>{t('gallery.contactCalloutAction')}</Link>
          </MotionReveal> : null}</Fragment>)}
          <SessionDetailsModal contactAvailable={links.contact} card={details.card} onClose={details.close} />
        </PublicLayout>
      </FirstFrameReveal>
    </div>
  );
}
