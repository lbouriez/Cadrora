import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { ProgressivePhoto } from '../components';
import { getPublicSiteSettings } from './api';
import { FirstFrameReveal } from './FirstFrameReveal';
import { NotFoundPage } from './NotFoundPage';
import { PublicLayout } from './PublicLayout';
import { showContact, studioLayout } from './studioLinks';
import { siteProfile } from './siteProfile';
import { localizedMarketingPath } from './localizedMarketingPath';

/** One owner-managed About page with presentation selected by the site profile. */
export function AboutPage() {
  const { i18n, t } = useTranslation();
  const [heroPhotoReady, setHeroPhotoReady] = useState(false);
  const markHeroPhotoReady = useCallback(() => setHeroPhotoReady(true), []);
  const settings = useQuery({ queryFn: getPublicSiteSettings, queryKey: ['public-site-settings'], retry: false, staleTime: 60_000 });
  if (settings.data?.aboutEnabled === false) return <NotFoundPage />;

  const language = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';
  const copy = settings.data?.aboutCopy?.[language];
  const title = copy?.title ?? t('gallery.aboutPage.title');
  const body = copy?.body ?? t('gallery.aboutPage.body');
  // The owner decides whether the image is informative, including a retained default photo.
  const alt = copy?.imageAlt ?? t('gallery.aboutPage.imageAlt');
  const imagePath = settings.data?.aboutImageRevision
    ? `/service-media/about-hero/${settings.data.aboutImageRevision}` : '/about-hero-image';
  const sources = [
    { url: `${imagePath}/preview`, width: 320 },
    { url: `${imagePath}/small`, width: 640 },
    { url: `${imagePath}/medium`, width: settings.data?.aboutImageMediumWidth ?? 960 },
    { url: `${imagePath}/large`, width: settings.data?.aboutImageLargeWidth ?? 1280 },
  ];
  const presentation = siteProfile.about?.presentation
    ?? (siteProfile.home.presentation === 'session-slides' ? 'immersive' : 'standard');
  const immersive = presentation === 'immersive';
  const split = presentation === 'split';
  const revealPhoto = immersive || split;
  const hasPortrait = !studioLayout || settings.isPending || Boolean(settings.data?.aboutImageRevision);
  const story = <section aria-label={title} className="about-page__story"><p>{body}</p></section>;

  const page = <PublicLayout fullBleed={immersive} pageTitle={title}>
    <article className={`about-page about-page--${hasPortrait ? presentation : 'text'}`}>
      <div className="about-page__hero">
        {hasPortrait ? <ProgressivePhoto alt={alt} className="about-page__image" enabled={!settings.isPending} fit={split ? 'contain' : 'cover'} height={853} immediate
          onVisualReady={revealPhoto ? markHeroPhotoReady : undefined} priority sizes={immersive ? '100vw' : '(max-width: 48rem) 100vw, 48vw'}
          sources={sources} visualReadyAt="display" width={1280} /> : null}
        <div className="about-page__hero-copy">
          <h1>{title}</h1>
          {split ? story : null}
          {showContact(settings.data, settings.isPending) ? <Link className="about-page__action" to={localizedMarketingPath('/contact', language)}>{t(siteProfile.demo.enabled ? 'gallery.sampleContact' : 'gallery.servicesPage.contactAction')}</Link> : null}
        </div>
      </div>
      {!split ? story : null}
    </article>
  </PublicLayout>;
  if (!revealPhoto && !settings.isPending) return page;
  const ready = !settings.isPending && (!hasPortrait || heroPhotoReady);
  return <div className={`session-home${ready ? '' : ' session-home--pending'}`}>
    <FirstFrameReveal mediaReveal={revealPhoto} prepared={!settings.isPending} ready={ready}>{page}</FirstFrameReveal>
  </div>;
}
