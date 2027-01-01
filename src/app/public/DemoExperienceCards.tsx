import siteImages from '../../shared/siteImages.json';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { MotionReveal } from '../components';
import { siteProfile } from './siteProfile';
import { BrandPhoto } from './BrandPhoto';

export function DemoExperienceCards() {
  const { t } = useTranslation();
  return (
    <div className="demo-experience-grid">
      <MotionReveal as="article" className="demo-experience-card demo-experience-card--public" delay={1}>
        <p className="site-eyebrow">{t('gallery.demo.publicEyebrow')}</p>
        <h3>{t('gallery.demo.publicTitle')}</h3>
        <p>{t('gallery.demo.publicBody')}</p>
        <Link className="button button--primary" data-marketing-action="demo_public" to={`/e/${siteProfile.demo.publicGallerySlug}`}>
          {t('gallery.demo.publicAction')}
        </Link>
      </MotionReveal>
      <MotionReveal as="article" className="demo-experience-card demo-experience-card--protected" delay={2}>
        <p className="site-eyebrow">{t('gallery.demo.privateEyebrow')}</p>
        <h3>{t('gallery.demo.privateTitle')}</h3>
        <p>{t('gallery.demo.privateBody')}</p>
        <Link className="button button--secondary" data-marketing-action="demo_private" to={`/e/${siteProfile.demo.privateGallerySlug}`}>
          {t('gallery.demo.privateAction')}
        </Link>
      </MotionReveal>
      <MotionReveal as="article" className="demo-experience-card demo-experience-card--admin" delay={1}>
        <p className="site-eyebrow">{t('gallery.demo.adminEyebrow')}</p>
        <h3>{t('gallery.demo.adminTitle')}</h3>
        <p>{t('gallery.demo.adminBody')}</p>
        <Link className="button button--secondary" data-marketing-action="demo_admin" to="/admin/login?demo=1">
          {t('gallery.demo.adminAction')}
        </Link>
      </MotionReveal>
      <MotionReveal as="article" className="demo-experience-card demo-experience-card--parks demo-experience-card--feature" effect="scale">
        <div className="demo-experience-card__visual">
          <BrandPhoto alt="" className="demo-experience-card__photo" lazyPreview sizes="(max-width: 48rem) 100vw, 320px" src={siteImages.parks} />
        </div>
        <div className="demo-experience-card__copy">
          <p className="site-eyebrow">{t('gallery.demo.parksEyebrow')}</p>
          <h3>{t('gallery.demo.parksTitle')}</h3>
          <p>{t('gallery.demo.parksBody')}</p>
          <Link className="button button--secondary" data-marketing-action="demo_public" to={`/e/${siteProfile.demo.parksGallerySlug}`}>
            {t('gallery.demo.parksAction')}
          </Link>
        </div>
      </MotionReveal>
      <MotionReveal as="article" className="demo-experience-card demo-experience-card--ai demo-experience-card--feature" effect="scale">
        <div className="demo-experience-card__visual">
          <BrandPhoto alt="" className="demo-experience-card__photo" sizes="(max-width: 48rem) 100vw, 240px" src={siteImages.portraits[0]!.src} />
          <span className="demo-experience-card__label">{t('gallery.demo.aiVisualLabel')}</span>
        </div>
        <div className="demo-experience-card__copy">
          <p className="site-eyebrow">{t('gallery.demo.aiEyebrow')}</p>
          <h3>{t('gallery.demo.aiTitle')}</h3>
          <p>{t('gallery.demo.aiBody')}</p>
          <Link className="button button--secondary" data-marketing-action="demo_search" to="/e/find-your-photos/find">
            {t('gallery.demo.aiAction')}
          </Link>
        </div>
      </MotionReveal>
    </div>
  );
}
