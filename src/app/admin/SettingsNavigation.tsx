import { useEffect, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';

import { Button, Modal } from '../components';

/** Resolve the anchor only once the settings have mounted, including a direct visit or Back. */
function focusSection(hash: string) {
  if (!hash.startsWith('#admin-settings-')) return;
  const section = document.getElementById(hash.slice(1));
  if (!section?.matches('.admin-settings-section')) return;
  section.querySelector('legend')?.focus({ preventScroll: true });
  section.scrollIntoView({ block: 'start', behavior: 'instant' });
}

export function SettingsNavigation({ dirty, discard }: { dirty: boolean; discard: () => void }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [destination, setDestination] = useState<string | null>(null);

  useLayoutEffect(() => {
    focusSection(location.hash);
    // The section bar also uses native fragment links.
    const onHashChange = () => focusSection(window.location.hash);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [location]);

  useEffect(() => {
    if (!dirty) return;
    // Intercept normal in-tab links from both the guide and the admin header.
    // History navigation keeps the draft. Leaving the document uses beforeunload.
    const onLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target || link.hasAttribute('download') || link.getAttribute('href')?.startsWith('#')
        || link.origin !== window.location.origin || link.pathname === location.pathname) return;
      event.preventDefault();
      setDestination(link.pathname + link.search + link.hash);
    };
    document.addEventListener('click', onLink, true);
    return () => document.removeEventListener('click', onLink, true);
  }, [dirty, location.pathname]);

  const leave = (keep: boolean) => {
    if (!destination) return;
    if (!keep) discard();
    setDestination(null);
    void navigate(destination);
  };
  return <Modal open={destination !== null} title={t('admin.settings.draft.title')}
    onClose={() => setDestination(null)} closeLabel={t('admin.settings.draft.stay')}>
    <p>{t('admin.settings.draft.hint')}</p>
    <div className="admin-service-editor__actions">
      <Button onClick={() => leave(true)}>{t('admin.settings.draft.keep')}</Button>
      <Button variant="secondary" onClick={() => setDestination(null)}>{t('admin.settings.draft.stay')}</Button>
      <Button variant="secondary" onClick={() => leave(false)}>{t('admin.settings.draft.discard')}</Button>
    </div>
  </Modal>;
}
