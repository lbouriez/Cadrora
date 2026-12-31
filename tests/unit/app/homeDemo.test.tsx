// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { HomeHeroEditor } from '../../../src/app/admin/HomeHeroEditor';
import { homeHeroResources } from '../../../src/app/admin/homeHeroResources';
import { clearAdminDrafts } from '../../../src/app/admin/useAdminDraft';
import { i18n } from '../../../src/app/i18n';
import { HomePage } from '../../../src/app/public/HomePage';
import { installPublicResources } from '../../../src/app/public/i18n';
import { AdminSiteSettingsSchema, HomeHeroCopySchema } from '../../../src/shared/schemas';

vi.mock(import('../../../src/app/public/siteProfile'), async (importOriginal) => {
  const original = await importOriginal();
  const profile = original.siteProfile;
  return { ...original, siteProfile: { ...profile, demo: { ...profile.demo, enabled: true } } };
});

const settings = AdminSiteSettingsSchema.parse({
  siteName: 'Cadrora', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
  contactEmail: null, contactPhone: null, contactAddress: null, serviceArea: null,
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  enabledServices: ['wedding'], homeGalleries: { enabled: false, limit: 6 },
  analyticsMeasurementId: null, themeMode: 'both', updatedAt: '2026-12-31T00:00:00.000Z',
  quotaCeilings: { faceLimit: 39000, storageLimitBytes: 9900000000 },
  quotas: { faceLimit: 39000, storageLimitBytes: 9900000000 }, usage: { faces: 0, storageBytes: 0 },
});
beforeAll(() => {
  installPublicResources(i18n);
  for (const lang of ['fr', 'en'] as const) {
    i18n.addResourceBundle(lang, 'translation', homeHeroResources[lang], true, true);
  }
});
afterEach(() => { cleanup(); clearAdminDrafts(); vi.unstubAllGlobals(); });

it('retains the gallery shortcut and caption after an introduction title save', async () => {
  const client = new QueryClient();
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
    if (typeof init?.body !== 'string') throw new Error('Expected a JSON introduction.');
    const homeHeroCopy = HomeHeroCopySchema.parse(JSON.parse(init.body));
    client.setQueryData(['public-site-settings'], { ...settings, homeHeroCopy });
    return Promise.resolve(Response.json({ ...settings, homeHeroCopy }));
  }));
  const view = render(<QueryClientProvider client={client}>
    <HomeHeroEditor settings={settings} enabledLanguages={['fr', 'en']} primaryLanguage="fr" readOnly={false} />
  </QueryClientProvider>);
  fireEvent.click(screen.getByText('Introduction de l’accueil'));
  expect(document.querySelector('select option[value="#demo-gallery"]')).toHaveTextContent('Ouvrir la galerie démo publique');
  expect(document.querySelector('select option[value="#demo"]')).toHaveTextContent('Démonstration sur l’accueil');
  fireEvent.change(screen.getByLabelText('Titre · Français'), { target: { value: 'Autre titre' } });
  fireEvent.click(screen.getByText('Enregistrer l’introduction'));
  await screen.findByText('Introduction enregistrée.');
  const saved = AdminSiteSettingsSchema.parse(client.getQueryData(['public-site-settings']));
  const home = new QueryClient();
  home.setQueryData(['public-services'], []);
  home.setQueryData(['public-site-settings'], saved);
  view.rerender(<QueryClientProvider client={home}><MemoryRouter><HomePage /></MemoryRouter></QueryClientProvider>);
  expect(document.querySelector('.site-hero h1')).toHaveTextContent('Autre titre');
  expect(document.querySelector('.site-hero .button--primary')).toHaveAttribute('href', '/e/lumiere-et-promesses');
  expect(document.querySelector('.site-hero figcaption a')).toHaveAttribute('href', '/e/lumiere-et-promesses');
});

it.each(['custom', 'empty', 'directory-off'])('respects %s actions and the owner’s own caption', mode => {
  const copy = { label: 'Studio', title: 'Titre', description: 'Texte', imageAlt: 'Photo', caption: 'Ma légende' };
  const client = new QueryClient();
  client.setQueryData(['public-services'], []);
  client.setQueryData(['public-site-settings'], { ...settings, galleryDirectoryEnabled: mode !== 'directory-off',
    homeHeroCopy: { fr: copy, en: copy, buttons: mode === 'empty' ? [] : [
      { href: '#demo', labels: { fr: 'Démonstrations', en: 'Examples' }, variant: 'primary' },
      { href: '#installation', labels: { fr: 'Mon guide', en: 'My guide' }, variant: 'secondary' },
    ] },
  });
  const { container } = render(<QueryClientProvider client={client}><MemoryRouter><HomePage /></MemoryRouter></QueryClientProvider>);
  expect(container.querySelector('.site-hero figcaption')).toHaveTextContent(copy.caption);
  expect(container.querySelector('.site-hero figcaption a')).toBeNull();
  const actions = [...container.querySelectorAll('.site-hero .site-actions a')].map(a => [a.getAttribute('href'), a.getAttribute('aria-label')]);
  const guide = ['#installation', 'Mon guide'];
  expect(actions).toEqual(mode === 'empty' ? [] : mode === 'custom' ? [['#demo', 'Démonstrations'], guide] : [guide]);
});
