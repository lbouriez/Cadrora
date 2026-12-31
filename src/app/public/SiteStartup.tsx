import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import copy from '../../shared/i18n/publicStartup.json';
import { siteProfile } from './siteProfile';

/** Continue the profile's static first frame while a photo-backed page prepares. */
export function SiteStartup({ failed = false, leaving = false, mediaReveal = false, onFadeComplete }: {
  failed?: boolean; leaving?: boolean; mediaReveal?: boolean; onFadeComplete?: () => void;
}) {
  const { i18n, t } = useTranslation();
  const language = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';
  return <section aria-hidden={leaving || undefined} className={`site-startup site-startup--overlay${mediaReveal ? ' site-startup--media' : ''}${leaving ? ' site-startup--leaving' : ''}`}
    inert={leaving} onTransitionEnd={(event) => {
      if (event.target === event.currentTarget && event.propertyName === 'opacity') onFadeComplete?.();
    }}>
    <section aria-label={copy[language].loading} className="site-startup__identity">
      <p className="site-startup__brand">{siteProfile.siteName}</p>
      <span aria-hidden="true" className="site-startup__rule" />
      {failed ? <p role="alert">{copy[language].unavailable} <a href={window.location.href}>{copy[language].retry}</a></p> : null}
    </section>
    <details className="site-startup__fallback">
      <summary>{copy[language].navigation}</summary>
      <nav aria-label={copy[language].navigation} className="site-startup__content">
        {siteProfile.home.layout === 'studio' ? <>
          <Link to={`/${language}/`}>{t('gallery.home')}</Link>
          <Link to={`/${language}/privacy`}>{t('gallery.privacy')}</Link>
        </> : <>
          <Link to={`/${language}/portfolio`}>{t('gallery.portfolio')}</Link>
          <Link to={`/${language}/contact`}>{t('gallery.contact')}</Link>
        </>}
      </nav>
    </details>
  </section>;
}
