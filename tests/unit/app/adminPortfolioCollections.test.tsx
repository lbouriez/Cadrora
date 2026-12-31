// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { clearAdminDrafts } from '../../../src/app/admin/useAdminDraft';
import { AdminPortfolioPage } from '../../../src/app/admin/AdminPortfolioPage';
import { portfolioResources } from '../../../src/app/admin/portfolioResources';
import { i18n } from '../../../src/app/i18n';
import { installPublicResources } from '../../../src/app/public/i18n';

vi.mock('../../../src/app/admin/uploadMarketingPhoto', () => ({ uploadMarketingPhoto: vi.fn().mockResolvedValue(undefined) }));

beforeAll(async () => {
  installPublicResources(i18n);
  for (const language of ['fr', 'en'] as const) {
    i18n.addResourceBundle(language, 'translation', portfolioResources[language], true, true);
  }
  await i18n.changeLanguage('fr');
});
afterEach(() => { cleanup(); clearAdminDrafts(); vi.unstubAllGlobals(); });

describe('admin portfolio collections', () => {
  it('adds an independent bilingual category from the collection selector', async () => {
    const categories = [{ id: 'family', copy: { fr: 'Famille', en: 'Family' } }];
    let categoryBody: unknown;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/admin/portfolio/categories' && init?.method !== 'POST') return Promise.resolve(new Response(JSON.stringify(categories)));
      if (url === '/api/v1/admin/portfolio/categories' && init?.method === 'POST') {
        categoryBody = JSON.parse(typeof init.body === 'string' ? init.body : '') as unknown;
        const category = { id: 'category-new', copy: { fr: 'Naissance', en: 'Newborn' } };
        categories.push(category);
        return Promise.resolve(new Response(JSON.stringify(category), { status: 201 }));
      }
      if (url === '/api/v1/admin/portfolio/collections') return Promise.resolve(new Response('[]'));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/admin/portfolio']}>
      <Routes><Route element={<AdminPortfolioPage />} path="/admin/portfolio" /></Routes>
    </MemoryRouter></QueryClientProvider>);
    const category = await screen.findByLabelText<HTMLSelectElement>('Catégorie du portfolio',
      { selector: 'select' }, { timeout: 5_000 });
    expect(category).toHaveRole('combobox');
    expect(category).toHaveValue('family');
    fireEvent.change(category, { target: { value: '__new__' } });
    const french = screen.getByLabelText('Nom de la catégorie en français');
    const english = screen.getByLabelText('Nom de la catégorie en anglais');
    expect(french).toHaveRole('textbox');
    expect(english).toHaveRole('textbox');
    fireEvent.change(french, { target: { value: 'Naissance' } });
    fireEvent.change(english, { target: { value: 'Newborn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer la catégorie' }));
    await waitFor(() => expect(categoryBody).toEqual({ copy: { fr: 'Naissance', en: 'Newborn' } }));
    await waitFor(() => expect(category).toHaveValue('category-new'), { timeout: 5_000 });
  }, 15_000);

  it('creates a bilingual collection in the selected portfolio category before any photo upload', async () => {
    const category = { id: 'family', copy: { fr: 'Famille', en: 'Family' } };
    const created = { id: 'collection-1', revision: 1, slug: 'familles', categoryId: 'family', sortOrder: 0,
      copy: { fr: { title: 'Familles', description: 'Des instants partagés.' },
        en: { title: 'Families', description: 'Shared moments.' } },
      published: false, coverPhotoId: null, coverSources: [], photoCount: 0, photos: [] };
    let requestBody: unknown;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/admin/portfolio/categories' && init?.method !== 'POST') return Promise.resolve(new Response(JSON.stringify([category])));
      if (url === '/api/v1/admin/portfolio/collections' && init?.method === 'POST') {
        requestBody = JSON.parse(typeof init.body === 'string' ? init.body : '') as unknown;
        return Promise.resolve(new Response(JSON.stringify(created), { status: 201 }));
      }
      if (url === '/api/v1/admin/portfolio/collections') return Promise.resolve(new Response('[]'));
      if (url === '/api/v1/admin/portfolio/collections/collection-1') return Promise.resolve(new Response(JSON.stringify(created)));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/admin/portfolio']}>
      <Routes><Route element={<AdminPortfolioPage />} path="/admin/portfolio" />
        <Route element={<AdminPortfolioPage />} path="/admin/portfolio/:id" /></Routes>
    </MemoryRouter></QueryClientProvider>);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Titre de la collection en français' }),
      { target: { value: 'Familles' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Titre de la collection en anglais' }),
      { target: { value: 'Families' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Description de la collection en français' }),
      { target: { value: 'Des instants partagés.' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Description de la collection en anglais' }),
      { target: { value: 'Shared moments.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer la collection' }));
    await waitFor(() => expect(requestBody).toMatchObject({ slug: 'familles', categoryId: 'family', copy: {
      fr: { title: 'Familles', description: 'Des instants partagés.' },
      en: { title: 'Families', description: 'Shared moments.' },
    } }));
    expect(await screen.findByText('Ajoutez une photo avant de publier cette collection.')).toBeTruthy();
    expect(document.querySelector('input[type="file"][multiple]')).not.toBeNull();
  });

  it('keeps a pending description while the first portfolio photo is added', async () => {
    const photo = { id: 'item-1', collectionId: 'collection-1', alt: { fr: 'Photo', en: 'Photo' }, sortOrder: 0,
      state: 'published', imageSources: [{ url: '/portfolio-media/item-1/small', width: 640, height: 426 }] };
    let uploaded = false;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.endsWith('/categories')) return Promise.resolve(Response.json([{ id: 'family', copy: { fr: 'Famille', en: 'Family' } }]));
      if (url.endsWith('/portfolio')) { uploaded = true; return Promise.resolve(Response.json(photo)); }
      if (url.endsWith('/collection-1')) return Promise.resolve(Response.json({
        id: 'collection-1', revision: 1, slug: 'familles', categoryId: 'family', sortOrder: 0,
        copy: { fr: { title: 'Familles', description: '' }, en: { title: 'Families', description: '' } },
        published: false, coverPhotoId: null, coverSources: [], photoCount: Number(uploaded), photos: uploaded ? [photo] : [],
      }));
      return Promise.reject(new Error('Unknown test request'));
    }));
    const { container } = render(<QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/admin/portfolio/collection-1']}>
        <Routes><Route element={<AdminPortfolioPage />} path="/admin/portfolio/:id" /></Routes>
      </MemoryRouter>
    </QueryClientProvider>);
    const field = { name: 'Description de la collection en français' };
    fireEvent.change(await screen.findByRole('textbox', field), { target: { value: 'Brouillon à conserver' } });
    fireEvent.change(container.querySelector('input[type="file"][multiple]')!,
      { target: { files: [new File(['test'], 'frame.jpg', { type: 'image/jpeg' })] } });
    await screen.findByRole('button', { name: 'Utiliser Photo comme couverture' });
    expect(screen.getByRole('textbox', field)).toHaveValue('Brouillon à conserver');
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
  });

  it('keeps unsaved text but clears the publication choice when the last photo is removed', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    const key = ['admin-portfolio-collection', 'family'];
    const photo = { id: 'photo', collectionId: 'family', alt: { fr: 'Photo', en: 'Photo' },
      sortOrder: 0, state: 'published', imageSources: [] };
    const collection = { id: 'family', revision: 1, slug: 'familles', categoryId: 'family', sortOrder: 0,
      copy: { fr: { title: 'Familles', description: '' }, en: { title: 'Families', description: '' } },
      published: false, coverPhotoId: null, coverSources: [], photoCount: 0, photos: [] };
    client.setQueryData(['admin-portfolio-categories'], [{ id: 'family', copy: { fr: 'Famille', en: 'Family' } }]);
    client.setQueryData(key, { ...collection, published: true, coverPhotoId: photo.id, photoCount: 1, photos: [photo] });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/admin/portfolio/family']}>
      <Routes><Route element={<AdminPortfolioPage />} path="/admin/portfolio/:id" /></Routes>
    </MemoryRouter></QueryClientProvider>);
    const visible = screen.getByRole('checkbox', { name: 'Afficher cette collection dans le portfolio public' });
    expect(visible).toBeChecked();
    const description = screen.getByRole('textbox', { name: 'Description de la collection en français' });
    fireEvent.change(description, { target: { value: 'À conserver' } });
    act(() => { client.setQueryData(key, collection); });
    await waitFor(() => expect(visible).toBeDisabled());
    expect(screen.queryByText('Voir la collection publique')).toBeNull();
    act(() => { client.setQueryData(key, { ...collection, photoCount: 1, photos: [{ ...photo, id: 'new' }] }); });
    await waitFor(() => expect(visible).toBeEnabled());
    expect(visible).not.toBeChecked();
    expect(description).toHaveValue('À conserver');
  });

  it('selects a published photo as the collection card cover', async () => {
    const category = { id: 'family', copy: { fr: 'Famille', en: 'Family' } };
    const source = (id: string) => ({ url: `/portfolio-media/${id}/small`, width: 640, height: 426 });
    const collection = { id: 'collection-1', revision: 1, slug: 'familles', categoryId: 'family', sortOrder: 0,
      copy: { fr: { title: 'Familles', description: '' }, en: { title: 'Families', description: '' } },
      published: true, coverPhotoId: 'photo-1', coverSources: [source('photo-1')], photoCount: 2,
      photos: ['photo-1', 'photo-2'].map((id) => ({ id, collectionId: 'collection-1',
        alt: { fr: id, en: id }, sortOrder: id === 'photo-1' ? 0 : 1, state: 'published', imageSources: [source(id)] })) };
    let requestBody: unknown;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/admin/portfolio/categories' && init?.method !== 'POST') return Promise.resolve(new Response(JSON.stringify([category])));
      if (url === '/api/v1/admin/portfolio/collections/collection-1' && init?.method === 'PATCH') {
        requestBody = JSON.parse(typeof init.body === 'string' ? init.body : '') as unknown;
        return Promise.resolve(new Response(JSON.stringify({ ...collection, coverPhotoId: 'photo-2' })));
      }
      if (url === '/api/v1/admin/portfolio/collections/collection-1') {
        return Promise.resolve(new Response(JSON.stringify(collection)));
      }
      if (url === '/api/v1/admin/portfolio/collections') return Promise.resolve(new Response('[]'));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));
    const view = render(<QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/admin/portfolio/collection-1']}>
        <Routes><Route element={<AdminPortfolioPage />} path="/admin/portfolio/:id" /></Routes>
      </MemoryRouter>
    </QueryClientProvider>);
    const choice = await screen.findByRole('button', { name: 'Utiliser photo-2 comme couverture' });
    fireEvent.click(choice);
    expect(choice.getAttribute('aria-pressed')).toBe('true');
    const submit = view.container.querySelector<HTMLButtonElement>('.admin-card form button[type="submit"]');
    expect(submit).not.toBeNull();
    if (!submit) throw new Error('Missing collection form submit button');
    fireEvent.click(submit);
    await waitFor(() => expect(requestBody).toEqual({ expectedRevision: 1, coverPhotoId: 'photo-2' }));
  });
});
