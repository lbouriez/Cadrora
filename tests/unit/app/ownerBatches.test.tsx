// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { AdminFavoritesPage } from '../../../src/app/admin/AdminFavoritesPage';
import { replaceFavoritePhoto } from '../../../src/app/admin/adminEventsApi';
import { ImportPage } from '../../../src/app/admin/ImportPage';
import { adminImportResources } from '../../../src/app/admin/ImportResources';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { i18n } from '../../../src/app/i18n';
import type * as PhotoDownloads from '../../../src/app/public/downloadPhotos';
import { createPhotoZip } from '../../../src/app/public/downloadPhotos';
import type { ImportPipelineSnapshot } from '../../../src/browser/jobs';
import { EventSchema } from '../../../src/shared/schemas';

vi.mock('../../../src/app/selection/OwnerSelection', () => ({ OwnerSelection: () => null }));
vi.mock('../../../src/app/admin/adminEventsApi', () => ({
  getFavoritePhotos: (_: string, offset: number) => Promise.resolve({
    total: 101,
    nextOffset: offset < 96 ? offset + 48 : null,
    photos: Array.from({ length: Math.min(48, 101 - offset) }, (_, n) => ({
      id: String(offset + n), eventId: 'event-1', filename: 'photo-' + (offset + n) + '.jpg',
      replaceable: true, revision: 1, thumbnailUrl: '/thumb/' + n, downloadUrl: '/download/' + n,
    })),
  }),
  replaceFavoritePhoto: vi.fn(),
}));
vi.mock('../../../src/app/public/downloadPhotos', async (original) => ({
  ...await original<typeof PhotoDownloads>(),
  createPhotoZip: vi.fn(), supportsSeparatePhotoDownloads: () => false,
}));
vi.mock('../../../src/browser/jobs', () => ({
  IndexedDbImportJournal: { open: () => Promise.resolve({ getResumable: () => Promise.resolve(undefined) }) },
  FetchImportApi: class { getRecovery() { return Promise.resolve({ photos: [], batches: [] }); } },
  ImportRequestError: class {},
  recoverPendingPhotos: vi.fn(),
  ImportPipeline: class {
    constructor(private readonly options: { onChange: (value: ImportPipelineSnapshot) => void }) {}
    start() {
      this.options.onChange({ importId: 'stage', state: 'completed', totalPhotos: 1, completedPhotos: 1, failedPhotos: 0 });
      return Promise.resolve({ rejected: [] });
    }
  },
}));

beforeAll(async () => {
  i18n.addResourceBundle('fr', 'translation', adminImportResources.fr.translation, true, true);
  i18n.addResourceBundle('fr', 'translation', adminResourceFragment.fr, true, true);
  await i18n.changeLanguage('fr');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('retries the staged replacement exactly once without a second import', async () => {
  const replace = vi.mocked(replaceFavoritePhoto);
  replace.mockRejectedValueOnce(new Error('temporary')).mockResolvedValueOnce({ photoId: 'photo', revision: 1 });
  const { container } = render(<MemoryRouter><ImportPage eventId="event-1" galleryTitle="Test"
    replacementPhotoId="photo" keepOriginals={false} timezone="UTC" /></MemoryRouter>);
  const file = container.querySelector('input[type=file]')!;
  await waitFor(() => expect(file).toBeEnabled());
  fireEvent.change(file, { target: { files: [new File(['test'], 'edited.jpg', { type: 'image/jpeg' })] } });
  const retry = await screen.findByRole('button', { name: 'Terminer le remplacement' });
  expect(replace).toHaveBeenCalledOnce();
  fireEvent.click(retry);
  expect(await screen.findByText(/La photo retouchée est maintenant/)).toBeVisible();
  expect(replace.mock.calls).toEqual([['event-1', 'photo', 'stage'], ['event-1', 'photo', 'stage']]);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(retry).not.toBeInTheDocument();
});

it('releases the old archive without aborting the new one, and honours manual cancellation', async () => {
  const time = '2030-01-01T00:00:00.000Z';
  const event = EventSchema.parse({
    id: 'event-1', slug: 'test', title: 'Test', startsAt: time, createdAt: time, updatedAt: time,
    timezone: 'UTC', description: null, service: null, coverPhotoId: null, visibility: 'unlisted', access: 'protected',
    allowDownloads: true, faceSearchEnabled: false, nearbySearchEnabled: false, showPhotoMetadata: false,
    retouchSelectionEnabled: true, showOnGalleryPage: false, keepOriginals: false, retentionDays: null,
    offlineAt: null, deletingAt: null, revision: 0,
  });
  const zip = vi.mocked(createPhotoZip);
  const release: Array<() => void> = [];
  zip.mockImplementation(() => new Promise((resolve) => { release.push(() => resolve(new Blob(['zip']))); }));
  const revoke = vi.fn();
  let urlId = 0;
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL() { return 'blob:batch' + (++urlId); }
    static override revokeObjectURL = revoke;
  });
  const { container } = render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>
    <AdminFavoritesPage event={event} /></QueryClientProvider></MemoryRouter>);
  const more = await screen.findByText(i18n.t('admin.favorites.more'));
  fireEvent.click(more);
  await screen.findByText('photo-95.jpg');
  fireEvent.click(more);
  await screen.findByText('photo-100.jpg');
  const batch = (first: number, last: number) => screen.getByText(i18n.t('admin.favorites.saveZip', { first, last, count: last - first + 1 }));
  expect(batch(101, 101)).toHaveTextContent(/photo 101$/u);
  fireEvent.click(batch(1, 100));
  release[0]!();
  expect(await screen.findByText(i18n.t('admin.favorites.downloadZip'))).toHaveAttribute('download', 'test-photos-1-100.zip');
  fireEvent.click(batch(101, 101));
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:batch1'));
  expect(zip.mock.calls[1]![1].aborted).toBe(false);
  release[1]!();
  expect(await screen.findByText(i18n.t('admin.favorites.downloadZip'))).toHaveAttribute('download', 'test-photos-101-101.zip');
  expect(zip.mock.calls.map(([photos]) => photos.length)).toEqual([100, 1]);
  expect(new Set(zip.mock.calls.flatMap(([photos]) => photos.map((p) => p.id))).size).toBe(101);
  fireEvent.click(batch(1, 100));
  fireEvent.click(screen.getByText(i18n.t('admin.favorites.cancel')));
  expect(zip.mock.calls[2]![1].aborted).toBe(true);
  release[2]!();
  await waitFor(() => expect(container.querySelector('[role=status]')).toBeNull());
  expect(screen.queryByText(i18n.t('admin.favorites.downloadZip'))).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
}, 20_000);
