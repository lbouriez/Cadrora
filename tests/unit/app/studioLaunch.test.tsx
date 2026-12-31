// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { HomeHeroEditor } from '../../../src/app/admin/HomeHeroEditor';
import { StudioLaunch } from '../../../src/app/admin/StudioLaunch';
import { homeHeroResources } from '../../../src/app/admin/homeHeroResources';
import { serviceEditorResources } from '../../../src/app/admin/serviceEditorResources';
import { i18n } from '../../../src/app/i18n';
import { SiteStartup } from '../../../src/app/public/SiteStartup';
import { installPublicResources } from '../../../src/app/public/i18n';
import { publicContact, showContact, studioActions, useStudioLinks } from '../../../src/app/public/studioLinks';
import { useGalleryDirectory } from '../../../src/app/public/useGalleryDirectory';
import { AdminSiteSettingsSchema, HomeHeroCopySchema } from '../../../src/shared/schemas';

vi.mock('../../../src/app/site/activeSite', async () => ({
  activeSite: (await import('../../../sites/studio/site')).studioSite,
}));

const settings = AdminSiteSettingsSchema.parse({
  siteName: 'Studio', siteCopy: null, defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
  contactEmail: '', contactPhone: '', contactAddress: null, serviceArea: null, aboutEnabled: true,
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  enabledServices: ['wedding'], homeGalleries: { enabled: false, limit: 6 },
  analyticsMeasurementId: null, themeMode: 'both', updatedAt: '2026-09-27T00:00:00.000Z',
  quotaCeilings: { faceLimit: 39000, storageLimitBytes: 9900000000 },
  quotas: { faceLimit: 39000, storageLimitBytes: 9900000000 }, usage: { faces: 0, storageBytes: 0 },
});
const language = { title: 'Titre', description: 'Texte', label: 'Libellé', imageAlt: 'Ma photo', caption: '' };

