// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminPortfolioPage } from '../../../src/app/admin/AdminPortfolioPage';
import { ServiceCatalogEditor } from '../../../src/app/admin/ServiceCatalogEditor';
import { portfolioResources } from '../../../src/app/admin/portfolioResources';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { serviceEditorResources } from '../../../src/app/admin/serviceEditorResources';
import { syncAdminDraftSession } from '../../../src/app/admin/useAdminDraft';
import { i18n } from '../../../src/app/i18n';
import { installPublicResources } from '../../../src/app/public/i18n';
import { AdminServiceCardSchema, PortfolioCollectionTextSchema, UpdatePortfolioCollectionSchema } from '../../../src/shared/schemas';
import { servicePatch } from './servicePatch';

beforeAll(async () => {
  installPublicResources(i18n);
  for (const language of ['fr', 'en'] as const) {
    for (const resource of [adminResourceFragment, portfolioResources, serviceEditorResources]) {
      i18n.addResourceBundle(language, 'translation', resource[language], true, true);
    }
  }
  await i18n.changeLanguage('fr');
});
beforeEach(() => syncAdminDraftSession('owner'));
afterEach(async () => {
  cleanup(); syncAdminDraftSession(null); vi.unstubAllGlobals(); await i18n.changeLanguage('fr');
});

const cache = () => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
const conflict = () => Response.json({ code: 'CATALOG_REVISION_CONFLICT', message: 'errors.invalidRequest',
  requestId: 'conflict' }, { status: 409 });
const category = { id: 'family', copy: { fr: 'Familles', en: 'Families' } };
const initial = {
  id: 'coast', slug: 'coast', revision: 1, categoryId: 'family', sortOrder: 0, published: true,
  copy: { fr: { title: 'Côte', description: '' }, en: { title: 'Coast', description: '' } },
  coverPhotoId: 'one', coverSources: [], photoCount: 2,
  photos: ['one', 'two'].map(id => ({ id, collectionId: 'coast', alt: { fr: id, en: id },
    state: 'published', sortOrder: 0, imageSources: [] })),
};
const withdrawn = { ...initial, revision: 2, published: false, coverPhotoId: 'two', sortOrder: 4,
  copy: { fr: { ...initial.copy.fr, title: 'Nouvelle côte' }, en: { ...initial.copy.en, description: 'Withdrawn' } } };
const portfolioKey = ['admin-portfolio-collection', initial.id];
const french = 'Description de la collection en français';
const mountCollection = (client: QueryClient) => render(<QueryClientProvider client={client}>
  <MemoryRouter initialEntries={['/admin/portfolio/coast']}>
    <Routes><Route element={<AdminPortfolioPage />} path="/admin/portfolio/:id" /></Routes>
  </MemoryRouter>
</QueryClientProvider>);

function mockPortfolio() {
  const writes: unknown[] = [];
  let row = initial;
  let reads = 0;
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/categories')) return Promise.resolve(Response.json([category]));
    if (!url.endsWith('/coast')) return Promise.reject(new Error('Unexpected path'));
    if (init?.method === 'PATCH') {
      const patch = UpdatePortfolioCollectionSchema.parse(JSON.parse(typeof init.body === 'string' ? init.body : '') as unknown);
      writes.push(patch);
      if (patch.expectedRevision !== row.revision) return Promise.resolve(conflict());
      row = { ...row, revision: row.revision + 1, copy: PortfolioCollectionTextSchema.parse({
        fr: { ...row.copy.fr, ...patch.copy?.fr }, en: { ...row.copy.en, ...patch.copy?.en },
      }) };
    } else reads += 1;
    return Promise.resolve(Response.json(row));
  }));
  return { writes, replace: (next: typeof initial) => { row = next; }, row: () => row, reads: () => reads };
}

