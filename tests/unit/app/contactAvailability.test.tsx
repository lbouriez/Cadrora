// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n } from '../../../src/app/i18n';
import { HomePage } from '../../../src/app/public/HomePage';
import { ContactPage } from '../../../src/app/public/InfoPage';
import { installPublicResources } from '../../../src/app/public/i18n';
import { siteProfile } from '../../../src/app/public/siteProfile';
import { ServiceCardSchema, SiteSettingsSchema } from '../../../src/shared/schemas';

vi.mock('../../../src/app/site/activeSite', async () => {
  const { studioSite } = await import('../../../sites/studio/site');
  // Existing forks can predate the layout flag and retain an editorial introduction.
  return { activeSite: { ...studioSite, id: 'independent', home: { ...studioSite.home, layout: undefined } } };
});

const settings = SiteSettingsSchema.parse({
  siteName: 'Studio', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'], themeMode: 'light',
  contactEmail: '', contactPhone: '', contactAddress: '', serviceArea: '', analyticsMeasurementId: null,
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null }, enabledServices: ['family'],
  galleryDirectoryEnabled: false, homeGalleries: { enabled: false, limit: 6 }, updatedAt: '2026-09-27T00:00:00.000Z',
});
const card = ServiceCardSchema.parse({
  id: 'family', enabled: true, showOnHome: true, isBuiltin: true, sortOrder: 0,
  imageRevision: null, imageSources: [], copy: null,
});
const originalContact = { ...siteProfile.contact };
beforeAll(() => {
  installPublicResources(i18n);
  Object.assign(siteProfile.contact, { email: 'fallback@example.org', phone: '+1 514 555 0130' });
});
afterAll(() => { Object.assign(siteProfile.contact, originalContact); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function visit(path: string, page: ReactNode, data?: typeof settings) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (data) client.setQueryData(['public-site-settings'], data);
  client.setQueryData(['public-services'], [card]);
  client.setQueryData(['public-portfolio'], []);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{page}</MemoryRouter></QueryClientProvider>);
  return client;
}

describe('public contact availability on a Studio without a layout flag', () => {
  for (const language of ['fr', 'en'] as const) {
    it(`omits compiled and saved Home contact actions and session invitations in ${language}`, async () => {
      await i18n.changeLanguage(language);
      const client = visit('/' + language, <HomePage />, settings);
      const selector = 'a[href*="/contact"], .site-contact-callout';
      expect(document.querySelector(selector)).toBeNull();
      const text = { title: 'Studio', description: 'Portraits', label: 'Photo', imageAlt: 'Portrait', caption: '' };
      await act(async () => { client.setQueryData(['public-site-settings'], { ...settings, homeHeroCopy: {
        fr: text, en: text, buttons: [{ href: '/contact', labels: { fr: 'Écrire', en: 'Write' }, variant: 'primary' }],
      } }); });
      await waitFor(() => expect(document.querySelector('.site-hero h1')).toHaveTextContent('Studio'));
      expect(document.querySelector(selector)).toBeNull();
      fireEvent.click(document.querySelector('.service-card button')!);
      expect(screen.getByRole('dialog')).toBeVisible();
      expect(document.querySelector(selector)).toBeNull();
    });

    it(`defers compiled coordinates until the first read fails in ${language}`, async () => {
      await i18n.changeLanguage(language);
      let fail = () => {};
      const pending = new Promise<Response>(resolve => { fail = () => resolve(Response.json({}, { status: 503 })); });
      vi.stubGlobal('fetch', vi.fn(() => pending));
      visit('/' + language + '/contact', <ContactPage />);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Contact');
      expect(document.querySelector('.contact-page a, a[href*="/contact"], .contact-page__expectations')).toBeNull();
      fail();
      expect(await screen.findByText('fallback@example.org')).toHaveAttribute('href', 'mailto:fallback@example.org');
      expect(screen.getByText('+1 514 555 0130')).toHaveAttribute('href', 'tel:+15145550130');
      expect(document.querySelector('.contact-page .product-link')).toBeNull();
    });

    it.each(['', 'owner@example.org'])(`keeps the cached owner choice in ${language} on a failed refresh (%s)`, async email => {
      await i18n.changeLanguage(language);
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({}, { status: 503 }))));
      const client = visit('/' + language + '/contact', <ContactPage />, { ...settings, contactEmail: email });
      await act(async () => { await client.invalidateQueries({ queryKey: ['public-site-settings'] }); });
      expect(client.getQueryState(['public-site-settings'])?.status).toBe('error');
      expect(document.querySelector('.contact-page .spinner, .contact-page .public-page-intro button')).toBeNull();
      expect(screen.queryByText('fallback@example.org')).toBeNull();
      expect(document.querySelector('a[href^="tel:"]')).toBeNull();
      if (email) expect(screen.getByText(email)).toHaveAttribute('href', 'mailto:' + email);
      else expect(document.querySelector('.contact-page .product-link')).toHaveAttribute('href', '/' + language);
    });
  }
});
