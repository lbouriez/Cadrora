import { Component, createRef } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import type { PortfolioCollection } from '../../shared/schemas/portfolio';
import { MotionReveal, ProgressivePhoto, Spinner } from '../components';
import { localizedMarketingPath } from './localizedMarketingPath';

interface WorkSlotProps { pending: boolean; children: ReactNode }

/** Keep the next section at its reading position when a late list replaces the loading space. */
class WorkSlot extends Component<WorkSlotProps, object, number | null> {
  private readonly slot = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: WorkSlotProps) {
    if (!previous.pending || this.props.pending || !this.slot.current) return null;
    const { top, bottom } = this.slot.current.getBoundingClientRect();
    return top < 0 && bottom <= window.innerHeight / 2 ? bottom : null;
  }

  componentDidUpdate(_previous: WorkSlotProps, _state: object, previousBottom: number | null) {
    if (previousBottom === null || !this.slot.current) return;
    // Only compensate the residual shift after native scroll anchoring.
    const shift = this.slot.current.getBoundingClientRect().bottom - previousBottom;
    if (Math.abs(shift) > 1) window.scrollBy({ top: shift, behavior: 'instant' });
  }

  render() {
    return <div ref={this.slot} aria-busy={this.props.pending}>{this.props.children}</div>;
  }
}

export function StudioWork({ collections, pending }: { collections: readonly PortfolioCollection[]; pending: boolean }) {
  const { t } = useTranslation();
  return <WorkSlot pending={pending}>
    {pending ? <div className="site-section studio-work__loading"><Spinner label={t('gallery.loading')} /></div>
      : collections.length ? <Stories collections={collections} /> : null}
  </WorkSlot>;
}

function Stories({ collections }: { collections: readonly PortfolioCollection[] }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('en') ? 'en' : 'fr';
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
