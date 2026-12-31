// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n } from '../../../src/app/i18n';
import { AboutPage } from '../../../src/app/public/AboutPage';
import { HomePage } from '../../../src/app/public/HomePage';
import { installPublicResources } from '../../../src/app/public/i18n';
import { siteProfile } from '../../../src/app/public/siteProfile';

vi.mock('../../../src/app/site/activeSite', async () => {
  const { studioSite } = await import('../../../sites/studio/site');
  return { activeSite: {
    ...studioSite, id: 'independent', about: { presentation: 'split' },
    home: { ...studioSite.home, sections: ['work', 'contact'], primaryAction: { ...studioSite.home.primaryAction, href: '/services' } },
  } };
});

beforeAll(() => installPublicResources(i18n));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const settings = {
  siteName: 'Photo', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'], themeMode: 'light',
  aboutEnabled: true, contactEmail: 'info@example.org', galleryDirectoryEnabled: false,
  aboutCopy: { fr: { title: 'Le studio', body: 'Portraits', imageAlt: 'Portrait' },
    en: { title: 'This studio', body: 'Portraits', imageAlt: 'Portrait' } },
};

function renderPage(page: ReactNode, options: object, path: string) {
  const client = new QueryClient();
  client.setQueryData(['public-site-settings'], { ...settings, ...options });
  client.setQueryData(['public-services'], [{ id: 'family', enabled: true, showOnHome: true, isBuiltin: true }]);
  client.setQueryData(['public-portfolio'], []);
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{page}</MemoryRouter></QueryClientProvider>);
}

describe('independent combinations of presentation and content', () => {
  for (const language of ['fr', 'en']) {
    it.each([true, false])(`links to a real page when Home omits Sessions in ${language}, page enabled=%s`, async enabled => {
      await i18n.changeLanguage(language);
      const { container } = renderPage(<HomePage />, { sessionsPageEnabled: enabled }, `/${language}/`);
      expect(container.querySelector('#services')).toBeNull();
      expect(container.querySelector('.site-hero .site-actions a')).toHaveAttribute('href', `/${language}/${enabled ? 'services' : 'contact'}`);
      for (const link of container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
        expect(container.querySelector(link.hash), link.hash).not.toBeNull();
      }
    });
  }

  for (const presentation of ['split', 'immersive', 'standard']) {
    it.each([false, true])(`only waits for a mounted portrait with ${presentation} and an owner upload=%s`, async (uploaded) => {
      Object.assign(siteProfile.about!, { presentation });
      await i18n.changeLanguage('fr');
      const { container } = renderPage(<AboutPage />, { aboutImageRevision: uploaded ? 2 : null }, '/fr/about');
      const photo = container.querySelector('.about-page__image img[srcset]');
      if (uploaded) {
        expect(photo).toHaveAttribute('srcset', expect.stringContaining('/service-media/about-hero/2/'));
        if (presentation !== 'standard') expect(container.querySelector('.session-home__stage')).toHaveAttribute('inert');
        fireEvent.load(photo!);
      } else {
        expect(container.querySelector('.about-page img')).toBeNull();
        expect(container.querySelector('.about-page--text')).toHaveTextContent('Le studio');
      }
      await waitFor(() => expect(container.querySelector('.session-home__stage[inert], .site-startup')).toBeNull());
      expect(container.querySelector('.about-page__action')).toHaveAttribute('href', '/fr/contact');
    });
  }
});
