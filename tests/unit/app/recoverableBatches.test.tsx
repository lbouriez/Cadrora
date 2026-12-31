// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ImportPage } from '../../../src/app/admin/ImportPage';
import { adminImportResources } from '../../../src/app/admin/ImportResources';
import { i18n } from '../../../src/app/i18n';

const clearCancelled = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const openJournal = vi.hoisted(() => vi.fn(() => Promise.resolve({ getResumable: () => Promise.resolve(undefined), clearCancelled })));
vi.mock('../../../src/browser/jobs/ImportJournal', () => ({
  IndexedDbImportJournal: { open: openJournal },
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each(['finish', 'cancel'] as const)('asks before %s and sends the progress shown to the owner', async (action) => {
  const lang = action === 'finish' ? 'fr' : 'en';
  i18n.addResourceBundle(lang, 'translation', adminImportResources[lang].translation, true, true);
  await i18n.changeLanguage(lang);
  const snapshot = {
    eventId: 'gallery', completedPhotos: 50, declaredPhotos: 50, totalPhotos: 51, updatedAt: '2030-01-01T00:00:00Z',
  };
  const batch = { ...snapshot, firstFilename: 'Cérémonie.jpg', id: 'batch' };
  const actions: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url.endsWith('/import-recovery?batches=all')) {
      return Promise.resolve(Response.json({ photos: [], batches: actions.length === 0 ? [batch] : [] }));
    }
    if (typeof init?.body !== 'string') throw new Error('Expected a JSON request body.');
    actions.push({ url, body: JSON.parse(init.body) as unknown });
    return Promise.resolve(Response.json({ import: {
      ...snapshot, id: 'batch', state: action === 'finish' ? 'completed' : 'cancelled', createdAt: snapshot.updatedAt,
    } }));
  });
  render(<MemoryRouter><ImportPage eventId="gallery" galleryTitle="Test" keepOriginals={false} timezone="UTC" /></MemoryRouter>);
  expect(await screen.findByText(/Cérémonie.jpg/)).toBeVisible();
  const button = screen.getByText(action === 'finish' ? /Conserver les photos prêtes/ : 'Cancel this batch');
  fireEvent.click(button);
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('Cérémonie.jpg');
  expect(dialog).toHaveTextContent(action === 'finish' ? /fichiers restants \(1\)/ : /retained originals/);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(actions).toEqual([]);
  fireEvent.click(button);
  fireEvent.click(screen.getByText(action === 'finish' ? 'Clôturer ce lot' : 'Cancel and schedule cleanup'));
  await waitFor(() => expect(button).not.toBeInTheDocument());
  expect(actions).toEqual([{
    url: '/api/v1/admin/imports/batch/' + action,
    body: action === 'finish' ? snapshot : { recovery: snapshot },
  }]);
  expect(screen.getByRole('status')).toHaveTextContent(action === 'finish' ? /Lot clos/ : /Batch cancelled/);
});