beforeAll(() => {
  installPublicResources(i18n);
  for (const lang of ['fr', 'en'] as const) {
    i18n.addResourceBundle(lang, 'translation', homeHeroResources[lang], true, true);
    i18n.addResourceBundle(lang, 'translation', serviceEditorResources[lang], true, true);
  }
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function studioDirectory() {
  const client = new QueryClient();
  client.setQueryData(['public-portfolio'], []);
  client.setQueryData(['public-services'], []);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}
const preview = {
  id: 'private-story', slug: 'private-story', title: 'Portrait', description: null, service: null,
  startsAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z',
};

describe('Studio gallery navigation', () => {
  it('uses a single paginated read and follows the same publication and withdrawal invalidation as the directory', async () => {
    const { client, wrapper } = studioDirectory();
    let listed = false;
    const fetchDirectory = vi.fn(() => Promise.resolve(Response.json({
      events: [], protectedGalleries: listed ? [preview] : [], nextCursor: null,
    })));
    vi.stubGlobal('fetch', fetchDirectory);
    const { result } = renderHook(() => ({
      link: useStudioLinks(settings).galleries,
      directory: useGalleryDirectory(),
    }), { wrapper });
    await waitFor(() => expect(result.current.directory.events.isSuccess).toBe(true));
    expect(result.current.link).toBe(false);
    for (const state of [true, false]) {
      listed = state;
      await act(async () => { await client.invalidateQueries({ queryKey: ['public-gallery-index'] }); });
      await waitFor(() => expect(result.current.link).toBe(state));
      expect(result.current.directory.protectedGalleries).toHaveLength(state ? 1 : 0);
    }
    expect(fetchDirectory).toHaveBeenCalledTimes(3);
  });

  it('removes the cached link at the last cutoff, even if the tab remains open', () => {
    vi.useFakeTimers();
    const { client, wrapper } = studioDirectory();
    const accessEndsAt = new Date(Date.now() + 1000).toISOString();
    client.setQueryData(['public-gallery-index'], { pageParams: [null], pages: [{
      events: [], protectedGalleries: [{ ...preview, accessEndsAt }], nextCursor: null,
    }] });
    const { result } = renderHook(() => useStudioLinks(settings), { wrapper });
    expect(result.current.galleries).toBe(true);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.galleries).toBe(false);
  });
});

describe('Studio launch', () => {
  it('offers actionable setup tasks in both enabled languages and never takes an admin identity', () => {
    render(<MemoryRouter><StudioLaunch settings={settings} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: /courriel public/u })).toHaveAttribute('href', '#admin-settings-contact');
    expect(screen.getByRole('link', { name: /portrait/u })).toHaveAttribute('href', '/admin/about');
    expect(screen.getByRole('link', { name: 'FR' })).toHaveAttribute('href', '/fr/');
    expect(screen.getByRole('link', { name: 'EN' })).toHaveAttribute('href', '/en/');
    expect(publicContact(settings).email).toBeNull();
    expect(showContact(settings)).toBe(false);
    expect(showContact({ ...settings, contactEmail: 'photos@example.test' })).toBe(true);
    expect(showContact({ ...settings, contactPhone: '+1 514 555 0130' })).toBe(true);
  });

  it('marks a telephone as ready only when it provides an actionable destination', () => {
    const contactPhone = 'Téléphone disponible en 2027';
    const saved = { ...settings, contactPhone };
    const { rerender } = render(<MemoryRouter><StudioLaunch settings={saved} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: /courriel public/u })).toBeVisible();
    expect(publicContact(saved)).toMatchObject({ phone: contactPhone, phoneHref: null, reachable: false });
    expect(showContact(saved)).toBe(false);
    rerender(<MemoryRouter><StudioLaunch settings={{ ...saved, contactPhone: '+1 514 555 0130 poste 34' }} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: /Vérifiez vos coordonnées/u })).toBeVisible();
  });

  it('keeps only known Studio destinations while waiting for settings and photos', () => {
    const { container } = render(<MemoryRouter><SiteStartup /></MemoryRouter>);
    expect(Array.from(container.querySelectorAll('nav a'), link => link.getAttribute('href')))
      .toEqual(['/fr/', '/fr/privacy']);
  });

  it('honors explicitly empty actions and falls back when only the owner contact is unavailable', () => {
    const links = { work: [], about: true, contact: false, sessions: true, portfolio: false, galleries: false };
    const copy = HomeHeroCopySchema.parse({ fr: language, en: language, buttons: [] });
    expect(studioActions(links, true, copy, 'en', key => key)).toEqual([]);
    copy.buttons.push({ labels: { fr: 'Écrire', en: 'Write' }, href: '/contact', variant: 'primary' });
    expect(studioActions(links, true, copy, 'en', key => key)).toMatchObject([{ href: '#services' }]);
    expect(studioActions({ ...links, contact: true }, true, copy, 'en', key => key)).toMatchObject([{ href: '/contact', label: 'Write' }]);
    expect(HomeHeroCopySchema.safeParse({ ...copy, mobilePhotoAlignment: 'unknown' }).success).toBe(false);
  });

  it('previews the phone framing and saves it alongside the existing bilingual owner fields', async () => {
    let body: unknown;
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : null;
      return Promise.resolve(Response.json({ ...settings, homeHeroCopy: body }));
    }));
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><HomeHeroEditor enabledLanguages={['fr', 'en']}
      primaryLanguage="fr" readOnly={false} settings={settings} /></QueryClientProvider>);
    fireEvent.click(screen.getByText('Introduction de l’accueil'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Point d’ancrage sur téléphone' }), { target: { value: 'bottom' } });
    expect(document.querySelector('.studio-crop')).toHaveAttribute('data-phone-focus', 'bottom');
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer l’introduction' }));
    await waitFor(() => expect(body).toMatchObject({
      fr: { title: 'Les photos entre deux poses.' }, en: { title: 'The moments between poses.' }, mobilePhotoAlignment: 'bottom',
    }));
  });
});
