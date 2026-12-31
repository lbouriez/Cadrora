import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import type { AdminSiteSettings } from '../../shared/schemas/site';
import { publicContact } from '../public/studioLinks';

export function StudioLaunch({ settings }: { settings: AdminSiteSettings }) {
  const { t } = useTranslation();
  const contact = publicContact(settings);
  const reachable = Boolean(contact.email || contact.phone);
  const step = (name: string) => t(`admin.homeHero.launch.${name}`);
  return <section className="studio-launch" aria-labelledby="studio-launch-title">
    <h2 id="studio-launch-title">{step('title')}</h2>
    <ol>
      <li><a href="#admin-settings-contact">{step(reachable ? 'configured' : 'contact')}</a>
        {!contact.serviceArea ? <p>{step('area')}</p> : null}</li>
      <li><a href="#admin-settings-home">{step(settings.homeHeroImageRevision ? 'frame' : 'home')}</a></li>
      <li><a href="#admin-settings-services">{step('sessions')}</a></li>
      {settings.aboutEnabled ? <li><Link to="/admin/about">{step(settings.aboutImageRevision ? 'about' : 'portrait')}</Link></li> : null}
      <li><Link to="/admin/portfolio">{step('work')}</Link></li>
      <li>{step('preview')} {settings.enabledLanguages.map(language => <a key={language} target="_blank" rel="noopener noreferrer"
        href={`/${language}/`}>{language.toUpperCase()}</a>)}</li>
    </ol>
  </section>;
}
