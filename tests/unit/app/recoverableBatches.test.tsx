// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ImportPage } from '../../../src/app/admin/ImportPage';
import { adminImportResources } from '../../../src/app/admin/ImportResources';
import { i18n } from '../../../src/app/i18n';

vi.mock('../../../src/browser/jobs/ImportJournal', () => ({
  IndexedDbImportJournal: { open: () => Promise.resolve({ getResumable: () => Promise.resolve(undefined) }) },
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
    if (url.endsWith('/import-recovery?batches=1')) {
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