it.each(['ordinary', 'replacement'] as const)('confirms only a specific interrupted %s upload and rechecks conflicts', async (kind) => {
  const editing = kind === 'replacement';
  const lang = editing ? 'en' : 'fr';
  i18n.addResourceBundle(lang, 'translation', adminImportResources[lang].translation, true, true);
  await i18n.changeLanguage(lang);
  const recovery = {
    eventId: 'gallery', id: 'interrupted', updatedAt: '2030-01-01T00:00:00Z', completedPhotos: 0,
    totalPhotos: editing ? 1 : 3, declaredPhotos: editing ? 1 : 0,
    replacementPhotoId: editing ? 'target' : null, variantCount: editing ? 1 : 0,
  };
  const { id, eventId, totalPhotos, completedPhotos, updatedAt } = recovery;
  const other = { ...recovery, id: 'unrelated', replacementPhotoId: null, replacementFilename: null, firstFilename: 'unrelated.jpg' };
  const actions: unknown[] = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url.endsWith('/import-recovery?batches=all')) {
      const batch = {
        ...recovery, variantCount: editing ? 1 + actions.length : 0,
        replacementFilename: editing ? 'published.jpg' : null, firstFilename: editing ? 'edited.jpg' : null,
      };
      return Promise.resolve(Response.json({ photos: [], batches: [
        ...(editing ? [other] : []), ...(actions.length < 2 ? [batch] : []),
      ] }));
    }
    if (url !== '/api/v1/admin/imports/interrupted/cancel' || typeof init?.body !== 'string') throw new Error('Unexpected action');
    actions.push(JSON.parse(init.body) as unknown);
    if (actions.length === 1) {
      return Promise.resolve(Response.json({ code: 'IMPORT_CHANGED', message: 'errors.invalidRequest', requestId: 'conflict' }, { status: 409 }));
    }
    return Promise.resolve(Response.json({ import: {
      id, eventId, totalPhotos, completedPhotos, updatedAt, createdAt: updatedAt, state: 'cancelled',
    } }));
  });
  const { container } = render(<MemoryRouter><ImportPage eventId="gallery" galleryTitle="Test" keepOriginals={false}
    timezone="UTC" {...(editing ? { replacementPhotoId: 'target' } : {})} /></MemoryRouter>);
  await screen.findByText(/interrupted/);
  expect(screen.queryByText(/unrelated/)).toBeNull();
  expect(screen.queryByText(/Conserver les photos prêtes|Keep the ready photos/)).toBeNull();
  const file = container.querySelector('input[type=file]');
  if (editing) expect(file).toBeDisabled();
  const button = screen.getByText(editing ? 'Cancel this batch' : 'Annuler ce lot');
  const confirm = () => {
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(editing ? /Replacement for published.jpg/ : /Aucun fichier déclaré/);
    expect(dialog).toHaveTextContent(editing ? /published photo and its selections stay in place/ : /aucune photo pour ce lot/);
    fireEvent.click(screen.getByText(editing ? 'Cancel and schedule cleanup' : 'Arrêter ce lot vide'));
  };
  confirm();
  expect(await screen.findByRole('alert')).toHaveTextContent(editing ? /Another device/ : /Un autre appareil/);
  expect(clearCancelled).not.toHaveBeenCalled();
  await waitFor(() => expect(button).toBeEnabled());
  confirm();
  await waitFor(() => expect(button).not.toBeInTheDocument());
  expect(actions).toEqual([{ recovery }, { recovery: { ...recovery, variantCount: editing ? 2 : 0 } }]);
  expect(clearCancelled.mock.calls).toEqual([[eventId, [id]]]);
  expect(screen.getByRole('status')).toHaveTextContent(editing ? /Batch cancelled/ : /Lot vide annulé/);
  expect(file).toBeEnabled();
});

it('allows confirmed server cancellation when IndexedDB is unavailable without promising local cleanup', async () => {
  openJournal.mockRejectedValueOnce(new Error('Storage unavailable'));
  i18n.addResourceBundle('en', 'translation', adminImportResources.en.translation, true, true);
  await i18n.changeLanguage('en');
  const updatedAt = '2030-01-01T00:00:00Z';
  const batch = {
    eventId: 'gallery', id: 'interrupted', updatedAt, completedPhotos: 0, totalPhotos: 3, declaredPhotos: 0,
    firstFilename: null, replacementFilename: null, replacementPhotoId: null, variantCount: 0,
  };
  let cancelled = false;
  vi.stubGlobal('fetch', (url: string) => {
    if (url.endsWith('/import-recovery?batches=all')) {
      return Promise.resolve(Response.json({ photos: [], batches: cancelled ? [] : [batch] }));
    }
    if (url !== '/api/v1/admin/imports/interrupted/cancel') throw new Error('Unexpected action');
    cancelled = true;
    return Promise.resolve(Response.json({ import: { ...batch, createdAt: updatedAt, state: 'cancelled' } }));
  });
  const { container } = render(<MemoryRouter>
    <ImportPage eventId="gallery" galleryTitle="Test" keepOriginals={false} timezone="UTC" />
  </MemoryRouter>);
  fireEvent.click(await screen.findByText('Cancel this batch'));
  expect(screen.getByRole('dialog')).toHaveTextContent(/cannot open local recovery files/);
  fireEvent.click(screen.getByText('Stop this empty batch'));
  expect(await screen.findByRole('status')).toHaveTextContent(/Empty batch cancelled/);
  expect(clearCancelled).not.toHaveBeenCalled();
  expect(container.querySelector('input[type=file]')).toBeDisabled();
});
