import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import guidePaths from '../../shared/guidePaths.json';
import { ExternalLinkIcon } from '../components/Icons';
import { localizedMarketingPath } from './localizedMarketingPath';

export function SetupGuide({ primary = false }: { primary?: boolean }) {
  const { t, i18n } = useTranslation();
  const guide = guidePaths.setup[i18n.language.startsWith('fr') ? 'fr' : 'en'];
  return <a className={primary ? 'button button--primary' : 'product-link'} data-marketing-action="setup_guide"
    href={guide} rel="noreferrer" target="_blank">
    {t(primary ? 'gallery.stack.setupGuide' : 'gallery.stack.readGuide')} <ExternalLinkIcon />
  </a>;
}

export function ExampleLinks({ about, sessions, directory, contact }: { about: boolean; sessions: boolean; directory: boolean; contact: boolean }) {
  const { i18n, t } = useTranslation();
  return <div className="product-examples">
    {sessions ? <Link to={localizedMarketingPath('/services', i18n.language)}>{t('gallery.services')}</Link> : null}
    <Link to={localizedMarketingPath('/portfolio', i18n.language)}>{t('gallery.portfolioPage.homeAction')}</Link>
    {directory ? <Link to="/galleries">{t('gallery.events')}</Link> : null}
    {about ? <Link to={localizedMarketingPath('/about', i18n.language)}>{t('gallery.about')}</Link> : null}
    {contact ? <Link to={localizedMarketingPath('/contact', i18n.language)}>{t('gallery.sampleContact')}</Link> : null}
  </div>;
}
