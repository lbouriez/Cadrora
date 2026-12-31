import siteImages from '../../shared/siteImages.json';
import { useTranslation } from 'react-i18next';

import { MotionReveal } from '../components';
import { ExternalLinkIcon } from '../components/Icons';
import type { FeaturedSite } from '../site/types';
import { BrandPhoto } from './BrandPhoto';
import { ExampleLinks } from './ProductLinks';

export function FeaturedSites({ sites, links }: {
  sites: readonly FeaturedSite[];
  links: { about: boolean; sessions: boolean; directory: boolean; contact: boolean };
}) {
  const { t, i18n } = useTranslation();
  if (sites.length === 0) return null;
  const studio = siteImages.studio[i18n.language.startsWith('fr') ? 'fr' : 'en'];

  return <MotionReveal as="section" id="examples" labelledBy="featured-sites-title" className="site-section featured-sites">
    <div className="site-section__heading">
      <p className="site-eyebrow">{t('gallery.featuredSites.eyebrow')}</p>
      <h2 id="featured-sites-title">{t('gallery.featuredSites.title')}</h2>
      <p>{t('gallery.featuredSites.lead')}</p>
    </div>
    <div className="featured-sites__grid">
      <article className="featured-sites__model">
        <a className="site-preview site-preview--studio" href={studio} target="_blank" rel="noopener"
          aria-label={t('gallery.featuredSites.enlargeStudio')} title={t('gallery.featuredSites.enlargeStudio')}>
          <BrandPhoto alt="" className="site-preview__image" src={studio} fit="contain" lazyPreview sizes="(max-width: 54rem) 92vw, 44vw" />
          <ExternalLinkIcon />
        </a>
        <div className="featured-site-card__copy">
          <h3>{t('gallery.featuredSites.template')}</h3>
          <p>{t('gallery.featuredSites.studioLead')}</p>
          <ExampleLinks {...links} />
        </div>
      </article>
      {sites.map((site) => <a className="featured-site-card" data-marketing-action="featured_site" href={site.href} key={site.href} rel="noopener" target="_blank">
        <div aria-hidden="true" className="site-preview site-preview--story">
          {site.previewUrl ? <BrandPhoto alt="" className="site-preview__image" src={site.previewUrl} sizes="(max-width: 54rem) 92vw, 44vw" /> : null}
          <span>{site.name}</span>
          <span>{t('gallery.featuredSites.storyTitle')}</span>
        </div>
        <div className="featured-site-card__copy">
          {site.logoUrl ? <span className="featured-site-card__logo-frame">
            <BrandPhoto alt="" className="featured-site-card__logo" fit="contain" height={80} sizes="80px" src={site.logoUrl} width={80} />
          </span> : null}
          <h3>{site.name}</h3>
          <p>{t(site.descriptionKey)}</p>
          <span className="featured-site-card__action">{t('gallery.featuredSites.visit')} <ExternalLinkIcon /></span>
        </div>
      </a>)}
    </div>
  </MotionReveal>;
}
