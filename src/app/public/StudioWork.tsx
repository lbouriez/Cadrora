import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import type { PortfolioCollection } from '../../shared/schemas/portfolio';
import { MotionReveal, ProgressivePhoto } from '../components';
import { localizedMarketingPath } from './localizedMarketingPath';

export function StudioWork({ collections }: { collections: readonly PortfolioCollection[] }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('en') ? 'en' : 'fr';
  if (!collections.length) return null;
  return <MotionReveal as="section" className="site-section studio-work" labelledBy="work-title">
    <div className="site-section__heading">
      <p className="site-eyebrow">{t('gallery.portfolio')}</p>
      <h2 id="work-title">{t('gallery.selectedWork')}</h2>
    </div>
    <div className="studio-work__grid">
      {collections.slice(0, 3).map(collection => {
        const cover = collection.coverSources.at(-1);
        const copy = collection.copy[language];
        return <Link className="studio-work__story" key={collection.id} to={localizedMarketingPath(`/portfolio/${collection.slug}`, language)}>
          {cover ? <ProgressivePhoto alt="" height={cover.height} sizes="(max-width: 54rem) 95vw, 40vw"
            sources={collection.coverSources} width={cover.width} /> : null}
          <h3>{copy.title}</h3>
          <p>{copy.description}</p>
        </Link>;
      })}
    </div>
    {collections.length > 1 ? <Link className="product-link" to={localizedMarketingPath('/portfolio', language)}>{t('gallery.portfolioPage.homeAction')}</Link> : null}
  </MotionReveal>;
}
