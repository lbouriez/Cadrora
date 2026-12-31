import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  PRIVACY_PREFERENCES_EVENT,
  readPrivacyConsent,
  savePrivacyConsent,
} from './consent';
import type { PrivacyConsent as PrivacyConsentValue } from './consent';
import { localizedMarketingPath } from './localizedMarketingPath';

export function PrivacyConsent({ analyticsAvailable = false, onHeightChange }: {
  analyticsAvailable?: boolean; onHeightChange?: (height: number) => void;
}) {
  const { i18n, t } = useTranslation();
  const [open, setOpen] = useState(() => readPrivacyConsent() === null);
  const panel = useRef<HTMLElement>(null);
  const fromPreferences = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open && fromPreferences.current) panel.current?.focus();
  }, [open]);
  useLayoutEffect(() => {
    const element = panel.current;
    if (!open || !element) { onHeightChange?.(0); return; }
    const measure = () => {
      element.tabIndex = element.scrollHeight > element.clientHeight + 1 ? 0 : -1;
      onHeightChange?.(element.offsetHeight);
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => { observer.disconnect(); onHeightChange?.(0); };
  }, [onHeightChange, open]);

  useEffect(() => {
    const handlePreferences = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail !== 'open') return;
      fromPreferences.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (panel.current) panel.current.focus();
      else setOpen(true);
    };
    window.addEventListener(PRIVACY_PREFERENCES_EVENT, handlePreferences);
    return () => window.removeEventListener(PRIVACY_PREFERENCES_EVENT, handlePreferences);
  }, []);

  const choose = (value: PrivacyConsentValue) => {
    savePrivacyConsent(value);
    setOpen(false);
    fromPreferences.current?.focus();
    fromPreferences.current = null;
  };

  if (!open) return null;

  return (
    <aside aria-labelledby="privacy-consent-title" className={`privacy-consent${analyticsAvailable ? '' : ' privacy-consent--necessary'}`} ref={panel} role="region" tabIndex={-1}>
      <div>
        <p className="privacy-consent__eyebrow">{t('gallery.consent.eyebrow')}</p>
        <h2 id="privacy-consent-title">{t('gallery.consent.title')}</h2>
        <p>{t(analyticsAvailable ? 'gallery.consent.body' : 'gallery.consent.bodyNoAnalytics')}{' '}
          <Link to={localizedMarketingPath('/privacy', i18n.language)}>{t('gallery.consent.learnMore')}</Link>
        </p>
      </div>
      <div className="privacy-consent__actions">
        <button className="button button--secondary" onClick={() => choose('necessary')} type="button">
          {t('gallery.consent.necessary')}
        </button>
        {analyticsAvailable ? (
          <button className="button button--secondary" onClick={() => choose('analytics')} type="button">
            {t('gallery.consent.analytics')}
          </button>
        ) : null}
      </div>
    </aside>
  );
}
