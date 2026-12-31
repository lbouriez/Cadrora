// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AdminEventsPage, AdminEventSettingsPage } from '../../../src/app/admin/AdminEventsPage';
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
  let deleting = false;
  const changes: (Partial<AdminEvent> & { expectedRevision?: number })[] = [];
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes('/galleries?')) return Promise.resolve(Response.json({ events: [gallery], nextCursor: null }));
    if (url.endsWith('/publication')) return Promise.resolve(Response.json({
      eventId: gallery.id, totalPhotos: 1, readyPhotos: 1, publishedPhotos: 0,
      indexingPhotos: 0, publishedAt: null, visibility: gallery.visibility, offlineAt: null,
    }));
    if (url.endsWith('/originals')) return Promise.resolve(Response.json({ count: 0, bytes: 0, activeImports: 0, cleanupState: 'idle' }));
    if (init?.method === 'DELETE') {
      deleting = true;
      gallery = { ...gallery, coverPhotoId: null, photoCount: 0, revision: gallery.revision + 1 };
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.includes('/cover-photos')) return Promise.resolve(Response.json(deleting ? {
      photos: [], nextOffset: null, cleanup: { pending: 1, failed: 0, completed: 0 },
    } : {
      photos: [{ id: 'photo-1', filename: 'a.jpg', thumbnailUrl: '/api/v1/admin/galleries/gallery-1/cover-photos/photo-1' }],
      nextOffset: null,
    }));
    if (init?.method === 'PATCH' && typeof init.body === 'string') {
      const patch = JSON.parse(init.body) as Partial<AdminEvent> & { expectedRevision?: number };
      changes.push(patch);
      if (patch.expectedRevision !== gallery.revision) return Promise.resolve(Response.json({
        code: 'GALLERY_REVISION_CONFLICT', requestId: 'test-request', message: 'errors.invalidRequest',
      }, { status: 409 }));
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
  const elsewhere = (update: Partial<AdminEvent>) => {
    gallery = { ...gallery, ...update, revision: gallery.revision + 1 };
  };
  return { changes, mount, fetchMock, elsewhere, current: () => gallery };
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
    expect(changes).toEqual([{ coverPhotoId: 'photo-1', expectedRevision: 0 }]);
    expect(screen.getByLabelText('Gallery title')).toHaveValue('Unsaved title');
    expect(within(preview).getByText(original.title)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(changes).toHaveLength(2));
    expect(changes[1]).toEqual({ title: 'Unsaved title', expectedRevision: 1 });
    expect(changes[1]).not.toHaveProperty('coverPhotoId');
    expect(await within(preview).findByText('Unsaved title')).toBeVisible();
    expect(screen.getByText('Current cover')).toBeVisible();
  });

  it('opens a historical time zone in UTC without changing its start when saving a title', async () => {
    const { changes, mount, elsewhere, current } = setup();
    const saved = { startsAt: '2030-01-01T23:15:00-05:00', timezone: 'Canada/Toronto', retentionDays: 1 };
    elsewhere(saved);
    const list = render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><AdminEventsPage /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('January 2, 2030')).toBeVisible();
    list.unmount();
    mount();
    const title = await screen.findByLabelText('Gallery title');
    expect(screen.getByLabelText(i18n.t('admin.events.date'))).toHaveValue('2030-01-02');
    expect(screen.getByText('January 2, 2030')).toBeVisible();
    expect(screen.getAllByText(/January 3, 2030.*UTC/).length).toBeGreaterThan(0);
    fireEvent.change(title, { target: { value: 'Changed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(changes).toEqual([{ title: 'Changed', expectedRevision: 1 }]));
    expect(current()).toMatchObject(saved);
  });

  it('retries only the edited field after a concurrent deadline and listing change', async () => {
    const { changes, mount, elsewhere, current } = setup();
    mount();
    fireEvent.change(await screen.findByLabelText('Gallery title'), { target: { value: 'My edit' } });
    elsewhere({ retentionDays: 7, showOnGalleryPage: true });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(changes).toHaveLength(2));
    expect(changes).toEqual([{ title: 'My edit', expectedRevision: 0 }, { title: 'My edit', expectedRevision: 1 }]);
    expect(current()).toMatchObject({ title: 'My edit', retentionDays: 7, showOnGalleryPage: true, revision: 2 });
    expect(screen.getByLabelText('Show in public gallery lists')).toBeChecked();
  });

  it.each([false, true])('asks before overwriting overlapping edits and keeps independent work (keep local %s)', async (local) => {
    const { changes, mount, elsewhere, current } = setup();
    mount();
    fireEvent.change(await screen.findByLabelText('Gallery title'), { target: { value: 'My title' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'My note' } });
    fireEvent.change(screen.getByLabelText(/New guest password/), { target: { value: 'temporary-only' } });
    elsewhere({ title: 'Other title', retentionDays: 5 });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await screen.findByText(/Another editor changed/);
    expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
    expect(changes).toHaveLength(1);
    expect(current().title).toBe('Other title');
    fireEvent.click(screen.getByRole('button', { name: local ? 'Keep my version' : 'Use the latest settings' }));
    expect(screen.getByLabelText('Gallery title')).toHaveValue(local ? 'My title' : 'Other title');
    expect(screen.getByLabelText('Description')).toHaveValue('My note');
    expect(screen.getByLabelText(/New guest password/)).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(changes).toHaveLength(2));
    expect(changes[1]).toEqual({ expectedRevision: 1, description: 'My note', ...(local ? { title: 'My title' } : {}) });
    expect(current().retentionDays).toBe(5);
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

  it('confirms the photo, handles cancellation and shows deferred cleanup', async () => {
    const { mount, fetchMock } = setup();
    mount();
    fireEvent.click(await screen.findByLabelText('Use a.jpg as the gallery cover'));
    await screen.findByText('Current cover');
    fireEvent.click(screen.getByText('Delete one photo'));
    fireEvent.click(screen.getByLabelText('Delete a.jpg'));
    expect(screen.getByText(/This is your cover/)).toBeVisible();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByLabelText('Delete a.jpg'));
    fireEvent.click(screen.getByText('Permanently delete this photo'));
    expect(await screen.findByText(/Photos hidden, cleanup pending/)).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/admin/photos/photo-1', expect.objectContaining({ method: 'DELETE' }));
    expect(screen.queryByText('Current cover')).toBeNull();
    expect(screen.queryByLabelText('Use a.jpg as the gallery cover')).toBeNull();
  });
});
