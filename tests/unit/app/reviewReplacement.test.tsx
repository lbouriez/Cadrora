// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { AdminAccessProvider } from '../../../src/app/admin/AdminAccessContext';
import { ReviewReplacement } from '../../../src/app/admin/ReviewReplacement';
import { adminResourceFragment } from '../../../src/app/admin/resources';
import { i18n } from '../../../src/app/i18n';

beforeAll(() => {
  for (const lang of ['en', 'fr'] as const) i18n.addResourceBundle(lang, 'translation', adminResourceFragment[lang], true, true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function review(readOnly = false, canApply = true) {
  const target = { id: 'current', filename: 'current.jpg', thumbnailUrl: '/thumb/current' };
  const pending = {
    importId: 'edit', stagedPhotoId: 'copy', expectedRevision: 3, filename: 'copy.jpg', thumbnailUrl: '/thumb/copy', canApply,
  };
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ photoId: 'current', revision: 4 }));
  vi.stubGlobal('fetch', fetch);
  render(<QueryClientProvider client={new QueryClient()}><AdminAccessProvider readOnly={readOnly}>
    <ReviewReplacement eventId="gallery" pending={pending} target={target} />
  </AdminAccessProvider></QueryClientProvider>);
  return fetch;
}

it.each([
  ['fr', 'Garder la photo actuelle', 'Confirmer cette version', 'discard'],
  ['en', 'Use the edit', 'Confirm this version', 'apply'],
])('compares both files and waits for an explicit owner decision in %s', async (language, label, confirm, action) => {
  await i18n.changeLanguage(language);
  const fetch = review();
  const open = screen.getByRole('button', { name: /current\.jpg/u });
  fireEvent.click(open);
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('current.jpg')).toBeVisible();
  expect(dialog.getByText('copy.jpg')).toBeVisible();
  expect(dialog.getByRole('button', { name: confirm })).toBeDisabled();
  fireEvent.click(dialog.getByRole('button', { name: label }));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(open);
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: confirm })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: confirm }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith('/api/v1/admin/galleries/gallery/photos/current/replace', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ importId: 'edit', review: { action, expectedRevision: 3, stagedPhotoId: 'copy' } }),
  }));
});

it('keeps the review private and the swap unavailable after deselection', async () => {
  await i18n.changeLanguage('en');
  review(true);
  expect(screen.queryByRole('button')).toBeNull();
  cleanup();
  review(false, false);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('button', { name: 'Use the edit' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Keep the current photo' })).toBeEnabled();
});
