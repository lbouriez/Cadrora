// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AdminEventSettingsPage } from '../../../src/app/admin/AdminEventsPage';
import { GalleryEditor } from '../../../src/app/admin/GalleryEditor';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { clearAdminDrafts } from '../../../src/app/admin/useAdminDraft';
import { i18n } from '../../../src/app/i18n';
import { installPublicResources } from '../../../src/app/public/i18n';
import type { AdminEvent } from '../../../src/shared/schemas/gallery';

vi.mock('../../../src/app/public/api', () => ({
  getPublicSiteSettings: vi.fn().mockResolvedValue({ galleryDirectoryEnabled: true }),
}));

const original: AdminEvent = {
  id: 'gallery-1', title: 'Family', slug: 'family', description: 'A quiet day', service: 'family',
  startsAt: '2030-01-01T21:00:00Z', timezone: 'America/Toronto', coverPhotoId: null, visibility: 'draft', access: 'protected',
  allowDownloads: false, faceSearchEnabled: false, nearbySearchEnabled: false, keepOriginals: false,
  showPhotoMetadata: false, retouchSelectionEnabled: true, showOnGalleryPage: false, retentionDays: null,
  offlineAt: null, deletingAt: null, revision: 0, createdAt: '2029-01-01T12:00:00Z', updatedAt: '2029-01-01T12:00:00Z',
  photoCount: 1, storageBytes: 128,
};

beforeAll(async () => {
  installPublicResources(i18n);
  for (const language of ['fr', 'en'] as const) {
    i18n.addResourceBundle(language, 'translation', adminResourceFragment[language], true, true);
  }
  await i18n.changeLanguage('en');
});

afterEach(() => { cleanup(); clearAdminDrafts(); vi.unstubAllGlobals(); });

function setup() {
  let gallery = { ...original };
  const changes: Partial<AdminEvent>[] = [];
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith('/publication')) return Promise.resolve(Response.json({
      eventId: gallery.id, totalPhotos: 1, readyPhotos: 1, publishedPhotos: 0,
      indexingPhotos: 0, publishedAt: null, visibility: gallery.visibility, offlineAt: null,
    }));
    if (url.endsWith('/originals')) return Promise.resolve(Response.json({ count: 0, bytes: 0, activeImports: 0, cleanupState: 'idle' }));
    if (url.includes('/cover-photos')) return Promise.resolve(Response.json({
      photos: [{ id: 'photo-1', filename: 'a.jpg', thumbnailUrl: '/api/v1/admin/galleries/gallery-1/cover-photos/photo-1' }],
      nextOffset: null,
    }));
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(String(init.body)) as Partial<AdminEvent>;
      changes.push(patch);
      gallery = { ...gallery, ...patch, updatedAt: '2029-01-02T12:00:00Z', revision: gallery.revision + 1 };
    }
    return Promise.resolve(Response.json(gallery));
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['public-site-settings'], { galleryDirectoryEnabled: true });
  const mount = (create = false) => render(<QueryClientProvider client={client}><MemoryRouter>
    {create ? <GalleryEditor /> : <AdminEventSettingsPage eventId={gallery.id} />}
  </MemoryRouter></QueryClientProvider>);
  return { changes, mount };
}

describe('shared gallery settings', () => {
  it('offers direct links by default for private galleries and allows explicit listing', async () => {
    const { mount } = setup();
    mount(true);
    const listing = await screen.findByLabelText('Show in public gallery lists');
    expect(listing).not.toBeChecked();
    const access = screen.getByRole('combobox', { name: i18n.t('admin.events.access') });
    fireEvent.change(access, { target: { value: 'public' } });
    expect(listing).toBeChecked();
    fireEvent.change(access, { target: { value: 'protected' } });
    expect(listing).not.toBeChecked();
    fireEvent.click(listing);
    expect(listing).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: /allow photo downloads/i }));
    expect(screen.getByText(/GPS.*EXIF/)).toBeVisible();
  });

  it('previews saved metadata before copying, preserves a draft on cover change and saves both', async () => {
    const { changes, mount } = setup();
    mount();
    const title = await screen.findByLabelText('Gallery title');
    const preview = screen.getByRole('complementary', { name: 'Visible before the password' });
    expect(within(preview).getByText(original.title)).toBeVisible();
    expect(within(preview).getByText('A quiet day')).toBeVisible();
    expect(within(preview).getByText(/January 1, 2030/)).toBeVisible();
    expect(preview.querySelector('img')).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Visitor availability' })).toHaveValue('unlisted');
    expect(preview.compareDocumentPosition(screen.getByRole('button', { name: 'Copy link' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(title, { target: { value: 'Unsaved title' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Use a.jpg as the gallery cover' }));
    await screen.findByText('Current cover');
    expect(changes).toEqual([{ coverPhotoId: 'photo-1' }]);
    expect(screen.getByLabelText('Gallery title')).toHaveValue('Unsaved title');
    expect(within(preview).getByText(original.title)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(changes).toHaveLength(2));
    expect(changes[1]).toMatchObject({ title: 'Unsaved title', startsAt: original.startsAt, timezone: original.timezone });
    expect(changes[1]).not.toHaveProperty('coverPhotoId');
    expect(await within(preview).findByText('Unsaved title')).toBeVisible();
    expect(screen.getByText('Current cover')).toBeVisible();
  });

  it('restores only non-secret fields in a tab and removes them on logout', async () => {
    const { mount } = setup();
    const view = mount();
    fireEvent.change(await screen.findByLabelText('Gallery title'), { target: { value: 'Unsaved' } });
    fireEvent.change(screen.getByLabelText(/New guest password/), { target: { value: 'temporary-only' } });
    view.unmount();
    const restored = mount();
    expect(await screen.findByLabelText('Gallery title')).toHaveValue('Unsaved');
    expect(screen.getByLabelText(/New guest password/)).toHaveValue('');
    restored.unmount();
    clearAdminDrafts();
    mount();
    expect(await screen.findByLabelText('Gallery title')).toHaveValue('Family');
  });
});
