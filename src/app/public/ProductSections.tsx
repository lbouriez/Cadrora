import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import guidePaths from '../../shared/guidePaths.json';
import { SetupGuide } from './ProductLinks';
import { MotionReveal } from '../components';
import { CheckIcon, ChevronRightIcon, CloudIcon, ExternalLinkIcon, KeyIcon, LanguageIcon } from '../components/Icons';

/** Profile-selected product guidance; photographer content stays in the owner catalog. */
export function ProductWorkflow() {
  const { t } = useTranslation();
  return <MotionReveal as="section" className="site-section product-workflow" labelledBy="workflow-title">
    <p className="site-eyebrow">{t('gallery.workflow.eyebrow')}</p>
    <h2 id="workflow-title">{t('gallery.workflow.title')}</h2>
    <ol>{(['present', 'share', 'select'] as const).map((step, index) => <li key={step}>
      <span aria-hidden="true">0{index + 1}</span><div><h3>{t(`gallery.workflow.${step}.title`)}</h3><p>{t(`gallery.workflow.${step}.body`)}</p></div>
    </li>)}</ol>
  </MotionReveal>;
}

/** Static, profile-selected hosting guidance; quotas do not depend on gallery APIs. */
export function ProductHosting() {
  const { t, i18n } = useTranslation();
  const costGuide = guidePaths.hosting + (i18n.language.startsWith('fr') ? '#budget-fr' : '#budget-en');
  return <MotionReveal as="section" id="hosting" labelledBy="hosting-title" className="site-section product-hosting">
    <div className="product-hosting__panel">
      <p className="site-eyebrow product-hosting__eyebrow"><CloudIcon />{t('gallery.hosting.eyebrow')}</p>
      <div className="product-hosting__main">
        <div>
          <h2 id="hosting-title">{t('gallery.hosting.title')}<em>{t('gallery.hosting.subtitle')}</em></h2>
          <p className="product-hosting__lead">{t('gallery.hosting.lead')}</p>
          <p className="product-hosting__ownership"><KeyIcon />{t('gallery.hosting.ownership')}</p>
        </div>
        <div className="product-hosting__price-card">
          <p className="product-hosting__plan">{t('gallery.hosting.plan')}</p>
          <p className="product-hosting__price"><span>{t('gallery.hosting.amount')}</span><span>{t('gallery.hosting.period')}</span></p>
          <p className="product-hosting__caption">{t('gallery.hosting.caption')}</p>
          <p className="product-hosting__safeguards">{t('gallery.hosting.mediaBody')}</p>
          <ul>{(['site', 'photos', 'software'] as const).map(key => <li key={key}><CheckIcon />{t(`gallery.hosting.${key}`)}</li>)}</ul>
          <p className="product-hosting__domain"><LanguageIcon />{t('gallery.hosting.domain')}</p>
        </div>
      </div>
      <div className="product-hosting__bottom">
        <details>
          <summary>{t('gallery.hosting.limitsLink')}<ChevronRightIcon /></summary>
          <div className="product-hosting__limits">
            <div><h3>{t('gallery.hosting.providerTitle')}</h3><p>{t('gallery.hosting.providerBody')}</p></div>
            <a href={costGuide} rel="noreferrer" target="_blank">{t('gallery.hosting.docs')} <ExternalLinkIcon /></a>
          </div>
        </details>
        <p className="product-hosting__note">{t('gallery.hosting.note')}</p>
      </div>
    </div>
  </MotionReveal>;
}

export function ProductInstallation() {
  const { t } = useTranslation();
  return <MotionReveal as="section" id="installation" labelledBy="stack-title" className="site-section product-installation">
    <div><p className="site-eyebrow">{t('gallery.stack.eyebrow')}</p><h2 id="stack-title">{t('gallery.stack.title')}</h2>
      <p>{t('gallery.stack.body')}</p>
      <SetupGuide primary />
      <div className="product-examples">
        <a data-marketing-action="setup_guide" href={guidePaths.advanced} rel="noreferrer" target="_blank">
          {t('gallery.stack.advanced')} <ExternalLinkIcon />
        </a>
        <a href={guidePaths.license} rel="noreferrer" target="_blank">
          {t('gallery.stack.license')} <ExternalLinkIcon />
        </a>
      </div>
      <p className="product-installation__cost">{t('gallery.stack.cost')}</p>
    </div>
    <ol>{(['prepare', 'install', 'customize'] as const).map((step, index) => <li key={step}>
      <span aria-hidden="true">0{index + 1}</span><div><h3>{t(`gallery.stack.${step}.title`)}</h3><p>{t(`gallery.stack.${step}.body`)}</p></div>
    </li>)}</ol>
  </MotionReveal>;
}

export function ProductFaq({ gallery }: { gallery: string | null }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language.startsWith('fr') ? 'fr' : 'en';
  return <MotionReveal as="section" className="site-section product-faq" labelledBy="product-faq-title">
    <h2 id="product-faq-title">{t('gallery.faq.title')}</h2>
    <div>{(['hosting', 'lightroom', 'statistics', 'search', 'editing', 'updates'] as const).map(key => <details key={key}>
      <summary>{t(`gallery.faq.${key}.question`)}<span aria-hidden="true">+</span></summary>
      <p>{t(`gallery.faq.${key}.answer`)}</p>
      {key === 'lightroom' ? <a className="product-link" href={guidePaths.lightroom[language]} target="_blank" rel="noreferrer">
        {t('gallery.faq.lightroom.guide')} <ExternalLinkIcon />
      </a> : null}
    </details>)}
      <div className="site-actions">
        {gallery ? <Link className="button button--primary" data-marketing-action="demo_public" to={gallery}>{t('gallery.stack.openGallery')}</Link> : null}
        <SetupGuide />
      </div>
    </div>
  </MotionReveal>;
}