describe('collection drafts', () => {
  it.each(['fresh', 'cached', 'open'])('merges only the French edit after a withdrawal (%s editor)', async mode => {
    const server = mockPortfolio();
    const client = cache();
    const view = mountCollection(client);
    fireEvent.change(await screen.findByLabelText(french), { target: { value: 'Brouillon' } });
    if (mode !== 'open') view.unmount();
    server.replace(withdrawn);
    syncAdminDraftSession('owner');
    if (mode === 'fresh') client.removeQueries({ queryKey: portfolioKey });
    if (mode !== 'open') mountCollection(client);
    const description = await screen.findByLabelText(french);
    expect(description).toHaveValue('Brouillon');
    const visible = screen.getByLabelText('Afficher cette collection dans le portfolio public');
    expect(server.reads()).toBe(mode === 'fresh' ? 2 : 1);
    if (mode === 'fresh') {
      expect(visible).not.toBeChecked();
      expect(screen.getByLabelText('Utiliser two comme couverture')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByLabelText('Description de la collection en anglais')).toHaveValue('Withdrawn');
    }
    fireEvent.change(description, { target: { value: 'Texte relu' } });
    fireEvent.click(screen.getByText('Enregistrer', { selector: 'button[type=submit]' }));
    await waitFor(() => expect(screen.getByLabelText('Titre de la collection en français')).toHaveValue('Nouvelle côte'));
    await waitFor(() => expect(server.row().revision).toBe(3));
    const revisions = mode === 'fresh' ? [2] : [1, 2];
    expect(server.writes).toEqual(revisions.map(expectedRevision => ({ expectedRevision, copy: { fr: { description: 'Texte relu' } } })));
    expect(visible).not.toBeChecked();
    expect(server.row()).toMatchObject({ published: false, coverPhotoId: 'two', sortOrder: 4,
      copy: { fr: { title: 'Nouvelle côte', description: 'Texte relu' }, en: withdrawn.copy.en } });
  }, 15_000);

  it.each([true, false])('requires an explicit conflict choice then a separate save (local=%s)', async keep => {
    const server = mockPortfolio();
    mountCollection(cache());
    fireEvent.change(await screen.findByLabelText(french), { target: { value: 'A' } });
    fireEvent.change(screen.getByLabelText('Titre de la collection en anglais'), { target: { value: 'Sea' } });
    server.replace({ ...withdrawn, copy: { ...withdrawn.copy, fr: { ...withdrawn.copy.fr, description: 'B' } } });
    const save = screen.getByText('Enregistrer', { selector: 'button[type=submit]' });
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent(french);
    expect(save).toBeDisabled();
    expect(screen.getByLabelText(french)).toBeDisabled();
    fireEvent.click(screen.getByText(keep ? 'Garder ma version' : 'Utiliser les réglages récents'));
    expect(server.writes).toHaveLength(1);
    expect(screen.getByLabelText(french)).toHaveValue(keep ? 'A' : 'B');
    expect(screen.getByLabelText('Titre de la collection en anglais')).toHaveValue('Sea');
    fireEvent.click(save);
    await waitFor(() => expect(server.writes).toHaveLength(2));
    expect(server.writes[1]).toEqual({ expectedRevision: 2,
      copy: { ...(keep ? { fr: { description: 'A' } } : {}), en: { title: 'Sea' } } });
  }, 15_000);

  it('never retries a stale PATCH after the login changed', async () => {
    const client = cache();
    client.setQueryData(['admin-portfolio-categories'], [category]);
    client.setQueryData(portfolioKey, initial);
    const request = vi.fn(() => {
      syncAdminDraftSession('new login');
      return Promise.resolve(conflict());
    });
    vi.stubGlobal('fetch', request);
    const view = mountCollection(client);
    fireEvent.change(screen.getByLabelText(french), { target: { value: 'Old session draft' } });
    const button = screen.getByText('Enregistrer', { selector: 'button[type=submit]' });
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(request).toHaveBeenCalledOnce();
    view.unmount(); mountCollection(client);
    expect(screen.getByLabelText(french)).toHaveValue('');
  });
});

const session = AdminServiceCardSchema.parse({
  id: 'family', revision: 1, isBuiltin: true, sortOrder: 0, enabled: true, showOnHome: true,
  bookingUrl: null, imageRevision: null, imageSources: [],
  copy: { fr: { title: 'Familles', shortDescription: 'Bref', description: 'Texte', points: [] },
    en: { title: 'Families', shortDescription: 'Brief', description: 'Text', points: [] } },
});
const url = 'https://booking.example.test/new';
const mountSession = (client: QueryClient) => render(<QueryClientProvider client={client}>
  <ServiceCatalogEditor enabledLanguages={['fr', 'en']} primaryLanguage="fr" readOnly={false} />
</QueryClientProvider>);

