import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import type { VerticalStorySlider } from '../components/VerticalStorySlider';
import { getPublicSiteSettings } from './api';
import { PublicPageIntro } from './PublicPageIntro';
import { showContact } from './studioLinks';
import { FirstFrameReveal } from './FirstFrameReveal';
import { PublicLayout } from './PublicLayout';
import { SessionStoryContent } from './SessionStoryContent';
import { SessionDetailsModal } from './SessionDetailsModal';
import { useSessionDetails } from './useSessionDetails';
import { serviceText } from './serviceCatalog';
import { localizedMarketingPath } from './localizedMarketingPath';
import { siteProfile } from './siteProfile';
import { usePublicServiceCatalog } from './usePublicServiceCatalog';

/** Present owner-managed Home sessions through the shared slider. */
export function SessionScrollStory() {
  const { i18n, t } = useTranslation();
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [firstPhotoReady, setFirstPhotoReady] = useState(false);
  const [Slider, setSlider] = useState<typeof VerticalStorySlider | null>(null);
  const [sliderReady, setSliderReady] = useState(false);
  const [sliderFailed, setSliderFailed] = useState(false);
  const [fontReady, setFontReady] = useState(false);
  const markFirstPhotoReady = useCallback(() => setFirstPhotoReady(true), []);
  const markSliderReady = useCallback(() => setSliderReady(true), []);
  const settings = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'], retry: false, staleTime: 60_000 });
  const services = usePublicServiceCatalog(settings);
  const contactAvailable = showContact(settings.data, settings.isPending);
  const sessions = services.cards.filter((card) => card.showOnHome);
  const details = useSessionDetails(sessions);
  const language = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';
  useEffect(() => {
    let active = true;
    // Fetch code/CSS alongside the catalog. Mount photos only in the final slider,
    // never in a temporary Suspense tree that would restart decoding and animation.
    void import('../components/VerticalStorySlider').then((module) => {
      if (active) setSlider(() => module.VerticalStorySlider);
    }).catch(() => { if (active) setSliderFailed(true); });
    const displayFont = getComputedStyle(document.documentElement).getPropertyValue('--font-display').trim();
    // A local font is cosmetic: a stalled font must not keep the studio closed.
    const fontDeadline = window.setTimeout(() => { if (active) setFontReady(true); }, 3_000);
    void (document.fonts && displayFont ? document.fonts.load(`400 1em ${displayFont}`) : Promise.resolve())
      .catch(() => undefined).then(() => { window.clearTimeout(fontDeadline); if (active) setFontReady(true); });
    return () => { active = false; window.clearTimeout(fontDeadline); };
  }, []);
  const prepared = !settings.isPending && !services.isPending && sliderReady && fontReady;
  const ready = prepared && firstPhotoReady;
  if (!services.isPending && !settings.isPending && !sessions.length) {
    const lead = settings.data?.siteCopy?.[language].description
      ?? (contactAvailable ? t('gallery.heroLead') : siteProfile.siteDescription[language]);
    return <PublicLayout>
      <PublicPageIntro eyebrow={settings.data?.siteName ?? siteProfile.siteName}
        title={t('gallery.heroTitle')} lead={lead}>
        {services.usingFallback ? <p role="status">{t('gallery.sessionsUnavailable')}</p> : null}
        {contactAvailable ? <Link className="button button--primary" to={localizedMarketingPath('/contact', language)}>
          {t('gallery.contactCalloutAction')}
        </Link> : null}
      </PublicPageIntro>
    </PublicLayout>;
  }
  const selectedIndex = sessions.findIndex(card => card.id === details.card?.id);
  const priorityIndex = Math.max(0, selectedIndex);
  const slides = sessions.map((card, index) => ({
    id: card.id,
    label: serviceText(card, language, (key) => t(key)).title,
    content: <SessionStoryContent card={card} heading={index === 0 ? 'h1' : 'h2'}
      immediate={index === priorityIndex} introduction={index === 0 && siteProfile.home.sessionIntroduction !== false} onExplore={details.open} onVisualReady={index === priorityIndex ? markFirstPhotoReady : undefined}
      photoZoom={siteProfile.home.slidePhotoZoom !== false} priority={index === priorityIndex} />,
  }));

  return <div className="session-home">
    <FirstFrameReveal failed={sliderFailed} mediaReveal prepared={prepared} ready={ready}>
      <PublicLayout compactHeader={activeSlideIndex > 0} immersiveFooterVisible={ready && (siteProfile.home.immersiveFooter === 'always' || activeSlideIndex >= slides.length - 1)}>
        {Slider && sessions.length ? <Slider allowDocumentScrollAtEdges={false} className="session-story" label={t('gallery.services')}
          direction={siteProfile.home.slideDirection ?? 'vertical'}
          selectedIndex={selectedIndex} interactionDisabled={!ready || Boolean(details.card)} onActiveIndexChange={setActiveSlideIndex}
          onReady={markSliderReady} showPagination slideClassName="session-story__panel" slides={slides} /> : null}
        <SessionDetailsModal contactAvailable={contactAvailable} card={ready ? details.card : null} onClose={details.close} />
      </PublicLayout>
    </FirstFrameReveal>
  </div>;
}