describe('session drafts', () => {
  it.each(['fresh', 'cached', 'link only'])('preserves the latest URL and placement with a %s change', async mode => {
    const writes: unknown[] = [];
    let row = session;
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') return Promise.resolve(Response.json([row]));
      const patch = JSON.parse(typeof init.body === 'string' ? init.body : '') as { expectedRevision: number };
      writes.push(patch);
      if (patch.expectedRevision !== row.revision) return Promise.resolve(conflict());
      row = servicePatch(row, patch);
      return Promise.resolve(Response.json(row));
    }));
    const client = cache();
    const view = mountSession(client);
    fireEvent.click(await screen.findByText('Familles', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Description de la séance · Français'), { target: { value: 'Texte local' } });
    view.unmount();
    syncAdminDraftSession('owner');
    const visible = mode === 'link only';
    row = servicePatch(session, { expectedRevision: 1, enabled: visible, showOnHome: visible, bookingUrl: url,
      copy: { en: { description: 'Other edit' } }, photoAlignment: 'top' });
    if (mode !== 'cached') client.removeQueries({ queryKey: ['admin-services'] });
    await i18n.changeLanguage('en');
    const reopened = mountSession(client);
    const summary = await screen.findByText(/Familles/u, { selector: 'summary' });
    fireEvent.click(summary);
    expect(screen.getByLabelText('Session description · French')).toHaveValue('Texte local');
    if (mode === 'fresh') {
      expect(summary).toHaveTextContent('Hidden');
      expect(screen.getByLabelText('Show on the Sessions page')).not.toBeChecked();
      expect(screen.getByLabelText('Include on Home')).not.toBeChecked();
      expect(screen.getByLabelText('Booking link (optional)')).toHaveValue(url);
    }
    fireEvent.click(screen.getByText('Save session', { selector: 'button' }));
    await screen.findByText('Session saved.');
    expect(writes).toEqual((mode === 'cached' ? [1, 2] : [2]).map(expectedRevision => ({
      expectedRevision, copy: { fr: { description: 'Texte local' } },
    })));
    expect(row).toMatchObject({ revision: 3, bookingUrl: url, enabled: visible, showOnHome: visible, photoAlignment: 'top',
      copy: { fr: { description: 'Texte local' }, en: { description: 'Other edit' } } });
    reopened.unmount(); syncAdminDraftSession(null);
    mountSession(cache());
    fireEvent.click(await screen.findByText(/Familles/u, { selector: 'summary' }));
    expect(screen.getByLabelText('Booking link (optional)')).toHaveValue(url);
    expect(screen.getByLabelText('Session description · French')).toHaveValue('Texte local');
  }, 15_000);

  it.each(['fr', 'en'] as const)('retries a %s rename by package ID after a concurrent move', async language => {
    await i18n.changeLanguage(language);
    const packages = ['Mini', 'Signature'].map((name, i) => ({
      id: String(i + 1).repeat(32), name, price: '250', summary: 'Details',
    }));
    const original = servicePatch(session, { expectedRevision: 1,
      copy: { fr: { tariffs: packages }, en: { tariffs: packages } } });
    const client = cache();
    client.setQueryData(['admin-services'], [original]);
    const reversed = { tariffs: [...packages].reverse() };
    let row = servicePatch(original, { expectedRevision: 2, enabled: false, bookingUrl: url,
      copy: { fr: reversed, en: reversed } });
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') return Promise.resolve(Response.json([row]));
      const patch = JSON.parse(typeof init.body === 'string' ? init.body : '') as { expectedRevision: number };
      writes.push(patch);
      if (patch.expectedRevision !== row.revision) return Promise.resolve(conflict());
      row = servicePatch(row, patch);
      return Promise.resolve(Response.json(row));
    }));
    render(<QueryClientProvider client={client}>
      <ServiceCatalogEditor enabledLanguages={['fr', 'en']} primaryLanguage={language} readOnly={false} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByText(session.copy![language].title, { selector: 'summary' }));
    const name = (number: number) => i18n.t('admin.serviceEditor.tariffName', { number })
      + (language === 'fr' ? ' · Français' : ' · English');
    fireEvent.change(screen.getByLabelText(name(1)), { target: { value: 'Mini 2' } });
    fireEvent.click(screen.getByText(i18n.t('admin.serviceEditor.save'), { selector: 'button' }));
    await screen.findByText(i18n.t('admin.serviceEditor.saved'));
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual({ expectedRevision: 3, copy: { [language]: {
      tariffs: [packages[1], { ...packages[0], name: 'Mini 2' }],
    } } });
    expect(row.copy?.[language === 'fr' ? 'en' : 'fr'].tariffs).toEqual(reversed.tariffs);
    expect(row).toMatchObject({ enabled: false, bookingUrl: url });
    expect(screen.getByLabelText(name(2))).toHaveValue('Mini 2');
  }, 15_000);

  it.each([true, false])('requires a choice before replacing a removed package (keep=%s)', async keep => {
    const packages = ['Mini', 'Signature'].map((name, i) => ({
      id: String(i + 1).repeat(32), name, price: '250', summary: 'Details',
    }));
    let row = servicePatch(session, { expectedRevision: 1,
      copy: { fr: { tariffs: packages }, en: { tariffs: packages } } });
    const client = cache();
    client.setQueryData(['admin-services'], [row]);
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') return Promise.resolve(Response.json([row]));
      const patch: unknown = JSON.parse(typeof init.body === 'string' ? init.body : '');
      writes.push(patch);
      row = servicePatch(row, patch);
      return Promise.resolve(Response.json(row));
    }));
    mountSession(client);
    fireEvent.click(screen.getByText('Familles', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Nom du forfait 1 · Français'), { target: { value: 'Forfait local' } });
    fireEvent.change(screen.getByLabelText('Description de la séance · Français'), { target: { value: 'Texte local' } });
    const remaining = { tariffs: packages.slice(1) };
    row = servicePatch(row, { expectedRevision: 2, copy: { fr: remaining, en: remaining } });
    act(() => { client.setQueryData(['admin-services'], [row]); });
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('admin.serviceEditor.tariffRemoved'));
    const save = screen.getByText('Enregistrer la séance', { selector: 'button' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByText(keep ? 'Garder ma version' : 'Utiliser les réglages récents'));
    expect(writes).toHaveLength(0);
    fireEvent.click(save);
    await screen.findByText('Séance enregistrée.');
    const replacement = { name: 'Mini', price: '250', summary: 'Details' };
    expect(writes).toEqual([{ expectedRevision: 3, copy: {
      fr: { description: 'Texte local', ...(keep ? { tariffs: [{ ...replacement, name: 'Forfait local' }, packages[1]] } : {}) },
      ...(keep ? { en: { tariffs: [replacement, packages[1]] } } : {}),
    } }]);
  }, 15_000);

  it('sends only both revisions and the destination when swapping two sessions', async () => {
    const second = servicePatch({ ...session, id: 'wedding', sortOrder: 1, revision: 4 },
      { expectedRevision: 4, copy: { fr: { title: 'Couples' } } });
    const client = cache();
    client.setQueryData(['admin-services'], [session, second]);
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        writes.push(JSON.parse(typeof init.body === 'string' ? init.body : '') as unknown);
        return Promise.resolve(Response.json({ ...session, sortOrder: 1, revision: 2 }));
      }
      return Promise.resolve(Response.json([{ ...second, sortOrder: 0, revision: 6 }, { ...session, sortOrder: 1, revision: 2 }]));
    }));
    mountSession(client);
    fireEvent.click(screen.getByLabelText('Descendre Familles'));
    await waitFor(() => expect(screen.getAllByText(/Familles|Couples/u, { selector: 'summary' })[0]).toHaveTextContent('Couples'));
    expect(writes).toEqual([{ expectedRevision: 1, swapWith: { id: 'wedding', expectedRevision: 5 } }]);
  });

  it('keeps profile fallback copy on a booking-only edit', async () => {
    const client = cache();
    const original = { ...session, copy: null };
    client.setQueryData(['admin-services'], [original]);
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
      const updated = { ...original, bookingUrl: url, revision: 2 };
      if (init?.method === 'PATCH') {
        writes.push(JSON.parse(typeof init.body === 'string' ? init.body : '') as unknown);
        return Promise.resolve(Response.json(updated));
      }
      return Promise.resolve(Response.json([updated]));
    }));
    const view = mountSession(client);
    fireEvent.click(view.container.querySelector('summary')!);
    fireEvent.change(screen.getByLabelText('Lien de réservation (facultatif)'), { target: { value: url } });
    fireEvent.click(screen.getByText('Enregistrer la séance', { selector: 'button' }));
    await screen.findByText('Séance enregistrée.');
    expect(writes).toEqual([{ expectedRevision: 1, bookingUrl: url }]);
  });

  it('blocks an overlapping booking change until a human resolves it', async () => {
    const client = cache();
    client.setQueryData(['admin-services'], [session]);
    mountSession(client);
    fireEvent.click(screen.getByText('Familles', { selector: 'summary' }));
    const link = screen.getByLabelText('Lien de réservation (facultatif)');
    fireEvent.change(link, { target: { value: 'https://booking.example.test/local' } });
    act(() => { client.setQueryData(['admin-services'], [{ ...session, bookingUrl: url, revision: 2 }]); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Lien de réservation');
    expect(screen.getByText('Enregistrer la séance', { selector: 'button' })).toBeDisabled();
    fireEvent.click(screen.getByText('Utiliser les réglages récents'));
    expect(link).toHaveValue(url);
  });

  it('refuses to edit an unversioned response from an older server and allows a new read', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json([{ ...session, revision: undefined }]))
      .mockResolvedValueOnce(Response.json([session]));
    vi.stubGlobal('fetch', fetch);
    mountSession(cache());
    expect(await screen.findByRole('alert')).toHaveTextContent('numéro de version');
    expect(screen.queryByText('Familles', { selector: 'summary' })).toBeNull();
    fireEvent.click(screen.getByText(i18n.t('admin.session.retry')));
    expect(await screen.findByText('Familles', { selector: 'summary' })).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
